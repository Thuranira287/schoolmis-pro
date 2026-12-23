import { deleteCookie } from './cookies.js';

let idleTimer;
export function resetIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    deleteCookie('mis_session');
    location.reload();
  }, 30 * 60 * 1000);
  if (typeof idleTimer?.unref === 'function') idleTimer.unref();
}
['mousemove', 'keydown', 'click', 'touchstart'].forEach(e =>
  document.addEventListener(e, resetIdleTimer)
);
resetIdleTimer();

// LOGIN RATE LIMITING
const STORE_KEY = 'mis_login_attempts';
const WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 5 * 60 * 1000;
const MAX_LOCKOUT_MS = 60 * 60 * 1000;
function loadStore() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); }
  catch { return {}; }
}
function saveStore(store) {
  localStorage.setItem(STORE_KEY, JSON.stringify(store));
}

export function checkRateLimit(email) {
  const store = loadStore();
  const entry = store[email];
  if (!entry) return;

  const now = Date.now();
  if (entry.lockedUntil && now < entry.lockedUntil) {
    const minutesLeft = Math.ceil((entry.lockedUntil - now) / 60000);
    throw new Error(`Too many failed attempts. Try again in ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'}.`);
  }
}

export function recordFailedLogin(email) {
  const store = loadStore();
  const now = Date.now();
  const entry = store[email] || { attempts: [], lockoutCount: 0, lockedUntil: null };

  entry.attempts = entry.attempts.filter(t => now - t < WINDOW_MS);
  entry.attempts.push(now);

  if (entry.attempts.length >= MAX_ATTEMPTS) {
    entry.lockoutCount = (entry.lockoutCount || 0) + 1;
    const duration = Math.min(BASE_LOCKOUT_MS * Math.pow(2, entry.lockoutCount - 1), MAX_LOCKOUT_MS);
    entry.lockedUntil = now + duration;
    entry.attempts = [];
  }

  store[email] = entry;
  saveStore(store);
}

export function clearRateLimit(email) {
  const store = loadStore();
  if (store[email]) {
    store[email].attempts = [];
    store[email].lockedUntil = null;
    saveStore(store);
  }
}
