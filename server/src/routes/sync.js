import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { encryptForSchool, decryptForSchool } from '../utils/encryption.js';

const router = Router();
router.use(requireAuth, applyTenant);

const MAX_SYNC_BATCH = 500;
const MAX_PULL_PAGE_SIZE = 200;
const MAX_REASONABLE_PAYMENT = 10_000_000;
const PAYMENT_METHODS = new Set(['mpesa', 'cash', 'bank']);

function syncError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function compareSyncTuple(leftTime, leftDevice, rightTime, rightDevice) {
  const timeOrder = String(leftTime || '').localeCompare(String(rightTime || ''));
  return timeOrder || String(leftDevice || '').localeCompare(String(rightDevice || ''));
}

function parseSyncTimestamp(value, fallback = null) {
  const date = value == null || value === '' ? (fallback ? new Date(fallback) : null) : new Date(value);
  if (!date || !Number.isFinite(date.getTime()) || date.getTime() > Date.now() + 5 * 60 * 1000) {
    throw syncError('Invalid or future sync timestamp.');
  }
  return date.toISOString();
}

const STORE_CONFIG = {
  students: { resource: 'students', conflictTarget: 'id', columns: { admNo: 'adm_no', knecNumber: 'knec_number', firstName: 'first_name', lastName: 'last_name', gender: 'gender', grade: 'grade', level: 'level', class: 'class', pathway: 'pathway', electives: 'electives', guardianContact: 'guardian_contact', guardianId: 'guardian_id', guardianName: 'guardian_name', guardianPhone: 'guardian_phone', guardianRelation: 'guardian_relation', guardianEmail: 'guardian_email' } },
  teachers: { resource: 'teachers', conflictTarget: 'id', columns: { firstName: 'first_name', lastName: 'last_name', email: 'email', phone: 'phone', subjects: 'subjects', classesTaught: 'classes_taught' } },
  guardians: { resource: 'students', conflictTarget: 'id', columns: { name: 'name', phone: 'phone', email: 'email', relation: 'relation' } },
  revision_materials: { resource: 'settings', conflictTarget: 'id', columns: { title: 'title', type: 'type', subject: 'subject', grade: 'grade', description: 'description', externalUrl: 'external_url', fileName: 'file_name', fileData: 'file_data', mimeType: 'mime_type', uploadedBy: 'uploaded_by', uploadedByName: 'uploaded_by_name', createdAt: 'created_at' } },
  quizzes: { resource: 'settings', conflictTarget: 'id', columns: { title: 'title', subject: 'subject', grade: 'grade', instructions: 'instructions', questions: 'questions', published: 'published', createdBy: 'created_by', createdByName: 'created_by_name', createdAt: 'created_at' } },
  quiz_attempts: { resource: 'settings', conflictTarget: 'id', columns: { quizId: 'quiz_id', quizTitle: 'quiz_title', studentId: 'student_id', userId: 'user_id', studentName: 'student_name', answers: 'answers', results: 'results', score: 'score', total: 'total', percent: 'percent', submittedAt: 'submitted_at' } },
  staff_notices: { resource: 'settings', conflictTarget: 'id', columns: { title: 'title', body: 'body', priority: 'priority', authorId: 'author_id', authorName: 'author_name', authorRole: 'author_role', createdAt: 'created_at' } },
  archived_students: { resource: 'students', conflictTarget: 'id', columns: { admNo: 'adm_no', knecNumber: 'knec_number', firstName: 'first_name', lastName: 'last_name', gender: 'gender', grade: 'grade', level: 'level', class: 'class', pathway: 'pathway', electives: 'electives', guardianContact: 'guardian_contact', guardianId: 'guardian_id', guardianName: 'guardian_name', guardianPhone: 'guardian_phone', guardianRelation: 'guardian_relation', guardianEmail: 'guardian_email', archiveReason: 'archive_reason', archiveNote: 'archive_note', archivedBy: 'archived_by', archivedAt: 'archived_at' } },
  marks: { resource: 'marks', conflictTarget: 'id', columns: { studentId: 'student_id', subject: 'subject', score: 'score', grade: 'grade', term: 'term', remarks: 'remarks' } },
  attendance: { resource: 'attendance', conflictTarget: 'id', columns: { studentId: 'student_id', date: 'date', status: 'status', note: 'note' } },
  teacher_attendance: { resource: 'attendance', conflictTarget: 'id', columns: { teacherId: 'teacher_id', date: 'date', timeIn: 'time_in', timeOut: 'time_out', hoursWorked: 'hours_worked', clockInLatitude: 'clock_in_latitude', clockInLongitude: 'clock_in_longitude', clockOutLatitude: 'clock_out_latitude', clockOutLongitude: 'clock_out_longitude', staffName: 'staff_name' } }
};

