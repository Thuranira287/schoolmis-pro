import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();
router.use(requireAuth, applyTenant);

const canPost = (user) => ['super_admin', 'admin', 'principal', 'deputy_principal'].includes(user?.role);

router.get('/', asyncHandler(async (req, res) => {
  const rows = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM staff_notices ORDER BY created_at DESC LIMIT 200`
    );
    return rows;
  });
  res.json(rows);
}));

router.post('/', asyncHandler(async (req, res) => {
  if (!canPost(req.user)) {
    const err = new Error('Only admin, principal or deputy can post staff notices.');
    err.statusCode = 403;
    throw err;
  }
  const title = String(req.body.title || '').trim();
  const body = String(req.body.body || '').trim();
  const priority = ['normal', 'important', 'urgent'].includes(req.body.priority) ? req.body.priority : 'normal';
  if (!title || !body) {
    const err = new Error('Title and body are required.');
    err.statusCode = 400;
    throw err;
  }
  const schoolId = req.tenant.isSuperAdmin ? (req.body.schoolId || req.tenant.schoolId) : req.tenant.schoolId;
  const authorName = req.user.name || req.user.email || req.user.role;
  const created = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO staff_notices (school_id, title, body, priority, author_id, author_name, author_role)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [schoolId, title, body, priority, req.user.id, authorName, req.user.role]
    );
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [schoolId, req.user.id, 'staff_notice_created', JSON.stringify({ id: rows[0].id, title })]
    );
    return rows[0];
  });
  res.status(201).json(created);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  if (!canPost(req.user)) {
    const err = new Error('You cannot delete staff notices.');
    err.statusCode = 403;
    throw err;
  }
  await withTenantContext(req.tenant, async (client) => {
    const { rowCount } = await client.query('DELETE FROM staff_notices WHERE id = $1', [req.params.id]);
    if (!rowCount) {
      const err = new Error('Notice not found.');
      err.statusCode = 404;
      throw err;
    }
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [req.tenant.schoolId, req.user.id, 'staff_notice_deleted', JSON.stringify({ id: req.params.id })]
    );
  });
  res.status(204).end();
}));

export default router;
