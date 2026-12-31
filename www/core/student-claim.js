import { validatePasswordStrength } from './auth.js';
import { sanitize } from '../security/sanitize.js';
import { ensureApiUrl, resolveApiUrl, assertSecureApiUrl, isApiReachable } from '../sync/postgres-client.js';

const CLAIM_KEY = 'smp_student_claim';

async function studentRequest(path, payload) {
  await ensureApiUrl();
  const apiUrl = resolveApiUrl();
  if (!apiUrl) throw new Error('Student account setup requires the SchoolMIS Pro Cloud API.');
  assertSecureApiUrl(apiUrl);
  if (!(await isApiReachable(apiUrl))) throw new Error('The Cloud API is unavailable. No student account was created.');
  const response = await fetch(`${apiUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Student account request failed (${response.status}).`);
  return body;
}

export async function claimStudentIdentity({ fullName, studentCode, schoolName, activationCode }) {
  const input = {
    fullName: sanitize(fullName),
    studentCode: sanitize(studentCode),
    schoolName: sanitize(schoolName),
    activationCode: sanitize(activationCode).toUpperCase()
  };
  if (!input.fullName || input.fullName.trim().split(/\s+/).length < 2) throw new Error('Enter your full name (first and last name).');
  if (!input.studentCode || !input.schoolName || !input.activationCode) throw new Error('Enter your learner details and the activation code issued by your school.');
  if (!/^[A-Z0-9-]{20,80}$/.test(input.activationCode)) throw new Error('The activation code format is invalid.');
  const claim = { ...input, expiresAt: Date.now() + 30 * 60 * 1000 };
  sessionStorage.setItem(CLAIM_KEY, JSON.stringify(claim));
  return claim;
}

export function getActiveClaim() {
  try {
    const claim = JSON.parse(sessionStorage.getItem(CLAIM_KEY) || 'null');
    if (!claim?.studentCode || !claim?.activationCode || !claim?.expiresAt || Date.now() > claim.expiresAt) { sessionStorage.removeItem(CLAIM_KEY); return null; }
    return claim;
  } catch { return null; }
}

export function clearClaim() { sessionStorage.removeItem(CLAIM_KEY); }

export async function completeStudentRegistration({ email, password }) {
  const claim = getActiveClaim();
  if (!claim) throw new Error('Your verification expired. Start again from Student portal.');
  email = sanitize(email).toLowerCase();
  validatePasswordStrength(password);
  const result = await studentRequest('/auth/student-register', {
    email, password, fullName: claim.fullName, studentCode: claim.studentCode,
    schoolName: claim.schoolName, activationCode: claim.activationCode
  });
  if (!result.user?.id || result.user.role !== 'student') throw new Error('Cloud API did not return the created student account.');
  clearClaim();
  return result.user;
}