function getConfig(store) {
  if (store === 'payments') return { resource: 'payments' };
  const config = STORE_CONFIG[store];
  if (!config) {
    const err = new Error(`Unknown sync store "${store}".`);
    err.statusCode = 400;
    throw err;
  }
  return config;
}

// PUSH: records that changed locally
router.post('/push/:store', asyncHandler(async (req, res, next) => {
  const { store } = req.params;
  const config = getConfig(store);
  return requirePermission(config.resource, 'create')(req, res, async () => {
    if (req.tenant.isSuperAdmin || !req.tenant.schoolId) {
      throw syncError('Cloud sync is available only to an authenticated school account.', 403);
    }
    const records = req.body?.records;
    if (!Array.isArray(records)) throw syncError('Sync records must be an array.');
    if (records.length > MAX_SYNC_BATCH) throw syncError(`A sync batch cannot exceed ${MAX_SYNC_BATCH} records.`);
    const schoolId = req.tenant.schoolId;

    const synced = await withTenantContext(req.tenant, async (client) => {
      // A per-school transaction lock keeps allocated sync revisions in commit order.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 88442211))', [schoolId]);
      if (['students', 'teachers'].includes(store)) {
        const { rows: schoolRows } = await client.query('SELECT plan,status,trial_ends_at FROM schools WHERE admin_key=$1', [schoolId]);
        if (!schoolRows.length) { const err = new Error('School not found.'); err.statusCode = 404; throw err; }
        const school = schoolRows[0];
        const plan = school.plan === 'trial' && school.trial_ends_at && new Date(school.trial_ends_at) > new Date() ? 'trial' : school.plan;
        const countTable = store === 'students' ? 'students' : 'teachers';
        const limitKey = store === 'students' ? 'maxStudents' : 'maxTeachers';
        const { rows: countRows } = await client.query(store === 'students'
          ? `SELECT COUNT(*)::int AS count FROM students s WHERE NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = s.id AND a.school_id = s.school_id)`
          : `SELECT COUNT(*)::int AS count FROM ${countTable}`);
        const ids = [...new Set(records.map(r => r.id).filter(Boolean))];
        const { rows: existingRows } = ids.length ? await client.query(`SELECT COUNT(*)::int AS count FROM ${countTable} WHERE id = ANY($1::uuid[])`, [ids]) : { rows: [{ count: 0 }] };
        const newCount = Math.max(0, ids.length - existingRows[0].count);
        const { assertWithinLimit } = await import('../utils/plan-features.js');
        assertWithinLimit(plan, limitKey, countRows[0].count + newCount - 1);
      }
      let count = 0;
      for (const record of records) {
        if (store === 'archived_students') {
          const admNo = String(record.admNo || '').trim();
          if (!admNo) {
            const err = new Error('Archived learner admission number is required.');
            err.statusCode = 400;
            throw err;
          }
        }
        if (store === 'students' || store === 'archived_students') {
          const admNo = String(record.admNo || '').trim().replace(/\s+/g, '').toUpperCase();
          if (!admNo) {
            const err = new Error('Admission number is required.');
            err.statusCode = 400;
            throw err;
          }
          const otherStore = store === 'students' ? 'archived_students' : 'students';
          const { rows: reservedRows } = await client.query(
            `SELECT id FROM ${otherStore}
              WHERE school_id = $1
                AND upper(regexp_replace(btrim(adm_no), '\\s+', '', 'g')) = $2
                AND id <> $3
              LIMIT 1`,
            [schoolId, admNo, record.id]
          );
          if (reservedRows.length) {
            const err = new Error(
              'This admission number is already reserved by an active or archived learner in this school.'
            );
            err.statusCode = 409;
            throw err;
          }
        }
        if (store === 'payments') {
          if (!record?.id || !record.studentId) throw syncError('Payment ID and student ID are required.');
          const amount = Number(record.amount);
          if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_REASONABLE_PAYMENT) {
            throw syncError('Payment amount must be greater than zero and within the allowed limit.');
          }
          if (!PAYMENT_METHODS.has(record.method)) throw syncError('Invalid payment method.');
          if (typeof record.term !== 'string' || !record.term.trim() || record.term.trim().length > 100) {
            throw syncError('A valid payment term is required.');
          }
          if (record.reference != null && (typeof record.reference !== 'string' || record.reference.length > 200)) {
            throw syncError('Payment reference must be text and no longer than 200 characters.');
          }
          const paidAt = parseSyncTimestamp(record.paidAt);
          const incomingAt = parseSyncTimestamp(record.updatedAt || record._updatedAt || paidAt);
          const deviceId = String(record._syncDeviceId || 'legacy-client');
          if (!/^[A-Za-z0-9_-]{8,80}$/.test(deviceId)) throw syncError('Invalid sync device identifier.');
          const { rows: studentRows } = await client.query(
            'SELECT id FROM students WHERE id = $1 AND school_id = $2 LIMIT 1',
            [record.studentId, schoolId]
          );
          if (!studentRows.length) throw syncError('Payment student does not belong to the authenticated school.', 403);

          const result = await client.query(
            `INSERT INTO payments (id, school_id, student_id, amount_enc, reference_enc, method, term, paid_at, recorded_by, synced_at, sync_version, sync_device_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,nextval('public.sync_version_seq'),$11)
             ON CONFLICT (id) DO UPDATE SET
               amount_enc = EXCLUDED.amount_enc, reference_enc = EXCLUDED.reference_enc,
               method = EXCLUDED.method, term = EXCLUDED.term, paid_at = EXCLUDED.paid_at,
               synced_at = EXCLUDED.synced_at, sync_version = nextval('public.sync_version_seq'),
               sync_device_id = EXCLUDED.sync_device_id
             WHERE payments.school_id = EXCLUDED.school_id
               AND (payments.synced_at IS NULL OR
                    (payments.synced_at, COALESCE(payments.sync_device_id, '')) <
                    (EXCLUDED.synced_at, EXCLUDED.sync_device_id))`,
            [record.id, schoolId, record.studentId, encryptForSchool(schoolId, amount),
              record.reference?.trim() ? encryptForSchool(schoolId, record.reference.trim()) : null,
              record.method, record.term.trim(), paidAt, req.user.id, incomingAt, deviceId]
          );
          count += result.rowCount;
          continue;
        } else {
          const config = STORE_CONFIG[store];
          const clientKeys = Object.keys(config.columns);
          const dbCols = ['id', 'school_id', ...clientKeys.map(k => config.columns[k]), 'synced_at'];
          if (!record?.id) throw syncError('A record ID is required.');
          const incomingTime = parseSyncTimestamp(record.updatedAt || record._updatedAt || record._syncedAt || Date.now());
          const deviceId = String(record._syncDeviceId || 'legacy-client');
          if (!/^[A-Za-z0-9_-]{8,80}$/.test(deviceId)) throw syncError('Invalid sync device identifier.');

          // Active/archive are one logical learner state. A stale device must
          // not resurrect an archived learner or re-archive a restored one.
          // Restore is explicit: the client stamps restoredAt when the admin
          // performs the restore action. Compare transitions against the
          // opposite store's server timestamp before changing either state.
          if (store === 'students') {
            const { rows: archivedRows } = await client.query(
              'SELECT synced_at, sync_device_id FROM archived_students WHERE id = $1 AND school_id = $2 LIMIT 1',
              [record.id, schoolId]
            );
            if (archivedRows.length) {
              const restoreAt = record.restoredAt
                ? parseSyncTimestamp(record.restoredAt)
                : null;
              const archivedStamp = archivedRows[0].synced_at
                ? new Date(archivedRows[0].synced_at).toISOString()
                : null;
              if (
                !restoreAt ||
                (archivedStamp && (
                  compareSyncTuple(restoreAt, deviceId, archivedStamp, archivedRows[0].sync_device_id) <= 0 ||
                  compareSyncTuple(incomingTime, deviceId, archivedStamp, archivedRows[0].sync_device_id) <= 0
                ))
              ) {
                continue;
              }
            }
          } else if (store === 'archived_students') {
            const { rows: activeRows } = await client.query(
              'SELECT synced_at, sync_device_id FROM students WHERE id = $1 AND school_id = $2 LIMIT 1',
              [record.id, schoolId]
            );
            const activeStamp = activeRows[0]?.synced_at
              ? new Date(activeRows[0].synced_at).toISOString()
              : null;
            if (activeStamp && compareSyncTuple(incomingTime, deviceId, activeStamp, activeRows[0].sync_device_id) <= 0) continue;
          }

          const values = [record.id, schoolId, ...clientKeys.map(k => { if (k !== 'knecNumber') return record[k] ?? null; const value = record[k] ? String(record[k]).trim().toUpperCase() : null; if (value && (value.length > 30 || !/^[A-Z0-9][A-Z0-9/-]*$/.test(value))) { const err = new Error('Invalid KNEC assessment number.'); err.statusCode = 400; throw err; } return value; }), incomingTime, deviceId];
          const placeholders = values.map((_, i) => '
          const insertColumns = [...dbCols, 'sync_version', 'sync_device_id'];
          const insertValues = [...placeholders.slice(0, -1), "nextval('public.sync_version_seq')", placeholders.at(-1)];
          const updateSet = dbCols.slice(1, -1).map(col => `${col} = EXCLUDED.${col}`).join(', ');
          const result = await client.query(
            `INSERT INTO ${store} (${insertColumns.join(', ')}) VALUES (${insertValues.join(', ')})
             ON CONFLICT (id) DO UPDATE SET ${updateSet}, synced_at = EXCLUDED.synced_at,
               sync_version = nextval('public.sync_version_seq'), sync_device_id = EXCLUDED.sync_device_id
             WHERE ${store}.school_id = EXCLUDED.school_id AND
               (${store}.synced_at IS NULL OR
                (${store}.synced_at, COALESCE(${store}.sync_device_id, '')) <
                (EXCLUDED.synced_at, EXCLUDED.sync_device_id))`,
            values
          );
          count += result.rowCount;

          // Active and archived learner rows represent one logical learner.
          // The server transaction must move the row between the two tables,
          // never leave both copies active in parallel.
          if (result.rowCount > 0 && store === 'students') {
            // Restore the active listing but retain the canonical students row
            // because marks, attendance and payments reference it by foreign key.
            await client.query(
              'DELETE FROM archived_students WHERE id = $1 AND school_id = $2',
              [record.id, schoolId]
            );
            await client.query(
              "UPDATE users SET active = true WHERE student_id = $1 AND school_id = $2 AND role = 'student'",
              [record.id, schoolId]
            );
          } else if (result.rowCount > 0 && store === 'archived_students') {
            // Keep the students parent row for historical FK integrity. The
            // archive table controls active visibility; disable the portal login.
            await client.query(
              "UPDATE users SET active = false WHERE student_id = $1 AND school_id = $2 AND role = 'student'",
              [record.id, schoolId]
            );
          }
        }
      }
      if (count) {
        await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
          [schoolId, req.user.id, 'sync_push', JSON.stringify({ store, count })]);
      }
      return count;
    });

    res.json({ synced });
  });
}));

