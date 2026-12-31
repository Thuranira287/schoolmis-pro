import { withSuperAdminContext } from '../db.js';
import { createSchoolArchive } from '../services/schoolArchive.js';

const ARCHIVE_WORKER_LOCK = 2026122601;

export async function processDueSchoolArchives() {
  return withSuperAdminContext(async client => {
    const lock = await client.query(
      'SELECT pg_try_advisory_xact_lock($1::bigint) AS locked',
      [ARCHIVE_WORKER_LOCK]
    );
    if (!lock.rows[0]?.locked) return { skipped: true, archived: 0 };

    const due = await client.query(
      `SELECT id, school_id
       FROM school_deletion_requests
       WHERE status IN ('notice_period','blocked')
         AND access_blocked_at IS NOT NULL
         AND access_blocked_at <= now()
         AND NOT EXISTS (
           SELECT 1 FROM school_deletion_archives a
           WHERE a.request_id = school_deletion_requests.id
         )
       ORDER BY access_blocked_at ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 25`
    );

    let archived = 0;
    for (const request of due.rows) {
      await client.query(
        `UPDATE school_deletion_requests
         SET status='blocked',
             access_blocked_at=COALESCE(access_blocked_at,now()),
             updated_at=now()
         WHERE id=$1 AND status='notice_period'`,
        [request.id]
      );
      await client.query(
        `UPDATE schools
         SET deletion_status='blocked',
             deletion_blocked_at=COALESCE(deletion_blocked_at,now()),
             updated_at=now()
         WHERE admin_key=$1 AND deletion_status='notice_period'`,
        [request.school_id]
      );
      await createSchoolArchive(client, request.id);
      await client.query(
        `INSERT INTO platform_notifications
          (school_id,recipient_scope,notification_type,title,message,reference_id)
         VALUES($1,'school_admin','school_deletion_archived',$2,$3,$4)`,
        [request.school_id,'School data securely archived',
          'The school data snapshot has been encrypted and retained for the recovery period. No permanent deletion has occurred.',
          request.id]
      );
      archived += 1;
    }
    return { skipped: false, archived };
  });
}
