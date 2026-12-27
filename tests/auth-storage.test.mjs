import '../tests/setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';

test('offline account storage keeps only a salted password hash and exposes no credential fields', async () => {
  await resetTestEnvironment();

  const { bootstrapFirstSuperAdmin, login, getCurrentUser } = await import('../www/core/auth.js');
  const { dbGetAll } = await import('../www/core/db.js');
  const password = 'OfflineSecurePass9';

  const created = await bootstrapFirstSuperAdmin({
    email: 'offline-security@example.test',
    password,
    name: 'Offline Security Test'
  });

  assert.equal(created.password, undefined);
  assert.equal(created.passwordHash, undefined);
  assert.equal(created.passwordSalt, undefined);

  const [stored] = await dbGetAll('users');
  assert.ok(stored.passwordHash);
  assert.ok(stored.passwordSalt);
  assert.notEqual(stored.passwordHash, password);
  assert.equal(stored.password, undefined);
  assert.equal(stored.plaintextPassword, undefined);

  const authenticated = await login('offline-security@example.test', password, '');
  assert.equal(authenticated.passwordHash, undefined);
  assert.equal(authenticated.passwordSalt, undefined);

  const session = getCurrentUser();
  assert.equal(session.password, undefined);
  assert.equal(session.passwordHash, undefined);
  assert.equal(session.passwordSalt, undefined);

  // A browser/device has one active local session slot. A second account login
  // replaces that device's session without invalidating the first account's
  // independent server-side token on another device.
  const { setToken, getToken } = await import('../www/sync/postgres-client.js');
  setToken('first-account-cloud-token', { email: session.email, role: session.role, schoolId: session.schoolId });

  const { dbPut } = await import('../www/core/db.js');
  const { generateSalt, hashPassword } = await import('../www/core/auth.js');
  const secondSalt = generateSalt();
  const secondPassword = 'SecondDevicePass8';
  const secondHash = await hashPassword(secondPassword, secondSalt);
  await dbPut('users', {
    email: 'second-device@example.test',
    passwordHash: secondHash,
    passwordSalt: secondSalt,
    schoolId: 'SCHOOL-DEVICE-TEST',
    role: 'teacher',
    name: 'Second Device Account',
    active: true
  });

  const secondLogin = await login('second-device@example.test', secondPassword, 'SCHOOL-DEVICE-TEST');
  assert.equal(secondLogin.email, 'second-device@example.test');
  assert.equal(getCurrentUser().email, 'second-device@example.test');
  assert.notEqual(getCurrentUser().email, session.email);
  assert.equal(getToken(), '', 'switching accounts clears the previous cloud token');

  setToken('second-account-cloud-token', {
    email: 'second-device@example.test', role: 'teacher', schoolId: 'SCHOOL-DEVICE-TEST'
  });
  const { logout } = await import('../www/core/auth.js');
  await logout();
  assert.equal(getToken(), '', 'logging out clears the device cloud token');
});