// PULL: bounded keyset pagination ordered by server-issued sync_version.
router.get('/pull/:store', asyncHandler(async (req, res, next) => {
  const { store } = req.params;
  const config = getConfig(store);
  return requirePermission(config.resource, 'view')(req, res, async () => {
    if (req.tenant.isSuperAdmin || !req.tenant.schoolId) {
      throw syncError('Cloud sync is available only to an authenticated school account.', 403);
    }
    const { since, cursor } = req.query;
    const pageSize = req.query.limit == null ? 200 : Number(req.query.limit);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PULL_PAGE_SIZE) {
      throw syncError(`Pull page size must be between 1 and ${MAX_PULL_PAGE_SIZE}.`);
    }
    if (cursor != null && (!/^\\d+$/.test(String(cursor)) || BigInt(cursor) < 0n)) {
      throw syncError('Invalid sync revision cursor.');
    }
    if (cursor == null && since && !Number.isFinite(new Date(since).getTime())) {
      throw syncError('Invalid legacy sync timestamp cursor.');
    }

    const page = await withTenantContext(req.tenant, async (client) => {
      const activeStudentFilter = store === 'students'
        ? ' AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = students.id AND a.school_id = students.school_id)'
        : '';
      let query;
      let values;
      if (cursor != null) {
        query = `SELECT * FROM ${store} WHERE sync_version > $1${activeStudentFilter} ORDER BY sync_version ASC LIMIT $2`;
        values = [String(cursor), pageSize];
      } else if (since) {
        query = `SELECT * FROM ${store} WHERE (synced_at IS NULL OR synced_at >= $1)${activeStudentFilter} ORDER BY sync_version ASC LIMIT $2`;
        values = [since, pageSize];
      } else {
        query = `SELECT * FROM ${store} WHERE TRUE${activeStudentFilter} ORDER BY sync_version ASC LIMIT $1`;
        values = [pageSize];
      }
      const { rows } = await client.query(query, values);
      return rows;
    });

    const records = store === 'payments'
      ? page.map(r => ({ ...r, amount: Number(decryptForSchool(r.school_id, r.amount_enc)), reference: r.reference_enc ? decryptForSchool(r.school_id, r.reference_enc) : '' }))
      : page;
    const nextCursor = page.length ? String(page[page.length - 1].sync_version) : null;
    res.json({ records, nextCursor, hasMore: page.length === pageSize, pageSize });
  });
}));
export default router;
 + (i + 1));
          const insertColumns = [...dbCols, 'sync_version', 'sync_device_id'];
          const insertValues = [...placeholders.slice(0, -1), "nextval('public.sync_version_seq')", placeholders.at(-1)];
          const updateSet = dbCols.slice(1, -1).map(col => `${col} = EXCLUDED.${col}`).join(', ');
          const result = await client.query(
            `INSERT INTO ${store} (${insertColumns.join(', ')}) VALUES (${insertValues.join(', ')})
             ON CONFLICT (id) DO UPDATE SET ${updateSet}, synced_at = EXCLUDED.synced_at,
               sync_version = nextval('public.sync_version_seq'), sync_device_id = EXCLUDED.sync_device_id
             WHERE ${store}.school_id = EXCLUDED.school_id AND
               (${store}.synced_at IS NULL OR
                (${store}.synced_at, COALESCE(${store}.sync_device_id, '')) <
                (EXCLUDED.synced_at, EXCLUDED.sync_device_id))`,
            values
          );
          count += result.rowCount;

          // Active and archived learner rows represent one logical learner.
          // The server transaction must move the row between the two tables,
          // never leave both copies active in parallel.
          if (result.rowCount > 0 && store === 'students') {
            // Restore the active listing but retain the canonical students row
            // because marks, attendance and payments reference it by foreign key.
            await client.query(
              'DELETE FROM archived_students WHERE id = $1 AND school_id = $2',
              [record.id, schoolId]
            );
            await client.query(
              "UPDATE users SET active = true WHERE student_id = $1 AND school_id = $2 AND role = 'student'",
              [record.id, schoolId]
            );
          } else if (result.rowCount > 0 && store === 'archived_students') {
            // Keep the students parent row for historical FK integrity. The
            // archive table controls active visibility; disable the portal login.
            await client.query(
              "UPDATE users SET active = false WHERE student_id = $1 AND school_id = $2 AND role = 'student'",
              [record.id, schoolId]
            );
          }
        }
      }
      if (count) {
        await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
          [schoolId, req.user.id, 'sync_push', JSON.stringify({ store, count })]);
      }
      return count;
    });

    res.json({ synced });
  });
}));

