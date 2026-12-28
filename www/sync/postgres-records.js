const FIELD_MAPS = {
  students: {
    adm_no: 'admNo', knec_number: 'knecNumber', first_name: 'firstName',
    last_name: 'lastName', guardian_contact: 'guardianContact',
    guardian_id: 'guardianId', guardian_name: 'guardianName',
    guardian_phone: 'guardianPhone', guardian_relation: 'guardianRelation',
    guardian_email: 'guardianEmail'
  },
  archived_students: {
    adm_no: 'admNo', knec_number: 'knecNumber', first_name: 'firstName',
    last_name: 'lastName', guardian_contact: 'guardianContact',
    guardian_id: 'guardianId', guardian_name: 'guardianName',
    guardian_phone: 'guardianPhone', guardian_relation: 'guardianRelation',
    guardian_email: 'guardianEmail', archive_reason: 'archiveReason',
    archive_note: 'archiveNote', archived_by: 'archivedBy',
    archived_at: 'archivedAt'
  },
  teachers: { first_name: 'firstName', last_name: 'lastName', classes_taught: 'classesTaught' },
  marks: { student_id: 'studentId' },
  attendance: { student_id: 'studentId' },
  teacher_attendance: {
    teacher_id: 'teacherId', time_in: 'timeIn', time_out: 'timeOut',
    hours_worked: 'hoursWorked', clock_in_latitude: 'clockInLatitude',
    clock_in_longitude: 'clockInLongitude', clock_out_latitude: 'clockOutLatitude',
    clock_out_longitude: 'clockOutLongitude', staff_name: 'staffName'
  },
  payments: { student_id: 'studentId', paid_at: 'paidAt', recorded_by: 'recordedBy' }
};


export function normalizeRemoteRecord(storeName, remote) {
  const mapped = { ...remote };
  for (const [dbField, localField] of Object.entries(FIELD_MAPS[storeName] || {})) {
    if (Object.prototype.hasOwnProperty.call(remote, dbField)) {
      mapped[localField] = remote[dbField];
      delete mapped[dbField];
    }
  }
  mapped.schoolId = remote.school_id ?? remote.schoolId;
  delete mapped.school_id;
  if (Object.prototype.hasOwnProperty.call(remote, 'created_at')) {
    mapped.createdAt = remote.created_at;
    delete mapped.created_at;
  }
  if (Object.prototype.hasOwnProperty.call(remote, 'updated_at')) {
    mapped._serverUpdatedAt = remote.updated_at;
    // synced_at is the logical edit timestamp used by conflict ordering.
    // Keep DB bookkeeping time separate so a server insert's later updated_at
    // value cannot make an unchanged offline copy look like a new edit.
    mapped.updatedAt = remote.synced_at ?? remote.updated_at;
    delete mapped.updated_at;
  }
  mapped._syncedAt = remote.synced_at ?? remote._syncedAt ?? null;
  mapped._syncVersion = remote.sync_version ?? remote._syncVersion ?? null;
  mapped._syncDeviceId = remote.sync_device_id ?? remote._syncDeviceId ?? null;
  delete mapped.synced_at;
  delete mapped.sync_version;
  delete mapped.sync_device_id;
  if (storeName === 'payments') {
    const amount = Number(mapped.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
      throw new Error('A remote payment amount is outside the allowed range.');
    }
    delete mapped.amount_enc;
    delete mapped.reference_enc;
  }
  return mapped;
}

export function shouldAcceptPostgresRemote(local, remote, localDeviceId = '') {
  if (!local) return true;

  // Preserve a local edit made after the last cloud revision. Compare the
  // edit's logical timestamp and stable device ID against the remote tuple.
  // This prevents a larger server revision alone from silently discarding
  // an offline edit that is logically newer.
  const localStamp = local?.updatedAt || '';
  const lastCloudStamp = local?._syncedAt || '';
  const hasLocalEdit = !!localStamp && (!lastCloudStamp || localStamp > lastCloudStamp);
  if (hasLocalEdit) {
    const remoteStamp = remote?._syncedAt || '';
    if (!remoteStamp) return false;
    const left = [localStamp, String(localDeviceId || local?._syncDeviceId || '')];
    const right = [remoteStamp, String(remote?._syncDeviceId || '')];
    if (left[0] !== right[0]) return left[0] < right[0];
    return left[1] < right[1];
  }

  if (local?._syncVersion != null && remote?._syncVersion != null) {
    try { return BigInt(remote._syncVersion) > BigInt(local._syncVersion); }
    catch { return false; }
  }
  const remoteStamp = remote?._syncedAt || '';
  const priorStamp = [local?._syncedAt, local?.updatedAt].filter(Boolean).sort().at(-1) || '';
  return !!remoteStamp && remoteStamp > priorStamp;
}


const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isPostgresUuid(value) {
  return UUID_PATTERN.test(String(value || ''));
}

export function assertPostgresCompatibleIds(storeName, records) {
  for (const record of records) {
    if (!isPostgresUuid(record?.id)) {
      throw new Error(
        `PostgreSQL sync paused: a ${storeName} record has a legacy non-UUID ID. ` +
        'Your offline record has been preserved. Do not delete or reset local data; legacy ID conversion must be handled separately.'
      );
    }
    const references = {
      marks: ['studentId'],
      attendance: ['studentId'],
      payments: ['studentId'],
      teacher_attendance: ['teacherId'],
      students: ['guardianId']
    }[storeName] || [];
    for (const field of references) {
      if (record[field] != null && record[field] !== '' && !isPostgresUuid(record[field])) {
        throw new Error(
          `PostgreSQL sync paused: ${storeName}.${field} contains a legacy non-UUID reference. ` +
          'Your offline data has been preserved.'
        );
      }
    }
  }
}
