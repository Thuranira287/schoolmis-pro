import crypto from 'node:crypto';

// Fixed allowlist: never derive SQL table names from request data.
// subscription_audit_events is intentionally excluded and remains immutable.
const TABLES = [
  'users','students','teachers','guardians','archived_students','marks',
  'attendance','teacher_attendance','payments','payment_reversals','payment_reversal_actor_identity','school_settings',
  'subscription_payments','fee_assessments','fee_ledger_transactions','fee_ledger_allocations',
  'student_activation_codes','sync_conflicts',
  'staff_notices','revision_materials','quizzes','quiz_attempts','audit_logs'
];

function archiveKey() {
  const master = process.env.SCHOOL_ARCHIVE_ENCRYPTION_KEY_V1 ||
    (process.env.NODE_ENV === 'test' ? process.env.DATA_ENCRYPTION_KEY : null);
  if (!master || Buffer.byteLength(master) < 32) {
    const error = new Error('SCHOOL_ARCHIVE_ENCRYPTION_KEY_V1 must contain at least 32 bytes for school archives.');
    error.code = 'ARCHIVE_KEY_MISSING';
    error.statusCode = 503;
    throw error;
  }
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(master),
    Buffer.from('school-mis-pro-school-archive-v1'), Buffer.from('aes-256-gcm'), 32));
}
function aad(schoolId, requestId) {
  return Buffer.from(`school-mis-pro|archive-v1|${schoolId}|${requestId}`, 'utf8');
}
function encryptSnapshot(schoolId, requestId, snapshot) {
  const nonce = crypto.randomBytes(12);
  const actualCipher = crypto.createCipheriv('aes-256-gcm', archiveKey(), nonce);
  actualCipher.setAAD(aad(schoolId, requestId));
  const ciphertext = Buffer.concat([actualCipher.update(JSON.stringify(snapshot), 'utf8'), actualCipher.final()]);
  return { iv: nonce, authTag: actualCipher.getAuthTag(), ciphertext };
}
function decryptSnapshot(archive) {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', archiveKey(), archive.iv);
    decipher.setAAD(aad(archive.school_id, archive.request_id));
    decipher.setAuthTag(archive.auth_tag);
    const plaintext = Buffer.concat([
      decipher.update(archive.ciphertext),
      decipher.final()
    ]).toString('utf8');
    return JSON.parse(plaintext);
  } catch (cause) {
    const error = new Error('Encrypted archive integrity validation failed.');
    error.code = 'ARCHIVE_INTEGRITY_FAILURE';
    error.statusCode = cause.statusCode || 500;
    error.cause = cause;
    throw error;
  }
}
function identifier(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error('Invalid database identifier.');
  return `"${name}"`;
}

