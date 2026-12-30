import '../tests/setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dbPut, dbGet } from '../www/core/db.js';
import { persistPulledRecords, runSyncPhases } from '../www/sync/postgres-sync.js';

test('full sync completes every push before starting any pull', async () => {
  const events = [];
  const pushed = await runSyncPhases(
    ['students', 'archived_students'],
    { students: [{ id: 'active' }], archived_students: [{ id: 'archived' }] },
    async (store, records) => {
      events.push(`push:${store}:${records.length}`);
      return { synced: records.length };
    },
    async store => {
      events.push(`pull:${store}`);
    }
  );

  assert.equal(pushed, 2);
  assert.deepEqual(events, [
    'push:students:1',
    'push:archived_students:1',
    'pull:students',
    'pull:archived_students'
  ]);
});

test('pulling an archived learner removes the active local copy atomically', async () => {
  await dbPut('students', {
    id: 'sync-archive-learner',
    schoolId: 'SCH-SYNC-ARCHIVE',
    admNo: 'SYNC-001'
  });

  await persistPulledRecords('archived_students', [{
    id: 'sync-archive-learner',
    schoolId: 'SCH-SYNC-ARCHIVE',
    admNo: 'SYNC-001',
    archivedAt: '2026-12-27T10:00:00.000Z'
  }]);

  assert.equal(await dbGet('students', 'sync-archive-learner'), null);
  assert.equal((await dbGet('archived_students', 'sync-archive-learner')).admNo, 'SYNC-001');
});

test('pulling an active learner removes the archived local copy atomically', async () => {
  await dbPut('archived_students', {
    id: 'sync-restore-learner',
    schoolId: 'SCH-SYNC-ARCHIVE',
    admNo: 'SYNC-002',
    archivedAt: '2026-12-27T10:00:00.000Z'
  });

  await persistPulledRecords('students', [{
    id: 'sync-restore-learner',
    schoolId: 'SCH-SYNC-ARCHIVE',
    admNo: 'SYNC-002'
  }]);

  assert.equal(await dbGet('archived_students', 'sync-restore-learner'), null);
  assert.equal((await dbGet('students', 'sync-restore-learner')).admNo, 'SYNC-002');
});
