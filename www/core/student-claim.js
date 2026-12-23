import { dbPut, dbGetAll, dbQueryByIndex } from './db.js';
import {
  hashPassword,
  generateSalt,
  validatePasswordStrength
} from './auth.js';
import { setCookie } from '../security/cookies.js';
import { resetIdleTimer } from '../security/session.js';
import { sanitize } from '../security/sanitize.js';
import { writeAuditLog } from './audit.js';

const CLAIM_KEY = 'smp_student_claim';
const SESSION_COOKIE = 'mis_session';
const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normSchool(s) {
  return normName(s).replace(/\b(secondary|senior|primary|school|high|academy|the)\b/g, '').replace(/\s+/g, ' ').trim();
}

function studentFullName(st) {
  return normName(`${st.firstName || ''} ${st.lastName || ''}`);
}

function codesMatch(student, code) {
  const c = sanitize(code).toLowerCase();
  if (!c) return false;
  const adm = String(student.admNo || '').toLowerCase();
  const knec = String(student.knecNumber || student.knec || '').toLowerCase();
  return (adm && adm === c) || (knec && knec === c);
}

/**
 * Find registered learner.
 * @returns {{ student, school }}
 */
export async function claimStudentIdentity({ fullName, studentCode, schoolName }) {
  const name = normName(fullName);
  const code = sanitize(studentCode);
  const schoolQ = normSchool(schoolName);

  if (!name || name.split(' ').length < 2) {
    throw new Error('Enter your full name (first and last name).');
  }
  if (!code) throw new Error('Enter your admission number or assessment (KNEC) number.');
  if (!schoolQ) throw new Error('Enter your school name.');

  const schools = await dbGetAll('schools');
  const matchedSchools = schools.filter(s => {
    if (s.active === false) return false;
    const n = normSchool(s.name || '');
    return n === schoolQ || n.includes(schoolQ) || schoolQ.includes(n);
  });

  if (!matchedSchools.length) {
    throw new Error('No matching school found. Check the school name (as registered on this system).');
  }

  let found = null;
  let school = null;
  for (const sch of matchedSchools) {
    const key = sch.adminKey || sch.id;
    const inSchool = await dbQueryByIndex('students', 'schoolId', key).catch(() => []);
    const list = inSchool.length ? inSchool : (await dbGetAll('students')).filter(st => st.schoolId === key);
    for (const st of list) {
      if (studentFullName(st) === name && codesMatch(st, code)) {
        found = st;
        school = sch;
        break;
      }
    }
    if (found) break;
  }

  if (!found) {
    try {
      const { isStudentArchived } = await import('../modules/archive.js');
      for (const sch of matchedSchools) {
        const key = sch.adminKey || sch.id;
        if (await isStudentArchived(key, null, code)) {
          throw new Error('This learner record has been archived by the school and cannot use the student portal.');
        }
      }
    } catch (e) {
      if (e.message && e.message.includes('archived')) throw e;
    }
    throw new Error('No matching learner found. Check full name, admission/assessment number, and school name.');
  }

  try {
    const { isStudentArchived } = await import('../modules/archive.js');
    if (await isStudentArchived(found.schoolId, found.id, found.admNo)) {
      throw new Error('This learner record has been archived by the school and cannot use the student portal.');
    }
  } catch (e) {
    if (e.message && e.message.includes('archived')) throw e;
  }

  // Already claimed?
  const users = await dbGetAll('users');
  const linked = users.find(u =>
    u.role === 'student' &&
    (u.studentId === found.id || (u.email && found.email && u.email === found.email))
  );
  if (linked && linked.passwordHash) {
    throw new Error('An account already exists for this learner. Use Student login with your email and password.');
  }

  const claim = {
    studentId: found.id,
    schoolId: found.schoolId || school.adminKey || school.id,
    schoolName: school.name || school.adminKey,
    fullName: `${found.firstName || ''} ${found.lastName || ''}`.trim(),
    admNo: found.admNo || '',
    knecNumber: found.knecNumber || '',
    issuedAt: Date.now(),
    expiresAt: Date.now() + 30 * 60 * 1000
  };
  sessionStorage.setItem(CLAIM_KEY, JSON.stringify(claim));
  return claim;
}

export function getActiveClaim() {
  try {
    const raw = sessionStorage.getItem(CLAIM_KEY);
    if (!raw) return null;
    const claim = JSON.parse(raw);
    if (!claim?.studentId || !claim.expiresAt || Date.now() > claim.expiresAt) {
      sessionStorage.removeItem(CLAIM_KEY);
      return null;
    }
    return claim;
  } catch {
    return null;
  }
}

export function clearClaim() {
  sessionStorage.removeItem(CLAIM_KEY);
}

export async function completeStudentRegistration({ email, password }) {
  const claim = getActiveClaim();
  if (!claim) throw new Error('Your verification expired. Start again from Student portal.');

  email = sanitize(email).toLowerCase();
  validatePasswordStrength(password);

  const existing = await dbQueryByIndex('users', 'email', email);
  if (existing.length) throw new Error('That email is already registered. Try logging in.');

  const salt = generateSalt();
  const passwordHash = await hashPassword(password, salt);
  const user = await dbPut('users', {
    email,
    passwordHash,
    passwordSalt: salt,
    schoolId: claim.schoolId,
    role: 'student',
    name: claim.fullName,
    studentId: claim.studentId,
    active: true,
    source: 'student_self_register'
  });
  try {
    const { dbGet, dbPut: put } = await import('./db.js');
    const st = await dbGet('students', claim.studentId);
    if (st && !st.email) await put('students', { ...st, email });
  } catch { /*-----*/ }

  await writeAuditLog(user.id, 'student_self_registered', {
    studentId: claim.studentId,
    schoolId: claim.schoolId
  });
  clearClaim();

  const { passwordHash: _, passwordSalt: __, ...safeUser } = user;
  setCookie(SESSION_COOKIE, JSON.stringify(safeUser), { maxAgeSeconds: SESSION_MAX_AGE_SECONDS });
  resetIdleTimer();
  return safeUser;
}