export async function createSchoolArchive(client, requestId) {
  const { rows } = await client.query(
    `SELECT id,school_id,status,access_blocked_at,
            (access_blocked_at <= transaction_timestamp()) AS access_deadline_reached
       FROM school_deletion_requests WHERE id=$1 FOR UPDATE`,
    [requestId]
  );
  const request = rows[0];
  if (!request) { const e = new Error('Deletion request not found.'); e.statusCode=404; throw e; }
  if (request.status !== 'blocked' || !request.access_blocked_at ||
      request.access_deadline_reached !== true) {
    const e = new Error('Archive creation is permitted only after the access-block deadline.'); e.statusCode=409; throw e;
  }
  const existing = await client.query('SELECT id,created_at,record_counts FROM school_deletion_archives WHERE request_id=$1',[requestId]);
  if (existing.rows[0]) {
    const archive = existing.rows[0];
    const deadline = await client.query(
      `UPDATE school_deletion_requests r
          SET recovery_expires_at = a.created_at + interval '1 year',
              updated_at = now()
         FROM school_deletion_archives a
        WHERE r.id = $1
          AND a.request_id = r.id
        RETURNING r.recovery_expires_at`,
      [requestId]
    );
    await client.query(
      `UPDATE schools s
          SET deletion_recovery_expires_at = r.recovery_expires_at
         FROM school_deletion_requests r
        WHERE s.admin_key = $1
          AND r.id = $2`,
      [request.school_id, requestId]
    );
    return {
      id: archive.id,
      createdAt: archive.created_at,
      recoveryExpiresAt: deadline.rows[0].recovery_expires_at,
      recordCounts: archive.record_counts,
      alreadyArchived: true
    };
  }

  const snapshot={formatVersion:1,schoolId:request.school_id,requestId,tables:{}};
  const counts={};
  for (const table of TABLES) {
    const orderBy = table === 'fee_ledger_transactions'
      ? '(reversal_of_id IS NOT NULL), created_at, id'
      : table === 'fee_ledger_allocations'
        ? "(allocation_type = 'release'), created_at, id"
        : '1';
    const result=await client.query(
      `SELECT * FROM ${identifier(table)} WHERE school_id=$1 ORDER BY ${orderBy}`,
      [request.school_id]
    );
    snapshot.tables[table]=result.rows;
    counts[table]=result.rowCount;
  }
  const encrypted=encryptSnapshot(request.school_id,requestId,snapshot);
  const inserted=await client.query(
    `INSERT INTO school_deletion_archives(request_id,school_id,key_version,iv,auth_tag,ciphertext,record_counts)
     VALUES($1,$2,'archive-v1',$3,$4,$5,$6::jsonb) RETURNING id,created_at`,
    [requestId,request.school_id,encrypted.iv,encrypted.authTag,encrypted.ciphertext,JSON.stringify(counts)]
  );
  const deadline = await client.query(
    `UPDATE school_deletion_requests r
        SET recovery_expires_at = a.created_at + interval '1 year',
            updated_at = now()
       FROM school_deletion_archives a
      WHERE r.id = $1
        AND a.request_id = r.id
      RETURNING r.recovery_expires_at`,
    [requestId]
  );
  await client.query(
    `UPDATE schools s
        SET deletion_recovery_expires_at = r.recovery_expires_at
       FROM school_deletion_requests r
      WHERE s.admin_key = $1
        AND r.id = $2`,
    [request.school_id, requestId]
  );
  await client.query(
    `INSERT INTO school_deletion_audit(school_id,request_id,event_type,event_data)
     VALUES($1,$2,'encrypted_archive_created',$3::jsonb)`,
    [request.school_id,requestId,JSON.stringify({
      archiveId: inserted.rows[0].id,
      recordCounts: counts,
      recoveryExpiresAt: deadline.rows[0].recovery_expires_at
    })]
  );
  return {
    id: inserted.rows[0].id,
    createdAt: inserted.rows[0].created_at,
    recoveryExpiresAt: deadline.rows[0].recovery_expires_at,
    recordCounts: counts
  };
}

