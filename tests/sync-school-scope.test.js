import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { assertRecordsBelongToSchool, assertRemoteRecordBelongsToSchool } from '../www/sync/school-scope.js';

describe('cloud sync tenant boundary guards', () => {
  test('accepts only records with IDs belonging to the active school', () => {
    const records = [
      { id: 'student-1', schoolId: 'SCHOOL-A' },
      { id: 'student-2', schoolId: 'SCHOOL-A' }
    ];
    assert.equal(assertRecordsBelongToSchool(records, 'SCHOOL-A'), records);
  });

  test('blocks records from another school before upload', () => {
    assert.throws(
      () => assertRecordsBelongToSchool([
        { id: 'student-a', schoolId: 'SCHOOL-A' },
        { id: 'student-b', schoolId: 'SCHOOL-B' }
      ], 'SCHOOL-A', 'students'),
      /Unsafe students sync was blocked/
    );
  });

  test('blocks records with missing school context or missing IDs', () => {
    assert.throws(() => assertRecordsBelongToSchool([{ id: '1', schoolId: 'SCHOOL-A' }], null), /school context/);
    assert.throws(() => assertRecordsBelongToSchool([{ schoolId: 'SCHOOL-A' }], 'SCHOOL-A'), /must have an ID/);
    assert.throws(() => assertRecordsBelongToSchool([{ id: '1' }], 'SCHOOL-A'), /must have an ID/);
  });

  test('rejects remote records that claim a different school', () => {
    assert.throws(
      () => assertRemoteRecordBelongsToSchool({ id: 'remote-1', schoolId: 'SCHOOL-B' }, 'SCHOOL-A', 'students'),
      /outside the authenticated school/
    );
  });

  test('accepts a remote record only when its ID and school match', () => {
    const record = { id: 'remote-1', schoolId: 'SCHOOL-A' };
    assert.equal(assertRemoteRecordBelongsToSchool(record, 'SCHOOL-A'), record);
  });
});
