import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();
router.use(requireAuth, applyTenant);

function normalizePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0') && d.length >= 9) d = '254' + d.slice(1);
  return d;
}

router.get('/', requirePermission('students', 'view'), asyncHandler(async (req, res) => {
  const rows = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query('SELECT * FROM guardians ORDER BY name');
    return rows;
  });
  res.json(rows);
}));

router.post('/', requirePermission('students', 'create'), asyncHandler(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const phone = normalizePhone(req.body.phone);
  const email = String(req.body.email || '').trim() || null;
  const relation = String(req.body.relation || 'Parent/Guardian').trim();
  if (!name || phone.length < 9) {
    const err = new Error('Guardian name and phone (9+ digits) are required.');
    err.statusCode = 400;
    throw err;
  }
  const schoolId = req.tenant.isSuperAdmin ? (req.body.schoolId || req.tenant.schoolId) : req.tenant.schoolId;
  const row = await withTenantContext(req.tenant, async (client) => {
    const { rows: existing } = await client.query(
      'SELECT * FROM guardians WHERE school_id = $1 AND phone = $2 LIMIT 1',
      [schoolId, phone]
    );
    if (existing[0]) {
      const { rows } = await client.query(
        `UPDATE guardians SET name=$1, email=COALESCE($2, email), relation=$3, updated_at=now()
         WHERE id=$4 RETURNING *`,
        [name, email, relation, existing[0].id]
      );
      return rows[0];
    }
    const { rows } = await client.query(
      `INSERT INTO guardians (school_id, name, phone, email, relation)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [schoolId, name, phone, email, relation]
    );
    return rows[0];
  });
  res.status(201).json(row);
}));

export default router;
