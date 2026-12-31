import { Router } from 'express';
import { withTenantContext, withSuperAdminContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { createSchoolArchive, restoreSchoolArchive } from '../services/schoolArchive.js';

const router = Router();
router.use(requireAuth, applyTenant);

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}
function requireSchoolAdmin(req) {
  if (req.tenant.isSuperAdmin || !req.user.schoolId || req.user.role !== 'admin') {
    throw fail('Only the school Admin can submit a school deletion request.', 403);
  }
}
function requireSuperAdmin(req) {
  if (!req.tenant.isSuperAdmin) throw fail('Only Super Admin may perform this action.', 403);
}

router.get('/request', asyncHandler(async (req, res) => {
  requireSchoolAdmin(req);
  const request = await withTenantContext(req.tenant, client => client.query(
    "SELECT id,reason,status,requested_at,processing_due_at,notice_started_at,access_blocked_at,recovery_expires_at FROM school_deletion_requests WHERE school_id=$1 ORDER BY requested_at DESC LIMIT 1",
    [req.user.schoolId]
  ).then(r => r.rows[0] || null));
  res.json(request);
}));

router.post('/request', asyncHandler(async (req, res) => {
  requireSchoolAdmin(req);
  const reason = String(req.body?.reason || '').trim().slice(0, 2000);
  // The school-admin identity and tenant are verified by requireAuth/applyTenant.
  // Use one narrowly scoped, server-authorized transaction for the request and
  // platform-side records. The school ID is taken only from the authenticated
  // principal; no tenant identifier is accepted from the request body.
  const result = await withSuperAdminContext(async client => {
    const { rows: schoolRows } = await client.query(
      'SELECT admin_key, deletion_status FROM schools WHERE admin_key=$1 FOR UPDATE',
      [req.user.schoolId]
    );
    const school = schoolRows[0];
    if (!school) throw fail('School not found.', 404);
    if (['requested','notice_period','blocked'].includes(school.deletion_status)) {
      throw fail('A deletion process is already in progress for this school.', 409);
    }
    const { rows } = await client.query(
      'INSERT INTO school_deletion_requests(school_id, requested_by, reason) VALUES($1,$2,$3) RETURNING *',
      [school.admin_key, req.user.id, reason]
    );
    await client.query(
      "UPDATE schools SET deletion_status='requested', updated_at=now() WHERE admin_key=$1",
      [school.admin_key]
    );
    await client.query(
      "INSERT INTO platform_notifications(school_id,recipient_scope,notification_type,title,message,reference_id) VALUES($1,'super_admin','school_deletion_requested',$2,$3,$4)",
      [school.admin_key, 'School deletion requested', 'A school administrator submitted a deletion request. Review the request in Platform Command Center.', rows[0].id]
    );
    await client.query(
      "INSERT INTO school_deletion_audit(school_id,request_id,actor_user_id,event_type,event_data) VALUES($1,$2,$3,'request_submitted',$4)",
      [school.admin_key, rows[0].id, req.user.id, JSON.stringify({ processingTargetDays: 30 })]
    );
    return rows[0];
  });
  res.status(201).json({ request: result, message: 'Deletion request received. The platform administrator will review it within 30 days. No data has been deleted.' });
}));

router.get('/requests', asyncHandler(async (req, res) => {
  requireSuperAdmin(req);
  const rows = await withSuperAdminContext(client => client.query(
    "SELECT r.*, s.name AS school_name FROM school_deletion_requests r JOIN schools s ON s.admin_key=r.school_id WHERE r.status IN ('requested','notice_period','blocked') ORDER BY r.requested_at ASC"
  ).then(r => r.rows));
  res.json(rows);
}));

router.post('/requests/:id/initiate', asyncHandler(async (req, res) => {
  requireSuperAdmin(req);
  const result = await withSuperAdminContext(async client => {
    const { rows } = await client.query(
      'SELECT r.*, s.name AS school_name FROM school_deletion_requests r JOIN schools s ON s.admin_key=r.school_id WHERE r.id=$1 FOR UPDATE OF r, s',
      [req.params.id]
    );
    const request = rows[0];
    if (!request) throw fail('Deletion request not found.', 404);
    if (request.status !== 'requested') throw fail('Only a pending request can be initiated.', 409);
    const { rows: updated } = await client.query(
      "UPDATE school_deletion_requests SET status='notice_period', initiated_by=$1, notice_started_at=now(), access_blocked_at=now()+interval '3 days', recovery_expires_at=NULL, updated_at=now() WHERE id=$2 RETURNING *",
      [req.user.id, request.id]
    );
    await client.query(
      "UPDATE schools SET deletion_status='notice_period', deletion_blocked_at=now()+interval '3 days', deletion_recovery_expires_at=NULL, updated_at=now() WHERE admin_key=$1",
      [request.school_id]
    );
    await client.query(
      "INSERT INTO platform_notifications(school_id,recipient_scope,notification_type,title,message,reference_id) VALUES($1,'school_admin','school_deletion_notice',$2,$3,$4)",
      [request.school_id, 'School deletion scheduled', 'The platform administrator has initiated your school deletion request. Access will be blocked in three days. Contact support immediately if this request is disputed.', request.id]
    );
    await client.query(
      "INSERT INTO school_deletion_audit(school_id,request_id,actor_user_id,event_type,event_data) VALUES($1,$2,$3,'deletion_initiated',$4)",
      [request.school_id, request.id, req.user.id, JSON.stringify({ accessBlockedAt: updated[0].access_blocked_at, recoveryPeriodDays: 365 })]
    );
    return updated[0];
  });
  res.json({ request: result, message: 'Three-day access notice has started.' });
}));

