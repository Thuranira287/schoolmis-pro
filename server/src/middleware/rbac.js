import { hasPermission } from '../../../www/core/permissions-matrix.js';
import { withTenantContext } from '../db.js';

export function requirePermission(resource, action) {
  return async (req, res, next) => {
    if (hasPermission(req.user, resource, action)) return next();

    // Audit
    try {
      await withTenantContext(req.tenant, (client) =>
        client.query(
          'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1, $2, $3, $4)',
          [req.tenant.schoolId, req.user.id, 'permission_denied', JSON.stringify({ resource, action, role: req.user.role })]
        )
      );
    } catch {
      /*****/
    }

    res.status(403).json({ error: `Role "${req.user.role}" is not permitted to ${action} ${resource}.` });
  };
}
