import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, PERMISSIONS, MENU_ACCESS, hasPermission, menuFor, canAccessPage } from '../www/core/permissions-matrix.js';

test('every declared application role has an explicit permission and menu definition', () => {
  assert.deepEqual(Object.keys(PERMISSIONS).sort(), [...ROLES].sort());
  assert.deepEqual(Object.keys(MENU_ACCESS).sort(), [...ROLES].sort());
  for (const role of ROLES) {
    assert.ok(Array.isArray(menuFor(role)));
    assert.equal(hasPermission({ role }, 'users', 'superuser'), false);
  }
});

test('platform super admin has platform and school administration permissions', () => {
  const user = { role: 'super_admin' };
  for (const [resource, action] of [['schools','create'],['users','delete'],['settings','edit'],['audit_logs','view']]) {
    assert.equal(hasPermission(user, resource, action), true, `${resource}.${action}`);
  }
});

test('school admin can manage school operations but cannot create payments or access platform schools', () => {
  const user = { role: 'admin' };
  assert.equal(hasPermission(user, 'students', 'create'), true);
  assert.equal(hasPermission(user, 'users', 'create'), true);
  assert.equal(hasPermission(user, 'settings', 'edit'), true);
  assert.equal(hasPermission(user, 'payments', 'create'), false);
  assert.equal(hasPermission(user, 'schools', 'create'), false);
});

test('principal and deputy principal retain distinct payment and SBA authority', () => {
  const principal = { role: 'principal' };
  const deputy = { role: 'deputy_principal' };
  assert.equal(hasPermission(principal, 'payments', 'create'), true);
  assert.equal(hasPermission(deputy, 'payments', 'create'), false);
  assert.equal(hasPermission(deputy, 'payments', 'export'), true);
  assert.equal(hasPermission(principal, 'settings', 'edit'), false);
  assert.equal(hasPermission(deputy, 'settings', 'edit'), false);
  assert.equal(hasPermission(principal, 'sba', 'finalize'), false);
  assert.equal(hasPermission(deputy, 'sba', 'import'), true);
});

test('teacher access excludes finance, user administration and settings', () => {
  const user = { role: 'teacher' };
  for (const resource of ['payments', 'users', 'settings', 'audit_logs']) {
    for (const action of ['view','create','edit','delete','export']) {
      assert.equal(hasPermission(user, resource, action), false, `${resource}.${action}`);
    }
  }
  assert.equal(menuFor('teacher').includes('settings'), false);
});

test('accountant access is limited to finance and reports', () => {
  const user = { role: 'accountant' };
  assert.equal(hasPermission(user, 'payments', 'create'), true);
  assert.equal(hasPermission(user, 'payments', 'export'), true);
  for (const resource of ['marks', 'attendance', 'teachers', 'users', 'settings', 'sba']) {
    assert.equal(hasPermission(user, resource, 'view'), false, resource);
  }
});

test('student permissions are read-only and unknown guardian role fails closed', () => {
  const student = { role: 'student' };
  for (const resource of ['students', 'marks', 'attendance', 'payments', 'reports']) {
    assert.equal(hasPermission(student, resource, 'create'), false, resource);
    assert.equal(hasPermission(student, resource, 'edit'), false, resource);
    assert.equal(hasPermission(student, resource, 'delete'), false, resource);
  }
  assert.equal(hasPermission({ role: 'guardian' }, 'students', 'view'), false);
  assert.deepEqual(menuFor('guardian'), []);
  assert.equal(hasPermission(null, 'students', 'view'), false);
});


test('direct route access follows the same role matrix as navigation menus', () => {
  for (const role of ROLES) {
    const user = { role };
    for (const page of ['dashboard', 'settings', 'schools', 'payments', 'archive', 'my_account']) {
      assert.equal(canAccessPage(user, page), page === 'my_account' || menuFor(role).includes(page), `${role}.${page}`);
    }
  }
  assert.equal(canAccessPage({ role: 'guardian' }, 'dashboard'), false);
  assert.equal(canAccessPage(null, 'dashboard'), false);
});
