import { getCookie } from '../security/cookies.js';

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

// SCHOOL BACKUP / RESTORE
// Backups intentionally exclude user credentials, tenant registry records,
// subscription entitlements and global audit rows. Only the signed-in school's
// operational records and its own configuration are portable.
const BACKUP_FORMAT = 'school-mis-pro-backup';
const BACKUP_VERSION = 1;
const BACKUP_MAX_BYTES = 25 * 1024 * 1024;
const BACKUP_STORES = TENANT_SCOPED_STORES.filter(name => name !== 'users');
const SCHOOL_CONFIG_KEY = schoolId => `school:${schoolId}:config`;

function resolveBackupSchoolId(requestedSchoolId = null) {
  let user = null;
  try {
    const raw = getCookie('mis_session');
    if (raw) user = JSON.parse(raw);
  } catch {
    throw new Error('Your session is invalid. Sign in again before backing up or restoring data.');
  }

  if (!user?.id || !user?.role) {
    throw new Error('Sign in before backing up or restoring school data.');
  }
  if (!['admin', 'super_admin'].includes(user.role)) {
    throw new Error('Only a school admin or platform super admin can back up or restore school data.');
  }

  if (user.role === 'super_admin') {
    if (!requestedSchoolId || typeof requestedSchoolId !== 'string') {
      throw new Error('A specific school must be selected before a super admin can back up or restore data.');
    }
    return requestedSchoolId;
  }

  if (!user.schoolId) {
    throw new Error('This account has no school context and cannot back up or restore school data.');
  }
  if (requestedSchoolId && requestedSchoolId !== user.schoolId) {
    throw new Error('You can only back up or restore data for your own school.');
  }
  return user.schoolId;
}

function validateBackupRecord(storeName, record, schoolId) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error(`Backup contains an invalid record in ${storeName}.`);
  }
  if (record.schoolId !== schoolId) {
    throw new Error(`Backup contains a record outside the selected school in ${storeName}.`);
  }
  const keyPath = STORES[storeName].keyPath;
  const key = record[keyPath];
  if (typeof key !== 'string' || !key.trim()) {
    throw new Error(`Backup contains a record without a valid ${keyPath} in ${storeName}.`);
  }
  return key;
}

export async function exportAllData(requestedSchoolId = null) {
  const schoolId = resolveBackupSchoolId(requestedSchoolId);
  const storeNames = [...BACKUP_STORES, 'settings'];
  const stores = await dbTransaction(storeNames, 'readonly', (tx, done, fail) => {
    const dump = {};
    let remaining = storeNames.length;
    const complete = () => {
      remaining -= 1;
      if (remaining === 0) done(dump);
    };

    for (const storeName of BACKUP_STORES) {
      const request = tx.objectStore(storeName).index('schoolId').getAll(schoolId);
      request.onsuccess = () => {
        dump[storeName] = request.result || [];
        complete();
      };
      request.onerror = () => fail(request.error || new Error(`Unable to export ${storeName}.`));
    }

    const settingsRequest = tx.objectStore('settings').get(SCHOOL_CONFIG_KEY(schoolId));
    settingsRequest.onsuccess = () => {
      dump.settings = settingsRequest.result ? [settingsRequest.result] : [];
      complete();
    };
    settingsRequest.onerror = () => fail(settingsRequest.error || new Error('Unable to export school settings.'));
  });

  return JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    schoolId,
    exportedAt: new Date().toISOString(),
    stores
  });
}

