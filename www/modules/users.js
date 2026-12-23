import { dbGetAll, dbGetAllForSchool } from '../core/db.js';
import { requirePermission } from '../core/rbac.js';

function toSafeUser({ passwordHash, passwordSalt, ...safe }) {
  return safe;
}

export async function listUsersForSchool(user, schoolId = null) {
  await requirePermission(user, 'users', 'view');
  const rows = user.role === 'super_admin'
    ? (schoolId ? await dbGetAllForSchool('users', schoolId) : await dbGetAll('users'))
    : await dbGetAllForSchool('users', user.schoolId);
  return rows.map(toSafeUser);
}
