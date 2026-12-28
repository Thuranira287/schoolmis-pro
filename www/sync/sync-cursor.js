const LAST_PULL_KEY_PREFIX = 'mis_pg_last_pull_';

export function lastPullKey(storeName, schoolId) {
  if (!schoolId) throw new Error('A school ID is required for a PostgreSQL sync cursor.');
  return `${LAST_PULL_KEY_PREFIX}${encodeURIComponent(schoolId)}_${storeName}`;
}