// PULL: bounded keyset pagination ordered by server-issued sync_version.
router.get('/pull/:store', asyncHandler(async (req, res, next) => {
  const { store } = req.params;
  const config = getConfig(store);
  return requirePermission(config.resource, 'view')(req, res, async () => {
    if (req.tenant.isSuperAdmin || !req.tenant.schoolId) {
      throw syncError('Cloud sync is available only to an authenticated school account.', 403);
    }
    const { since, cursor } = req.query;
    const pageSize = req.query.limit == null ? 200 : Number(req.query.limit);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PULL_PAGE_SIZE) {
      throw syncError(`Pull page size must be between 1 and ${MAX_PULL_PAGE_SIZE}.`);
    }
    if (cursor != null && (!/^\\d+$/.test(String(cursor)) || BigInt(cursor) < 0n)) {
      throw syncError('Invalid sync revision cursor.');
    }
    if (cursor == null && since && !Number.isFinite(new Date(since).getTime())) {
      throw syncError('Invalid legacy sync timestamp cursor.');
    }

    const page = await withTenantContext(req.tenant, async (client) => {
      const activeStudentFilter = store === 'students'
        ? ' AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = students.id AND a.school_id = students.school_id)'
        : '';
      let query;
      let values;
      if (cursor != null) {
        query = `SELECT * FROM ${store} WHERE sync_version > $1${activeStudentFilter} ORDER BY sync_version ASC LIMIT $2`;
        values = [String(cursor), pageSize];
      } else if (since) {
        query = `SELECT * FROM ${store} WHERE (synced_at IS NULL OR synced_at >= $1)${activeStudentFilter} ORDER BY sync_version ASC LIMIT $2`;
        values = [since, pageSize];
      } else {
        query = `SELECT * FROM ${store} WHERE TRUE${activeStudentFilter} ORDER BY sync_version ASC LIMIT $1`;
        values = [pageSize];
      }
      const { rows } = await client.query(query, values);
      return rows;
    });

    const records = store === 'payments'
      ? page.map(r => ({ ...r, amount: Number(decryptForSchool(r.school_id, r.amount_enc)), reference: r.reference_enc ? decryptForSchool(r.school_id, r.reference_enc) : '' }))
      : page;
    const nextCursor = page.length ? String(page[page.length - 1].sync_version) : (cursor == null ? null : String(cursor));
    res.json({ records, nextCursor, hasMore: page.length === pageSize, pageSize });
  });
}));
export default router;
