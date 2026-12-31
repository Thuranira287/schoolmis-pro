import {
  dbPut,
  dbGet,
  dbQueryByIndex,
  dbGetAllForSchool,
  dbGetAll
} from '../core/db.js';

import { requirePermission } from '../core/rbac.js';
import { scopeToSchool, assertSameSchool } from '../core/tenant.js';
import { writeAuditLog } from '../core/audit.js';
import { sanitize } from '../security/sanitize.js';
import {
  encryptForSchool,
  decryptForSchool
} from '../security/tenant-encryption.js';
import { verifyPassword } from '../core/auth.js';
import { apiFetch, isConfigured } from '../sync/postgres-client.js';

const METHODS = ['mpesa', 'cash', 'bank'];
const PAYMENT_MANAGERS = new Set(['principal', 'accountant']);
const MAX_REASONABLE_AMOUNT = 10_000_000;

function requirePaymentManager(user) {
  if (!PAYMENT_MANAGERS.has(user?.role)) {
    throw new Error(
      'Only the Principal and Accountant may record, edit or delete fee payments.'
    );
  }
}

function validateAmount(amount) {
  const value = Number(amount);

  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('Amount must be greater than zero.');
  }

  if (value > MAX_REASONABLE_AMOUNT) {
    throw new Error(
      `Amount exceeds the sanity ceiling of KES ${MAX_REASONABLE_AMOUNT.toLocaleString()} — check for a data-entry error.`
    );
  }

  return value;
}

async function sealPayment(schoolId, { amount, reference, ...rest }) {
  return {
    ...rest,
    amountEnc: await encryptForSchool(schoolId, String(amount)),
    referenceEnc: await encryptForSchool(schoolId, reference || '')
  };
}

async function unsealPayment(record) {
  const isAnonymized = Boolean(record.anonymizedAt || record.anonymized_at || record.is_anonymized);
  const [amount, reference] = isAnonymized
    ? [await decryptForSchool(record.schoolId, record.amountEnc), '']
    : await Promise.all([
        decryptForSchool(record.schoolId, record.amountEnc),
        decryptForSchool(record.schoolId, record.referenceEnc)
      ]);

  const { amountEnc, referenceEnc, ...rest } = record;

  return {
    ...rest,
    amount: Number(amount),
    reference,
    isAnonymized
  };
}

async function unsealAll(records) {
  return Promise.all(records.map(unsealPayment));
}

/**
 * Resolve and verify the authenticated student's linked student record.
 * A missing studentId must never disable the ownership check.
 */
async function getOwnStudent(user, requestedStudentId) {
  if (!user?.studentId) {
    throw new Error(
      'Your student account is not linked to a student record. Contact your school administrator.'
    );
  }

  if (String(requestedStudentId) !== String(user.studentId)) {
    throw new Error('You can only view your own fee records.');
  }

  const student = await dbGet('students', user.studentId);

  if (!student) {
    throw new Error('Your linked student record could not be found.');
  }

  assertSameSchool(student, user);

  return student;
}

export async function recordPayment(
  user,
  { studentId, amount, method, reference, term }
) {
  await requirePermission(user, 'payments', 'create');
  requirePaymentManager(user);

  const numericAmount = validateAmount(amount);

  if (!METHODS.includes(method)) {
    throw new Error(`Method must be one of: ${METHODS.join(', ')}`);
  }

  if (typeof term !== 'string' || !term.trim()) {
    throw new Error('Payment term is required.');
  }

  if (reference != null && typeof reference !== 'string') {
    throw new Error('Payment reference must be text.');
  }

  const student = await dbGet('students', studentId);

  if (!student) {
    throw new Error('Student not found.');
  }

  assertSameSchool(student, user);

  const scoped = scopeToSchool(
    {
      studentId,
      method,
      term: sanitize(term.trim()),
      paidAt: new Date().toISOString(),
      recordedBy: user.id
    },
    user
  );

  const sealed = await sealPayment(scoped.schoolId, {
    amount: numericAmount,
    reference: sanitize(reference || ''),
    ...scoped
  });

  const saved = await dbPut('payments', sealed);

  await writeAuditLog(user.id, 'payment_recorded', {
    studentId,
    method
  });

  return unsealPayment(saved);
}

/**
 * Retrieve payment history for one student.
 * Students are restricted to their database-linked local student record.
 */
export async function getPaymentsForStudent(user, studentId) {
  await requirePermission(user, 'payments', 'view');

  if (user?.role === 'student') {
    await getOwnStudent(user, studentId);
  } else {
    const student = await dbGet('students', studentId);

    if (!student) {
      throw new Error('Student not found.');
    }

    if (user?.role !== 'super_admin') {
      assertSameSchool(student, user);
    }
  }

  const records = await dbQueryByIndex(
    'payments',
    'studentId',
    studentId
  );

  return unsealAll(records);
}

