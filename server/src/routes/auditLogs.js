import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();
router.use(requireAuth, applyTenant);

router.get('/', requirePermission('audit_logs', 'view'), asyncHandler(async (req, res) => {
  const rows = await withTenantContext(req.tenant, (client) =>
    client.query('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 200').then(r => r.rows));
  res.json(rows);
}));

export default router;
