import { Router } from 'express';
import { createHash } from 'node:crypto';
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
  const leftStamp = String(leftTime || '');
  const rightStamp = String(rightTime || '');
  if (leftStamp !== rightStamp) return leftStamp < rightStamp ? -1 : 1;
  const leftId = String(leftDevice || '');
  const rightId = String(rightDevice || '');
  return leftId === rightId ? 0 : (leftId < rightId ? -1 : 1);
}

function parseSyncTimestamp(value, fallback = null) {
  const date = value == null || value === '' ? (fallback ? new Date(fallback) : null) : new Date(value);
  if (!date || !Number.isFinite(date.getTime()) || date.getTime() > Date.now() + 5 * 60 * 1000) {
    throw syncError('Invalid or future sync timestamp.');
  }
  return date.toISOString();
}


async function persistSyncConflict(client, req, { store, record, deviceId, baseVersion, incomingTime, currentRow }) {
  if (baseVersion == null || baseVersion === '') return null;
  if (!/^\d+$/.test(String(baseVersion))) throw syncError('Invalid base sync revision.');
  const base = BigInt(String(baseVersion));
  const current = BigInt(String(currentRow.sync_version));
  if (base === current) return null;
  const currentTime = currentRow.snapshot?.synced_at || null;
  const currentDevice = currentRow.snapshot?.sync_device_id || '';
  // Only quarantine a stale-base edit when its logical tuple would otherwise
  // replace the current cloud value. Older/equal snapshots are safely ignored
  // by the existing deterministic ordering and must not create false conflicts.
  if (compareSyncTuple(incomingTime, deviceId, currentTime, currentDevice) <= 0) return null;

  const schoolId = req.tenant.schoolId;
  const incomingJson = JSON.stringify(record);
  const incomingFingerprint = createHash('sha256').update(incomingJson).digest('hex');
  const incomingSnapshot = encryptForSchool(schoolId, incomingJson);
  const currentSnapshot = encryptForSchool(schoolId, JSON.stringify(currentRow.snapshot));
  const inserted = await client.query(
    `INSERT INTO sync_conflicts
      (school_id, store_name, record_id, base_sync_version, current_sync_version,
       incoming_device_id, incoming_fingerprint, incoming_user_id, incoming_snapshot_enc, current_snapshot_enc)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (school_id, store_name, record_id, incoming_device_id, base_sync_version, incoming_fingerprint)
       WHERE status = 'pending' DO NOTHING
     RETURNING id`,
    [schoolId, store, record.id, String(base), String(current), deviceId, incomingFingerprint, req.user.id,
      incomingSnapshot, currentSnapshot]
  );
  let conflictId = inserted.rows[0]?.id;
  if (!conflictId) {
    const existing = await client.query(
      `SELECT id FROM sync_conflicts
       WHERE school_id=$1 AND store_name=$2 AND record_id=$3
         AND incoming_device_id=$4 AND base_sync_version=$5
         AND incoming_fingerprint=$6 AND status='pending'
       LIMIT 1`,
      [schoolId, store, record.id, deviceId, String(base), incomingFingerprint]
    );
    conflictId = existing.rows[0]?.id;
  }
  return {
    id: conflictId,
    store,
    recordId: record.id,
    baseSyncVersion: String(base),
    currentSyncVersion: String(current)
  };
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
      const conflicts = [];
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
          await client.query("SELECT set_config('app.sync_device_id', $1, true)", [deviceId]);
          const { rows: studentRows } = await client.query(
            'SELECT id FROM students WHERE id = $1 AND school_id = $2 LIMIT 1',
            [record.studentId, schoolId]
          );
          if (!studentRows.length) throw syncError('Payment student does not belong to the authenticated school.', 403);

          if (record._syncVersion != null) {
            const current = await client.query(
              'SELECT to_jsonb(p) AS snapshot, p.sync_version FROM payments p WHERE p.id=$1 AND p.school_id=$2 LIMIT 1',
              [record.id, schoolId]
            );
            if (current.rows[0]) {
              const conflict = await persistSyncConflict(client, req, {
                store, record, deviceId, baseVersion: record._syncVersion, incomingTime: incomingAt, currentRow: current.rows[0]
              });
              if (conflict) { conflicts.push(conflict); continue; }
            }
          }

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
                    (payments.synced_at, COALESCE(payments.sync_device_id, '') COLLATE "C") <
                    (EXCLUDED.synced_at, EXCLUDED.sync_device_id COLLATE "C"))`,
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
          await client.query("SELECT set_config('app.sync_device_id', $1, true)", [deviceId]);

          if (record._syncVersion != null) {
            const current = await client.query(
              `SELECT to_jsonb(t) AS snapshot, t.sync_version
               FROM ${store} t WHERE t.id=$1 AND t.school_id=$2 LIMIT 1`,
              [record.id, schoolId]
            );
            if (current.rows[0]) {
              const conflict = await persistSyncConflict(client, req, {
                store, record, deviceId, baseVersion: record._syncVersion, incomingTime, currentRow: current.rows[0]
              });
              if (conflict) { conflicts.push(conflict); continue; }
            }
          }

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
          const placeholders = values.map((_, i) => '$' + (i + 1));
          const insertColumns = [...dbCols, 'sync_version', 'sync_device_id'];
          const insertValues = [...placeholders.slice(0, -1), "nextval('public.sync_version_seq')", placeholders.at(-1)];
          const updateSet = dbCols.slice(1, -1).map(col => `${col} = EXCLUDED.${col}`).join(', ');
          const result = await client.query(
            `INSERT INTO ${store} (${insertColumns.join(', ')}) VALUES (${insertValues.join(', ')})
             ON CONFLICT (id) DO UPDATE SET ${updateSet}, synced_at = EXCLUDED.synced_at,
               sync_version = nextval('public.sync_version_seq'), sync_device_id = EXCLUDED.sync_device_id
             WHERE ${store}.school_id = EXCLUDED.school_id AND
               (${store}.synced_at IS NULL OR
                (${store}.synced_at, COALESCE(${store}.sync_device_id, '') COLLATE "C") <
                (EXCLUDED.synced_at, EXCLUDED.sync_device_id COLLATE "C"))`,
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
      return { count, conflicts };
    });

    res.json({ synced: synced.count, conflicts: synced.conflicts });
  });
}));


// CONFLICT REVIEW: return only this school's unresolved conflicts.
// Snapshot payloads are decrypted only inside the authenticated tenant context.
router.get('/conflicts', asyncHandler(async (req, res, next) => {
  return requirePermission('settings', 'view')(req, res, async () => {
    if (req.tenant.isSuperAdmin || !req.tenant.schoolId) {
      throw syncError('Conflict review is available only to an authenticated school account.', 403);
    }
    const limit = req.query.limit == null ? 50 : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw syncError('Conflict page size must be between 1 and 100.');
    }
    const result = await withTenantContext(req.tenant, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 88442211))', [req.tenant.schoolId]);
      const { rows } = await client.query(
        `SELECT id, store_name, record_id, base_sync_version, current_sync_version,
                incoming_device_id, incoming_user_id, incoming_snapshot_enc,
                current_snapshot_enc, status, created_at
         FROM sync_conflicts
         WHERE school_id=$1 AND status='pending'
         ORDER BY created_at ASC, id ASC
         LIMIT $2`,
        [req.tenant.schoolId, limit]
      );
      const conflicts = [];
      for (const row of rows) {
        const store = row.store_name;
        getConfig(store);
        const latest = await client.query(
          `SELECT to_jsonb(t) AS snapshot, t.sync_version
           FROM ${store} t WHERE t.id=$1 AND t.school_id=$2 LIMIT 1`,
          [row.record_id, req.tenant.schoolId]
        );
        let currentSnapshot = latest.rows[0]?.snapshot ?? null;
        let currentVersion = latest.rows[0]?.sync_version ?? null;
        if (currentSnapshot && String(currentVersion) !== String(row.current_sync_version)) {
          await client.query(
            `UPDATE sync_conflicts
             SET current_sync_version=$3, current_snapshot_enc=$4
             WHERE id=$1 AND school_id=$2 AND status='pending'`,
            [row.id, req.tenant.schoolId, String(currentVersion),
              encryptForSchool(req.tenant.schoolId, JSON.stringify(currentSnapshot))]
          );
        } else if (currentSnapshot) {
          currentSnapshot = JSON.parse(decryptForSchool(req.tenant.schoolId, row.current_snapshot_enc));
        }
        if (store === 'payments' && currentSnapshot) {
          currentSnapshot.amount = Number(decryptForSchool(req.tenant.schoolId, currentSnapshot.amount_enc));
          currentSnapshot.reference = currentSnapshot.reference_enc
            ? decryptForSchool(req.tenant.schoolId, currentSnapshot.reference_enc)
            : '';
          delete currentSnapshot.amount_enc;
          delete currentSnapshot.reference_enc;
        }
        conflicts.push({
          id: row.id,
          store,
          recordId: row.record_id,
          baseSyncVersion: String(row.base_sync_version),
          currentSyncVersion: currentVersion == null ? null : String(currentVersion),
          deviceId: row.incoming_device_id,
          userId: row.incoming_user_id,
          createdAt: row.created_at,
          incoming: JSON.parse(decryptForSchool(req.tenant.schoolId, row.incoming_snapshot_enc)),
          current: currentSnapshot
        });
      }
      return conflicts;
    });
    res.set('Cache-Control', 'no-store');
    res.json({ conflicts: result });
  });
}));


router.post('/conflicts/:id/resolve', asyncHandler(async (req, res, next) => {
  return requirePermission('settings', 'edit')(req, res, async () => {
    if (req.tenant.isSuperAdmin || !req.tenant.schoolId) {
      throw syncError('Conflict resolution is available only to an authenticated school account.', 403);
    }
    const { resolution, mergedRecord } = req.body || {};
    if (!['keep_current', 'keep_incoming', 'merged'].includes(resolution)) {
      throw syncError('Choose keep_current, keep_incoming or merged.');
    }
    if (resolution === 'merged' && (!mergedRecord || typeof mergedRecord !== 'object' || Array.isArray(mergedRecord))) {
      throw syncError('A complete merged record is required.');
    }

    const result = await withTenantContext(req.tenant, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 88442211))', [req.tenant.schoolId]);
      const selected = await client.query(
        'SELECT * FROM sync_conflicts WHERE id=$1 AND school_id=$2 FOR UPDATE',
        [req.params.id, req.tenant.schoolId]
      );
      const conflict = selected.rows[0];
      if (!conflict || conflict.status !== 'pending') throw syncError('This conflict is no longer pending.', 404);

      const store = conflict.store_name;
      const config = getConfig(store);
      const current = await client.query(
        `SELECT sync_version FROM ${store} WHERE id=$1 AND school_id=$2 LIMIT 1`,
        [conflict.record_id, req.tenant.schoolId]
      );
      if (!current.rows[0] || String(current.rows[0].sync_version) !== String(conflict.current_sync_version)) {
        throw syncError('The cloud record changed again. Refresh the conflict before resolving it.', 409);
      }

      let chosen = null;
      if (resolution === 'keep_incoming') {
        chosen = JSON.parse(decryptForSchool(req.tenant.schoolId, conflict.incoming_snapshot_enc));
      } else if (resolution === 'merged') {
        chosen = mergedRecord;
      }

      if (chosen) {
        if (String(chosen.id) !== String(conflict.record_id)) throw syncError('The resolved record ID cannot be changed.');
        await client.query("SELECT set_config('app.sync_device_id', 'conflict-review', true)");
        if (store === 'payments') {
          const amount = Number(chosen.amount);
          if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_REASONABLE_PAYMENT) throw syncError('Resolved payment amount is invalid.');
          if (!PAYMENT_METHODS.has(chosen.method)) throw syncError('Resolved payment method is invalid.');
          if (typeof chosen.term !== 'string' || !chosen.term.trim() || chosen.term.trim().length > 100) throw syncError('Resolved payment term is invalid.');
          const student = await client.query('SELECT id FROM students WHERE id=$1 AND school_id=$2 LIMIT 1', [chosen.studentId, req.tenant.schoolId]);
          if (!student.rows.length) throw syncError('Resolved payment learner does not belong to this school.', 403);
          await client.query(
            `UPDATE payments SET student_id=$3, amount_enc=$4, reference_enc=$5,
              method=$6, term=$7, paid_at=$8, synced_at=clock_timestamp()
             WHERE id=$1 AND school_id=$2`,
            [conflict.record_id, req.tenant.schoolId, chosen.studentId,
              encryptForSchool(req.tenant.schoolId, amount),
              chosen.reference ? encryptForSchool(req.tenant.schoolId, String(chosen.reference)) : null,
              chosen.method, chosen.term.trim(), parseSyncTimestamp(chosen.paidAt)]
          );
        } else {
          const clientKeys = Object.keys(config.columns);
          const values = clientKeys.map(key => {
            if (key === 'knecNumber') {
              const value = chosen[key] ? String(chosen[key]).trim().toUpperCase() : null;
              if (value && (value.length > 30 || !/^[A-Z0-9][A-Z0-9/-]*$/.test(value))) throw syncError('Invalid KNEC assessment number.');
              return value;
            }
            return chosen[key] ?? null;
          });
          const assignments = clientKeys.map((key, index) => `${config.columns[key]}=$${index + 3}`);
          assignments.push('synced_at=clock_timestamp()');
          await client.query(
            `UPDATE ${store} SET ${assignments.join(', ')}
             WHERE id=$1 AND school_id=$2`,
            [conflict.record_id, req.tenant.schoolId, ...values]
          );

          if (store === 'students') {
            await client.query('DELETE FROM archived_students WHERE id=$1 AND school_id=$2', [conflict.record_id, req.tenant.schoolId]);
            await client.query("UPDATE users SET active=true WHERE student_id=$1 AND school_id=$2 AND role='student'", [conflict.record_id, req.tenant.schoolId]);
          } else if (store === 'archived_students') {
            await client.query("UPDATE users SET active=false WHERE student_id=$1 AND school_id=$2 AND role='student'", [conflict.record_id, req.tenant.schoolId]);
          }
        }
      }

      const resolutionSnapshot = chosen
        ? encryptForSchool(req.tenant.schoolId, JSON.stringify(chosen))
        : null;
      await client.query(
        `UPDATE sync_conflicts
         SET status='resolved', resolution=$3, resolution_snapshot_enc=$4,
             resolved_by=$5, resolved_at=now()
         WHERE id=$1 AND school_id=$2 AND status='pending'`,
        [conflict.id, req.tenant.schoolId, resolution, resolutionSnapshot, req.user.id]
      );
      await client.query(
        'INSERT INTO audit_logs (school_id,user_id,action,meta) VALUES ($1,$2,$3,$4)',
        [req.tenant.schoolId, req.user.id, 'sync_conflict_resolved',
          JSON.stringify({ conflictId: conflict.id, store, recordId: conflict.record_id, resolution })]
      );
      const saved = await client.query(
        `SELECT * FROM ${store} WHERE id=$1 AND school_id=$2 LIMIT 1`,
        [conflict.record_id, req.tenant.schoolId]
      );
      const resolvedRecord = saved.rows[0] || null;
      if (store === 'payments' && resolvedRecord) {
        resolvedRecord.amount = Number(decryptForSchool(req.tenant.schoolId, resolvedRecord.amount_enc));
        resolvedRecord.reference = resolvedRecord.reference_enc
          ? decryptForSchool(req.tenant.schoolId, resolvedRecord.reference_enc)
          : '';
      }
      return { id: conflict.id, status: 'resolved', resolution, store, record: resolvedRecord };
    });
    res.json(result);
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
    if (cursor != null && (!/^\d+$/.test(String(cursor)) || BigInt(cursor) < 0n)) {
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
        values = [String(cursor), pageSize + 1];
      } else if (since) {
        query = `SELECT * FROM ${store} WHERE (synced_at IS NULL OR synced_at >= $1)${activeStudentFilter} ORDER BY sync_version ASC LIMIT $2`;
        values = [since, pageSize + 1];
      } else {
        query = `SELECT * FROM ${store} WHERE TRUE${activeStudentFilter} ORDER BY sync_version ASC LIMIT $1`;
        values = [pageSize + 1];
      }
      const { rows: fetchedRows } = await client.query(query, values);
      const hasMore = fetchedRows.length > pageSize;
      const rows = hasMore ? fetchedRows.slice(0, pageSize) : fetchedRows;
      let highWater = null;
      if (!rows.length && cursor == null) {
        const result = await client.query(`SELECT COALESCE(MAX(sync_version), 0)::text AS high_water FROM ${store}`);
        highWater = result.rows[0]?.high_water ?? '0';
      }
      return { rows, highWater, hasMore };
    });

    const pageRows = page.rows;
    const records = store === 'payments'
      ? pageRows.map(r => ({ ...r, amount: Number(decryptForSchool(r.school_id, r.amount_enc)), reference: r.reference_enc ? decryptForSchool(r.school_id, r.reference_enc) : '' }))
      : pageRows;
    const nextCursor = pageRows.length ? String(pageRows[pageRows.length - 1].sync_version) : page.highWater;
    res.json({ records, nextCursor, hasMore: page.hasMore, pageSize });
  });
}));
export default router;
