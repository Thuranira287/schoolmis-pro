
import { Router } from 'express';
import {
  withTenantContext,
  withSuperAdminContext
} from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(requireAuth, applyTenant);

/**
 * Resolve the school whose settings are being accessed.
 *
 * Normal users are always restricted to their own school.
 * Super admins must explicitly select a school.
 */
async function resolveSettingsSchool(req, res) {
  const isSuperAdmin = req.tenant?.isSuperAdmin === true;

  const schoolId = isSuperAdmin
    ? String(req.query.schoolId || '').trim()
    : req.tenant?.schoolId;

  if (!schoolId) {
    res.status(400).json({
      error: isSuperAdmin
        ? 'Select a school before accessing its settings.'
        : 'Your account is not linked to a school.'
    });
    return null;
  }

  // Super-admin selection must refer to a real school.
  if (isSuperAdmin) {
    const exists = await withSuperAdminContext(async (client) => {
      const result = await client.query(
        'SELECT admin_key FROM schools WHERE admin_key = $1 LIMIT 1',
        [schoolId]
      );

      return result.rowCount > 0;
    });

    if (!exists) {
      res.status(404).json({ error: 'Selected school was not found.' });
      return null;
    }
  }

  return schoolId;
}

function settingsTenant(req, schoolId) {
  return {
    schoolId,
    isSuperAdmin: req.tenant?.isSuperAdmin === true
  };
}

// GET /settings
router.get(
  '/',
  requirePermission('settings', 'view'),
  asyncHandler(async (req, res) => {
    const schoolId = await resolveSettingsSchool(req, res);
    if (!schoolId) return;

    const config = await withTenantContext(
      settingsTenant(req, schoolId),
      async (client) => {
        const result = await client.query(
          'SELECT config FROM school_settings WHERE school_id = $1',
          [schoolId]
        );

        return result.rows[0]?.config || {};
      }
    );

    res.json(config);
  })
);

// PUT /settings
router.put(
  '/',
  requirePermission('settings', 'edit'),
  asyncHandler(async (req, res) => {
    const schoolId = await resolveSettingsSchool(req, res);
    if (!schoolId) return;

    if (
      !req.body ||
      typeof req.body !== 'object' ||
      Array.isArray(req.body)
    ) {
      return res.status(400).json({
        error: 'Settings payload must be a JSON object.'
      });
    }

    const changes = req.body;

    const updated = await withTenantContext(
      settingsTenant(req, schoolId),
      async (client) => {
        const { rows: existing } = await client.query(
          'SELECT config FROM school_settings WHERE school_id = $1 FOR UPDATE',
          [schoolId]
        );

        const current = existing[0]?.config || {};
        const merged = { ...current, ...changes };

        const { rows } = await client.query(
          `INSERT INTO school_settings
             (school_id, config, updated_at)
           VALUES ($1, $2, now())
           ON CONFLICT (school_id)
           DO UPDATE SET
             config = EXCLUDED.config,
             updated_at = now()
           RETURNING config`,
          [schoolId, JSON.stringify(merged)]
        );

        await client.query(
          `INSERT INTO audit_logs
             (school_id, user_id, action, meta)
           VALUES ($1, $2, $3, $4)`,
          [
            schoolId,
            req.user.id,
            'settings_updated',
            JSON.stringify({
              changes: Object.keys(changes),
              performedBySuperAdmin: req.tenant?.isSuperAdmin === true
            })
          ]
        );

        return rows[0].config;
      }
    );

    res.json(updated);
  })
);

export default router;
