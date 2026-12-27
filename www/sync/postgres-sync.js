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


async function serializePaymentForPush(record, schoolId) {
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
    updatedAt: record.updatedAt || record._syncedAt || record.paidAt
  };
}

async function prepareRemoteRecord(storeName, remote, schoolId) {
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
  for (let offset = 0; offset < scoped.length; offset += MAX_SYNC_BATCH) {
    const batch = scoped.slice(offset, offset + MAX_SYNC_BATCH);
    const payload = storeName === 'payments'
      ? await Promise.all(batch.map(record => serializePaymentForPush(record, user.schoolId)))
      : batch;
    const result = await apiFetch(`/sync/push/${storeName}`, {
      method: 'POST',
      body: JSON.stringify({ records: payload })
    });
    synced += Number(result.synced) || 0;
  }
  return { synced };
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

  const since = localStorage.getItem(lastPullKey(storeName, user.schoolId));
  const remoteRecords = await apiFetch(
    `/sync/pull/${storeName}${since ? `?since=${encodeURIComponent(since)}` : ''}`
  );
  if (!Array.isArray(remoteRecords)) {
    throw new Error(`The PostgreSQL service returned an invalid ${storeName} sync response.`);
  }

  let latestSyncedAt = since;
  const accepted = [];
  for (const remote of remoteRecords) {
    const normalized = await prepareRemoteRecord(storeName, remote, user.schoolId);
    assertPostgresCompatibleIds(storeName, [normalized]);
    const local = await dbGet(storeName, normalized.id);
    if (shouldAcceptPostgresRemote(local, normalized)) accepted.push(normalized);
    const stamp = normalized._syncedAt;
    if (stamp && (!latestSyncedAt || stamp > latestSyncedAt)) latestSyncedAt = stamp;
  }

  // dbBulkPut deliberately preserves server timestamps; dbPut would stamp
  // updatedAt locally and make a downloaded record appear locally modified.
  if (accepted.length) await persistPulledRecords(storeName, accepted);
  if (latestSyncedAt) localStorage.setItem(lastPullKey(storeName, user.schoolId), latestSyncedAt);
  return remoteRecords;
}

export async function runSyncPhases(stores, localByStore, push, pull) {
  let totalPushed = 0;
  for (const store of stores) {
    const result = await push(store, localByStore[store] || []);
    totalPushed += Number(result?.synced) || 0;
  }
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
  const totalPushed = await runSyncPhases(
    SYNC_STORES,
    localByStore,
    (store, records) => pushToCloud(store, records, user),
    store => pullFromCloud(store, user)
  );
  return { status: 'synced', pushed: totalPushed };
}


export function fullSync() {
  return runSerializedSync(performFullSync);
}
