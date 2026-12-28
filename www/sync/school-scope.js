export function assertRecordsBelongToSchool(records, schoolId, storeName = 'records') {
  if (!schoolId) throw new Error('Cloud sync requires an authenticated school context.');
  if (!Array.isArray(records)) throw new Error(`Invalid ${storeName} sync payload.`);
  const invalid = records.find(record =>
    !record || !record.id || String(record.schoolId || '') !== String(schoolId)
  );
  if (invalid) {
    throw new Error(`Unsafe ${storeName} sync was blocked: every record must have an ID and belong to the active school.`);
  }
  return records;
}

export function assertRemoteRecordBelongsToSchool(record, schoolId, storeName = 'records') {
  if (!record || !record.id || String(record.schoolId || '') !== String(schoolId)) {
    throw new Error(`The cloud returned a ${storeName} record outside the authenticated school.`);
  }
  return record;
}
