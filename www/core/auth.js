import { dbPut, dbGet, dbGetAll, dbDelete, dbQueryByIndex } from './db.js';
import { checkRateLimit, clearRateLimit, recordFailedLogin, resetIdleTimer } from '../security/session.js';
import { sanitize } from '../security/sanitize.js';
import { writeAuditLog } from './audit.js';
import { requirePermission } from './rbac.js';
import { assertSameSchool } from './tenant.js';
import { setCookie, getCookie, deleteCookie } from '../security/cookies.js';
import { getToken, getTokenIdentity, clearConnection, apiFetch, resolveApiUrl, isApiReachable } from '../sync/postgres-client.js';

const SESSION_COOKIE = 'mis_session';
const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60; 
const PBKDF2_ITERATIONS = 100000;

function bytesToHex(bytes) {
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
  return bytes;
}

export function generateSalt() {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
}

export async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

export function validatePasswordStrength(password) {
  if (!password || password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error('Password must contain at least one letter and one number.');
  }
}

export async function bootstrapFirstSuperAdmin({ email, password, name }) {
  const anyUser = await dbGetAll('users');
  if (anyUser.length) {
    throw new Error('The system already has accounts. Ask an existing super_admin to create your account.');
  }
  email = sanitize(email).toLowerCase();
  validatePasswordStrength(password);

  const salt = generateSalt();
  const passwordHash = await hashPassword(password, salt);
  const user = await dbPut('users', {
    email, passwordHash, passwordSalt: salt, schoolId: null, role: 'super_admin', name: sanitize(name), active: true
  });

  await writeAuditLog(user.id, 'bootstrap_super_admin_created', { email });
  const { passwordHash: _, passwordSalt: __, ...safeUser } = user;
  return safeUser;
}

// REGISTER
export async function registerUser(actingUser, { email, password, schoolId, role, name }) {
  await requirePermission(actingUser, 'users', 'create');

  if (role === 'student') {
    throw new Error('Student accounts must be created through the Student portal.');
  }
  if (actingUser.role !== 'super_admin') {
    if (['super_admin', 'admin'].includes(role)) {
      throw new Error('Only super_admin can create admin or super_admin accounts.');
    }
    schoolId = actingUser.schoolId;
  } else {
    schoolId = role === 'super_admin' ? null : sanitize(schoolId);
  }

  email = sanitize(email).toLowerCase();
  validatePasswordStrength(password);
  const cleanName = sanitize(name);
  const apiUrl = resolveApiUrl();
  const cloudAvailable = !!(apiUrl && await isApiReachable(apiUrl));

  if (!cloudAvailable) {
    const existing = await dbQueryByIndex('users', 'email', email);
    if (existing.length) throw new Error('An account with this email already exists.');

    const salt = generateSalt();
    const passwordHash = await hashPassword(password, salt);
    const localUser = await dbPut('users', {
      email,
      passwordHash,
      passwordSalt: salt,
      schoolId,
      role,
      name: cleanName,
      active: true,
      source: 'local'
    });

    if (['principal', 'deputy_principal'].includes(role) && schoolId) {
      const parts = cleanName.split(/\\s+/).filter(Boolean);
      const existingProfile = (await dbQueryByIndex('teachers', 'email', email)).find(t => t.schoolId === schoolId);
      if (!existingProfile) {
        await dbPut('teachers', {
          schoolId,
          email,
          firstName: parts[0] || cleanName,
          lastName: parts.slice(1).join(' '),
          subjects: [],
          classesTaught: [],
          position: role
        });
      }
    }

    await writeAuditLog(actingUser.id, 'user_created', { targetEmail: email, role, schoolId });
    const { passwordHash: _, passwordSalt: __, ...safeLocalUser } = localUser;
    return safeLocalUser;
  }

  if (!getToken()) {
    throw new Error('Sign in to the Cloud API before creating staff accounts.');
  }

  const cloudUser = await apiFetch('/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password,
      role,
      schoolId,
      name: cleanName
    })
  });

  if (!cloudUser?.id || !cloudUser?.email) {
    throw new Error('Cloud API did not return the created account.');
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(password, salt);
  const existing = (await dbQueryByIndex('users', 'email', email))[0];
  if (existing && existing.id !== cloudUser.id) {
    await dbDelete('users', existing.id);
  }

  const user = await dbPut('users', {
    id: cloudUser.id,
    email: cloudUser.email,
    passwordHash,
    passwordSalt: salt,
    schoolId: cloudUser.school_id || cloudUser.schoolId || schoolId || null,
    role: cloudUser.role,
    name: cloudUser.name || cleanName,
    active: cloudUser.active !== false,
    source: 'cloud'
  });

  if (['principal', 'deputy_principal'].includes(role) && schoolId) {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    const existingProfile = (await dbQueryByIndex('teachers', 'email', email)).find(t => t.schoolId === schoolId);
    if (!existingProfile) {
      await dbPut('teachers', {
        schoolId,
        email,
        firstName: parts[0] || cleanName,
        lastName: parts.slice(1).join(' '),
        subjects: [],
        classesTaught: [],
        position: role
      });
    }
  }

  await writeAuditLog(actingUser.id, 'user_created', {
    targetEmail: email,
    role,
    schoolId: cloudUser.school_id || schoolId
  });

  const { passwordHash: _, passwordSalt: __, ...safeUser } = user;
  return safeUser;
}

