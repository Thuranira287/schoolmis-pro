import { Router } from 'express';
import { timingSafeEqual, createHash } from 'node:crypto';
import pool, { withTenantContext, withSuperAdminContext } from '../db.js';
import { hashPassword, verifyPassword, generateSalt, validatePasswordStrength } from '../utils/password.js';
import { checkRateLimit, recordFailedLogin, clearRateLimit } from '../utils/rateLimiter.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';


const router = Router();

// TEMPORARY DEPLOYMENT DIAGNOSTIC — remove after the Render database target is verified.
// Uses the one-time bootstrap secret because no Super Admin exists yet. Never returns credentials.
router.get('/diagnostics/database', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const configuredSecret = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
  const suppliedSecret = req.get('x-bootstrap-secret') || '';
  if (typeof configuredSecret !== 'string' || configuredSecret.length < 32) {
    return res.status(503).json({ error: 'Database diagnostics are not enabled.' });
  }
  const expected = Buffer.from(configuredSecret, 'utf8');
  const supplied = Buffer.from(suppliedSecret, 'utf8');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(403).json({ error: 'Diagnostic authorization failed.' });
  }

  try {
    const url = new URL(process.env.DATABASE_URL);
    const { rows } = await pool.query(`
      SELECT
        current_database() AS database_name,
        current_user AS database_role,
        current_schema() AS current_schema,
        current_setting('search_path') AS search_path,
        to_regclass('public.school_deletion_requests') IS NOT NULL AS public_deletion_requests_exists,
        to_regclass('public.school_deletion_archives') IS NOT NULL AS public_deletion_archives_exists,
        to_regclass('school_deletion_requests') IS NOT NULL AS visible_deletion_requests_exists,
        to_regclass('school_deletion_archives') IS NOT NULL AS visible_deletion_archives_exists,
        CASE WHEN to_regclass('public.schema_migrations') IS NULL
          THEN NULL ELSE (SELECT count(*)::int FROM public.schema_migrations)
        END AS migration_count
    `);
    return res.json({
      databaseHost: url.hostname,
      configuredDatabase: decodeURIComponent(url.pathname.replace(/^\\/+/, '')),
      ...rows[0]
    });
  } catch (error) {
    console.error('Database diagnostic query failed:', error?.code || error?.name || 'ERROR');
    return res.status(503).json({
      error: 'Database diagnostic query failed.',
      databaseErrorCode: error?.code || null
    });
  }
}));

function toSafeUser(row) {
  const { password_hash, password_salt, ...safe } = row;
  return safe;
}

function normalizeIdentityName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSchoolName(value) {
  return normalizeIdentityName(value)
    .replace(/\b(secondary|senior|primary|school|high|academy|the)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function findStudentForSelfRegistration(client, { fullName, studentCode, schoolName }) {
  const normalizedName = normalizeIdentityName(fullName);
  const normalizedSchool = normalizeSchoolName(schoolName);
  const normalizedCode = String(studentCode || '').trim().toUpperCase().replace(/\s+/g, '');

  if (!normalizedName || normalizedName.split(' ').length < 2) {
    const err = new Error('Enter the learner’s full name as recorded by the school.');
    err.statusCode = 400;
    throw err;
  }
  if (!normalizedSchool || !normalizedCode || normalizedCode.length > 40) {
    const err = new Error('Enter the school name and a valid admission or assessment number.');
    err.statusCode = 400;
    throw err;
  }

  const { rows } = await client.query(
    `SELECT s.id, s.school_id, s.first_name, s.last_name, s.adm_no,
            s.knec_number, sc.name AS school_name, sc.status AS school_status, sc.active AS school_active
       FROM students s
       JOIN schools sc ON sc.admin_key = s.school_id
      WHERE (
        UPPER(REGEXP_REPLACE(BTRIM(s.adm_no), '\\s+', '', 'g')) = $1
        OR UPPER(REGEXP_REPLACE(BTRIM(COALESCE(s.knec_number, '')), '\\s+', '', 'g')) = $1
      )
        AND NOT EXISTS (
          SELECT 1 FROM archived_students a
           WHERE a.id = s.id AND a.school_id = s.school_id
        )
      FOR UPDATE OF s`,
    [normalizedCode]
  );

  const matches = rows.filter(row =>
    normalizeIdentityName(`${row.first_name || ''} ${row.last_name || ''}`) === normalizedName &&
    normalizeSchoolName(row.school_name) === normalizedSchool &&
    row.school_status !== 'suspended' && row.school_active !== false
  );

  if (matches.length !== 1) {
    const err = new Error('We could not verify these details. Check them against the school register or contact your school.');
    err.statusCode = 404;
    throw err;
  }

  return matches[0];
}

// BOOTSTRAP
router.post('/bootstrap', asyncHandler(async (req, res) => {
  const configuredSecret = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
  if (typeof configuredSecret !== 'string' || configuredSecret.length < 32) {
    return res.status(503).json({ error: 'Initial administrator setup is not enabled.' });
  }
  const suppliedSecret = req.get('x-bootstrap-secret') || '';
  const expected = Buffer.from(configuredSecret, 'utf8');
  const supplied = Buffer.from(suppliedSecret, 'utf8');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(403).json({ error: 'Bootstrap authorization failed.' });
  }

  const { email, password, name } = req.body;
  const result = await withSuperAdminContext(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('schoolmis:first-super-admin-bootstrap'))");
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


// PUBLIC STUDENT ACCOUNT REGISTRATION
router.post('/student-register', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { email: rawEmail, password, fullName, studentCode, schoolName, activationCode } = req.body || {};
  const email = String(rawEmail || '').trim().toLowerCase();
  const normalizedActivationCode = String(activationCode || '').trim().toUpperCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    const err = new Error('Enter a valid email address.');
    err.statusCode = 400;
    throw err;
  }
  if (!/^[A-Z0-9-]{20,80}$/.test(normalizedActivationCode)) {
    const err = new Error('Enter the activation code issued by your school.');
    err.statusCode = 400;
    throw err;
  }
  validatePasswordStrength(password);

  const created = await withSuperAdminContext(async client => {
    const student = await findStudentForSelfRegistration(client, { fullName, studentCode, schoolName });
    const codeHash = createHash('sha256').update(normalizedActivationCode).digest('hex');
    const { rows: codes } = await client.query(
      `SELECT id FROM student_activation_codes
        WHERE code_hash = $1 AND student_id = $2 AND school_id = $3
          AND consumed_at IS NULL AND expires_at > now()
        FOR UPDATE`,
      [codeHash, student.id, student.school_id]
    );
    if (!codes.length) {
      const err = new Error('This activation code is invalid, expired, or already used. Contact your school for a new code.');
      err.statusCode = 400;
      throw err;
    }

    const { rows: existing } = await client.query(
      'SELECT id FROM users WHERE email = $1 OR student_id = $2 LIMIT 1',
      [email, student.id]
    );
    if (existing.length) {
      const err = new Error('An account already exists for this learner or email address. Use Student login or contact your school.');
      err.statusCode = 409;
      throw err;
    }

    const salt = generateSalt();
    const passwordHash = hashPassword(password, salt);
    const { rows } = await client.query(
      `INSERT INTO users (email, password_hash, password_salt, role, school_id, student_id, name, active)
       VALUES ($1, $2, $3, 'student', $4, $5, $6, true) RETURNING *`,
      [email, passwordHash, salt, student.school_id, student.id,
        `${student.first_name} ${student.last_name}`.trim()]
    );
    await client.query(
      'UPDATE student_activation_codes SET consumed_at = now(), consumed_by_user_id = $1 WHERE id = $2 AND consumed_at IS NULL',
      [rows[0].id, codes[0].id]
    );
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1, $2, $3, $4)',
      [student.school_id, rows[0].id, 'student_self_registered',
        JSON.stringify({ studentId: student.id, activationCodeId: codes[0].id })]
    );
    return rows[0];
  });

  res.status(201).json({ user: toSafeUser(created) });
}));

