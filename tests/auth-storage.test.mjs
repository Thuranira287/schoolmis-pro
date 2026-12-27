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
});
