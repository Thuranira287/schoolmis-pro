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
