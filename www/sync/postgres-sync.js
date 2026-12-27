import { dbGet, dbBulkPut, dbGetAllForSchool, dbTransaction } from '../core/db.js';
import { getCurrentUser } from '../core/auth.js';
import { decryptForSchool, encryptForSchool } from '../security/tenant-encryption.js';
import { apiFetch, isConfigured } from './postgres-client.js';
import { normalizeRemoteRecord, shouldAcceptPostgresRemote, assertPostgresCompatibleIds } from './postgres-records.js';
import { lastPullKey } from './sync-cursor.js';

export const SYNC_STORES = [
  'guardians', 'students', 'archived_students', 'teachers', 'marks',
  'attendance', 'teacher_attendance', 'payments'
];

const MAX_SYNC_BATCH = 500;
const MAX_PULL_PAGE_SIZE = 200;
const SYNC_DEVICE_KEY = 'mis_pg_sync_device_id';

function getSyncDeviceId() {
  let id = localStorage.getItem(SYNC_DEVICE_KEY);
  if (!id) {
    id = globalThis.crypto?.randomUUID?.()
      || `device_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
    localStorage.setItem(SYNC_DEVICE_KEY, id);
  }
  return id;
}
let activeSyncPromise = null;

// Share one in-flight sync across manual, reconnect and background triggers.
// A failed attempt releases the lock so the next reconnect/manual retry can run.
export function runSerializedSync(operation) {
  if (activeSyncPromise) return activeSyncPromise;
  activeSyncPromise = Promise.resolve()
    .then(operation)
    .finally(() => { activeSyncPromise = null; });
  return activeSyncPromise;
}

function requireSchoolUser(user) {
  if (!user?.id || user.role === 'super_admin' || !user.schoolId) {
    throw new Error('PostgreSQL sync requires an authenticated account linked to one school.');
  }
  return user;
}


async function serializePaymentForPush(record, schoolId, deviceId) {
  if (record.schoolId !== schoolId) {
    throw new Error('A payment from another school was blocked from cloud sync.');
  }
  const amount = record.amountEnc
    ? Number(await decryptForSchool(schoolId, record.amountEnc))
    : Number(record.amount);
  const reference = record.referenceEnc
    ? await decryptForSchool(schoolId, record.referenceEnc)
    : String(record.reference || '');

  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
    throw new Error('A locally stored payment has an invalid amount; sync was stopped.');
  }
  return {
    id: record.id,
    studentId: record.studentId,
    amount,
    reference,
    method: record.method,
    term: record.term,
    paidAt: record.paidAt,
    updatedAt: record.updatedAt || record._syncedAt || record.paidAt,
    _syncVersion: record._syncVersion ?? null,
    _syncDeviceId: deviceId
  };
}

export async function prepareRemoteRecord(storeName, remote, schoolId) {
  const normalized = normalizeRemoteRecord(storeName, remote);
  if (normalized.schoolId !== schoolId) {
    throw new Error('The cloud returned a record outside the authenticated school.');
  }

  if (storeName === 'payments') {
    const amount = Number(remote.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
      throw new Error('The cloud returned a payment with an invalid amount.');
    }
    normalized.amountEnc = await encryptForSchool(schoolId, String(amount));
    normalized.referenceEnc = await encryptForSchool(schoolId, String(remote.reference || ''));
    delete normalized.amount;
    delete normalized.reference;
  }
  return normalized;
}

async function verifyCloudIdentity(localUser) {
  const cloudUser = await apiFetch('/users/me');
  const cloudSchoolId = cloudUser.school_id ?? cloudUser.schoolId ?? null;
  if (
    String(cloudUser.email || '').toLowerCase() !== String(localUser.email || '').toLowerCase() ||
    cloudUser.role !== localUser.role ||
    cloudSchoolId !== localUser.schoolId
  ) {
    throw new Error('The local session and PostgreSQL cloud account do not match. Sign out and reconnect.');
  }
  return cloudUser;
}

export async function pushToCloud(storeName, records, user = getCurrentUser()) {
  requireSchoolUser(user);
  if (!navigator.onLine || !isConfigured()) return { synced: 0 };
  const scoped = records.filter(record => record?.schoolId === user.schoolId);
  if (scoped.length !== records.length) {
    throw new Error(`Unsafe ${storeName} sync was blocked: records without the active school ID were found.`);
  }

  let synced = 0;
  const deviceId = getSyncDeviceId();
  for (let offset = 0; offset < scoped.length; offset += MAX_SYNC_BATCH) {
    const batch = scoped.slice(offset, offset + MAX_SYNC_BATCH);
    const payload = storeName === 'payments'
      ? await Promise.all(batch.map(record => serializePaymentForPush(record, user.schoolId, deviceId)))
      : batch.map(record => ({ ...record, _syncDeviceId: deviceId }));
    const result = await apiFetch(`/sync/push/${storeName}`, {
      method: 'POST',
      body: JSON.stringify({ records: payload })
    });
    synced += Number(result.synced) || 0;
    if (Array.isArray(result.conflicts) && result.conflicts.length) {
      return { synced, conflicts: result.conflicts };
    }
  }
  return { synced, conflicts: [] };
}

export async function persistPulledRecords(storeName, records) {
  if (!records.length) return 0;
  if (storeName !== 'students' && storeName !== 'archived_students') {
    return dbBulkPut(storeName, records);
  }

  const counterpart = storeName === 'students' ? 'archived_students' : 'students';
  return dbTransaction([storeName, counterpart], 'readwrite', (tx, done, fail) => {
    try {
      const primary = tx.objectStore(storeName);
      const opposite = tx.objectStore(counterpart);
      for (const record of records) {
        primary.put(record);
        opposite.delete(record.id);
      }
      done(records.length);
    } catch (error) {
      fail(error);
    }
  });
}

export async function pullFromCloud(storeName, user = getCurrentUser()) {
  requireSchoolUser(user);
  if (!navigator.onLine || !isConfigured()) return [];

  const key = lastPullKey(storeName, user.schoolId);
  const savedCursor = localStorage.getItem(key);
  // A legacy timestamp cursor is not safe to translate into a revision cursor.
  // Rebuild once from the beginning after upgrade, then use revision cursors.
  let cursor = savedCursor != null && /^\d+$/.test(savedCursor) ? savedCursor : null;
  const allRemoteRecords = [];

  while (true) {
    const params = new URLSearchParams({ limit: String(MAX_PULL_PAGE_SIZE) });
    if (cursor != null) params.set('cursor', cursor);
    const response = await apiFetch(`/sync/pull/${storeName}?${params.toString()}`);
    const page = Array.isArray(response)
      ? { records: response, nextCursor: null, hasMore: false }
      : response;
    if (!page || !Array.isArray(page.records) || page.records.length > MAX_PULL_PAGE_SIZE) {
      throw new Error(`The PostgreSQL service returned an invalid ${storeName} sync page.`);
    }

    const accepted = [];
    const metadataOnly = [];
    for (const remote of page.records) {
      const normalized = await prepareRemoteRecord(storeName, remote, user.schoolId);
      assertPostgresCompatibleIds(storeName, [normalized]);
      const local = await dbGet(storeName, normalized.id);
      if (shouldAcceptPostgresRemote(local, normalized, getSyncDeviceId())) {
        accepted.push(normalized);
      } else if (
        local &&
        normalized._syncVersion != null &&
        (local._syncVersion == null || BigInt(normalized._syncVersion) > BigInt(local._syncVersion))
      ) {
        // Keep a local edit when it wins timestamp/device ordering, but still
        // remember the cloud revision it was compared against.
        metadataOnly.push({
          ...local,
          _remoteSyncVersion: normalized._syncVersion,
          _remoteSyncDeviceId: normalized._syncDeviceId,
          _remoteSyncedAt: normalized._syncedAt
        });
      }
    }
    // Apply a page before committing its cursor. A failed write retries this
    // page next time; already-applied rows are safe to replay by revision.
    if (accepted.length) await persistPulledRecords(storeName, accepted);
    if (metadataOnly.length) await persistPulledRecords(storeName, metadataOnly);
    allRemoteRecords.push(...page.records);

    if (page.nextCursor != null) {
      const next = String(page.nextCursor);
      if (!/^\d+$/.test(next) || (cursor != null && BigInt(next) <= BigInt(cursor))) {
        throw new Error(`The PostgreSQL service returned a non-advancing ${storeName} sync cursor.`);
      }
      cursor = next;
      localStorage.setItem(key, cursor);
    } else if (page.records.length && !Array.isArray(response)) {
      throw new Error(`The PostgreSQL service omitted the ${storeName} sync cursor.`);
    }

    if (!page.hasMore) break;
    if (!page.records.length || page.nextCursor == null) {
      throw new Error(`The PostgreSQL service returned an incomplete ${storeName} sync page.`);
    }
  }
  return allRemoteRecords;
}
export async function runSyncPhases(stores, localByStore, push, pull) {
  let totalPushed = 0;
  const conflicts = [];
  for (const store of stores) {
    const result = await push(store, localByStore[store] || []);
    totalPushed += Number(result?.synced) || 0;
    if (Array.isArray(result?.conflicts)) conflicts.push(...result.conflicts);
  }
  // Never pull over an unresolved local edit. The cursor remains unchanged
  // for every store because the inbound phase has not started.
  if (conflicts.length) return { totalPushed, conflicts };
  for (const store of stores) {
    await pull(store);
  }
  return totalPushed;
}

async function performFullSync() {
  if (!navigator.onLine) return { status: 'offline' };
  if (!isConfigured()) return { status: 'not_configured' };

  const user = requireSchoolUser(getCurrentUser());
  await verifyCloudIdentity(user);

  // Preflight every store before the first network write. Older builds used
  // timestamp-based local IDs while PostgreSQL requires UUID primary keys.
  // Never partially sync a school's related records or rewrite legacy IDs
  // automatically; stop safely and preserve the offline dataset instead.
  const localByStore = {};
  for (const store of SYNC_STORES) {
    localByStore[store] = await dbGetAllForSchool(store, user.schoolId);
    assertPostgresCompatibleIds(store, localByStore[store]);
  }

  // Complete the outbound phase before downloading anything. This matters
  // for learner archive/restore transitions: a pull from the opposite table
  // must not erase a local state change before that change reaches the cloud.
  const syncResult = await runSyncPhases(
    SYNC_STORES,
    localByStore,
    (store, records) => pushToCloud(store, records, user),
    store => pullFromCloud(store, user)
  );
  if (syncResult && typeof syncResult === 'object' && syncResult.conflicts?.length) {
    return { status: 'conflicts', pushed: syncResult.totalPushed, conflicts: syncResult.conflicts };
  }
  return { status: 'synced', pushed: Number(syncResult) || 0 };
}


export function fullSync() {
  return runSerializedSync(performFullSync);
}
