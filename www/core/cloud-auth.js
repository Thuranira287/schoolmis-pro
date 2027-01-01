import { dbPut, dbDelete, dbQueryByIndex } from './db.js';
import {
  login as localLogin,
  hashPassword,
  generateSalt,
  validatePasswordStrength
} from './auth.js';
import { setCookie } from '../security/cookies.js';
import { resetIdleTimer } from '../security/session.js';
import { sanitize } from '../security/sanitize.js';
import { writeAuditLog } from './audit.js';
import {
  resolveApiUrl,
  setApiUrl,
  setToken,
  getToken,
  isApiReachable,
  ensureApiUrl
} from '../sync/postgres-client.js';
import { saveLicence, refreshLicenceFromServer } from './licence.js';
import { createCloudLoginHttpError } from './cloud-login-errors.js';

const SESSION_COOKIE = 'mis_session';
const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

function establishLocalSession(safeUser) {
  setCookie(SESSION_COOKIE, JSON.stringify(safeUser), {
    maxAgeSeconds: SESSION_MAX_AGE_SECONDS
  });
  resetIdleTimer();
}

async function mirrorCloudUserLocally(cloudUser, password) {
  if (!cloudUser?.id || !cloudUser?.email) {
    throw new Error('Cloud API returned an incomplete user account.');
  }

  const local = {
    id: cloudUser.id,
    email: cloudUser.email,
    role: cloudUser.role,
    schoolId: cloudUser.school_id || cloudUser.schoolId || null,
    name: cloudUser.name || '',
    studentId: cloudUser.student_id || cloudUser.studentId || null,
    active: cloudUser.active !== false
  };

  const salt = generateSalt();
  const passwordHash = await hashPassword(password, salt);
  const existing = (await dbQueryByIndex('users', 'email', local.email))[0];
  if (existing && existing.id !== local.id) await dbDelete('users', existing.id);

  const record = {
    ...(existing || {}),
    id: local.id,
    email: local.email,
    passwordHash,
    passwordSalt: salt,
    schoolId: local.schoolId,
    role: local.role,
    name: local.name,
    studentId: local.studentId,
    active: local.active,
    source: 'cloud'
  };

  await dbPut('users', record);
  return record;
}

export async function dualLogin(email, password, schoolId) {
  email = sanitize(email).toLowerCase();
  const key = sanitize(schoolId || '');

  await ensureApiUrl();
  const apiUrl = resolveApiUrl();

  if (apiUrl && await isApiReachable(apiUrl)) {
    let res;
    try {
      res = await fetch(`${apiUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, schoolId: key || undefined })
      });
    } catch (error) {
      // A transport failure may use the existing offline-first local login.
      console.warn('Cloud login unavailable, trying local login:', error.message);
    }

    if (res) {
      const body = await res.json().catch(() => ({}));
      // Never turn an authoritative HTTP rejection into a local-login attempt.
      if (!res.ok) throw createCloudLoginHttpError(res.status, body);
      if (!body.user) {
        throw createCloudLoginHttpError(502, {
          error: 'Cloud API did not return an authenticated user.',
          code: 'INVALID_LOGIN_RESPONSE'
        });
      }

      if (body.token) setToken(body.token, body.user);
      setApiUrl(apiUrl);
      const mirrored = await mirrorCloudUserLocally(body.user, password);
      const { passwordHash, passwordSalt, ...safeUser } = mirrored;
      establishLocalSession(safeUser);
      await writeAuditLog(safeUser.id, 'login_cloud');
      if (safeUser.role !== 'super_admin' && safeUser.schoolId) {
        try {
          await refreshLicenceFromServer(safeUser.schoolId);
        } catch (error) {
          if (/licence|signature|school|tampered/i.test(error.message)) throw error;
          console.warn('Licence refresh failed:', error.message);
        }
      }
      return { user: safeUser, mode: 'cloud', billingOnly: !!body.billingOnly, token: body.token };
    }
  }

  // Local authentication remains available only when the cloud API cannot be reached.
  const user = await localLogin(email, password, key);
  return { user, mode: 'local', billingOnly: false };
}
export async function dualRegisterSchool({
  schoolName,
  adminKey,
  address,
  adminName,
  email,
  password
}) {
  validatePasswordStrength(password);

  email = sanitize(email).toLowerCase();
  adminKey = sanitize(adminKey).toUpperCase().replace(/\s+/g, '');
  const name = sanitize(schoolName);
  const admin = sanitize(adminName);

  if (!name || !adminKey || !admin || !email) {
    throw new Error('School name, access key, admin name and email are required.');
  }

  await ensureApiUrl();
  const apiUrl = resolveApiUrl();

  if (!apiUrl) {
    throw new Error(
      'School registration requires a connection to the SchoolMIS Pro Cloud API. Offline self-registration is disabled.'
    );
  }

  let reachable = false;

  try {
    reachable = await isApiReachable(apiUrl);
  } catch {
    reachable = false;
  }

  if (!reachable) {
    throw new Error(
      'The Cloud API is unavailable. No local school or trial was created. Reconnect and try again.'
    );
  }

  const res = await fetch(`${apiUrl}/onboarding/register-school`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      schoolName: name,
      adminKey,
      address: address || '',
      adminName: admin,
      email,
      password
    })
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(data.error || `Registration failed (${res.status}).`);
  }

  const registeredSchoolId = data.school?.adminKey || adminKey;

  if (!data.licence) {
    throw new Error(
      'Registration response did not contain a signed school licence. Contact the platform administrator.'
    );
  }
  await saveLicence(data.licence, registeredSchoolId);

  setApiUrl(apiUrl);

  await dbPut('schools', {
    id: registeredSchoolId,
    adminKey: registeredSchoolId,
    name: data.school?.name || name,
    address: address || '',
    plan: data.school?.plan || 'trial',
    trialEndsAt: data.school?.trialEndsAt || null,
    status: 'active',
    active: true
  });

  if (data.admin) {
    await mirrorCloudUserLocally({
      id: data.admin.id,
      email: data.admin.email || email,
      role: data.admin.role || 'admin',
      school_id: registeredSchoolId,
      name: data.admin.name || admin,
      active: true
    }, password);
  }

  return {
    mode: 'cloud',
    school: data.school,
    admin: data.admin,
    licence: data.licence
  };
}

export function hasCloudSession() {
  return !!(resolveApiUrl() && getToken());
}