/**
 * Retrieve the school payment register.
 * Students must never use this function.
 */
export async function getPaymentsForSchool(user, schoolId = null) {
  await requirePermission(user, 'payments', 'view');

  if (user?.role === 'student') {
    throw new Error(
      'Students cannot access the school payment register. Use your own fee statement.'
    );
  }

  if (user?.role === 'super_admin' && !schoolId) {
    return unsealAll(await dbGetAll('payments'));
  }

  const targetSchool =
    user?.role === 'super_admin'
      ? schoolId
      : user?.schoolId;

  if (!targetSchool) {
    throw new Error('A valid school context is required.');
  }

  if (user?.role !== 'super_admin' && schoolId && schoolId !== user.schoolId) {
    throw new Error('You cannot access another school’s payment register.');
  }

  return unsealAll(
    await dbGetAllForSchool('payments', targetSchool)
  );
}

export async function updatePayment(user, id, changes) {
  await requirePermission(user, 'payments', 'edit');
  requirePaymentManager(user);

  const existing = await dbGet('payments', id);

  if (!existing) {
    throw new Error('Payment not found.');
  }

  assertSameSchool(existing, user);

  if (existing.anonymizedAt || existing.anonymized_at || existing.is_anonymized) {
    throw new Error('Anonymised financial ledger entries are immutable.');
  }
  if (existing.correctsPaymentId || existing.corrects_payment_id) {
    throw new Error('A corrected replacement receipt is linked to its source reversal and cannot be edited.');
  }

  if (
    (Array.isArray(existing.reversals) && existing.reversals.length > 0) ||
    Number(existing.reversedAmount ?? existing.reversed_amount ?? 0) > 0 ||
    existing.pendingReversalRequest
  ) {
    throw new Error('A payment with a reversal or pending reversal request cannot be edited. Use an authorised compensating reversal instead.');
  }

  if (changes.method && !METHODS.includes(changes.method)) {
    throw new Error(`Method must be one of: ${METHODS.join(', ')}`);
  }

  if (changes.amount !== undefined) {
    changes = {
      ...changes,
      amount: validateAmount(changes.amount)
    };
  }

  if (
    changes.reference !== undefined &&
    typeof changes.reference !== 'string'
  ) {
    throw new Error('Payment reference must be text.');
  }

  if (
    changes.term !== undefined &&
    (typeof changes.term !== 'string' || !changes.term.trim())
  ) {
    throw new Error('Payment term cannot be empty.');
  }

  const current = await unsealPayment(existing);

  const merged = {
    ...current,
    ...changes,
    id: existing.id,
    schoolId: existing.schoolId
  };

  if (changes.reference !== undefined) {
    merged.reference = sanitize(changes.reference);
  }

  if (changes.term !== undefined) {
    merged.term = sanitize(changes.term.trim());
  }

  const sealed = await sealPayment(existing.schoolId, merged);
  const saved = await dbPut('payments', sealed);

  await writeAuditLog(user.id, 'payment_updated', {
    paymentId: id,
    changedFields: Object.keys(changes)
  });

  return unsealPayment(saved);
}


/**
 * Record a server-authoritative reversal. This operation is deliberately
 * online-only: the API locks the canonical payment row and enforces the
 * remaining balance across all devices.
 */
