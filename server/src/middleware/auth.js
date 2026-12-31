
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { withSuperAdminContext } from '../db.js';

// Load environment variables before capturing JWT_SECRET.
// db.js also loads dotenv, but this makes the dependency explicit here.
dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET;
const TEST_JWT_SECRET = 'test-secret-do-not-use-in-production';

if (!JWT_SECRET && process.env.NODE_ENV !== 'test') {
  throw new Error(
    'JWT_SECRET environment variable is required — see server/.env.example.'
  );
}

const ACTIVE_JWT_SECRET = JWT_SECRET || TEST_JWT_SECRET;

function unauthorized(res) {
  return res.status(401).json({
    error: 'Invalid or expired token.'
  });
}

function sameNullableValue(tokenValue, databaseValue) {
  return (tokenValue ?? null) === (databaseValue ?? null);
}

export function signToken(payload) {
  return jwt.sign(payload, ACTIVE_JWT_SECRET, {
    expiresIn: '12h',
    algorithm: 'HS256'
  });
}


export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ')
    ? header.slice(7).trim()
    : null;

  if (!token) {
    return res.status(401).json({
      error: 'Missing bearer token.'
    });
  }

  let decoded;

  try {
    decoded = jwt.verify(token, ACTIVE_JWT_SECRET, {
      algorithms: ['HS256']
    });

    if (!decoded || typeof decoded !== 'object' || !decoded.id) {
      return unauthorized(res);
    }
  } catch {
    return unauthorized(res);
  }

  let user;

  try {
    user = await withSuperAdminContext(async (client) => {
      const { rows } = await client.query(
        `SELECT id, email, role, school_id, student_id, name, active, COALESCE(token_version, 0) AS token_version
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [decoded.id]
      );

      return rows[0] || null;
    });
  } catch (error) {
    console.error('Authentication identity validation failed.');

    return res.status(503).json({
      error: 'Authentication service temporarily unavailable.'
    });
  }

  if (!user || user.active !== true) {
    return unauthorized(res);
  }

  // Deletion restrictions are independent of subscription entitlement.
  if (user.role !== 'super_admin' && user.school_id) {
    try {
      const deletionState = await withSuperAdminContext(async (client) => {
        const { rows } = await client.query(
          `SELECT deletion_status, deletion_blocked_at
           FROM schools WHERE admin_key = $1 LIMIT 1`,
          [user.school_id]
        );
        const school = rows[0];
        if (!school) return { blocked: true, reason: 'school_not_found' };
        if (
          school.deletion_status === 'notice_period' &&
          school.deletion_blocked_at &&
          new Date(school.deletion_blocked_at).getTime() <= Date.now()
        ) {
          await client.query(
            `UPDATE schools SET deletion_status='blocked', updated_at=now()
             WHERE admin_key=$1 AND deletion_status='notice_period'`,
            [user.school_id]
          );
          await client.query(
            `UPDATE school_deletion_requests
             SET status='blocked', access_blocked_at=COALESCE(access_blocked_at,now()), updated_at=now()
             WHERE school_id=$1 AND status='notice_period'`,
            [user.school_id]
          );
          return { blocked: true, reason: 'deletion_deadline_reached' };
        }
        return {
          blocked: school.deletion_status === 'blocked' ||
            school.deletion_status === 'purged',
          reason: school.deletion_status
        };
      });
      if (deletionState.blocked) {
        return res.status(403).json({
          error: 'Access to this school has been disabled under an approved data deletion request. Contact Almark Tech Solutions support.',
          code: 'SCHOOL_DELETION_ACCESS_BLOCKED',
          deletionStatus: deletionState.reason
        });
      }
    } catch (error) {
      console.error('School deletion access validation failed:', error);
      return res.status(503).json({
        error: 'School access validation is temporarily unavailable.'
      });
    }
  }

  if (
    decoded.role !== user.role ||
    Number(decoded.tokenVersion ?? 0) !== Number(user.token_version ?? 0) ||
    !sameNullableValue(decoded.schoolId, user.school_id) ||
    !sameNullableValue(decoded.studentId, user.student_id)
  ) {
    return unauthorized(res);
  }

  req.user = {
    id: user.id,
    email: user.email,
    role: user.role,
    schoolId: user.school_id,
    studentId: user.student_id,
    student_id: user.student_id,
    name: user.name,
    active: user.active
  };

  return next();
}