export async function importAllData(json, requestedSchoolId = null) {
  const schoolId = resolveBackupSchoolId(requestedSchoolId);
  if (typeof json === 'string' && new TextEncoder().encode(json).byteLength > BACKUP_MAX_BYTES) {
    throw new Error('Backup exceeds the 25 MB restore limit.');
  }

  let parsed;
  try {
    parsed = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    throw new Error('Backup file is not valid JSON.');
  }

  if (
    !parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
    parsed.format !== BACKUP_FORMAT || parsed.version !== BACKUP_VERSION ||
    parsed.schoolId !== schoolId ||
    !parsed.stores || typeof parsed.stores !== 'object' || Array.isArray(parsed.stores)
  ) {
    throw new Error('Backup format, version, or school identity is invalid. No data was restored.');
  }

  const incoming = parsed.stores;
  const storeNames = Object.keys(incoming);
  if (!storeNames.length || storeNames.some(name => !BACKUP_STORES.includes(name) && name !== 'settings')) {
    throw new Error('Backup contains an unsupported data store. No data was restored.');
  }

  const normalized = {};
  let total = 0;
  for (const storeName of storeNames) {
    const records = incoming[storeName];
    if (!Array.isArray(records)) {
      throw new Error(`Backup data for ${storeName} must be an array.`);
    }
    if (storeName === 'settings') {
      if (records.length > 1 || records.some(row =>
        !row || typeof row !== 'object' || row.key !== SCHOOL_CONFIG_KEY(schoolId)
      )) {
        throw new Error('Backup contains settings outside the selected school.');
      }
      normalized.settings = records;
    } else {
      const keys = new Set();
      for (const record of records) {
        const key = validateBackupRecord(storeName, record, schoolId);
        if (keys.has(key)) throw new Error(`Backup contains duplicate record IDs in ${storeName}.`);
        keys.add(key);
      }
      normalized[storeName] = records;
    }
    total += records.length;
  }

  // A learner must exist in exactly one of the active or archived stores.
  // Backups bypass normal enrolment forms, so re-check this invariant here.
  const activeLearners = normalized.students || [];
  const archivedLearners = normalized.archived_students || [];
  const activeIds = new Set(activeLearners.map(row => row.id));
  const admissions = new Map();
  for (const learner of [...activeLearners, ...archivedLearners]) {
    const admission = String(learner.admNo || '').trim().replace(/\s+/g, '').toUpperCase();
    if (!admission) throw new Error('Backup contains a learner without an admission number.');
    if (admissions.has(admission) && admissions.get(admission) !== learner.id) {
      throw new Error('Backup contains duplicate admission numbers across active and archived learners.');
    }
    admissions.set(admission, learner.id);
  }
  if (archivedLearners.some(row => activeIds.has(row.id))) {
    throw new Error('Backup contains the same learner as both active and archived.');
  }

  const targetStoreSet = new Set(storeNames);
  if (storeNames.includes('students')) targetStoreSet.add('archived_students');
  if (storeNames.includes('archived_students')) targetStoreSet.add('students');
  if (storeNames.includes('students') || storeNames.includes('archived_students')) targetStoreSet.add('users');
  const targetStores = [...targetStoreSet];
  return dbTransaction(targetStores, 'readwrite', (tx, done, fail) => {
    let remaining = total;
    if (remaining === 0) {
      done({ imported: 0, schoolId });
      return;
    }

    const complete = () => {
      remaining -= 1;
      if (remaining === 0) done({ imported: total, schoolId });
    };

    for (const storeName of storeNames) {
      const store = tx.objectStore(storeName);
      for (const record of normalized[storeName]) {
        const keyPath = STORES[storeName].keyPath;
        const key = record[keyPath];

        if (storeName === 'students' || storeName === 'archived_students') {
          const counterpartName = storeName === 'students' ? 'archived_students' : 'students';
          const counterpart = tx.objectStore(counterpartName);
          const existingRequest = store.get(key);
          const counterpartRequest = counterpart.get(key);
          const counterpartRowsRequest = counterpart.index('schoolId').getAll(schoolId);
          const targetRowsRequest = store.index('schoolId').getAll(schoolId);
          let pending = 4;
          let existing;
          let opposite;
          let oppositeRows;
          let targetRows;
          const finalize = () => {
            pending -= 1;
            if (pending !== 0) return;

            if (existing && existing.schoolId !== schoolId) {
              fail(new Error(`Restore would overwrite another school's record in ${storeName}. No data was restored.`));
              return;
            }
            if (opposite && opposite.schoolId !== schoolId) {
              fail(new Error(`Restore would overwrite another school's learner in ${counterpartName}. No data was restored.`));
              return;
            }

            const admission = String(record.admNo || '').trim().replace(/\s+/g, '').toUpperCase();
            const duplicateInTarget = (targetRows || []).find(row =>
              row.id !== key &&
              String(row.admNo || '').trim().replace(/\s+/g, '').toUpperCase() === admission
            );
            const duplicateInCounterpart = (oppositeRows || []).find(row =>
              row.id !== key &&
              String(row.admNo || '').trim().replace(/\s+/g, '').toUpperCase() === admission
            );
            if (duplicateInTarget || duplicateInCounterpart) {
              fail(new Error('Restore would duplicate an admission number across active and archived learners. No data was restored.'));
              return;
            }

            store.put(record);
            counterpart.delete(key);

            // Keep the linked portal account consistent with the learner's
            // restored archive state without reactivating accounts that were
            // independently disabled by an administrator.
            const usersRequest = tx.objectStore('users').index('schoolId').getAll(schoolId);
            usersRequest.onsuccess = () => {
              for (const portalUser of usersRequest.result || []) {
                if (String(portalUser.studentId || '') !== String(key)) continue;
                if (storeName === 'archived_students') {
                  portalUser.archivedPortalWasActive = portalUser.active !== false;
                  portalUser.active = false;
                  portalUser.archivedStudent = true;
                  tx.objectStore('users').put(portalUser);
                } else if (portalUser.archivedStudent === true) {
                  portalUser.active = portalUser.archivedPortalWasActive === true;
                  portalUser.archivedStudent = false;
                  delete portalUser.archivedPortalWasActive;
                  tx.objectStore('users').put(portalUser);
                }
              }
              complete();
            };
            usersRequest.onerror = () => fail(usersRequest.error || new Error('Unable to reconcile the learner portal account during restore.'));
          };
          existingRequest.onsuccess = () => { existing = existingRequest.result; finalize(); };
          counterpartRequest.onsuccess = () => { opposite = counterpartRequest.result; finalize(); };
          counterpartRowsRequest.onsuccess = () => { oppositeRows = counterpartRowsRequest.result || []; finalize(); };
          targetRowsRequest.onsuccess = () => { targetRows = targetRowsRequest.result || []; finalize(); };
          existingRequest.onerror = () => fail(existingRequest.error || new Error(`Unable to validate existing ${storeName} data.`));
          counterpartRequest.onerror = () => fail(counterpartRequest.error || new Error(`Unable to validate existing ${counterpartName} data.`));
          counterpartRowsRequest.onerror = () => fail(counterpartRowsRequest.error || new Error(`Unable to validate ${counterpartName} admission numbers.`));
          targetRowsRequest.onerror = () => fail(targetRowsRequest.error || new Error(`Unable to validate ${storeName} admission numbers.`));
          continue;
        }

        const request = store.get(key);
        request.onsuccess = () => {
          const existing = request.result;
          if (existing && storeName !== 'settings' && existing.schoolId !== schoolId) {
            fail(new Error(`Restore would overwrite another school's record in ${storeName}. No data was restored.`));
            return;
          }
          if (existing && storeName === 'settings' && existing.key !== SCHOOL_CONFIG_KEY(schoolId)) {
            fail(new Error('Restore would overwrite settings outside the selected school. No data was restored.'));
            return;
          }
          store.put(record);
          complete();
        };
        request.onerror = () => fail(request.error || new Error(`Unable to validate existing ${storeName} data.`));
      }
    }
  });
}

if (typeof window !== 'undefined') {
  window.exportDataForElectron = exportAllData;
}