export async function reversePayment(user, id, {
  amount, reversalType, reasonCode, replacementPayment, confirmPassword, idempotencyKey
}) {
  await requirePermission(user, 'payments', 'reverse');
  requirePaymentManager(user);

  if (!isConfigured()) {
    throw new Error('Payment reversals require an active cloud connection. Connect this account in Settings before continuing.');
  }

  const numericAmount = validateAmount(amount);
  if (Math.abs(numericAmount * 100 - Math.round(numericAmount * 100)) > 0.000001) {
    throw new Error('Reversal amounts may contain no more than two decimal places.');
  }

  const localPayment = await dbGet('payments', id);
  if (!localPayment) throw new Error('Payment is not available in this device register.');
  assertSameSchool(localPayment, user);

  const verified = await verifyPassword(user.id, confirmPassword || '');
  if (!verified) {
    await writeAuditLog(user.id, 'payment_reversal_reauth_failed', { paymentId: id });
    throw new Error('Password confirmation failed — no reversal was recorded.');
  }

  const session = await apiFetch('/auth/me');
  const cloudUser = session?.user;
  if (
    !cloudUser ||
    String(cloudUser.id) !== String(user.id) ||
    String(cloudUser.schoolId || '') !== String(user.schoolId || '') ||
    cloudUser.role !== user.role
  ) {
    throw new Error('The connected cloud account does not match your current School MIS Pro session. Reconnect using the same account and school.');
  }

  const normalizedReplacement = reversalType === 'correction'
    ? {
        amount: validateAmount(replacementPayment?.amount),
        method: replacementPayment?.method,
        reference: String(replacementPayment?.reference || ''),
        term: String(replacementPayment?.term || '').trim()
      }
    : null;
  const requested = {
    amount: numericAmount,
    reversalType,
    reasonCode,
    replacementPayment: normalizedReplacement
  };
  const pending = localPayment.pendingReversalRequest;
  if (pending && (
    Number(pending.amount) !== numericAmount ||
    pending.reversalType !== reversalType ||
    pending.reasonCode !== reasonCode ||
    JSON.stringify(pending.replacementPayment || null) !== JSON.stringify(normalizedReplacement)
  )) {
    throw new Error('This receipt has an unfinished reversal request. Retry that same request first; do not start another reversal.');
  }

  const requestKey = pending?.idempotencyKey || idempotencyKey;
  if (typeof requestKey !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestKey)) {
    throw new Error('A valid reversal request ID is required.');
  }

  if (!pending) {
    await dbPut('payments', {
      ...localPayment,
      pendingReversalRequest: { ...requested, idempotencyKey: requestKey }
    });
  }

  let result;
  try {
    result = await apiFetch(`/payments/${encodeURIComponent(id)}/reversals`, {
      method: 'POST',
      body: JSON.stringify({
        ...requested,
        confirmPassword,
        idempotencyKey: requestKey
      })
    });
  } catch (error) {
    // Definite HTTP rejection means the server did not commit the request.
    // Network/5xx failures keep the same key so retries cannot duplicate it.
    if (Number.isInteger(error.status) && error.status < 500) {
      const latest = await dbGet('payments', id);
      if (latest) {
        const { pendingReversalRequest: _pending, ...withoutPending } = latest;
        await dbPut('payments', withoutPending);
      }
    }
    throw error;
  }

  // The server has committed the reversal. Clear the pending marker even if
  // refreshing the server-derived summary cache subsequently fails.
  const latest = await dbGet('payments', id) || localPayment;
  const { pendingReversalRequest: _pending, ...withoutPending } = latest;
  try {
    const serverPayments = await apiFetch('/payments');
    const serverPayment = serverPayments.find(payment => String(payment.id) === String(id));
    await dbPut('payments', {
      ...withoutPending,
      ...(serverPayment ? {
        reversals: serverPayment.reversals || [],
        reversedAmount: Number(serverPayment.reversed_amount || 0),
        netAmount: Number(serverPayment.net_amount ?? serverPayment.amount ?? 0)
      } : {})
    });

    if (result.replacementPayment?.id) {
      const serverReplacement = serverPayments.find(
        payment => String(payment.id) === String(result.replacementPayment.id)
      );
      if (serverReplacement) {
        const replacementLocal = await sealPayment(serverReplacement.school_id, {
          id: serverReplacement.id,
          schoolId: serverReplacement.school_id,
          studentId: serverReplacement.student_id,
          amount: Number(serverReplacement.amount),
          reference: serverReplacement.reference || '',
          method: serverReplacement.method,
          term: serverReplacement.term,
          paidAt: serverReplacement.paid_at,
          recordedBy: serverReplacement.recorded_by,
          correctsPaymentId: serverReplacement.corrects_payment_id
        });
        await dbPut('payments', replacementLocal);
      }
    }
  } catch {
    await dbPut('payments', withoutPending).catch(() => {});
  }

  return result;
}

export async function deletePayment(user, id, confirmPassword) {
  await requirePermission(user, 'payments', 'delete');
  requirePaymentManager(user);

  const verified = await verifyPassword(
    user.id,
    confirmPassword || ''
  );

  if (!verified) {
    await writeAuditLog(user.id, 'payment_delete_reauth_failed', {
      paymentId: id
    });

    throw new Error(
      'Password confirmation failed — payment was not deleted.'
    );
  }

  const existing = await dbGet('payments', id);

  if (!existing) {
    throw new Error('Payment not found.');
  }

  assertSameSchool(existing, user);

  await writeAuditLog(user.id, 'payment_delete_blocked', {
    paymentId: id,
    reason: 'financial_retention'
  });

  throw new Error(
    'Payment deletion is disabled to preserve the school financial ledger. Use an authorised correction or reversal process instead.'
  );
}
