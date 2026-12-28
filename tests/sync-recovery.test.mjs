import '../tests/setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runSyncPhases, runSerializedSync } from '../www/sync/postgres-sync.js';
import { shouldAcceptPostgresRemote } from '../www/sync/postgres-records.js';

test('sync completes every outbound store before beginning any inbound pull', async () => {
  const events = [];
  const pushed = await runSyncPhases(
    ['students', 'marks', 'attendance'],
    { students: [{ id: 's1' }], marks: [{ id: 'm1' }], attendance: [] },
    async (store, rows) => { events.push(`push:${store}:${rows.length}`); return { synced: rows.length }; },
    async store => { events.push(`pull:${store}`); }
  );
  assert.equal(pushed, 2);
  assert.deepEqual(events, [
    'push:students:1', 'push:marks:1', 'push:attendance:0',
    'pull:students', 'pull:marks', 'pull:attendance'
  ]);
});


test('a detected edit conflict halts all pulls and leaves the inbound phase untouched', async () => {
  const events = [];
  const result = await runSyncPhases(
    ['students', 'marks', 'attendance'],
    { students: [{ id: 's1' }], marks: [{ id: 'm1' }], attendance: [] },
    async store => {
      events.push(`push:${store}`);
      return store === 'marks'
        ? { synced: 0, conflicts: [{ id: 'conflict-1', store: 'marks' }] }
        : { synced: 1, conflicts: [] };
    },
    async store => { events.push(`pull:${store}`); }
  );
  assert.deepEqual(result, {
    totalPushed: 2,
    conflicts: [{ id: 'conflict-1', store: 'marks' }]
  });
  assert.deepEqual(events, ['push:students', 'push:marks', 'push:attendance']);
});

test('a failed outbound store stops the cycle before pulls so local records remain retryable', async () => {
  const events = [];
  await assert.rejects(() => runSyncPhases(
    ['students', 'marks'],
    { students: [{ id: 's1' }], marks: [{ id: 'm1' }] },
    async store => {
      events.push(`push:${store}`);
      if (store === 'marks') throw new Error('temporary network failure');
      return { synced: 1 };
    },
    async store => { events.push(`pull:${store}`); }
  ), /temporary network failure/);
  assert.deepEqual(events, ['push:students', 'push:marks']);
});

test('a retry replays the same durable local snapshot before pulling', async () => {
  const snapshot = { students: [{ id: 's1', updatedAt: '2026-12-27T10:00:00.000Z' }] };
  const attempts = [];
  await runSyncPhases(
    ['students'], snapshot,
    async (store, records) => { attempts.push(records.map(row => row.id)); return { synced: 1 }; },
    async () => {}
  );
  assert.deepEqual(attempts, [['s1']]);
  assert.equal(snapshot.students[0].id, 's1');
});

test('conflict resolution accepts only a newer server version over a local edit', () => {
  const local = { updatedAt: '2026-12-27T10:00:02.000Z', _syncedAt: '2026-12-27T10:00:00.000Z' };
  assert.equal(shouldAcceptPostgresRemote(local, { _syncedAt: '2026-12-27T10:00:01.000Z' }), false);
  assert.equal(shouldAcceptPostgresRemote(local, { _syncedAt: '2026-12-27T10:00:02.000Z' }), false);
  assert.equal(shouldAcceptPostgresRemote(local, { _syncedAt: '2026-12-27T10:00:03.000Z' }), true);
  assert.equal(shouldAcceptPostgresRemote(local, {}), false);
});


test('manual and reconnect triggers share one in-flight synchronization attempt', async () => {
  let release;
  let calls = 0;
  const operation = () => {
    calls += 1;
    return new Promise(resolve => { release = resolve; });
  };
  const first = runSerializedSync(operation);
  const second = runSerializedSync(operation);
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(first, second);
  release('synced');
  assert.equal(await first, 'synced');
});

test('a failed serialized sync releases the lock for a later retry', async () => {
  await assert.rejects(
    () => runSerializedSync(async () => { throw new Error('offline'); }),
    /offline/
  );
  const retried = await runSerializedSync(async () => 'recovered');
  assert.equal(retried, 'recovered');
});

test('a partial outbound failure is safe to retry across three independently edited devices', async () => {
  const cloud = new Map();
  const deviceSnapshots = [
    { id: 'device-a', rows: [{ id: 'learner-a', updatedAt: '2026-12-27T08:00:00.000Z', value: 'A1' }] },
    { id: 'device-b', rows: [{ id: 'learner-b', updatedAt: '2026-12-27T08:05:00.000Z', value: 'B1' }] },
    { id: 'device-c', rows: [{ id: 'learner-c', updatedAt: '2026-12-27T08:10:00.000Z', value: 'C1' }] }
  ];
  let failOnce = true;
  const attempts = [];

  const push = async (_store, rows) => {
    for (const row of rows) {
      attempts.push(row.id);
      if (row.id === 'learner-b' && failOnce) {
        failOnce = false;
        throw new Error('simulated connection drop');
      }
      const previous = cloud.get(row.id);
      if (!previous || row.updatedAt > previous.updatedAt) cloud.set(row.id, structuredClone(row));
    }
    return { synced: rows.length };
  };

  const run = async () => {
    for (const device of deviceSnapshots) {
      await runSyncPhases(
        ['students'],
        { students: device.rows },
        push,
        async () => {}
      );
    }
  };

  // Device A commits; B fails; C has not yet started. Re-running the
  // durable snapshots must safely replay A and then complete B and C.
  await assert.rejects(run(), /simulated connection drop/);
  assert.equal(cloud.has('learner-a'), true);
  assert.equal(cloud.has('learner-b'), false);
  assert.equal(cloud.has('learner-c'), false);

  await run();
  assert.deepEqual([...cloud.keys()].sort(), ['learner-a', 'learner-b', 'learner-c']);
  assert.equal(cloud.get('learner-a').value, 'A1');
  assert.ok(attempts.filter(id => id === 'learner-a').length >= 2);
});