// LOGIN
router.post('/login', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('Pragma', 'no-cache');
  const { email, password, schoolId } = req.body;
  const normalizedEmail = String(email || '').toLowerCase();
  checkRateLimit(normalizedEmail);

  const user = await withSuperAdminContext(async (client) => {
    const { rows } = await client.query('SELECT * FROM users WHERE email = $1', [normalizedEmail]);
    return rows[0] || null;
  });

  const studentLinked = user?.role !== 'student' || await withSuperAdminContext(async client => {
    const { rows } = await client.query(
      `SELECT 1
         FROM students s
        WHERE s.id = $1
          AND s.school_id = $2
          AND NOT EXISTS (
            SELECT 1 FROM archived_students a
             WHERE a.id = s.id AND a.school_id = s.school_id
          )
        LIMIT 1`,
      [user.student_id, user.school_id]
    );
    return rows.length > 0;
  });
  const schoolMatches = user?.role === 'super_admin' ||
    user?.role === 'student' ||
    user?.school_id === (schoolId || '');
  if (!user || !schoolMatches || !studentLinked) {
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
      client.query('SELECT status, plan, trial_ends_at, subscription_expires_at FROM schools WHERE admin_key = $1', [user.school_id]).then(r => r.rows[0]));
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
  const token = signToken({ id: user.id, email: user.email, role: user.role, schoolId: user.school_id, studentId: user.student_id || null, tokenVersion: Number(user.token_version || 0), billingOnly });
  res.json({ token, user: safeUser, billingOnly, subscriptionExpired: billingOnly });
}));

// CURRENT CLOUD SESSION IDENTITY — used to bind sensitive online-only actions
// to the same account currently signed in to the offline-first client.
router.get('/me', requireAuth, applyTenant, asyncHandler(async (req, res) => {
  const user = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query(
      `SELECT id, role, school_id, active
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
      role: user.role,
      schoolId: user.school_id
    }
  });
}));

// REGISTER
router.post('/register', requireAuth, applyTenant, requirePermission('users', 'create'), asyncHandler(async (req, res) => {
  let { email, password, role, schoolId, name } = req.body;
  email = String(email || '').trim().toLowerCase();

  if (role === 'student') {
    const err = new Error('Student accounts must be created through the Student portal.');
    err.statusCode = 400;
    throw err;
  }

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
    await client.query('UPDATE users SET password_hash = $1, password_salt = $2, token_version = COALESCE(token_version, 0) + 1, updated_at = now() WHERE id = $3', [passwordHash, salt, user.id]);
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
    await client.query('UPDATE users SET password_hash = $1, password_salt = $2, token_version = COALESCE(token_version, 0) + 1, updated_at = now() WHERE id = $3', [passwordHash, salt, target.id]);
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1, $2, $3, $4)',
      [target.school_id, req.user.id, 'password_reset_by_admin', JSON.stringify({ targetUserId, targetEmail: target.email })]);
  });

  res.json({ success: true });
}));

export default router;
