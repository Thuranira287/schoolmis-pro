import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import { withSuperAdminContext } from '../db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { hashPassword, generateSalt, validatePasswordStrength } from '../utils/password.js';
import { issueLicenceForSchool } from '../utils/licence.js';

const router = Router();
const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Try again later.' }
});

function fail(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

router.post('/register-school', limiter, asyncHandler(async (req, res) => {
  const name = String(req.body.schoolName || req.body.name || '').trim();
  const address = String(req.body.address || '').trim();
  const adminKey = String(req.body.adminKey || req.body.schoolId || '').trim().toUpperCase();
  const adminName = String(req.body.adminName || req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');

  if (name.length < 3) throw fail('School name is required (min 3 characters).');
  if (!/^[A-Z0-9]{4,32}$/.test(adminKey)) throw fail('School access key must be 4–32 letters or numbers.');
  if (!email.includes('@')) throw fail('A valid admin email is required.');
  validatePasswordStrength(password);
  if (adminName.length < 2) throw fail('Administrator full name is required.');

  const result = await withSuperAdminContext(async (client) => {
    const { rows: existingSchool } = await client.query('SELECT 1 FROM schools WHERE admin_key = $1', [adminKey]);
    if (existingSchool.length) throw fail('A school with this access key already exists.', 409);
    const { rows: existingUser } = await client.query('SELECT 1 FROM users WHERE email = $1', [email]);
    if (existingUser.length) throw fail('An account with this email already exists.', 409);

    const { rows: schools } = await client.query(
      `INSERT INTO schools (admin_key, name, address, plan, status, trial_started_at, trial_ends_at, active)
       VALUES ($1, $2, $3, 'trial', 'active', now(), now() + interval '14 days', true)
       RETURNING *`,
      [adminKey, name, address || null]
    );
    const school = schools[0];

    const salt = generateSalt();
    const passwordHash = hashPassword(password, salt);
    const { rows: userRows } = await client.query(
      `INSERT INTO users (email, password_hash, password_salt, school_id, role, name, active)
       VALUES ($1,$2,$3,$4,'admin',$5,true) RETURNING id`,
      [email, passwordHash, salt, adminKey, adminName]
    );
    const userId = userRows[0].id;

    const defaultConfig = {
      schoolName: name,
      address: address || '',
      nextTermName: '',
      feeAmounts: { lower_primary: 0, upper_primary: 0, junior: 0, senior: 0 }
    };
    await client.query(
      `INSERT INTO school_settings (school_id, config) VALUES ($1, $2::jsonb)
       ON CONFLICT (school_id) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`,
      [adminKey, JSON.stringify(defaultConfig)]
    );

    await client.query(
      `INSERT INTO subscription_audit_events(school_id, actor_user_id, event_type, event_data)
       VALUES ($1,$2,'trial_started',$3)`,
      [adminKey, userId, JSON.stringify({ plan: 'trial', durationDays: 14, source: 'self_register' })]
    );
    await client.query(
      `INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)`,
      [adminKey, userId, 'school_self_registered', JSON.stringify({ email })]
    );

    const licence = issueLicenceForSchool(school);
    return {
      school: {
        adminKey: school.admin_key,
        name: school.name,
        plan: school.plan,
        trialEndsAt: school.trial_ends_at
      },
      admin: { id: userId, email, role: 'admin', name: adminName },
      licence
    };
  });

  res.status(201).json(result);
}));

export default router;
