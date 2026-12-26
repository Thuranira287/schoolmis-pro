import { Router } from 'express';
import { withTenantContext, withSuperAdminContext } from '../db.js';
import { hashPassword, verifyPassword, generateSalt, validatePasswordStrength } from '../utils/password.js';
import { checkRateLimit, recordFailedLogin, clearRateLimit } from '../utils/rateLimiter.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

function toSafeUser(row) {
  const { password_hash, password_salt, ...safe } = row;
  return safe;
}

// BOOTSTRAP
router.post('/bootstrap', asyncHandler(async (req, res) => {
  const { email, password, name } = req.body;
  const result = await withSuperAdminContext(async (client) => {
    const { rows: existing } = await client.query('SELECT 1 FROM users LIMIT 1');
    if (existing.length) {
      const err = new Error('The system already has accounts.');
      err.statusCode = 409;
      throw err;
    }
    validatePasswordStrength(password);
    const salt = generateSalt();
    const passwordHash = hashPassword(password, salt);
    const { rows } = await client.query(
      `INSERT INTO users (email, password_hash, password_salt, role, school_id, name, active)
       VALUES ($1, $2, $3, 'super_admin', NULL, $4, true) RETURNING *`,
      [email.toLowerCase(), passwordHash, salt, name]
    );
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES (NULL, $1, $2, $3)',
      [rows[0].id, 'bootstrap_super_admin_created', JSON.stringify({ email })]
    );
    return rows[0];
  });
  res.status(201).json(toSafeUser(result));
}));