test('a failed inbound store does not advance its checkpoint and retry replays all pulls', async () => {
  const cursors = new Map([['students', '2026-09-01T00:00:00.000Z']]);
  const events = [];
  let failAttendanceOnce = true;

  const pull = async store => {
    events.push(`pull:${store}`);
    if (store === 'attendance' && failAttendanceOnce) {
      failAttendanceOnce = false;
      throw new Error('simulated pull timeout');
    }
    // A cursor is committed only after that store's complete response is
    // received and applied successfully.
    cursors.set(store, '2026-12-27T12:00:00.000Z');
  };
  const push = async () => ({ synced: 0 });

  await assert.rejects(
    runSyncPhases(['students', 'marks', 'attendance'], {}, push, pull),
    /simulated pull timeout/
  );
  assert.equal(cursors.get('students'), '2026-12-27T12:00:00.000Z');
  assert.equal(cursors.get('marks'), '2026-12-27T12:00:00.000Z');
  assert.equal(cursors.has('attendance'), false);

  events.length = 0;
  await runSyncPhases(['students', 'marks', 'attendance'], {}, push, pull);
  assert.deepEqual(events, ['pull:students', 'pull:marks', 'pull:attendance']);
  assert.equal(cursors.get('attendance'), '2026-12-27T12:00:00.000Z');
});

test('a long-offline device converges after other devices create and update records', async () => {
  const oldLocal = [
    { id: 'learner-1', updatedAt: '2026-09-01T09:00:00.000Z', value: 'old local copy' },
    { id: 'learner-2', updatedAt: '2026-09-01T09:00:00.000Z', value: 'unchanged local copy' }
  ];
  const cloud = [
    { id: 'learner-1', _syncedAt: '2026-12-20T10:00:00.000Z', value: 'updated on device B' },
    { id: 'learner-2', _syncedAt: '2026-12-21T10:00:00.000Z', value: 'updated on device C' },
    { id: 'learner-3', _syncedAt: '2026-12-22T10:00:00.000Z', value: 'created while device A was offline' }
  ];
  const localById = new Map(oldLocal.map(row => [row.id, row]));

  for (const remote of cloud) {
    const local = localById.get(remote.id);
    if (shouldAcceptPostgresRemote(local, remote)) {
      localById.set(remote.id, { ...remote, updatedAt: remote._syncedAt });
    }
  }

  assert.equal(localById.get('learner-1').value, 'updated on device B');
  assert.equal(localById.get('learner-2').value, 'updated on device C');
  assert.equal(localById.get('learner-3').value, 'created while device A was offline');
  assert.equal(localById.size, 3);
});

test('an offline device accepts a newer archive transition and does not resurrect its stale active copy', () => {
  const staleActive = {
    id: 'learner-archive-1',
    updatedAt: '2026-09-01T09:00:00.000Z',
    value: 'active'
  };
  const remoteArchive = {
    id: 'learner-archive-1',
    _syncedAt: '2026-12-20T10:00:00.000Z',
    archivedAt: '2026-12-20T09:55:00.000Z',
    value: 'archived'
  };

  assert.equal(shouldAcceptPostgresRemote(staleActive, remoteArchive), true);
  const active = new Map([[staleActive.id, staleActive]]);
  const archived = new Map();
  if (shouldAcceptPostgresRemote(active.get(remoteArchive.id), remoteArchive)) {
    active.delete(remoteArchive.id);
    archived.set(remoteArchive.id, remoteArchive);
  }

  assert.equal(active.has(remoteArchive.id), false);
  assert.equal(archived.get(remoteArchive.id).value, 'archived');
});

test('a newer offline edit is preserved even when the cloud revision is numerically higher', () => {
  const local = {
    updatedAt: '2026-12-27T12:00:05.000Z',
    _syncedAt: '2026-12-27T12:00:00.000Z',
    _syncVersion: '40',
    value: 'offline edit'
  };
  const remote = {
    _syncedAt: '2026-12-27T12:00:03.000Z',
    _syncVersion: '75',
    _syncDeviceId: 'device_remote_1',
    value: 'other device edit'
  };
  assert.equal(shouldAcceptPostgresRemote(local, remote, 'device_offline_1'), false);
});

test('a newer remote logical edit wins over an older offline edit', () => {
  const local = {
    updatedAt: '2026-12-27T12:00:02.000Z',
    _syncedAt: '2026-12-27T12:00:00.000Z',
    _syncVersion: '40',
    value: 'older offline edit'
  };
  const remote = {
    _syncedAt: '2026-12-27T12:00:03.000Z',
    _syncVersion: '75',
    _syncDeviceId: 'device_remote_1',
    value: 'newer remote edit'
  };
  assert.equal(shouldAcceptPostgresRemote(local, remote, 'device_offline_1'), true);
});

test('equal logical timestamps use the stable device ID as a deterministic tie-breaker', () => {
  const local = {
    updatedAt: '2026-12-27T12:00:03.000Z',
    _syncedAt: '2026-12-27T12:00:00.000Z',
    _syncVersion: '40'
  };
  const remote = {
    _syncedAt: '2026-12-27T12:00:03.000Z',
    _syncVersion: '75',
    _syncDeviceId: 'device_m',
    value: 'remote'
  };
  assert.equal(shouldAcceptPostgresRemote(local, remote, 'device_z'), false);
  assert.equal(shouldAcceptPostgresRemote(local, remote, 'device_a'), true);
});
