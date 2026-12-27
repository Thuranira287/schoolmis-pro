import '../tests/setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { lastPullKey } from '../www/sync/postgres-sync.js';

test('PostgreSQL pull cursors are isolated by school and store', () => {
  const schoolA = lastPullKey('students', 'SCHOOL-A');
  const schoolB = lastPullKey('students', 'SCHOOL-B');
  const attendance = lastPullKey('attendance', 'SCHOOL-A');

  assert.notEqual(schoolA, schoolB);
  assert.notEqual(schoolA, attendance);
  assert.match(schoolA, /SCHOOL-A_students$/);
  assert.throws(() => lastPullKey('students', ''), /school ID is required/);
});