// LOGIN
router.post('/login', asyncHandler(async (req, res) => {
  const { email, password, schoolId } = req.body;
  const normalizedEmail = String(email || '').toLowerCase();
  checkRateLimit(normalizedEmail);

  const user = await withSuperAdminContext(async (client) => {
    const { rows } = await client.query('SELECT * FROM users WHERE email = $1', [normalizedEmail]);
    return rows[0] || null;
  });

  const schoolMatches = user?.role === 'super_admin' || user?.school_id === (schoolId || '');
  if (!user || !schoolMatches) {
    recordFailedLogin(normalizedEmail);
    return res.status(401).json({ error: 'Invalid email, password, or Admin Key.' });
  }
  if (user.active === false) {
    recordFailedLogin(normalizedEmail);
    return res.status(403).json({ error: 'This account has been deactivated. Contact your school administrator.' });
  }
  if (!verifyPassword(password || '', user.password_salt, user.password_hash)) {
    recordFailedLogin(normalizedEmail);
    return res.status(401).json({ error: 'Invalid email, password, or Admin Key.' });
  }

  let billingOnly = false;
  if (user.role !== 'super_admin') {
    const school = await withSuperAdminContext((client) =>
      client.query('SELECT status, plan, trial_ends_at, subscription_expires_at, deletion_status, deletion_blocked_at FROM schools WHERE admin_key = $1', [user.school_id]).then(r => r.rows[0]));
    if (!school) {
      recordFailedLogin(normalizedEmail);
      return res.status(403).json({ error: 'This school account is unavailable. Contact Almark Tech Solutions support.' });
    }
    if (
      school.deletion_status === 'notice_period' &&
      school.deletion_blocked_at &&
      new Date(school.deletion_blocked_at).getTime() <= Date.now()
    ) {
      await withSuperAdminContext(async client => {
        await client.query("UPDATE schools SET deletion_status='blocked', updated_at=now() WHERE admin_key=$1 AND deletion_status='notice_period'", [user.school_id]);
        await client.query("UPDATE school_deletion_requests SET status='blocked', access_blocked_at=COALESCE(access_blocked_at,now()), updated_at=now() WHERE school_id=$1 AND status='notice_period'", [user.school_id]);
      });
      recordFailedLogin(normalizedEmail);
      return res.status(403).json({
        error: 'Access to this school has been disabled under an approved data deletion request. Contact Almark Tech Solutions support.',
        code: 'SCHOOL_DELETION_ACCESS_BLOCKED'
      });
    }
    if (['blocked','purged'].includes(school.deletion_status)) {
      recordFailedLogin(normalizedEmail);
      return res.status(403).json({
        error: 'Access to this school has been disabled under an approved data deletion request. Contact Almark Tech Solutions support.',
        code: 'SCHOOL_DELETION_ACCESS_BLOCKED'
      });
    }
    if (!school || school.status === 'suspended') {
      recordFailedLogin(normalizedEmail);
      return res.status(403).json({ error: 'This school account is suspended. Contact the platform administrator.' });
    }
    const now = Date.now();
    const trialExpired = school.plan === 'trial' && school.trial_ends_at && new Date(school.trial_ends_at).getTime() <= now;
    const paidExpired = ['basic', 'premium'].includes(school.plan) && school.subscription_expires_at && new Date(school.subscription_expires_at).getTime() <= now;
    billingOnly = !!(trialExpired || paidExpired || school.status === 'trial_expired');
    if (trialExpired || paidExpired) {
      const expiry = trialExpired ? school.trial_ends_at : school.subscription_expires_at;
      await withSuperAdminContext(async client => {
        if (trialExpired && school.status !== 'trial_expired') {
          await client.query("UPDATE schools SET status='trial_expired', updated_at=now() WHERE admin_key=$1 AND plan='trial'", [user.school_id]);
        }
        await client.query(`INSERT INTO subscription_audit_events(school_id,actor_user_id,event_type,event_data)
          SELECT $1,$2,'subscription_expired',$3 WHERE NOT EXISTS (
            SELECT 1 FROM subscription_audit_events WHERE school_id=$1 AND event_type='subscription_expired' AND event_data->>'expiry'=$4
          )`, [user.school_id, user.id, JSON.stringify({ plan: school.plan, expiry }), new Date(expiry).toISOString()]);
      });
    }
  }

  clearRateLimit(normalizedEmail);
  await withSuperAdminContext((client) =>
    client.query('INSERT INTO audit_logs (school_id, user_id, action) VALUES ($1, $2, $3)', [user.school_id, user.id, 'login'])
  );

  const safeUser = toSafeUser(user);
  const token = signToken({ id: user.id, email: user.email, role: user.role, schoolId: user.school_id, studentId: user.student_id || null, billingOnly });
  res.json({ token, user: safeUser, billingOnly, subscriptionExpired: billingOnly });
}));

// CURRENT CLOUD SESSION IDENTITY — used to bind sensitive online-only actions
// to the same account currently signed in to the offline-first client.
router.get('/me', requireAuth, applyTenant, asyncHandler(async (req, res) => {
  const user = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query(
      `SELECT id, email, role, school_id, active
         FROM users
        WHERE id = $1
        LIMIT 1`,
      [req.user.id]
    );
    return rows[0] || null;
  });

  if (!user || user.active !== true) {
    return res.status(401).json({ error: 'Cloud account is unavailable or inactive.' });
  }

  res.set('Cache-Control', 'no-store');
  res.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      schoolId: user.school_id
    }
  });
}));