// LOGIN
export async function login(email, password, schoolId) {
  email = sanitize(email).toLowerCase();
  checkRateLimit(email);
  const matches = await dbQueryByIndex('users', 'email', email);
  const user = matches[0];
  const schoolMatches = user?.role === 'super_admin' || user?.role === 'student' || user?.schoolId === sanitize(schoolId || '');
  if (!user || !schoolMatches) {
    recordFailedLogin(email);
    throw new Error('Invalid email, password, or Admin Key.');
  }
  if (user.active === false) {
    await writeAuditLog(user.id, 'login_blocked_inactive');
    recordFailedLogin(email);
    throw new Error('This account has been deactivated. Contact your school administrator.');
  }
  if (user.role !== 'super_admin') {
    const school = (await dbQueryByIndex('schools', 'adminKey', user.schoolId || ''))[0];
    if (school && school.active === false) {
      recordFailedLogin(email);
      throw new Error('This school has been deactivated. All accounts for this school are blocked until it is reactivated.');
    }
  }

  const attemptedHash = await hashPassword(password, user.passwordSalt);
  if (attemptedHash !== user.passwordHash) {
    recordFailedLogin(email);
    throw new Error('Invalid email, password, or Admin Key.');
  }

  clearRateLimit(email);
  const { passwordHash, passwordSalt, ...safeUser } = user;

  // One active account per browser/device: discard a cloud token belonging to
  // another local identity. Other devices keep their independent sessions.
  const cloudIdentity = getTokenIdentity();
  if (getToken() && (!cloudIdentity || (
    cloudIdentity.email !== String(safeUser.email || '').toLowerCase() ||
    cloudIdentity.role !== safeUser.role ||
    cloudIdentity.schoolId !== (safeUser.schoolId ?? null)
  ))) {
    clearConnection();
  }

  setCookie(SESSION_COOKIE, JSON.stringify(safeUser), { maxAgeSeconds: SESSION_MAX_AGE_SECONDS });
  resetIdleTimer();
  await writeAuditLog(user.id, 'login');
  return safeUser;
}

// LOGOUT
export async function logout() {
  const user = getCurrentUser();
  deleteCookie(SESSION_COOKIE);
  clearConnection();
  if (user) await writeAuditLog(user.id, 'logout');
}

// SESSION STATE
export function getCurrentUser() {
  const raw = getCookie(SESSION_COOKIE);
  return raw ? JSON.parse(raw) : null;
}

export function isAuthenticated() {
  return getCurrentUser() !== null;
}

//STEP-UP RE-AUTHENTICATION
export async function verifyPassword(userId, password) {
  const record = await dbGet('users', userId);
  if (!record) return false;
  const attemptedHash = await hashPassword(password, record.passwordSalt);
  return attemptedHash === record.passwordHash;
}

//SELF-SERVICE PASSWORD CHANGE
export async function changeOwnPassword(user, currentPassword, newPassword) {
  const record = await dbGet('users', user.id);
  if (!record) throw new Error('Account not found.');

  const currentHash = await hashPassword(currentPassword, record.passwordSalt);
  if (currentHash !== record.passwordHash) throw new Error('Current password is incorrect.');

  validatePasswordStrength(newPassword);
  const salt = generateSalt();
  const passwordHash = await hashPassword(newPassword, salt);

  await dbPut('users', { ...record, passwordHash, passwordSalt: salt });
  await writeAuditLog(user.id, 'password_changed_self');
  return true;
}

//ADMIN-LEVEL PASSWORD RESET
export async function adminResetPassword(actingUser, targetUserId, newPassword, confirmPassword) {
  await requirePermission(actingUser, 'users', 'edit');

  const verified = await verifyPassword(actingUser.id, confirmPassword || '');
  if (!verified) {
    await writeAuditLog(actingUser.id, 'password_reset_reauth_failed', { targetUserId });
    throw new Error('Password confirmation failed — no password was reset.');
  }

  const target = await dbGet('users', targetUserId);
  if (!target) throw new Error('User not found.');
  assertSameSchool(target, actingUser);

  validatePasswordStrength(newPassword);
  const salt = generateSalt();
  const passwordHash = await hashPassword(newPassword, salt);

  await dbPut('users', { ...target, passwordHash, passwordSalt: salt });
  await writeAuditLog(actingUser.id, 'password_reset_by_admin', { targetUserId, targetEmail: target.email });
  return true;
}

// ACTIVATE / DEACTIVATE AN ACCOUNT
export async function setUserActive(actingUser, targetUserId, active) {
  await requirePermission(actingUser, 'users', 'edit');

  const target = await dbGet('users', targetUserId);
  if (!target) throw new Error('User not found.');
  assertSameSchool(target, actingUser);

  await dbPut('users', { ...target, active });
  await writeAuditLog(actingUser.id, active ? 'user_activated' : 'user_deactivated', { targetUserId, targetEmail: target.email });
  return true;
}


// DELETE USER ACCOUNT
export async function deleteUser(actingUser, targetUserId) {
  await requirePermission(actingUser, 'users', 'delete');
  const target = await dbGet('users', targetUserId);
  if (!target) throw new Error('User not found.');
  assertSameSchool(target, actingUser);
  if (target.id === actingUser.id) throw new Error('You cannot delete your own account.');
  if (target.role === 'super_admin' && actingUser.role !== 'super_admin') {
    throw new Error('Only a super admin can delete a super admin account.');
  }
  await dbDelete('users', targetUserId);
  await writeAuditLog(actingUser.id, 'user_deleted', { targetUserId, targetEmail: target.email, role: target.role });
  return true;
}
