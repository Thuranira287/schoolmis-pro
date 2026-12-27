import { collection, doc, getDocs, writeBatch, firestoreDB, currentSchoolId } from './firebase.js';
import { dbGet, dbBulkPut, dbGetAllForSchool } from '../core/db.js';
import { assertRecordsBelongToSchool, assertRemoteRecordBelongsToSchool } from './school-scope.js';
import { shouldAcceptRemote } from './conflict-resolution.js';

export async function pushToCloud(storeName, records) {
  if (!navigator.onLine || !currentSchoolId) return { synced: 0 };
  assertRecordsBelongToSchool(records, currentSchoolId, storeName);
  let count = 0;
  for (let offset = 0; offset < records.length; offset += 450) {
    const batch = writeBatch(firestoreDB);
    const chunk = records.slice(offset, offset + 450);
    for (const record of chunk) {
      if (!record.id) throw new Error(`A ${storeName} record without an ID was blocked from cloud sync.`);
      const ref = doc(collection(firestoreDB, `schools/${currentSchoolId}/${storeName}`), String(record.id));
      batch.set(ref, { ...record, _syncedAt: new Date().toISOString() });
    }
    await batch.commit();
    count += chunk.length;
  }
  return { synced: count };
}

export async function pullFromCloud(storeName) {
  if (!navigator.onLine || !currentSchoolId) return [];
  const snap = await getDocs(collection(firestoreDB, `schools/${currentSchoolId}/${storeName}`));
  const remoteRecords = snap.docs.map(d => {
    const data = d.data();
    if (data.id != null && String(data.id) !== String(d.id)) {
      throw new Error(`The cloud returned a mismatched ${storeName} document ID.`);
    }
    return { ...data, id: d.id };
  });
  assertRecordsBelongToSchool(remoteRecords, currentSchoolId, storeName);

  const accepted = [];
  for (const remote of remoteRecords) {
    assertRemoteRecordBelongsToSchool(remote, currentSchoolId, storeName);
    const local = await dbGet(storeName, remote.id);
    if (shouldAcceptRemote(local, remote)) accepted.push(remote);
  }
  if (accepted.length) await dbBulkPut(storeName, accepted);
  return remoteRecords;
}

export async function fullSync() {
  if (!navigator.onLine) return { status: 'offline' };
  if (!currentSchoolId) return { status: 'not_configured' };
  const SYNC_STORES = ['guardians', 'students', 'archived_students', 'teachers', 'marks', 'attendance', 'teacher_attendance', 'payments'];
  let totalPushed = 0;
  for (const store of SYNC_STORES) {
    const local = await dbGetAllForSchool(store, currentSchoolId);
    assertRecordsBelongToSchool(local, currentSchoolId, store);
    const { synced } = await pushToCloud(store, local);
    await pullFromCloud(store);
    totalPushed += synced;
  }
  return { status: 'synced', pushed: totalPushed };
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    fullSync().then(result => {
      if (result.status === 'synced' && window.showToast) {
        window.showToast(`Synced ${result.pushed} records to cloud`, 'success');
      }
    });
  });
}
