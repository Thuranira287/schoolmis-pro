const DB_NAME = 'school_mis_pro';
const DB_VERSION = 12; 

export const STORES = {
  students: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId_admNo', keyPath: ['schoolId', 'admNo'], unique: false },
      { name: 'knecNumber', keyPath: 'knecNumber', unique: false },
      { name: 'class', keyPath: 'class', unique: false },
      { name: 'lastName', keyPath: 'lastName', unique: false },
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  teachers: {
    keyPath: 'id',
    indexes: [
      { name: 'email', keyPath: 'email', unique: true },
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  marks: {
    keyPath: 'id',
    indexes: [
      { name: 'studentId', keyPath: 'studentId', unique: false },
      { name: 'subject', keyPath: 'subject', unique: false },
      { name: 'studentId_subject', keyPath: ['studentId', 'subject'], unique: false },
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  attendance: {
    keyPath: 'id',
    indexes: [
      { name: 'studentId', keyPath: 'studentId', unique: false },
      { name: 'date', keyPath: 'date', unique: false },
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  // Teacher clock in/out
  teacher_attendance: {
    keyPath: 'id',
    indexes: [
      { name: 'teacherId', keyPath: 'teacherId', unique: false },
      { name: 'date', keyPath: 'date', unique: false },
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  payments: {
    keyPath: 'id',
    indexes: [
      { name: 'studentId', keyPath: 'studentId', unique: false },
      { name: 'term', keyPath: 'term', unique: false },
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  users: {
    keyPath: 'id',
    indexes: [
      { name: 'email', keyPath: 'email', unique: true },
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  audit_logs: {
    keyPath: 'id',
    indexes: [
      { name: 'userId', keyPath: 'userId', unique: false },
      { name: 'timestamp', keyPath: 'timestamp', unique: false }
    ]
  },
  settings: {
    keyPath: 'key',
    indexes: []
  },
  // Tenant registry
  schools: {
    keyPath: 'id',
    indexes: [
      { name: 'adminKey', keyPath: 'adminKey', unique: true }
    ]
  },
  // Signed (or local-trial) subscription entitlement — single row id "current".
  subscription_licence: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  // SBA (school-based assessment) results
  sba_assessments: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false },
      { name: 'schoolId_code', keyPath: ['schoolId', 'code'], unique: true }
    ]
  },
  sba_results: {
    keyPath: 'id',
    indexes: [
      { name: 'assessmentId', keyPath: 'assessmentId', unique: false },
      { name: 'studentId', keyPath: 'studentId', unique: false },
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  sba_result_revisions: {
    keyPath: 'id',
    indexes: [
      { name: 'resultId', keyPath: 'resultId', unique: false },
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  sba_import_batches: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false },
      { name: 'assessmentId', keyPath: 'assessmentId', unique: false }
    ]
  },
  sba_mapping_profiles: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false }
    ]
  },
  sba_follow_ups: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false },
      { name: 'studentId', keyPath: 'studentId', unique: false }
    ]
  },
  // School staff notice board (not personal notes; not system subscription alerts).
  staff_notices: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false },
      { name: 'createdAt', keyPath: 'createdAt', unique: false }
    ]
  },
  // Parent/guardian directory — one guardian, many learners (student holds guardianId).
  guardians: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false },
      { name: 'schoolId_phone', keyPath: ['schoolId', 'phone'], unique: false },
      { name: 'phone', keyPath: 'phone', unique: false }
    ]
  },
  // Graduated / transferred learners (not promotions). Blocks student portal login.
  archived_students: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false },
      { name: 'admNo', keyPath: 'admNo', unique: false },
      { name: 'archivedAt', keyPath: 'archivedAt', unique: false }
    ]
  },
  // Past papers, assignments, revision notes (metadata + optional file/link)
  revision_materials: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false },
      { name: 'grade', keyPath: 'grade', unique: false },
      { name: 'subject', keyPath: 'subject', unique: false },
      { name: 'type', keyPath: 'type', unique: false },
      { name: 'createdAt', keyPath: 'createdAt', unique: false }
    ]
  },
  // Teacher-authored quizzes (MCQ)
  quizzes: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false },
      { name: 'grade', keyPath: 'grade', unique: false },
      { name: 'subject', keyPath: 'subject', unique: false },
      { name: 'createdAt', keyPath: 'createdAt', unique: false }
    ]
  },
  quiz_attempts: {
    keyPath: 'id',
    indexes: [
      { name: 'schoolId', keyPath: 'schoolId', unique: false },
      { name: 'quizId', keyPath: 'quizId', unique: false },
      { name: 'studentId', keyPath: 'studentId', unique: false },
      { name: 'submittedAt', keyPath: 'submittedAt', unique: false }
    ]
  }
};

