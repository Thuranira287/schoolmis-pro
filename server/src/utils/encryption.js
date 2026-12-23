import crypto from 'node:crypto';
const LEGACY_SALT = 'school-mis-pro-tenant-encryption-v1-server';
const LEGACY_ITERATIONS = 150000;
const keyCache = new Map();
function deriveSchoolKey(schoolId) {
  if (!schoolId) throw new Error('Cannot derive an encryption key without a schoolId.');
  const master = process.env.DATA_ENCRYPTION_KEY;
  if (!master || Buffer.byteLength(master) < 32) {
    const err = new Error('DATA_ENCRYPTION_KEY must be configured (at least 32 bytes) before encrypting payment data.');
    err.code = 'ENCRYPTION_KEY_MISSING'; throw err;
  }
  const cacheId = `${schoolId}:${crypto.createHash('sha256').update(master).digest('hex')}`;
  if (keyCache.has(cacheId)) return keyCache.get(cacheId);
  const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(master), Buffer.from('school-mis-pro-v2'), Buffer.from(`school:${schoolId}`), 32));
  keyCache.set(cacheId, key);
  return key;
}
function legacyKey(schoolId) { return crypto.pbkdf2Sync(schoolId, LEGACY_SALT, LEGACY_ITERATIONS, 32, 'sha256'); }
function decryptWithKey(key, ciphertextB64) {
  const raw = Buffer.from(ciphertextB64, 'base64');
  if (raw.length < 29) throw new Error('Invalid encrypted value.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
export function encryptForSchool(schoolId, plaintext) {
  const key = deriveSchoolKey(schoolId), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return `v2:${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')}`;
}
export function decryptForSchool(schoolId, ciphertextB64) {
  if (String(ciphertextB64).startsWith('v2:')) return decryptWithKey(deriveSchoolKey(schoolId), String(ciphertextB64).slice(3));
  return decryptWithKey(legacyKey(schoolId), ciphertextB64);
}
