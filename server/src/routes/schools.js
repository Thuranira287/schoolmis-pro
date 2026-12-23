import { issueLicenceForSchool } from '../utils/licence.js';
import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { verifyPassword } from '../utils/password.js';

const router = Router();

router.use(requireAuth, applyTenant);

// Create school with a 14-day trial.
router.post(
  '/',
  requirePermission('schools', 'create'),
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    const adminKey = String(req.body?.adminKey || '')
      .trim()
      .toUpperCase();
    const address = String(req.body?.address || '').trim() || null;

    if (!name || !adminKey) {
      const err = new Error('School name and Admin Key are required.');
      err.statusCode = 400;
      throw err;
    }

    const created = await withTenantContext(req.tenant, async (client) => {
      const { rows: existing } = await client.query(
        'SELECT 1 FROM schools WHERE admin_key = $1',
        [adminKey]
      );

      if (existing.length) {
        const err = new Error(
          'A school with this Admin Key already exists.'
        );
        err.statusCode = 409;
        throw err;
      }

      const { rows } = await client.query(
        `INSERT INTO schools (
           admin_key,
           name,
           address,
           plan,
           status,
           active,
           trial_started_at,
           trial_ends_at
         )
         VALUES (
           $1,
           $2,
           $3,
           'trial',
           'active',
           true,
           now(),
           now() + interval '14 days'
         )
         RETURNING *`,
        [adminKey, name, address]
      );

      const school = rows[0];

      await client.query(
        `INSERT INTO audit_logs
           (school_id, user_id, action, meta)
         VALUES ($1, $2, $3, $4)`,
        [
          adminKey,
          req.user.id,
          'school_created',
          JSON.stringify({ adminKey })
        ]
      );

      await client.query(
        `INSERT INTO subscription_audit_events
           (school_id, actor_user_id, event_type, event_data)
         VALUES ($1, $2, 'trial_started', $3)`,
        [
          adminKey,
          req.user.id,
          JSON.stringify({
            plan: 'trial',
            durationDays: 14
          })
        ]
      );

      // Sign before committing so a signing failure rolls back creation.
      const licence = issueLicenceForSchool(school);

      return {
        ...school,
        licence
      };
    });

    return res.status(201).json(created);
  })
);

// List schools.
router.get(
  '/',
  requirePermission('schools', 'view'),
  asyncHandler(async (req, res) => {
    const rows = await withTenantContext(req.tenant, async (client) => {
      const result = await client.query(
        'SELECT * FROM schools ORDER BY created_at DESC'
      );

      return result.rows;
    });

    return res.json(rows);
  })
);

// Retired plan-change endpoint.
router.patch(
  '/:adminKey/plan',
  requirePermission('schools', 'edit'),
  asyncHandler(async (_req, res) => {
    return res.status(410).json({
      error:
        'This endpoint has been retired. Use the subscription management endpoint.'
    });
  })
);

// Super Admin subscription reset.
router.post(
  '/:adminKey/subscription-reset',
  requirePermission('schools', 'edit'),
  asyncHandler(async (req, res) => {
    if (req.user.role !== 'super_admin') {
      const err = new Error(
        'Only Super Admin may reset subscriptions.'
      );
      err.statusCode = 403;
      throw err;
    }

    const plan = String(req.body?.plan || '').toLowerCase();

    if (!['trial', 'basic', 'premium'].includes(plan)) {
      const err = new Error(
        'Plan must be trial, basic, or premium.'
      );
      err.statusCode = 400;
      throw err;
    }

    const defaultDays = plan === 'trial' ? 14 : 30;
    const suppliedDays = req.body?.durationDays;

    let durationDays = defaultDays;

    if (suppliedDays !== undefined && suppliedDays !== null) {
      durationDays = Number(suppliedDays);

      if (
        !Number.isInteger(durationDays) ||
        durationDays < 1 ||
        durationDays > 365
      ) {
        const err = new Error(
          'Duration must be a whole number between 1 and 365 days.'
        );
        err.statusCode = 400;
        throw err;
      }
    }

    const adminKey = String(req.params.adminKey || '')
      .trim()
      .toUpperCase();

    if (!adminKey) {
      const err = new Error('School Admin Key is required.');
      err.statusCode = 400;
      throw err;
    }

    const result = await withTenantContext(
      req.tenant,
      async (client) => {
        let sql;
        let params;

        if (plan === 'trial') {
          sql = `UPDATE schools
            SET plan = 'trial',
                status = 'active',
                active = true,
                trial_started_at = now(),
                trial_ends_at = now() + make_interval(days => $2::int),
                subscription_expires_at = NULL,
                updated_at = now()
            WHERE admin_key = $1
            RETURNING *`;

          params = [adminKey, durationDays];
        } else {
          sql = `UPDATE schools
            SET plan = $2,
                status = 'active',
                active = true,
                trial_ends_at = NULL,
                subscription_expires_at =
                  now() + make_interval(days => $3::int),
                updated_at = now()
            WHERE admin_key = $1
            RETURNING *`;

          params = [adminKey, plan, durationDays];
        }

        const { rows } = await client.query(sql, params);

        if (!rows.length) {
          const err = new Error('School not found.');
          err.statusCode = 404;
          throw err;
        }

        const school = rows[0];

        await client.query(
          `INSERT INTO audit_logs
             (school_id, user_id, action, meta)
           VALUES ($1, $2, $3, $4)`,
          [
            adminKey,
            req.user.id,
            'subscription_reset',
            JSON.stringify({
              plan,
              durationDays
            })
          ]
        );

        await client.query(
          `INSERT INTO subscription_audit_events
             (school_id, actor_user_id, event_type, event_data)
           VALUES ($1, $2, 'subscription_reset', $3)`,
          [
            adminKey,
            req.user.id,
            JSON.stringify({
              plan,
              durationDays
            })
          ]
        );

        const licence = issueLicenceForSchool(school);

        return {
          school,
          licence
        };
      }
    );

    const { school, licence } = result;

    return res.json({
      school: {
        adminKey: school.admin_key,
        name: school.name,
        plan: school.plan,
        status: school.status,
        trialEndsAt: school.trial_ends_at,
        subscriptionExpiresAt: school.subscription_expires_at,
        active: school.active
      },
      licence
    });
  })
);

