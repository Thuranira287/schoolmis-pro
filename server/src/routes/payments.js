
import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { encryptForSchool, decryptForSchool } from '../utils/encryption.js';
import { verifyPassword } from '../utils/password.js';

const router = Router();

router.use(requireAuth, applyTenant);

const MAX_REASONABLE_AMOUNT = 10_000_000;
const ALLOWED_METHODS = new Set(['mpesa', 'cash', 'bank']);

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}


async function withReversalSummary(client, payments) {
  if (!payments.length) return payments;
  const paymentIds = payments.map(payment => payment.id);
  const { rows: reversalRows } = await client.query(
    `SELECT id, school_id, payment_id, amount_enc, reversal_type, reason_code, replacement_payment_id, created_at
       FROM payment_reversals
      WHERE payment_id = ANY($1::uuid[])
      ORDER BY created_at ASC, id ASC`,
    [paymentIds]
  );

  const byPayment = new Map();
  for (const row of reversalRows) {
    const amount = Number(decryptForSchool(row.school_id, row.amount_enc));
    const entry = {
      id: row.id,
      payment_id: row.payment_id,
      amount,
      reversal_type: row.reversal_type,
      reason_code: row.reason_code,
      replacement_payment_id: row.replacement_payment_id,
      created_at: row.created_at
    };
    const list = byPayment.get(row.payment_id) || [];
    list.push(entry);
    byPayment.set(row.payment_id, list);
  }

  return payments.map(payment => {
    const reversals = byPayment.get(payment.id) || [];
    const originalCents = Math.round(Number(decryptForSchool(payment.school_id, payment.amount_enc)) * 100);
    const reversedCents = reversals.reduce((sum, item) => sum + Math.round(item.amount * 100), 0);
    return {
      ...payment,
      reversals,
      reversed_amount: reversedCents / 100,
      net_amount: (originalCents - reversedCents) / 100
    };
  });
}

function unseal(row) {
  const { amount_enc, reference_enc, ...rest } = row;

  return {
    ...rest,
    amount: Number(decryptForSchool(row.school_id, amount_enc)),
    reference: reference_enc
      ? decryptForSchool(row.school_id, reference_enc)
      : '',
    is_anonymized: Boolean(rest.anonymized_at)
  };
}

/**
 * Resolve a student's identity from the authenticated database account.
 * Never trust a studentId supplied by the browser as proof of ownership.
 */
async function getLinkedStudent(client, user) {
  const { rows } = await client.query(
    `SELECT s.id, s.school_id
       FROM users u
       JOIN students s
         ON s.id = u.student_id
        AND s.school_id = u.school_id
      WHERE u.id = $1
        AND u.role = 'student'
        AND u.active = TRUE
      LIMIT 1`,
    [user.id]
  );

  if (!rows.length) {
    throw httpError('Your student account is not linked to an active student record.', 403);
  }

  return rows[0];
}

function denySuperAdminWrite() {
  if (true) {
    throw httpError('Super-admin accounts have read-only access to payment records.', 403);
  }
}

/**
 * Record a payment.
 * Only school principals and accountants should pass the existing RBAC rule.
 */
