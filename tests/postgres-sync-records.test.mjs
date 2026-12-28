import '../tests/setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRemoteRecord, shouldAcceptPostgresRemote, isPostgresUuid, assertPostgresCompatibleIds } from '../www/sync/postgres-records.js';
import { generateId, dbGet, dbBulkPut } from '../www/core/db.js';
import { persistPulledRecords } from '../www/sync/postgres-sync.js';

test('normalizes student database columns without losing school or sync identity', () => {
  const record = normalizeRemoteRecord('students', {
    id: 'student-1', school_id: 'SCHOOL-A', adm_no: 'A-1',
    first_name: 'Ada', last_name: 'Lovelace', created_at: '2026-12-01T10:00:00.000Z',
    synced_at: '2026-12-02T10:00:00.000Z'
  });
  assert.equal(record.schoolId, 'SCHOOL-A');
  assert.equal(record.admNo, 'A-1');
  assert.equal(record.firstName, 'Ada');
  assert.equal(record.lastName, 'Lovelace');
  assert.equal(record.createdAt, '2026-12-01T10:00:00.000Z');
  assert.equal(record._syncedAt, '2026-12-02T10:00:00.000Z');
  assert.equal('school_id' in record, false);
  assert.equal('synced_at' in record, false);
});

test('normalizes server-issued revision and device ordering metadata', () => {
  const record = normalizeRemoteRecord('students', {
    id: 'student-revision-1',
    school_id: 'SCHOOL-A',
    synced_at: '2026-12-28T10:00:00.000Z',
    sync_version: '9007199254740993',
    sync_device_id: 'device_zzzzzzzz'
  });
  assert.equal(record._syncVersion, '9007199254740993');
  assert.equal(record._syncDeviceId, 'device_zzzzzzzz');
  assert.equal('sync_version' in record, false);
  assert.equal('sync_device_id' in record, false);
});

test('server revision order wins for clean records but does not erase a newer local edit', () => {
  assert.equal(shouldAcceptPostgresRemote(
    { _syncVersion: '41', updatedAt: '2026-12-28T12:00:00.000Z', _syncedAt: '2026-12-28T12:00:00.000Z' },
    { _syncVersion: '42', _syncedAt: '2026-12-28T11:00:00.000Z' }
  ), true);
  assert.equal(shouldAcceptPostgresRemote(
    { _syncVersion: '41', updatedAt: '2026-12-28T12:00:05.000Z', _syncedAt: '2026-12-28T12:00:00.000Z' },
    { _syncVersion: '42', _syncedAt: '2026-12-28T12:00:03.000Z' }
  ), false);
  assert.equal(shouldAcceptPostgresRemote(
    { _syncVersion: '42', updatedAt: '2026-12-28T10:00:00.000Z', _syncedAt: '2026-12-28T10:00:00.000Z' },
    { _syncVersion: '41', _syncedAt: '2026-12-28T12:00:00.000Z' }
  ), false);
  assert.equal(shouldAcceptPostgresRemote(
    { _syncVersion: '42' },
    { _syncVersion: '42' }
  ), false);
});

test('normalizes payment metadata and strips server-only ciphertext', () => {
  const record = normalizeRemoteRecord('payments', {
    id: 'payment-1', school_id: 'SCHOOL-A', student_id: 'student-1',
    paid_at: '2026-12-03T10:00:00.000Z', recorded_by: 'user-1',
    amount: 1200, reference: 'MPESA123', amount_enc: 'server-cipher',
    reference_enc: 'server-ref-cipher', synced_at: '2026-12-03T11:00:00.000Z'
  });
  assert.equal(record.studentId, 'student-1');
  assert.equal(record.paidAt, '2026-12-03T10:00:00.000Z');
  assert.equal(record.recordedBy, 'user-1');
  assert.equal(record.amount, 1200);
  assert.equal(record.reference, 'MPESA123');
  assert.equal('amount_enc' in record, false);
  assert.equal('reference_enc' in record, false);
});

test('accepts a remote record only when its server timestamp is newer than local edits', () => {
  assert.equal(shouldAcceptPostgresRemote(null, { _syncedAt: '2026-12-03T10:00:00Z' }), true);
  assert.equal(shouldAcceptPostgresRemote(
    { updatedAt: '2026-12-03T10:00:00Z' },
    { _syncedAt: '2026-12-03T10:00:00Z' }
  ), false);
  assert.equal(shouldAcceptPostgresRemote(
    { updatedAt: '2026-12-03T10:00:00Z' },
    { _syncedAt: '2026-12-03T10:00:01Z' }
  ), true);
  assert.equal(shouldAcceptPostgresRemote(
    { updatedAt: '2026-12-03T10:00:02Z' },
    { _syncedAt: '2026-12-03T10:00:01Z' }
  ), false);
});

test('keeps all remote fields while converting teacher attendance names', () => {
  const record = normalizeRemoteRecord('teacher_attendance', {
    id: 'ta-1', school_id: 'SCHOOL-A', teacher_id: 'teacher-1',
    time_in: '08:00', staff_name: 'Teacher One', synced_at: '2026-12-03T10:00:00Z'
  });
  assert.equal(record.teacherId, 'teacher-1');
  assert.equal(record.timeIn, '08:00');
  assert.equal(record.staffName, 'Teacher One');
});


test('new local IDs are PostgreSQL-compatible UUIDs', () => {
  assert.equal(isPostgresUuid(generateId()), true);
});

test('preflight blocks legacy IDs without rewriting records', () => {
  const legacy = { id: '1760000000000-ab12cd3', schoolId: 'SCHOOL-A' };
  assert.throws(() => assertPostgresCompatibleIds('students', [legacy]), /legacy non-UUID ID/);
  assert.equal(legacy.id, '1760000000000-ab12cd3');
});

