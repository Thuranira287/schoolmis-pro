const WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 5 * 60 * 1000;
const MAX_LOCKOUT_MS = 60 * 60 * 1000;

const attemptsByEmail = new Map();
export function checkRateLimit(email) {
  const entry = attemptsByEmail.get(email);
  if (!entry) return;
  const now = Date.now();
  if (entry.lockedUntil && now < entry.lockedUntil) {
    const minutesLeft = Math.ceil((entry.lockedUntil - now) / 60000);
    const err = new Error(`Too many failed attempts. Try again in ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'}.`);
    err.statusCode = 429;
    throw err;
  }
}

export function recordFailedLogin(email) {
  const now = Date.now();
  const entry = attemptsByEmail.get(email) || { attempts: [], lockoutCount: 0, lockedUntil: null };
  entry.attempts = entry.attempts.filter(t => now - t < WINDOW_MS);
  entry.attempts.push(now);
  if (entry.attempts.length >= MAX_ATTEMPTS) {
    entry.lockoutCount += 1;
    entry.lockedUntil = now + Math.min(BASE_LOCKOUT_MS * Math.pow(2, entry.lockoutCount - 1), MAX_LOCKOUT_MS);
    entry.attempts = [];
  }
  attemptsByEmail.set(email, entry);
}

export function clearRateLimit(email) {
  const entry = attemptsByEmail.get(email);
  if (entry) {
    entry.attempts = [];
    entry.lockedUntil = null;
  }
}

export function _resetAllForTests() {
  attemptsByEmail.clear();
}