// Change school status.
router.patch(
  '/:adminKey/status',
  requirePermission('schools', 'edit'),
  asyncHandler(async (req, res) => {
    const status = String(req.body?.status || '')
      .trim()
      .toLowerCase();

    const confirmPassword = req.body?.confirmPassword;

    if (!['active', 'suspended', 'trial_expired'].includes(status)) {
      const err = new Error(
        'Status must be one of: active, suspended, trial_expired.'
      );
      err.statusCode = 400;
      throw err;
    }

    const adminKey = String(req.params.adminKey || '')
      .trim()
      .toUpperCase();

    if (!adminKey) {
      const err = new Error('School Admin Key is required.');
      err.statusCode = 400;
      throw err;
    }

    const result = await withTenantContext(
      req.tenant,
      async (client) => {
        // Lock the school row while validating and changing its status.
        const { rows: schoolRows } = await client.query(
          `SELECT *
           FROM schools
           WHERE admin_key = $1
           FOR UPDATE`,
          [adminKey]
        );

        const school = schoolRows[0];

        if (!school) {
          const err = new Error('School not found.');
          err.statusCode = 404;
          throw err;
        }

        // An expired-trial status is only valid for trial subscriptions.
        if (status === 'trial_expired' && school.plan !== 'trial') {
          const err = new Error(
            'The trial_expired status can only be assigned to trial schools.'
          );
          err.statusCode = 400;
          throw err;
        }

        const { rows: actingRows } = await client.query(
          'SELECT * FROM users WHERE id = $1',
          [req.user.id]
        );

        const acting = actingRows[0];

        const passwordValid =
          acting &&
          typeof confirmPassword === 'string' &&
          confirmPassword.length > 0 &&
          verifyPassword(
            confirmPassword,
            acting.password_salt,
            acting.password_hash
          );

        if (!passwordValid) {
          // Return normally so withTenantContext commits this audit record.
          await client.query(
            `INSERT INTO audit_logs
               (school_id, user_id, action, meta)
             VALUES ($1, $2, $3, $4)`,
            [
              adminKey,
              req.user.id,
              'school_status_reauth_failed',
              JSON.stringify({
                attemptedStatus: status
              })
            ]
          );

          return {
            reauthFailed: true
          };
        }

        const { rows } = await client.query(
          `UPDATE schools
           SET status = $1,
               active = $2,
               updated_at = now()
           WHERE admin_key = $3
           RETURNING *`,
          [
            status,
            status === 'active',
            adminKey
          ]
        );

        const updated = rows[0];

        await client.query(
          `INSERT INTO audit_logs
             (school_id, user_id, action, meta)
           VALUES ($1, $2, $3, $4)`,
          [
            adminKey,
            req.user.id,
            'school_status_changed',
            JSON.stringify({ status })
          ]
        );

        await client.query(
          `INSERT INTO subscription_audit_events
             (school_id, actor_user_id, event_type, event_data)
           VALUES ($1, $2, 'school_subscription_status_changed', $3)`,
          [
            adminKey,
            req.user.id,
            JSON.stringify({ status })
          ]
        );

        return {
          school: updated
        };
      }
    );

    if (result.reauthFailed) {
      return res.status(401).json({
        error:
          'Password confirmation failed — school status was not changed.'
      });
    }

    return res.json(result.school);
  })
);

export default router;
