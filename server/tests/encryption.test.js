import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptForSchool, decryptForSchool } from '../src/utils/encryption.js';

test('v2 payment encryption is authenticated and tenant-specific', () => {
  const previous = process.env.DATA_ENCRYPTION_KEY;
  process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  try {
    const encrypted = encryptForSchool('SCHOOL_A', 'KES 1250');
    assert.match(encrypted, /^v2:/);
    assert.equal(decryptForSchool('SCHOOL_A', encrypted), 'KES 1250');
    assert.throws(() => decryptForSchool('SCHOOL_B', encrypted));
    assert.throws(() => decryptForSchool('SCHOOL_A', `${encrypted.slice(0, -2)}aa`));
  } finally {
    if (previous === undefined) delete process.env.DATA_ENCRYPTION_KEY;
    else process.env.DATA_ENCRYPTION_KEY = previous;
  }
});

test('legacy ciphertext remains readable for a controlled key migration', () => {
  const key = crypto.pbkdf2Sync('SCHOOL_LEGACY', 'school-mis-pro-tenant-encryption-v1-server', 150000, 32, 'sha256');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update('legacy-value', 'utf8'), cipher.final()]);
  const legacy = Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  assert.equal(decryptForSchool('SCHOOL_LEGACY', legacy), 'legacy-value');
});
