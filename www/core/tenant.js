export function isSuperAdmin(user) {
  return user?.role === 'super_admin';
}

export function scopeToSchool(record, user) {
  if (!user?.schoolId && !isSuperAdmin(user)) {
    throw new Error('No school context for this user.');
  }
  return isSuperAdmin(user) && record.schoolId
    ? record                                  
    : { ...record, schoolId: user.schoolId };
}

export function assertSameSchool(record, user) {
  if (isSuperAdmin(user)) return true;
  if (!record || record.schoolId !== user?.schoolId) {
    throw new Error('That record belongs to a different school.');
  }
  return true;
}

export function filterToSchool(records, user) {
  if (isSuperAdmin(user)) return records;
  return records.filter(r => r.schoolId === user?.schoolId);
}
