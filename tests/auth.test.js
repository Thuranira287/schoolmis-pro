import '../tests/setup.js';
import { test, describe, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  bootstrapFirstSuperAdmin, login, logout, getCurrentUser, isAuthenticated,
  verifyPassword, changeOwnPassword
} from '../www/core/auth.js';
import { seedTestSchool } from './helpers/schools.js';
import { registerUser } from '../www/core/auth.js';
import { resetTestEnvironment } from './setup.js';

describe('core/auth.js — session, hashing, rate limiting', () => {
  let superAdmin, schoolAdmin;

  before(async () => {
    await resetTestEnvironment();
    superAdmin = await bootstrapFirstSuperAdmin({ email: 'super@auth.test', password: 'Sup3rSecret1', name: 'Super' });
    await seedTestSchool({ name: 'Auth Test School', adminKey: 'SCH-AUTH-TEST'});
    schoolAdmin = await registerUser(superAdmin, { email: 'admin@auth.test', password: 'Passw0rd1', role: 'admin', schoolId: 'SCH-AUTH-TEST', name: 'Auth Admin' });
  });

  test('login with correct credentials sets a readable session', async () => {
    const user = await login('admin@auth.test', 'Passw0rd1', 'SCH-AUTH-TEST');
    assert.equal(user.email, 'admin@auth.test');
    assert.ok(isAuthenticated());
    assert.equal(getCurrentUser().email, 'admin@auth.test');
  });

  test('the session never contains the password hash or salt', async () => {
    await login('admin@auth.test', 'Passw0rd1', 'SCH-AUTH-TEST');
    const current = getCurrentUser();
    assert.equal(current.passwordHash, undefined);
    assert.equal(current.passwordSalt, undefined);
  });

  test('logout clears the session', async () => {
    await login('admin@auth.test', 'Passw0rd1', 'SCH-AUTH-TEST');
    assert.ok(isAuthenticated());
    await logout();
    assert.equal(isAuthenticated(), false);
  });

  test('super_admin logs in with no Admin Key required', async () => {
    const user = await login('super@auth.test', 'Sup3rSecret1', '');
    assert.equal(user.role, 'super_admin');
  });

  test('wrong password is rejected', async () => {
    await assert.rejects(() => login('admin@auth.test', 'wrongpassword', 'SCH-AUTH-TEST'));
  });

  test('wrong Admin Key is rejected even with the right password', async () => {
    await assert.rejects(() => login('admin@auth.test', 'Passw0rd1', 'SCH-WRONG-KEY'));
  });

  test('verifyPassword confirms the current password without creating a session', async () => {
    await logout();
    const ok = await verifyPassword(schoolAdmin.id, 'Passw0rd1');
    const bad = await verifyPassword(schoolAdmin.id, 'not-the-password');
    assert.equal(ok, true);
    assert.equal(bad, false);
    assert.equal(isAuthenticated(), false, 'verifyPassword must not log the user in');
  });

  test('changeOwnPassword requires the correct current password', async () => {
    const loggedIn = await login('admin@auth.test', 'Passw0rd1', 'SCH-AUTH-TEST');
    await assert.rejects(() => changeOwnPassword(loggedIn, 'totally-wrong', 'NewPassw0rd2'));
  });

  test('changeOwnPassword succeeds with correct current password and the new password then works for login', async () => {
    const loggedIn = await login('admin@auth.test', 'Passw0rd1', 'SCH-AUTH-TEST');
    await changeOwnPassword(loggedIn, 'Passw0rd1', 'BrandNewPassw0rd9');
    await logout();
    const relogin = await login('admin@auth.test', 'BrandNewPassw0rd9', 'SCH-AUTH-TEST');
    assert.equal(relogin.email, 'admin@auth.test');
  });

  test('registerUser rejects a weak password', async () => {
    await assert.rejects(
      () => registerUser(superAdmin, { email: 'weak@auth.test', password: '123', role: 'teacher', schoolId: 'SCH-AUTH-TEST', name: 'Weak' }),
      /password/i
    );
  });
});

describe('core/auth.js — login rate limiting', () => {
  test('5 failed logins lock the account out', async () => {
    const email = 'lockout-target-2@auth.test'; 
    for (let i = 0; i < 5; i++) {
      await assert.rejects(() => login(email, 'wrong', 'SCH-AUTH-TEST'));
    }
    await assert.rejects(() => login(email, 'wrong', 'SCH-AUTH-TEST'), /Too many failed attempts/);
  });

  test('a locked-out email stays locked even with the correct password', async () => {
    for (let i = 0; i < 5; i++) {
      await assert.rejects(() => login('admin@auth.test', 'wrong-on-purpose', 'SCH-AUTH-TEST'));
    }
    await assert.rejects(
      () => login('admin@auth.test', 'BrandNewPassw0rd9', 'SCH-AUTH-TEST'),
      /Too many failed attempts/
    );
  });
});