test('preflight blocks non-UUID foreign keys before any sync starts', () => {
  assert.throws(
    () => assertPostgresCompatibleIds('payments', [{
      id: '11111111-1111-4111-8111-111111111111',
      studentId: '1760000000000-ab12cd3'
    }]),
    /legacy non-UUID reference/
  );
});

test('rejects remote payment amounts outside the same sanity ceiling used for local payments', () => {
  assert.throws(() => normalizeRemoteRecord('payments', {
    id: 'payment-1',
    school_id: 'SCHOOL-A',
    amount: 10_000_001,
    reference: 'REF-1'
  }), /outside the allowed range/);
  assert.throws(() => normalizeRemoteRecord('payments', {
    id: 'payment-2',
    school_id: 'SCHOOL-A',
    amount: Number.POSITIVE_INFINITY,
    reference: 'REF-2'
  }), /outside the allowed range/);
});


test('remote bookkeeping timestamps cannot make an unchanged cloud copy look locally edited', () => {
  const remote = normalizeRemoteRecord('marks', {
    id: '2e6bcd5e-79e5-4ef0-85b7-6d1a3d9e1a02',
    school_id: 'SCHOOL-A',
    student_id: '9b1c3a22-5a66-4bb4-8a0b-1f8e7f5d6c11',
    updated_at: '2026-12-28T10:00:05.000Z',
    synced_at: '2026-12-28T10:00:01.000Z',
    sync_version: '40',
    sync_device_id: 'device_remote_1',
    score: 75
  });

  assert.equal(remote.updatedAt, '2026-12-28T10:00:01.000Z');
  assert.equal(remote._syncedAt, '2026-12-28T10:00:01.000Z');
  assert.equal(remote._serverUpdatedAt, '2026-12-28T10:00:05.000Z');
  assert.equal(shouldAcceptPostgresRemote(remote, {
    _syncedAt: '2026-12-28T10:00:03.000Z',
    _syncVersion: '41',
    _syncDeviceId: 'device_remote_2'
  }), true);
});

test('a local edit after the logical sync base remains protected from a later pull', () => {
  const base = normalizeRemoteRecord('marks', {
    id: '2e6bcd5e-79e5-4ef0-85b7-6d1a3d9e1a02',
    school_id: 'SCHOOL-A',
    updated_at: '2026-12-28T10:00:05.000Z',
    synced_at: '2026-12-28T10:00:01.000Z',
    sync_version: '40',
    sync_device_id: 'device_remote_1',
    score: 75
  });
  const localEdit = { ...base, score: 90, updatedAt: '2026-12-28T10:00:04.000Z' };

  assert.equal(shouldAcceptPostgresRemote(localEdit, {
    _syncedAt: '2026-12-28T10:00:03.000Z',
    _syncVersion: '41',
    _syncDeviceId: 'device_remote_2'
  }, 'device_local_1'), false);
});


test('resolved learner, mark, attendance and encrypted payment snapshots persist to IndexedDB and replace archive state', async () => {
  const schoolId = 'SCHOOL-CONVERGENCE-TEST';
  const learnerId = '8f4e2c19-5a71-4c20-9d8b-6f1a2e3c4b50';
  const markId = '8f4e2c19-5a71-4c20-9d8b-6f1a2e3c4b51';
  const attendanceId = '8f4e2c19-5a71-4c20-9d8b-6f1a2e3c4b52';
  const paymentId = '8f4e2c19-5a71-4c20-9d8b-6f1a2e3c4b53';

  await dbBulkPut('archived_students', [{
    id: learnerId, schoolId, admNo: 'CONVERGE-1', firstName: 'Old archived copy'
  }]);

  const canonicalLearner = {
    id: learnerId, schoolId, admNo: 'CONVERGE-1', firstName: 'Canonical learner',
    updatedAt: '2026-12-28T12:00:00.000Z', _syncVersion: '101'
  };
  const canonicalMark = {
    id: markId, schoolId, studentId: learnerId, subject: 'Mathematics',
    score: 91, grade: 'EE', updatedAt: '2026-12-28T12:00:00.000Z', _syncVersion: '102'
  };
  const canonicalAttendance = {
    id: attendanceId, schoolId, studentId: learnerId, date: '2026-12-28',
    status: 'present', updatedAt: '2026-12-28T12:00:00.000Z', _syncVersion: '103'
  };
  const canonicalPayment = {
    id: paymentId, schoolId, studentId: learnerId, amountEnc: 'local-encrypted-1800',
    referenceEnc: 'local-encrypted-reference', method: 'mpesa', term: 'Term 3 2026',
    paidAt: '2026-12-28T12:00:00.000Z', updatedAt: '2026-12-28T12:00:00.000Z',
    _syncVersion: '104'
  };

  await persistPulledRecords('students', [canonicalLearner]);
  await persistPulledRecords('marks', [canonicalMark]);
  await persistPulledRecords('attendance', [canonicalAttendance]);
  await persistPulledRecords('payments', [canonicalPayment]);

  assert.deepEqual(await dbGet('students', learnerId), canonicalLearner);
  assert.equal(await dbGet('archived_students', learnerId), null,
    'a canonical active learner must remove the stale archived IndexedDB copy');
  assert.deepEqual(await dbGet('marks', markId), canonicalMark);
  assert.deepEqual(await dbGet('attendance', attendanceId), canonicalAttendance);
  assert.deepEqual(await dbGet('payments', paymentId), canonicalPayment);
});
