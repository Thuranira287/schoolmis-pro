import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission, requirePermission, menuFor, ROLES } from '../www/core/rbac.js';

describe('core/rbac.js — permission matrix', () => {
  test('all 7 roles are defined, including deputy_principal and super_admin', () => {
    assert.deepEqual(ROLES, [
      'super_admin',
      'admin',
      'teacher',
      'principal',
      'deputy_principal',
      'accountant',
      'student'
    ]);
  });

  test('super_admin can manage schools and users, but cannot delete payments', () => {
    const superAdmin = { role: 'super_admin' };

    assert.ok(hasPermission(superAdmin, 'schools', 'create'));
    assert.ok(hasPermission(superAdmin, 'schools', 'delete'));
    assert.ok(hasPermission(superAdmin, 'users', 'delete'));

    // Payment management is restricted by the current permission matrix.
    assert.ok(hasPermission(superAdmin, 'payments', 'view'));
    assert.equal(hasPermission(superAdmin, 'payments', 'delete'), false);
  });

  test('only super_admin can manage schools — every other role is denied', () => {
    for (const role of [
      'admin',
      'teacher',
      'principal',
      'deputy_principal',
      'accountant',
      'student'
    ]) {
      assert.equal(
        hasPermission({ role }, 'schools', 'view'),
        false,
        `${role} must not be able to view the schools resource`
      );
      assert.equal(hasPermission({ role }, 'schools', 'create'), false);
    }
  });

  test('teacher can create/edit marks and attendance, but has zero payments access', () => {
    const teacher = { role: 'teacher' };

    assert.ok(hasPermission(teacher, 'marks', 'create'));
    assert.ok(hasPermission(teacher, 'attendance', 'create'));
    assert.equal(hasPermission(teacher, 'payments', 'view'), false);
    assert.equal(hasPermission(teacher, 'payments', 'create'), false);
  });

  test('accountant can manage payments but has zero marks access', () => {
    const accountant = { role: 'accountant' };

    assert.ok(hasPermission(accountant, 'payments', 'create'));
    assert.ok(hasPermission(accountant, 'payments', 'export'));
    assert.ok(hasPermission(accountant, 'payments', 'delete'));
    assert.equal(hasPermission(accountant, 'marks', 'view'), false);
  });

  test('principal and accountant can delete payments; other roles cannot', () => {
    assert.ok(hasPermission({ role: 'accountant' }, 'payments', 'delete'));
    assert.ok(hasPermission({ role: 'principal' }, 'payments', 'delete'));

    for (const role of [
      'admin',
      'super_admin',
      'deputy_principal',
      'teacher',
      'student'
    ]) {
      assert.equal(
        hasPermission({ role }, 'payments', 'delete'),
        false,
        `${role} must not be able to delete payments`
      );
    }
  });

  test('student has scoped view access, but cannot access users or perform restricted actions', () => {
    const student = { role: 'student' };

    for (const resource of ['students', 'marks', 'attendance', 'payments', 'reports']) {
      assert.ok(
        hasPermission(student, resource, 'view'),
        `student should have scoped view access to ${resource}`
      );
    }

    assert.equal(hasPermission(student, 'users', 'view'), false);
    assert.equal(hasPermission(student, 'payments', 'create'), false);
    assert.equal(hasPermission(student, 'marks', 'edit'), false);
    assert.equal(hasPermission(student, 'attendance', 'delete'), false);
  });

  test('requirePermission resolves silently when allowed', async () => {
    await assert.doesNotReject(
      () => requirePermission({ id: 'u1', role: 'admin' }, 'students', 'view')
    );
  });

  test('requirePermission throws when a student attempts a denied action', async () => {
    await assert.rejects(
      () => requirePermission({ id: 'u1', role: 'student' }, 'payments', 'create'),
      /not permitted/
    );
  });

  test('a user with no role at all is denied everything, not granted by default', () => {
    assert.equal(hasPermission({}, 'students', 'view'), false);
    assert.equal(hasPermission(null, 'students', 'view'), false);
  });

  test('menuFor(super_admin) includes the schools and users pages; menuFor(student) does not', () => {
    assert.ok(menuFor('super_admin').includes('schools'));
    assert.ok(menuFor('super_admin').includes('users'));
    assert.ok(!menuFor('student').includes('schools'));
    assert.ok(!menuFor('student').includes('users'));
  });

  test('menuFor an unknown role returns an empty menu, not a crash', () => {
    assert.deepEqual(menuFor('not_a_real_role'), []);
  });
});
