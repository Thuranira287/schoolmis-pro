import { collection, doc, getDocs, writeBatch, firestoreDB, currentSchoolId } from './firebase.js';
import { dbGet, dbPut, dbGetAll } from '../core/db.js';
import { shouldAcceptRemote } from './conflict-resolution.js';

export async function pushToCloud(storeName, records) {
  if (!navigator.onLine || !currentSchoolId) return { synced: 0 };
  const batch = writeBatch(firestoreDB);
  let count = 0;
  for (const record of records) {
    const ref = doc(collection(firestoreDB, `schools/${currentSchoolId}/${storeName}`), String(record.id));
    batch.set(ref, { ...record, _syncedAt: new Date().toISOString() });
    count++;
    if (count % 499 === 0) { await batch.commit(); }  // Firestore 500-op limit
  }
  await batch.commit();
  return { synced: count };
}

export async function pullFromCloud(storeName) {
  if (!navigator.onLine || !currentSchoolId) return [];
  const snap = await getDocs(collection(firestoreDB, `schools/${currentSchoolId}/${storeName}`));
  const remoteRecords = snap.docs.map(d => d.data());

  for (const remote of remoteRecords) {
    const local = await dbGet(storeName, remote.id);
    if (shouldAcceptRemote(local, remote)) {
      await dbPut(storeName, remote);
    }
  }
  return remoteRecords;
}

export async function fullSync() {
  if (!navigator.onLine) return { status: 'offline' };
  const SYNC_STORES = ['students', 'archived_students', 'teachers', 'marks', 'attendance', 'teacher_attendance', 'payments'];
  let totalPushed = 0;
  for (const store of SYNC_STORES) {
    const local = await dbGetAll(store);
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
