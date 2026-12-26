import '../tests/setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';
import { dbPut, dbGet, dbGetAll } from '../www/core/db.js';
import { hashPassword, generateSalt } from '../www/core/auth.js';
import { encryptForSchool } from '../www/security/tenant-encryption.js';
import { deletePayment, getPaymentsForSchool, getPaymentsForStudent, updatePayment } from '../www/modules/payments.js';

test('offline payment deletion is blocked and anonymised payments remain in the school ledger', async () => {
  await resetTestEnvironment();
  const schoolId = 'SCH-OFFLINE-RETENTION-TEST';
  const salt = generateSalt();
  const user = await dbPut('users', {
    id: 'offline-retention-accountant',
    email: 'retention@example.test',
    passwordSalt: salt,
    passwordHash: await hashPassword('Passw0rd1', salt),
    role: 'accountant',
    schoolId,
    active: true
  });

  await dbPut('students', { id: 'student-1', schoolId, firstName: 'Test', lastName: 'Learner' });

  const linkedPayment = await dbPut('payments', {
    id: 'offline-linked-payment',
    schoolId,
    studentId: 'student-1',
    amountEnc: await encryptForSchool(schoolId, '1250'),
    referenceEnc: await encryptForSchool(schoolId, 'REF-KEEP'),
    method: 'cash',
    term: 'Term 3 2026',
    paidAt: '2026-10-01T09:00:00.000Z'
  });

  await assert.rejects(
    () => deletePayment(user, linkedPayment.id, 'Passw0rd1'),
    /Payment deletion is disabled/
  );
  assert.ok(await dbGet('payments', linkedPayment.id), 'payment row must remain');
  const blockedEvent = (await dbGetAll('audit_logs')).find(
    event => event.action === 'payment_delete_blocked' && event.meta?.paymentId === linkedPayment.id
  );
  assert.ok(blockedEvent, 'blocked deletion must be audited');

  await dbPut('payments', {
    ...linkedPayment,
    reversals: [{ id: 'reversal-1', amount: 250, reversal_type: 'refund' }],
    reversedAmount: 250,
    netAmount: 1000
  });
  await assert.rejects(
    () => updatePayment(user, linkedPayment.id, { amount: 2000 }),
    /payment with a reversal or pending reversal request cannot be edited/i
  );

  await dbPut('payments', {
    id: 'offline-anonymised-payment',
    schoolId,
    studentId: null,
    recordedBy: null,
    amountEnc: await encryptForSchool(schoolId, '8750'),
    referenceEnc: null,
    method: 'mpesa',
    term: 'Term 3 2026',
    paidAt: '2026-10-12T10:30:00.000Z',
    anonymizedAt: '2026-12-01T00:00:00.000Z',
    anonymizationVersion: 1
  });

  await assert.rejects(
    () => updatePayment(user, 'offline-anonymised-payment', { amount: 9999 }),
    /Anonymised financial ledger entries are immutable/
  );

  const studentStatement = await getPaymentsForStudent(user, 'student-1');
  assert.ok(studentStatement.every(payment => payment.id !== 'offline-anonymised-payment'));

  const register = await getPaymentsForSchool(user);
  const retained = register.find(payment => payment.id === 'offline-anonymised-payment');
  assert.ok(retained);
  assert.equal(retained.amount, 8750);
  assert.equal(retained.reference, '');
  assert.equal(retained.isAnonymized, true);
  assert.equal(retained.studentId, null);
});
