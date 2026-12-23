const PBKDF2_ITERATIONS = 150000;
const FIXED_SALT = 'school-mis-pro-tenant-encryption-v1';
const keyCache = new Map();
async function deriveSchoolKey(schoolId) {
  if (!schoolId) throw new Error('Cannot derive an encryption key without a schoolId.');
  if (keyCache.has(schoolId)) return keyCache.get(schoolId);

  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(schoolId), { name: 'PBKDF2' }, false, ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: enc.encode(FIXED_SALT), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  keyCache.set(schoolId, key);
  return key;
}

export async function encryptForSchool(schoolId, plaintext) {
  const key = await deriveSchoolKey(schoolId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return btoa([...new Uint8Array(iv), ...new Uint8Array(enc)].map(b => String.fromCharCode(b)).join(''));
}

export async function decryptForSchool(schoolId, ciphertext) {
  const key = await deriveSchoolKey(schoolId);
  const bytes = Uint8Array.from(atob(ciphertext), c => c.charCodeAt(0));
  const iv = bytes.slice(0, 12);
  const data = bytes.slice(12);
  const dec = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
  return new TextDecoder().decode(dec);
}