export async function restoreSchoolArchive(client,requestId,actorUserId) {
  const {rows}=await client.query(
    `SELECT a.*,r.status AS request_status,r.recovery_expires_at
     FROM school_deletion_archives a JOIN school_deletion_requests r ON r.id=a.request_id
     WHERE a.request_id=$1 FOR UPDATE OF a,r`,[requestId]);
  const archive=rows[0];
  if(!archive){const e=new Error('Encrypted school archive not found.');e.statusCode=404;throw e;}
  if(archive.restored_at)return {archiveId:archive.id,alreadyRestored:true};
  if(archive.request_status!=='blocked'){const e=new Error('Only a blocked deletion request can be restored.');e.statusCode=409;throw e;}
  if(!archive.recovery_expires_at){
    const e=new Error('Archive recovery deadline is missing.');e.statusCode=409;throw e;
  }
  const expiry = await client.query(
    'SELECT ($1::timestamptz <= transaction_timestamp()) AS expired',
    [archive.recovery_expires_at]
  );
  if(expiry.rows[0]?.expired === true){
    const e=new Error('Archive recovery period has expired.');e.statusCode=410;throw e;
  }
  if (archive.key_version !== 'archive-v1') {
    const error = new Error('Unsupported archive key version.');
    error.code = 'ARCHIVE_KEY_VERSION_UNSUPPORTED';
    error.statusCode = 500;
    throw error;
  }
  const snapshot=decryptSnapshot(archive);
  if (archive.format_version !== 1 || archive.algorithm !== 'aes-256-gcm' ||
      snapshot.schoolId !== archive.school_id ||
      snapshot.requestId !== requestId ||
      snapshot.formatVersion !== 1 ||
      !snapshot.tables || typeof snapshot.tables !== 'object' ||
      Array.isArray(snapshot.tables) ||
      !archive.record_counts || typeof archive.record_counts !== 'object' ||
      Array.isArray(archive.record_counts)) {
    const error = new Error('Archive identity or format validation failed.');
    error.code = 'ARCHIVE_IDENTITY_INVALID';
    error.statusCode = 500;
    throw error;
  }

  const tableNames = Object.keys(snapshot.tables);
  const countNames = Object.keys(archive.record_counts);
  if (tableNames.length !== countNames.length ||
      tableNames.some(table => !TABLES.includes(table) ||
        !Object.prototype.hasOwnProperty.call(archive.record_counts, table))) {
    const error = new Error('Archive table inventory validation failed.');
    error.code = 'ARCHIVE_INVENTORY_INVALID';
    error.statusCode = 500;
    throw error;
  }
  for (const table of tableNames) {
    const records = snapshot.tables[table];
    if (!Array.isArray(records) ||
        Number(archive.record_counts[table]) !== records.length ||
        records.some(record => !record || typeof record !== 'object' ||
          Array.isArray(record) || record.school_id !== archive.school_id)) {
      const error = new Error('Archive record count or tenant validation failed.');
      error.code = 'ARCHIVE_RECORDS_INVALID';
      error.statusCode = 500;
      throw error;
    }
  }

  // Parent-first, INSERT-only recovery. Existing rows are never overwritten.
  const order=['users','students','teachers','guardians','archived_students','school_settings',
    'subscription_payments','fee_assessments','fee_ledger_transactions','marks','attendance',
    'teacher_attendance','payments','payment_reversals','payment_reversal_actor_identity',
    'fee_ledger_allocations','sync_conflicts','staff_notices','revision_materials','quizzes',
    'quiz_attempts','audit_logs'];
  let restoredRows=0;
  for(const table of order){
    for(const record of snapshot.tables[table]||[]){
      const columns=Object.keys(record);
      if(!columns.length||!columns.every(c=>/^[a-z_][a-z0-9_]*$/.test(c)))throw new Error(`Invalid archived columns for ${table}.`);
      const values=columns.map(c=>record[c]);
      const placeholders=values.map((_,i)=>`$${i+1}`).join(',');
      const conflictColumns = table === 'school_settings'
        ? ['school_id']
        : table === 'payment_reversal_actor_identity'
          ? ['school_id', 'actor_ref']
          : ['id'];
      if (!conflictColumns.every(column => columns.includes(column))) {
        throw new Error(`Archive identity columns missing for ${table}.`);
      }
      const conflictTarget = conflictColumns.map(identifier).join(',');
      const identityWhere = table === 'school_settings'
        ? 'school_id=$1'
        : table === 'payment_reversal_actor_identity'
          ? 'school_id=$1 AND actor_ref=$2'
          : 'id=$1';
      const identityValues = table === 'school_settings'
        ? [record.school_id]
        : table === 'payment_reversal_actor_identity'
          ? [record.school_id, record.actor_ref]
          : [record.id];

      // Check existing rows before INSERT: immutable fee-ledger BEFORE INSERT
      // triggers must not re-apply validation to rows that are already present.
      // Immutable ledgers intentionally do not grant UPDATE to the API
      // role. PostgreSQL requires UPDATE privilege for row-locking SELECTs,
      // so their existence check remains a plain SELECT; unique constraints
      // and ON CONFLICT DO NOTHING still make the restore insert race-safe.
      const lockClause = ['payment_reversals', 'payment_reversal_actor_identity'].includes(table)
        ? ''
        : ' FOR KEY SHARE';
      const existing = await client.query(
        `SELECT school_id FROM ${identifier(table)} WHERE ${identityWhere}${lockClause}`,
        identityValues
      );
      if (existing.rows[0]) {
        if (existing.rows[0].school_id !== archive.school_id) {
          throw new Error(`Restore identity conflict detected in ${table}; cross-tenant data was not modified.`);
        }
        continue;
      }

      const result=await client.query(
        `INSERT INTO ${identifier(table)}(${columns.map(identifier).join(',')}) VALUES(${placeholders}) ON CONFLICT (${conflictTarget}) DO NOTHING`,values);
      restoredRows+=result.rowCount;
      if (result.rowCount === 0) {
        const raced = await client.query(
          `SELECT school_id FROM ${identifier(table)} WHERE ${identityWhere}`,
          identityValues
        );
        if (raced.rows[0] && raced.rows[0].school_id !== archive.school_id) {
          throw new Error(`Restore identity conflict detected in ${table}; cross-tenant data was not modified.`);
        }
      }
    }
  }
  await client.query('UPDATE school_deletion_archives SET restored_at=now(),restored_by=$1 WHERE id=$2',[actorUserId,archive.id]);
  await client.query(
    `INSERT INTO school_deletion_audit(school_id,request_id,actor_user_id,event_type,event_data)
     VALUES($1,$2,$3,'encrypted_archive_restored',$4::jsonb)`,
    [archive.school_id,requestId,actorUserId,JSON.stringify({archiveId:archive.id,restoredRows})]);
  return {archiveId:archive.id,restoredRows};
}
