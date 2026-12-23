import '../tests/setup.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { dbTransaction, dbGet, dbQueryByIndex } from '../www/core/db.js';

describe('core/db.js — dbTransaction is all-or-nothing', () => {
  test('every write in the transaction is committed together', async () => {
    const value = await dbTransaction(['sba_results', 'audit_logs'], 'readwrite', (tx, done) => {
      tx.objectStore('sba_results').put({ id: 'tx-ok-1', schoolId: 'SCH-TX', assessmentId: 'tx-a', studentId: 's1', state: 'assessed' });
      tx.objectStore('audit_logs').put({ id: 'tx-audit-1', userId: 'u1', action: 'tx_test_ok', timestamp: new Date().toISOString() });
      done('saved');
    });
    assert.equal(value, 'saved');
    assert.ok(await dbGet('sba_results', 'tx-ok-1'));
    assert.ok(await dbGet('audit_logs', 'tx-audit-1'));
  });

  test('a unique-index violation halfway through rolls back the earlier writes in the same transaction', async () => {
    await assert.rejects(() => dbTransaction(['sba_assessments'], 'readwrite', (tx) => {
      tx.objectStore('sba_assessments').put({ id: 'tx-dup-1', schoolId: 'SCH-TX', code: 'SAME', title: 'First' });
      tx.objectStore('sba_assessments').put({ id: 'tx-dup-2', schoolId: 'SCH-TX', code: 'SAME', title: 'Second' });
    }));
    assert.equal(await dbGet('sba_assessments', 'tx-dup-1'), null);
    assert.equal(await dbGet('sba_assessments', 'tx-dup-2'), null);
    assert.equal((await dbQueryByIndex('sba_assessments', 'schoolId', 'SCH-TX')).length, 0);
  });

  test('an explicit failure reported with fail() undoes the writes made before it and keeps its message', async () => {
    await assert.rejects(() => dbTransaction(['sba_results', 'audit_logs'], 'readwrite', (tx, done, fail) => {
      tx.objectStore('sba_results').put({ id: 'tx-fail-1', schoolId: 'SCH-TX', assessmentId: 'tx-a', studentId: 's2', state: 'assessed' });
      const check = tx.objectStore('sba_results').get('does-not-exist');
      check.onsuccess = () => fail(new Error('Results changed while you were working.'));
    }), /Results changed while you were working/);
    assert.equal(await dbGet('sba_results', 'tx-fail-1'), null);
  });

  test('an exception thrown while the work runs undoes everything and is re-raised', async () => {
    await assert.rejects(() => dbTransaction(['sba_results'], 'readwrite', (tx) => {
      tx.objectStore('sba_results').put({ id: 'tx-throw-1', schoolId: 'SCH-TX', assessmentId: 'tx-a', studentId: 's3', state: 'assessed' });
      throw new Error('planning failed');
    }), /planning failed/);
    assert.equal(await dbGet('sba_results', 'tx-throw-1'), null);
  });

  test('a store name that does not exist is refused before anything is opened', async () => {
    await assert.rejects(() => dbTransaction(['no_such_store'], 'readwrite', () => {}), /Unknown store/);
  });
});
