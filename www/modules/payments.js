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
