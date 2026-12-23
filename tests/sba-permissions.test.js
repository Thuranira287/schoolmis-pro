import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission, menuFor, SBA_ACTIONS } from '../www/core/permissions-matrix.js';

describe('SBA permissions — who may do what with SBA Results', () => {
  test('an administrator may manage assessments, import, review, finalize and export', () => {
    for (const action of ['view', 'create', 'edit', 'delete', 'export', 'import', 'finalize']) {
      assert.equal(hasPermission({ role: 'admin' }, 'sba', action), true, `admin ${action}`);
    }
  });

  test('a principal may view and export school-level analysis but cannot import, edit or finalize', () => {
    const principal = { role: 'principal' };
    assert.equal(hasPermission(principal, 'sba', 'view'), true);
    assert.equal(hasPermission(principal, 'sba', 'export'), true);
    for (const action of ['create', 'edit', 'delete', 'import', 'finalize']) {
      assert.equal(hasPermission(principal, 'sba', action), false, `principal ${action}`);
    }
  });

  test('a teacher may import, correct and export results but cannot finalize or delete', () => {
    const teacher = { role: 'teacher' };
    for (const action of ['view', 'create', 'edit', 'import', 'export']) {
      assert.equal(hasPermission(teacher, 'sba', action), true, `teacher ${action}`);
    }
    assert.equal(hasPermission(teacher, 'sba', 'finalize'), false);
    assert.equal(hasPermission(teacher, 'sba', 'delete'), false);
  });

  test('an accountant and a student have no SBA access at all', () => {
    for (const role of ['accountant', 'student']) {
      for (const action of SBA_ACTIONS) {
        assert.equal(hasPermission({ role }, 'sba', action), false, `${role} ${action}`);
      }
    }
  });

  test('only a super administrator and an administrator can finalize or reopen an assessment', () => {
    const finalizers = ['super_admin', 'admin', 'principal', 'teacher', 'accountant', 'student']
      .filter(role => hasPermission({ role }, 'sba', 'finalize'));
    assert.deepEqual(finalizers.sort(), ['admin', 'super_admin']);
  });

  test('the SBA Results menu entry is shown only to roles that can use it', () => {
    assert.ok(menuFor('admin').includes('sba'));
    assert.ok(menuFor('principal').includes('sba'));
    assert.ok(menuFor('teacher').includes('sba'));
    assert.ok(!menuFor('accountant').includes('sba'));
    assert.ok(!menuFor('student').includes('sba'));
  });

  test('an unknown role or missing user is denied SBA actions by default', () => {
    assert.equal(hasPermission({ role: 'visitor' }, 'sba', 'view'), false);
    assert.equal(hasPermission(null, 'sba', 'view'), false);
  });
});
