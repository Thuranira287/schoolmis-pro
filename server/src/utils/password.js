import crypto from 'node:crypto';

const PBKDF2_ITERATIONS = 100000;
const KEY_LENGTH = 32;

export function generateSalt() {
  return crypto.randomBytes(16).toString('hex');
}

export function hashPassword(password, saltHex) {
  return crypto.pbkdf2Sync(password, Buffer.from(saltHex, 'hex'), PBKDF2_ITERATIONS, KEY_LENGTH, 'sha256').toString('hex');
}

export function verifyPassword(password, saltHex, expectedHash) {
  const attempted = hashPassword(password, saltHex);
  const a = Buffer.from(attempted, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
export function validatePasswordStrength(password) {
  if (!password || password.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error('Password must contain at least one letter and one number.');
  }
}