export const TENANT_SCOPED_STORES = ['students', 'teachers', 'marks', 'attendance', 'teacher_attendance', 'payments', 'users', 'sba_assessments', 'sba_results', 'sba_result_revisions', 'sba_import_batches', 'sba_mapping_profiles', 'sba_follow_ups', 'staff_notices', 'guardians', 'archived_students', 'revision_materials', 'quizzes', 'quiz_attempts'];

let dbInstance = null;

//  OPEN / UPGRADE 
function openDB() {
  if (dbInstance) return Promise.resolve(dbInstance);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      const tx = event.target.transaction;
      for (const [storeName, config] of Object.entries(STORES)) {
        let store;
        if (!db.objectStoreNames.contains(storeName)) {
          store = db.createObjectStore(storeName, { keyPath: config.keyPath });
        } else {
          store = tx.objectStore(storeName);
        }

        if (storeName === 'students' && store.indexNames.contains('admNo')) {
          store.deleteIndex('admNo');
        }
        config.indexes.forEach(idx => {
          if (!store.indexNames.contains(idx.name)) {
            store.createIndex(idx.name, idx.keyPath, { unique: idx.unique });
          }
        });
      }
    };

    request.onsuccess = (event) => {
      dbInstance = event.target.result;
      resolve(dbInstance);
    };

    request.onerror = (event) => reject(event.target.error);
  });
}

function assertStore(storeName) {
  if (!STORES[storeName]) {
    throw new Error(`Unknown store "${storeName}". Known stores: ${Object.keys(STORES).join(', ')}`);
  }
}

export function generateId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function dbTransaction(storeNames, mode, work) {
  const names = [storeNames].flat();
  names.forEach(assertStore);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    let value;
    let failure = null;
    const done = (result) => { value = result; };
    const fail = (error) => {
      if (!failure) failure = error;
      try { tx.abort(); } catch { /* transaction already finished */ }
    };
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(failure || tx.error || new Error('Transaction failed.'));
    tx.onabort = () => reject(failure || tx.error || new Error('Transaction was aborted.'));
    try {
      work(tx, done, fail);
    } catch (err) {
      fail(err);
    }
  });
}

//  CRUD  
// Get a single record by primary key
export async function dbGet(storeName, id) {
  assertStore(storeName);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

// Get every record in a store
export async function dbGetAll(storeName) {
  assertStore(storeName);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

// Insert or update a single record
export async function dbPut(storeName, record) {
  assertStore(storeName);
  const db = await openDB();
  const keyPath = STORES[storeName].keyPath;
  const toSave = { ...record };
  if (!toSave[keyPath]) {
    toSave[keyPath] = keyPath === 'id' ? generateId() : toSave[keyPath];
    toSave.createdAt = toSave.createdAt || new Date().toISOString();
  }
  toSave.updatedAt = new Date().toISOString();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).put(toSave);
    req.onsuccess = () => resolve(toSave);
    req.onerror = () => reject(req.error);
  });
}

// Insert/update many records in one transaction
export async function dbBulkPut(storeName, records) {
  assertStore(storeName);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    records.forEach(r => store.put(r));
    tx.oncomplete = () => resolve(records.length);
    tx.onerror = () => reject(tx.error);
  });
}

// Delete a record by primary key
export async function dbDelete(storeName, id) {
  assertStore(storeName);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).delete(id);
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

// Look up records by a secondary index
export async function dbQueryByIndex(storeName, indexName, value) {
  assertStore(storeName);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const index = tx.objectStore(storeName).index(indexName);
    const req = index.getAll(value);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

// Get every record belonging to one school (multi-tenant isolation).
export async function dbGetAllForSchool(storeName, schoolId) {
  return dbQueryByIndex(storeName, 'schoolId', schoolId);
}

// Count records in a store
export async function dbCount(storeName) {
  assertStore(storeName);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Wipe a store (used by settings reset, tests)
export async function dbClear(storeName) {
  assertStore(storeName);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).clear();
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

//  BACKUP / RESTORE 
export async function exportAllData() {
  const dump = {};
  for (const storeName of Object.keys(STORES)) {
    dump[storeName] = await dbGetAll(storeName);
  }
  return JSON.stringify({ exportedAt: new Date().toISOString(), stores: dump });
}

export async function importAllData(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : json;
  const stores = parsed.stores || parsed;
  for (const [storeName, records] of Object.entries(stores)) {
    if (STORES[storeName] && Array.isArray(records) && records.length) {
      await dbBulkPut(storeName, records);
    }
  }
  return true;
}

if (typeof window !== 'undefined') {
  window.exportDataForElectron = exportAllData;
}