router.post(
  '/',
  requirePermission('payments', 'create'),
  asyncHandler(async (req, res) => {
    if (req.user.role === 'super_admin') denySuperAdminWrite();

    const { studentId, amount, method, reference, term } = req.body || {};
    const numericAmount = Number(amount);

    if (
      !studentId ||
      !Number.isFinite(numericAmount) ||
      numericAmount <= 0
    ) {
      throw httpError('A valid student and payment amount greater than zero are required.', 400);
    }

    if (numericAmount > MAX_REASONABLE_AMOUNT) {
      throw httpError(
        `Amount exceeds the sanity ceiling of KES ${MAX_REASONABLE_AMOUNT.toLocaleString()}.`,
        400
      );
    }

    if (!ALLOWED_METHODS.has(method)) {
      throw httpError('Select a valid payment method.', 400);
    }

    if (typeof term !== 'string' || !term.trim() || term.length > 100) {
      throw httpError('A valid payment term is required.', 400);
    }

    if (reference != null && typeof reference !== 'string') {
      throw httpError('Payment reference must be text.', 400);
    }

    if (typeof reference === 'string' && reference.length > 200) {
      throw httpError('Payment reference is too long.', 400);
    }

    const created = await withTenantContext(req.tenant, async (client) => {
      const schoolId = req.tenant.schoolId;

      if (!schoolId) {
        throw httpError('A school context is required to record a payment.', 403);
      }

      // Explicit tenant condition in addition to database RLS.
      const { rows: studentRows } = await client.query(
        `SELECT s.id, s.school_id
           FROM students s
          WHERE s.id = $1
            AND s.school_id = $2
            AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = s.id AND a.school_id = s.school_id)
          LIMIT 1`,
        [studentId, schoolId]
      );

      if (!studentRows.length) {
        throw httpError('Student not found in your school.', 404);
      }

      const { rows } = await client.query(
        `INSERT INTO payments
          (school_id, student_id, amount_enc, reference_enc, method, term, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          schoolId,
          studentId,
          encryptForSchool(schoolId, numericAmount),
          reference?.trim() ? encryptForSchool(schoolId, reference.trim()) : null,
          method,
          term.trim(),
          req.user.id
        ]
      );

      await client.query(
        `INSERT INTO audit_logs (school_id, user_id, action, meta)
         VALUES ($1, $2, $3, $4)`,
        [
          schoolId,
          req.user.id,
          'payment_recorded',
          JSON.stringify({ studentId, method })
        ]
      );

      return rows[0];
    });

    res.status(201).json(unseal(created));
  })
);

/**
 * Get one student's payment history.
 *
 * Students can only request their own linked student record.
 * School staff are explicitly restricted to their own school.
 * Super-admin can read across schools.
 */
router.get(
  '/student/:studentId',
  requirePermission('payments', 'view'),
  asyncHandler(async (req, res) => {
    const rows = await withTenantContext(req.tenant, async (client) => {
      let schoolId = null;

      if (req.user.role === 'student') {
        const linkedStudent = await getLinkedStudent(client, req.user);

        if (linkedStudent.id !== req.params.studentId) {
          throw httpError('Payment record not found.', 404);
        }

        schoolId = linkedStudent.school_id;
      } else if (!req.tenant.isSuperAdmin) {
        schoolId = req.tenant.schoolId;

        if (!schoolId) {
          throw httpError('A school context is required.', 403);
        }
      }

      const params = [req.params.studentId];
      let scope = '';

      if (schoolId) {
        params.push(schoolId);
        scope = 'AND p.school_id = $2';
      }

      const { rows: paymentRows } = await client.query(
        `SELECT p.*
           FROM payments p
           JOIN students s
             ON s.id = p.student_id
            AND s.school_id = p.school_id
          WHERE p.student_id = $1
            ${scope}
          ORDER BY p.paid_at DESC`,
        params
      );

      return withReversalSummary(client, paymentRows);
    });

    res.json(rows.map(unseal));
  })
);

/**
 * School-wide payment register.
 * Students must use their own student fee statement instead.
 */
router.get(
  '/',
  requirePermission('payments', 'view'),
  asyncHandler(async (req, res) => {
    if (req.user.role === 'student') {
      throw httpError('Use your student portal to view your own fee statement.', 403);
    }

    const rows = await withTenantContext(req.tenant, async (client) => {
      if (req.tenant.isSuperAdmin) {
        const { rows: paymentRows } = await client.query(
          `SELECT p.*, (p.anonymized_at IS NOT NULL) AS is_anonymized
             FROM payments p
            ORDER BY p.paid_at DESC
            LIMIT 5000`
        );

        return withReversalSummary(client, paymentRows);
      }

      const schoolId = req.tenant.schoolId;

      if (!schoolId) {
        throw httpError('A school context is required.', 403);
      }

      const { rows: paymentRows } = await client.query(
        `SELECT p.*, (p.anonymized_at IS NOT NULL) AS is_anonymized
           FROM payments p
          WHERE p.school_id = $1
          ORDER BY p.paid_at DESC
          LIMIT 5000`,
        [schoolId]
      );

      return withReversalSummary(client, paymentRows);
    });

    res.json(rows.map(unseal));
  })
);


/**
 * Append a partial or full reversal without changing the original receipt.
 * The locked payment row serializes competing reversals for this receipt.
 */
router.post(
  '/:id/reversals',
  requirePermission('payments', 'reverse'),
  asyncHandler(async (req, res) => {
    if (req.user.role === 'super_admin') denySuperAdminWrite();

    const { amount, reversalType, reasonCode, confirmPassword, idempotencyKey, replacementPayment } = req.body || {};
    const numericAmount = Number(amount);
    const amountCents = Math.round(numericAmount * 100);
    const allowedTypes = new Set(['refund', 'void', 'correction']);
    const allowedReasons = new Set([
      'duplicate_receipt', 'incorrect_amount', 'overpayment',
      'service_cancelled', 'data_entry_error', 'other'
    ]);

    if (!Number.isFinite(numericAmount) || numericAmount <= 0 ||
        !Number.isSafeInteger(amountCents) ||
        Math.abs(numericAmount * 100 - amountCents) > 0.000001 ||
        numericAmount > MAX_REASONABLE_AMOUNT) {
      throw httpError('Enter a valid reversal amount in KES, to a maximum of two decimal places.', 400);
    }
    if (!allowedTypes.has(reversalType) || !allowedReasons.has(reasonCode)) {
      throw httpError('Select a valid reversal type and reason code.', 400);
    }

    let replacement = null;
    if (reversalType === 'correction') {
      const replacementAmount = Number(replacementPayment?.amount);
      const replacementCents = Math.round(replacementAmount * 100);
      if (!replacementPayment || !Number.isFinite(replacementAmount) ||
          replacementAmount <= 0 || !Number.isSafeInteger(replacementCents) ||
          Math.abs(replacementAmount * 100 - replacementCents) > 0.000001 ||
          replacementAmount > MAX_REASONABLE_AMOUNT) {
        throw httpError('A corrected receipt amount with up to two decimal places is required.', 400);
      }
      if (!ALLOWED_METHODS.has(replacementPayment.method)) {
        throw httpError('Select a valid method for the corrected receipt.', 400);
      }
      if (typeof replacementPayment.term !== 'string' ||
          !replacementPayment.term.trim() || replacementPayment.term.trim().length > 100) {
        throw httpError('A valid term is required for the corrected receipt.', 400);
      }
      if (replacementPayment.reference != null &&
          (typeof replacementPayment.reference !== 'string' || replacementPayment.reference.length > 200)) {
        throw httpError('Corrected receipt reference must be text of at most 200 characters.', 400);
      }
      replacement = {
        amountCents: replacementCents,
        method: replacementPayment.method,
        term: replacementPayment.term.trim(),
        reference: typeof replacementPayment.reference === 'string'
          ? replacementPayment.reference.trim()
          : ''
      };
    } else if (replacementPayment != null) {
      throw httpError('Replacement receipt details are only valid for a correction.', 400);
    }
    if (typeof idempotencyKey !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      throw httpError('A valid UUID idempotencyKey is required.', 400);
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)) {
      throw httpError('A valid payment ID is required.', 400);
    }

    const outcome = await withTenantContext(req.tenant, async (client) => {
      const schoolId = req.tenant.schoolId;
      if (!schoolId) throw httpError('A school context is required to reverse a payment.', 403);

      const { rows: actingRows } = await client.query(
        `SELECT password_salt, password_hash
           FROM users
          WHERE id = $1 AND school_id = $2 AND active = TRUE
          LIMIT 1`,
        [req.user.id, schoolId]
      );
      const acting = actingRows[0];
      if (!acting || !verifyPassword(
        typeof confirmPassword === 'string' ? confirmPassword : '',
        acting.password_salt,
        acting.password_hash
      )) {
        await client.query(
          `INSERT INTO audit_logs (school_id, user_id, action, meta)
           VALUES ($1, $2, 'payment_reversal_reauth_failed', $3)`,
          [schoolId, req.user.id, JSON.stringify({ paymentId: req.params.id })]
        );
        return { reauthFailed: true };
      }

      const { rows: paymentRows } = await client.query(
        `SELECT id, school_id, student_id, amount_enc, method, term, reference_enc, anonymized_at
           FROM payments
          WHERE id = $1 AND school_id = $2
          FOR UPDATE`,
        [req.params.id, schoolId]
      );
      const payment = paymentRows[0];
      if (!payment) throw httpError('Payment not found.', 404);

      const { rows: priorRequests } = await client.query(
        `SELECT id, payment_id, amount_enc, reversal_type, reason_code, actor_user_id, actor_ref, replacement_payment_id, created_at
           FROM payment_reversals
          WHERE school_id = $1 AND idempotency_key = $2
          LIMIT 1`,
        [schoolId, idempotencyKey]
      );
      if (priorRequests.length) {
        const prior = priorRequests[0];
        const priorAmountCents = Math.round(Number(decryptForSchool(schoolId, prior.amount_enc)) * 100);
        let replacementMatches = reversalType !== 'correction' && !prior.replacement_payment_id;
        if (reversalType === 'correction' && prior.replacement_payment_id && replacement) {
          const { rows: replacementRows } = await client.query(
            `SELECT amount_enc, method, term, reference_enc
               FROM payments
              WHERE school_id = $1 AND id = $2
              LIMIT 1`,
            [schoolId, prior.replacement_payment_id]
          );
          const savedReplacement = replacementRows[0];
          replacementMatches = Boolean(savedReplacement) &&
            Math.round(Number(decryptForSchool(schoolId, savedReplacement.amount_enc)) * 100) === replacement.amountCents &&
            savedReplacement.method === replacement.method &&
            savedReplacement.term === replacement.term &&
            (savedReplacement.reference_enc ? decryptForSchool(schoolId, savedReplacement.reference_enc) : '') === replacement.reference;
        }
        let priorActorId = prior.actor_user_id;
        if (prior.actor_ref) {
          const { rows: identityRows } = await client.query(
            `SELECT actor_user_id_enc
               FROM payment_reversal_actor_identity
              WHERE school_id = $1 AND actor_ref = $2
              LIMIT 1`,
            [schoolId, prior.actor_ref]
          );
          priorActorId = identityRows[0]
            ? decryptForSchool(schoolId, identityRows[0].actor_user_id_enc)
            : null;
        }
        if (String(priorActorId) !== String(req.user.id) || prior.payment_id !== payment.id || priorAmountCents !== amountCents ||
            prior.reversal_type !== reversalType || prior.reason_code !== reasonCode || !replacementMatches) {
          throw httpError('This idempotency key was already used for a different reversal request.', 409);
        }
        return { reversal: {
          id: prior.id, payment_id: prior.payment_id, amount: priorAmountCents / 100,
          reversal_type: prior.reversal_type, reason_code: prior.reason_code,
          replacement_payment_id: prior.replacement_payment_id,
          created_at: prior.created_at
        }, replacementPayment: prior.replacement_payment_id ? {
          id: prior.replacement_payment_id,
          amount: replacement.amountCents / 100,
          method: replacement.method,
          term: replacement.term,
          reference: replacement.reference
        } : null, idempotentReplay: true };
      }

      if (reversalType === 'correction' &&
          (payment.anonymized_at || !payment.student_id)) {
        throw httpError('An anonymised or unlinked retained payment cannot be corrected into a learner-linked receipt. Use a refund or void instead.', 409);
      }

      const originalCents = Math.round(Number(decryptForSchool(schoolId, payment.amount_enc)) * 100);
      const { rows: priorReversals } = await client.query(
        `SELECT amount_enc FROM payment_reversals
          WHERE school_id = $1 AND payment_id = $2`,
        [schoolId, payment.id]
      );
      const reversedCents = priorReversals.reduce(
        (sum, row) => sum + Math.round(Number(decryptForSchool(schoolId, row.amount_enc)) * 100),
        0
      );
      const remainingCents = originalCents - reversedCents;
      if (amountCents > remainingCents) {
        throw httpError(
          `Reversal exceeds the remaining refundable balance of KES ${(remainingCents / 100).toFixed(2)}.`,
          409
        );
      }
      if (reversalType !== 'refund' && amountCents !== remainingCents) {
        throw httpError(
          'Void and correction entries must reverse the full remaining payment balance. Use refund for a partial reversal.',
          400
        );
      }

      let replacementReceipt = null;
      if (reversalType === 'correction') {
        const { rows: replacementRows } = await client.query(
          `INSERT INTO payments
            (school_id, student_id, amount_enc, reference_enc, method, term, recorded_by, corrects_payment_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, amount_enc, reference_enc, method, term, paid_at, corrects_payment_id`,
          [
            schoolId,
            payment.student_id,
            encryptForSchool(schoolId, (replacement.amountCents / 100).toFixed(2)),
            replacement.reference ? encryptForSchool(schoolId, replacement.reference) : null,
            replacement.method,
            replacement.term,
            req.user.id,
            payment.id
          ]
        );
        const saved = replacementRows[0];
        replacementReceipt = {
          id: saved.id,
          amount: replacement.amountCents / 100,
          method: saved.method,
          term: saved.term,
          reference: replacement.reference,
          paid_at: saved.paid_at,
          corrects_payment_id: saved.corrects_payment_id
        };
      }

      const { rows } = await client.query(
        `INSERT INTO payment_reversals
          (school_id, payment_id, amount_enc, reversal_type, reason_code, actor_ref, actor_user_id, idempotency_key, replacement_payment_id)
         VALUES ($1, $2, $3, $4, $5, gen_random_uuid(), NULL, $6, $7)
         RETURNING id, payment_id, amount_enc, reversal_type, reason_code, actor_ref, replacement_payment_id, created_at`,
        [
          schoolId, payment.id,
          encryptForSchool(schoolId, (amountCents / 100).toFixed(2)),
          reversalType, reasonCode, idempotencyKey,
          replacementReceipt?.id || null
        ]
      );
      const reversal = rows[0];
      await client.query(
        `INSERT INTO payment_reversal_actor_identity
          (school_id, actor_ref, actor_user_id_enc)
         VALUES ($1, $2, $3)`,
        [schoolId, reversal.actor_ref, encryptForSchool(schoolId, req.user.id)]
      );
      await client.query(
        `INSERT INTO audit_logs (school_id, user_id, action, meta)
         VALUES ($1, NULL, 'payment_reversed', $2)`,
        [schoolId, JSON.stringify({
          paymentId: payment.id,
          reversalId: reversal.id,
          actorRef: reversal.actor_ref,
          reversalType,
          reasonCode,
          replacementPaymentId: replacementReceipt?.id || null,
          anonymizedPayment: Boolean(payment.anonymized_at)
        })]
      );

      return { reversal: {
        id: reversal.id,
        payment_id: reversal.payment_id,
        amount: amountCents / 100,
        reversal_type: reversal.reversal_type,
        reason_code: reversal.reason_code,
        replacement_payment_id: reversal.replacement_payment_id,
        created_at: reversal.created_at
      }, replacementPayment: replacementReceipt, idempotentReplay: false };
    });

    if (outcome.reauthFailed) {
      return res.status(401).json({
        success: false,
        error: 'Password confirmation failed — no reversal was recorded.'
      });
    }

    res.status(outcome.idempotentReplay ? 200 : 201).json({
      success: true,
      ...outcome
    });
  })
);

/**
 * Permanent deletion is disabled so fee-payment history can be retained
 * through the recovery window and anonymised without losing ledger facts.
 */
router.delete(
  '/:id',
  requirePermission('payments', 'delete'),
  asyncHandler(async (req, res) => {
    if (req.user.role === 'super_admin') denySuperAdminWrite();

    const { confirmPassword } = req.body || {};

    const outcome = await withTenantContext(req.tenant, async (client) => {
      const schoolId = req.tenant.schoolId;

      if (!schoolId) {
        throw httpError('A school context is required to manage payment records.', 403);
      }

      const { rows: actingRows } = await client.query(
        `SELECT password_salt, password_hash
           FROM users
          WHERE id = $1
            AND school_id = $2
            AND active = TRUE
          LIMIT 1`,
        [req.user.id, schoolId]
      );

      const acting = actingRows[0];

      if (
        !acting ||
        !verifyPassword(
          typeof confirmPassword === 'string' ? confirmPassword : '',
          acting.password_salt,
          acting.password_hash
        )
      ) {
        throw httpError(
          'Password confirmation failed — payment was not deleted.',
          401
        );
      }

      const { rows } = await client.query(
        `SELECT id FROM payments
          WHERE id = $1
            AND school_id = $2
          LIMIT 1`,
        [req.params.id, schoolId]
      );

      if (!rows.length) {
        throw httpError('Payment not found.', 404);
      }

      await client.query(
        `INSERT INTO audit_logs (school_id, user_id, action, meta)
         VALUES ($1, $2, $3, $4)`,
        [
          schoolId,
          req.user.id,
          'payment_delete_blocked',
          JSON.stringify({ paymentId: req.params.id, reason: 'financial_retention' })
        ]
      );

      return { retained: true };
    });

    res.status(409).json({
      success: false,
      code: 'PAYMENT_RETENTION_REQUIRED',
      error: 'Payment records cannot be permanently deleted. Correct the entry through an approved adjustment or reversal workflow.',
      ...outcome
    });
  })
);

export default router;
