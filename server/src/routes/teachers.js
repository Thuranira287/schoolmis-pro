import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { assertWithinLimit } from '../utils/plan-features.js';

const router = Router();
router.use(requireAuth, applyTenant);

router.post('/', requirePermission('teachers', 'create'), asyncHandler(async (req, res) => {
  const { firstName, lastName, email, phone, subjects, classesTaught } = req.body;
  const schoolId = req.tenant.isSuperAdmin ? req.body.schoolId : req.tenant.schoolId;

  const created = await withTenantContext(req.tenant, async (client) => {
    const { rows: schoolRows } = await client.query('SELECT plan,status,trial_ends_at FROM schools WHERE admin_key=$1', [schoolId]);
    if (!schoolRows.length) { const err = new Error('School not found.'); err.statusCode = 404; throw err; }
    const school = schoolRows[0];
    const plan = school.plan === 'trial' && school.trial_ends_at && new Date(school.trial_ends_at) > new Date() ? 'trial' : school.plan;
    const { rows: countRows } = await client.query('SELECT COUNT(*)::int AS count FROM teachers');
    assertWithinLimit(plan, 'maxTeachers', countRows[0].count);
    const { rows } = await client.query(
      `INSERT INTO teachers (school_id, first_name, last_name, email, phone, subjects, classes_taught)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [schoolId, firstName, lastName, email, phone || null, subjects || [], classesTaught || []]
    );
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [schoolId, req.user.id, 'teacher_created', JSON.stringify({ teacherId: rows[0].id, email })]);
    return rows[0];
  });

  res.status(201).json(created);
}));

router.get('/', requirePermission('teachers', 'view'), asyncHandler(async (req, res) => {
  const rows = await withTenantContext(req.tenant, (client) =>
    client.query('SELECT * FROM teachers ORDER BY last_name').then(r => r.rows));
  res.json(rows);
}));

router.get('/:id', requirePermission('teachers', 'view'), asyncHandler(async (req, res) => {
  const teacher = await withTenantContext(req.tenant, (client) =>
    client.query('SELECT * FROM teachers WHERE id = $1', [req.params.id]).then(r => r.rows[0]));
  if (!teacher) return res.status(404).json({ error: 'Teacher not found.' });
  res.json(teacher);
}));

router.patch('/:id', requirePermission('teachers', 'edit'), asyncHandler(async (req, res) => {
  const { firstName, lastName, email, phone, subjects, classesTaught } = req.body;
  const updated = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query(
      `UPDATE teachers SET
         first_name = COALESCE($1, first_name), last_name = COALESCE($2, last_name),
         email = COALESCE($3, email), phone = COALESCE($4, phone),
         subjects = COALESCE($5, subjects), classes_taught = COALESCE($6, classes_taught),
         updated_at = now()
       WHERE id = $7 RETURNING *`,
      [firstName, lastName, email, phone, subjects, classesTaught, req.params.id]
    );
    if (!rows.length) { const err = new Error('Teacher not found.'); err.statusCode = 404; throw err; }
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [rows[0].school_id, req.user.id, 'teacher_updated', JSON.stringify({ teacherId: req.params.id })]);
    return rows[0];
  });
  res.json(updated);
}));

router.delete('/:id', requirePermission('teachers', 'delete'), asyncHandler(async (req, res) => {
  await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query('DELETE FROM teachers WHERE id = $1 RETURNING school_id, email', [req.params.id]);
    if (!rows.length) { const err = new Error('Teacher not found.'); err.statusCode = 404; throw err; }
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [rows[0].school_id, req.user.id, 'teacher_deleted', JSON.stringify({ teacherId: req.params.id })]);
  });
  res.json({ success: true });
}));

export default router;