router.post('/requests/:id/archive', asyncHandler(async (req, res) => {
  requireSuperAdmin(req);
  const result = await withSuperAdminContext(client =>
    createSchoolArchive(client, req.params.id)
  );
  res.status(result.alreadyArchived ? 200 : 201).json({
    archive: result,
    message: 'Encrypted archive created. Source records remain intact until a separately approved purge process.'
  });
}));

router.post('/requests/:id/restore', asyncHandler(async (req, res) => {
  requireSuperAdmin(req);
  const result = await withSuperAdminContext(async client => {
    const { rows } = await client.query(
      `SELECT r.*,
              EXISTS(SELECT 1 FROM school_deletion_archives a WHERE a.request_id=r.id) AS has_archive,
              (r.recovery_expires_at IS NULL) AS recovery_deadline_missing,
              (r.recovery_expires_at <= transaction_timestamp()) AS recovery_expired
         FROM school_deletion_requests r
        WHERE r.id=$1 FOR UPDATE`,
      [req.params.id]
    );
    const deletionRequest = rows[0];
    if (!deletionRequest) throw fail('Deletion request not found.', 404);
    if (!['notice_period','blocked'].includes(deletionRequest.status)) {
      throw fail('This deletion request cannot be restored.', 409);
    }
    if (deletionRequest.has_archive &&
        (deletionRequest.recovery_deadline_missing || deletionRequest.recovery_expired)) {
      throw fail(
        deletionRequest.recovery_expired
          ? 'The recovery period has expired.'
          : 'The archive recovery deadline is missing.',
        deletionRequest.recovery_expired ? 410 : 409
      );
    }

    const archive = await client.query(
      'SELECT id FROM school_deletion_archives WHERE request_id=$1',
      [deletionRequest.id]
    );
    const recovery = archive.rows.length
      ? await restoreSchoolArchive(client, deletionRequest.id, req.user.id)
      : { archiveId: null, restoredRows: 0, archiveNotCreated: true };

    await client.query(
      "UPDATE school_deletion_requests SET status='restored', restored_by=$1, restored_at=now(), updated_at=now() WHERE id=$2",
      [req.user.id, deletionRequest.id]
    );
    await client.query(
      "UPDATE schools SET deletion_status='restored', deletion_blocked_at=NULL, deletion_recovery_expires_at=NULL, updated_at=now() WHERE admin_key=$1",
      [deletionRequest.school_id]
    );
    // A restored school must re-authenticate every user; pre-closure JWTs
    // must not become valid again when the school restriction is lifted.
    await client.query(
      'UPDATE users SET token_version=COALESCE(token_version,0)+1, updated_at=now() WHERE school_id=$1',
      [deletionRequest.school_id]
    );
    await client.query(
      "INSERT INTO platform_notifications(school_id,recipient_scope,notification_type,title,message,reference_id) VALUES($1,'school_admin','school_deletion_restored',$2,$3,$4)",
      [deletionRequest.school_id, 'School deletion cancelled', 'The platform administrator has restored your school account. Subscription eligibility still applies.', deletionRequest.id]
    );
    await client.query(
      "INSERT INTO school_deletion_audit(school_id,request_id,actor_user_id,event_type,event_data) VALUES($1,$2,$3,'deletion_restored',$4::jsonb)",
      [deletionRequest.school_id, deletionRequest.id, req.user.id, JSON.stringify(recovery)]
    );
    return { id: deletionRequest.id, schoolId: deletionRequest.school_id, status: 'restored', recovery };
  });
  res.json(result);
}));

router.get('/notifications', asyncHandler(async (req, res) => {
  if (!req.tenant.isSuperAdmin && req.user.role !== 'admin') {
    throw fail('Only school Admins may access school administration notifications.', 403);
  }
  const scope = req.tenant.isSuperAdmin ? 'super_admin' : 'school_admin';
  const rows = await withTenantContext(req.tenant, client => client.query(
    "SELECT id,school_id,notification_type,title,message,reference_id,read_at,created_at FROM platform_notifications WHERE recipient_scope=$1 AND ($1='super_admin' OR school_id=$2) ORDER BY created_at DESC LIMIT 100",
    [scope, req.user.schoolId || null]
  ).then(r => r.rows));
  res.json(rows);
}));

router.patch('/notifications/:id/read', asyncHandler(async (req, res) => {
  if (!req.tenant.isSuperAdmin && req.user.role !== 'admin') {
    throw fail('Only school Admins may update school administration notifications.', 403);
  }
  const scope = req.tenant.isSuperAdmin ? 'super_admin' : 'school_admin';
  const updated = await withTenantContext(req.tenant, client => client.query(
    "UPDATE platform_notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1 AND recipient_scope=$2 AND ($2='super_admin' OR school_id=$3) RETURNING id,read_at",
    [req.params.id, scope, req.user.schoolId || null]
  ).then(r => r.rows[0] || null));
  if (!updated) throw fail('Notification not found.', 404);
  res.json(updated);
}));

export default router;
