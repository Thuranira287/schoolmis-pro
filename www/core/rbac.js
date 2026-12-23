import { writeAuditLog } from './audit.js';
import { ROLES, hasPermission, menuFor } from './permissions-matrix.js';

export { ROLES, hasPermission, menuFor };

export async function requirePermission(user, resource, action) {
  if (hasPermission(user, resource, action)) return true;
  await writeAuditLog(user?.id ?? 'unknown', 'permission_denied', { resource, action, role: user?.role });
  throw new Error(`Role "${user?.role ?? 'none'}" is not permitted to ${action} ${resource}.`);
}