// REGISTER
router.post('/register', requireAuth, applyTenant, requirePermission('users', 'create'), asyncHandler(async (req, res) => {
  let { email, password, role, schoolId, name } = req.body;
  email = String(email || '').toLowerCase();

  if (req.user.role !== 'super_admin') {
    if (['super_admin', 'admin'].includes(role)) {
      const err = new Error('Only super_admin can create admin or super_admin accounts.');
      err.statusCode = 403;
      throw err;
    }
    schoolId = req.user.schoolId;
  } else {
    schoolId = role === 'super_admin' ? null : schoolId;
  }

  validatePasswordStrength(password);
  const salt = generateSalt();
  const passwordHash = hashPassword(password, salt);

  const created = await withTenantContext(req.tenant, async (client) => {
    const { rows: existing } = await client.query('SELECT 1 FROM users WHERE email = $1', [email]);
    if (existing.length) {
      const err = new Error('An account with this email already exists.');
      err.statusCode = 409;
      throw err;
    }
    const { rows } = await client.query(
      `INSERT INTO users (email, password_hash, password_salt, role, school_id, name, active)
       VALUES ($1, $2, $3, $4, $5, $6, true) RETURNING *`,
      [email, passwordHash, salt, role, schoolId, name]
    );
    if (['principal', 'deputy_principal'].includes(role) && schoolId) {
      const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
      await client.query(
        `INSERT INTO teachers (school_id, first_name, last_name, email, subjects, classes_taught)
         VALUES ($1,$2,$3,$4,ARRAY[]::text[],ARRAY[]::text[])
         ON CONFLICT (school_id,email) DO NOTHING`,
        [schoolId, parts[0] || String(name || ''), parts.slice(1).join(' '), email]
      );
    }
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1, $2, $3, $4)',
      [schoolId, req.user.id, 'user_created', JSON.stringify({ targetEmail: email, role })]
    );
    return rows[0];
  });

  res.status(201).json(toSafeUser(created));
}));

// SELF-SERVICE PASSWORD CHANGE
router.post('/change-password', requireAuth, applyTenant, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const user = rows[0];
    if (!user || !verifyPassword(currentPassword || '', user.password_salt, user.password_hash)) {
      const err = new Error('Current password is incorrect.');
      err.statusCode = 401;
      throw err;
    }
    validatePasswordStrength(newPassword);
    const salt = generateSalt();
    const passwordHash = hashPassword(newPassword, salt);
    await client.query('UPDATE users SET password_hash = $1, password_salt = $2, updated_at = now() WHERE id = $3', [passwordHash, salt, user.id]);
    await client.query('INSERT INTO audit_logs (school_id, user_id, action) VALUES ($1, $2, $3)', [user.school_id, user.id, 'password_changed']);
  });

  res.json({ success: true });
}));

// ADMIN PASSWORD RESET
router.post('/reset-password', requireAuth, applyTenant, requirePermission('users', 'edit'), asyncHandler(async (req, res) => {
  const { targetUserId, newPassword, confirmPassword } = req.body;

  await withTenantContext(req.tenant, async (client) => {
    const { rows: actingRows } = await client.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const acting = actingRows[0];
    if (!acting || !verifyPassword(confirmPassword || '', acting.password_salt, acting.password_hash)) {
      await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1, $2, $3, $4)',
        [req.tenant.schoolId, req.user.id, 'password_reset_reauth_failed', JSON.stringify({ targetUserId })]);
      const err = new Error('Password confirmation failed — no password was reset.');
      err.statusCode = 401;
      throw err;
    }

    const { rows: targetRows } = await client.query('SELECT * FROM users WHERE id = $1', [targetUserId]);
    const target = targetRows[0];
    if (!target) {
      const err = new Error('User not found.');
      err.statusCode = 404;
      throw err;
    }
    // RLS [Tenant Isolation !Super-admin]
    if (!req.tenant.isSuperAdmin && target.school_id !== req.tenant.schoolId) {
      const err = new Error('That account belongs to a different school.');
      err.statusCode = 403;
      throw err;
    }

    validatePasswordStrength(newPassword);
    const salt = generateSalt();
    const passwordHash = hashPassword(newPassword, salt);
    await client.query('UPDATE users SET password_hash = $1, password_salt = $2, updated_at = now() WHERE id = $3', [passwordHash, salt, target.id]);
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1, $2, $3, $4)',
      [target.school_id, req.user.id, 'password_reset_by_admin', JSON.stringify({ targetUserId, targetEmail: target.email })]);
  });

  res.json({ success: true });
}));

export default router;
