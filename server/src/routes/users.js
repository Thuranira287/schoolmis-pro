import { Router } from 'express';
import { withTenantContext, withSuperAdminContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { uploadDataUrl, isCloudinaryConfigured } from '../utils/cloudinary.js';

const router = Router();
router.use(requireAuth, applyTenant);

function toSafeUser({ password_hash, password_salt, ...safe }) {
  return safe;
}

router.get('/', requirePermission('users', 'view'), asyncHandler(async (req, res) => {
  const rows = await withTenantContext(req.tenant, (client) =>
    client.query('SELECT * FROM users ORDER BY created_at DESC').then(r => r.rows));
  res.json(rows.map(toSafeUser));
}));

router.get('/me', asyncHandler(async (req, res) => {
  const row = await withSuperAdminContext(async (client) => {
    const { rows } = await client.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    return rows[0] || null;
  });
  if (!row) {
    const err = new Error('User not found.');
    err.statusCode = 404;
    throw err;
  }
  res.json({
    ...toSafeUser(row),
    cloudinaryConfigured: isCloudinaryConfigured()
  });
}));

/** Upload profile picture → Cloudinary → save avatar_url on user row. */
router.post('/me/avatar', asyncHandler(async (req, res) => {
  const dataUrl = req.body?.dataUrl || req.body?.image;
  if (!dataUrl) {
    const err = new Error('Send { dataUrl: "data:image/..." }.');
    err.statusCode = 400;
    throw err;
  }
  const url = await uploadDataUrl(dataUrl, String(req.user.id));
  const updated = await withSuperAdminContext(async (client) => {
    const { rows } = await client.query(
      `UPDATE users SET avatar_url = $1, updated_at = now() WHERE id = $2 RETURNING *`,
      [url, req.user.id]
    );
    if (!rows.length) {
      const err = new Error('User not found.');
      err.statusCode = 404;
      throw err;
    }
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [rows[0].school_id, req.user.id, 'avatar_updated', JSON.stringify({ avatar_url: url })]
    );
    return rows[0];
  });
  res.json(toSafeUser(updated));
}));

router.delete('/me/avatar', asyncHandler(async (req, res) => {
  const updated = await withSuperAdminContext(async (client) => {
    const { rows } = await client.query(
      `UPDATE users SET avatar_url = NULL, updated_at = now() WHERE id = $1 RETURNING *`,
      [req.user.id]
    );
    return rows[0];
  });
  res.json(toSafeUser(updated));
}));

router.patch('/:id/active', requirePermission('users', 'edit'), asyncHandler(async (req, res) => {
  const { active } = req.body;
  const updated = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query(
      'UPDATE users SET active = $1, updated_at = now() WHERE id = $2 RETURNING *',
      [active, req.params.id]
    );
    if (!rows.length) {
      const err = new Error('User not found.');
      err.statusCode = 404;
      throw err;
    }
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [rows[0].school_id, req.user.id, active ? 'user_activated' : 'user_deactivated',
        JSON.stringify({ targetUserId: req.params.id })]
    );
    return rows[0];
  });
  res.json(toSafeUser(updated));
}));

export default router;
