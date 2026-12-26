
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
        `SELECT id, school_id
           FROM students
          WHERE id = $1
            AND school_id = $2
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
          // Avoid confirming whether another student's record exists.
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

      return paymentRows;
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

        return paymentRows;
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

      return paymentRows;
    });

    res.json(rows.map(unseal));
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
