import { test, describe, after, before } from 'node:test';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import request from 'supertest';
import { resetTestEnvironment } from './setup.js';
import { hasPermission } from '../../www/core/permissions-matrix.js';

dotenv.config();

const { default: app } = await import('../src/index.js');
const { withSuperAdminContext, withTenantContext, closePool } = await import('../src/db.js');
const { processDueSchoolArchives } = await import('../src/workers/schoolDeletionArchive.js');

const SUPER_EMAIL = 'super@api.test';
const SUPER_PASSWORD = 'Sup3rSecret1';
const SCHOOL_A = 'SCH-API-TEST-A';
const SCHOOL_B = 'SCH-API-TEST-B';

describe('School MIS Pro API — end-to-end', () => {
  let superToken;
  let adminAToken;
  let adminBToken;
  let accountantToken;
  let studentAId;

  // Fixtures are persistent because append-only subscription audit
  // events reference their users and schools. Never delete them here.
  before(async () => {
    await resetTestEnvironment();
  });

  after(async () => {
    await closePool();
  });

  test('bootstrap refuses to create another super_admin', async () => {
    const res = await request(app)
      .post('/auth/bootstrap')
      .send({
        email: 'someone-else@api.test',
        password: 'Whatever1',
        name: 'Nope'
      });

    assert.equal(res.status, 409);
  });

  test('existing super_admin logs in', async () => {
    const res = await request(app)
      .post('/auth/login')
      .send({
        email: SUPER_EMAIL,
        password: SUPER_PASSWORD
      });

    assert.equal(res.status, 200);
    assert.ok(res.body.token);
    superToken = res.body.token;
  });

  test('both persistent test schools exist', async () => {
    const { rows } = await withSuperAdminContext(client =>
      client.query(
        `SELECT admin_key FROM schools
         WHERE admin_key IN ($1, $2)
         ORDER BY admin_key`,
        [SCHOOL_A, SCHOOL_B]
      )
    );

    assert.deepEqual(
      rows.map(row => row.admin_key),
      [SCHOOL_A, SCHOOL_B]
    );
  });

  test('existing school admins can log in', async () => {
    const loginA = await request(app)
      .post('/auth/login')
      .send({
        email: 'admina@api.test',
        password: 'Passw0rd1',
        schoolId: SCHOOL_A
      });

    const loginB = await request(app)
      .post('/auth/login')
      .send({
        email: 'adminb@api.test',
        password: 'Passw0rd1',
        schoolId: SCHOOL_B
      });

    assert.equal(loginA.status, 200);
    assert.equal(loginB.status, 200);

    adminAToken = loginA.body.token;
    adminBToken = loginB.body.token;
  });

  test('a school admin cannot register another admin account', async () => {
    const res = await request(app)
      .post('/auth/register')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        email: 'sneaky@api.test',
        password: 'Passw0rd1',
        role: 'admin',
        schoolId: SCHOOL_A,
        name: 'Sneaky'
      });

    assert.equal(res.status, 403);
  });

  test('School A creates or reuses its test student', async () => {
    const existing = await withSuperAdminContext(client =>
      client.query(
        `SELECT id FROM students
         WHERE school_id = $1 AND adm_no = $2`,
        [SCHOOL_A, 'API-TEST-A1']
      )
    );

    if (existing.rows.length) {
      studentAId = existing.rows[0].id;
    } else {
      const res = await request(app)
        .post('/students')
        .set('Authorization', `Bearer ${adminAToken}`)
        .send({
          admNo: 'API-TEST-A1',
          firstName: 'Alice',
          lastName: 'Anderson',
          grade: 8,
          class: '8 East'
        });

      assert.equal(res.status, 201);
      studentAId = res.body.id;
    }

    assert.ok(studentAId);
  });

  test('School B cannot see School A student', async () => {
    const list = await request(app)
      .get('/students')
      .set('Authorization', `Bearer ${adminBToken}`);

    assert.equal(
      list.body.results.filter(s => s.adm_no === 'API-TEST-A1').length,
      0
    );

    const direct = await request(app)
      .get(`/students/${studentAId}`)
      .set('Authorization', `Bearer ${adminBToken}`);

    assert.equal(direct.status, 404);
  });

  test('School A can see its own student', async () => {
    const res = await request(app)
      .get(`/students/${studentAId}`)
      .set('Authorization', `Bearer ${adminAToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.adm_no, 'API-TEST-A1');
  });

  test('a request without a token is rejected', async () => {
    const res = await request(app).get('/students');
    assert.equal(res.status, 401);
  });

  test('a request with a garbage token is rejected', async () => {
    const res = await request(app)
      .get('/students')
      .set('Authorization', 'Bearer not-a-real-token');

    assert.equal(res.status, 401);
  });

  test('School A accountant can log in for payment operations', async () => {
    let login = await request(app)
      .post('/auth/login')
      .send({
        email: 'accountant@api.test',
        password: 'Passw0rd1',
        schoolId: SCHOOL_A
      });

    if (login.status !== 200) {
      const created = await request(app)
        .post('/auth/register')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          email: 'accountant@api.test',
          password: 'Passw0rd1',
          role: 'accountant',
          schoolId: SCHOOL_A,
          name: 'API Test Accountant'
        });

      assert.equal(created.status, 201);

      login = await request(app)
        .post('/auth/login')
        .send({
          email: 'accountant@api.test',
          password: 'Passw0rd1',
          schoolId: SCHOOL_A
        });
    }

    assert.equal(login.status, 200);
    accountantToken = login.body.token;
  });

  test('cloud session identity endpoint exposes only the active account identity', async () => {
    const response = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${accountantToken}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.user.role, 'accountant');
    assert.equal(response.body.user.schoolId, SCHOOL_A);
    assert.ok(response.body.user.id);
    assert.equal(Object.hasOwn(response.body.user, 'password_hash'), false);
    assert.equal(Object.hasOwn(response.body.user, 'password_salt'), false);
  });

  test('payment amount round-trips through server-side encryption', async () => {
    const created = await request(app)
      .post('/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: studentAId,
        amount: 15000,
        method: 'mpesa',
        reference: 'QRS789XYZ',
        term: 'Term 2 2026'
      });

    assert.equal(created.status, 201);
    assert.equal(created.body.amount, 15000);
    assert.equal(created.body.reference, 'QRS789XYZ');

    const list = await request(app)
      .get(`/payments/student/${studentAId}`)
      .set('Authorization', `Bearer ${accountantToken}`);

    assert.equal(list.status, 200);
    assert.equal(Number(list.body[0].amount), 15000);

    const deleteAttempt = await request(app)
      .delete(`/payments/${created.body.id}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ confirmPassword: 'Passw0rd1' });

    assert.equal(deleteAttempt.status, 409);
    assert.equal(deleteAttempt.body.code, 'PAYMENT_RETENTION_REQUIRED');

    const retained = await withSuperAdminContext(client =>
      client.query('SELECT id FROM payments WHERE id=$1 AND school_id=$2', [created.body.id, SCHOOL_A])
    );
    assert.equal(retained.rows.length, 1);
  });

  test('anonymised fee payments remain visible in the school ledger without identity links', async () => {
    const created = await request(app)
      .post('/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: studentAId,
        amount: 8750,
        method: 'cash',
        reference: 'PRIVATE-REFERENCE-TO-REMOVE',
        term: 'Term 3 2026'
      });

    assert.equal(created.status, 201);

    const schemaContract = await withSuperAdminContext(client =>
      client.query(
        `SELECT
           (SELECT is_nullable FROM information_schema.columns
             WHERE table_schema='public' AND table_name='payments' AND column_name='student_id') AS student_nullable,
           (SELECT confdeltype FROM pg_constraint
             WHERE conrelid='payments'::regclass
               AND conname='payments_student_id_fkey') AS student_delete_action,
           (SELECT count(*) FROM information_schema.columns
             WHERE table_schema='public' AND table_name='payments'
               AND column_name IN ('anonymized_at','anonymization_version')) AS anonymization_columns`
      )
    );
    assert.equal(schemaContract.rows[0].student_nullable, 'YES');
    assert.equal(schemaContract.rows[0].student_delete_action, 'r');
    assert.equal(Number(schemaContract.rows[0].anonymization_columns), 2);

    await assert.rejects(() =>
      withSuperAdminContext(client =>
        client.query(
          'UPDATE payments SET anonymized_at=now() WHERE id=$1',
          [created.body.id]
        )
      )
    );

    await withSuperAdminContext(client =>
      client.query(
        `UPDATE payments
            SET student_id=NULL,
                recorded_by=NULL,
                reference_enc=NULL,
                anonymized_at=now(),
                anonymization_version=1
          WHERE id=$1 AND school_id=$2`,
        [created.body.id, SCHOOL_A]
      )
    );

    const register = await request(app)
      .get('/payments')
      .set('Authorization', `Bearer ${accountantToken}`);

    assert.equal(register.status, 200);
    const anonymised = register.body.find(row => row.id === created.body.id);
    assert.ok(anonymised);
    assert.equal(anonymised.is_anonymized, true);
    assert.equal(anonymised.student_id, null);
    assert.equal(anonymised.recorded_by, null);
    assert.equal(anonymised.reference, '');
    assert.equal(anonymised.amount, 8750);
    assert.equal(anonymised.method, 'cash');
    assert.equal(anonymised.term, 'Term 3 2026');
    assert.ok(anonymised.paid_at);

    const anonymisedReversal = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 8750,
        reversalType: 'refund',
        reasonCode: 'other',
        idempotencyKey: '22222222-2222-4222-8222-222222222222',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(anonymisedReversal.status, 201);

    const afterAnonymisedReversal = await request(app)
      .get('/payments')
      .set('Authorization', `Bearer ${accountantToken}`);
    const retainedLedgerRow = afterAnonymisedReversal.body.find(row => row.id === created.body.id);
    assert.equal(retainedLedgerRow.student_id, null);
    assert.equal(retainedLedgerRow.reference, '');
    assert.equal(retainedLedgerRow.amount, 8750);
    assert.equal(retainedLedgerRow.reversed_amount, 8750);
    assert.equal(retainedLedgerRow.net_amount, 0);
    assert.equal(retainedLedgerRow.reversals.length, 1);
  });

  test('payment reversals support partial/full entries, idempotency, and immutable originals', async () => {
    const created = await request(app)
      .post('/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: studentAId,
        amount: 5000,
        method: 'cash',
        reference: 'REVERSAL-TEST-ORIGINAL',
        term: 'Term 1 2027'
      });
    assert.equal(created.status, 201);

    const originalBefore = await withSuperAdminContext(client =>
      client.query(
        'SELECT amount_enc, reference_enc, student_id, paid_at FROM payments WHERE id=$1',
        [created.body.id]
      )
    );

    const partialCorrection = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 1500,
        reversalType: 'correction',
        reasonCode: 'data_entry_error',
        idempotencyKey: '99999999-9999-4999-8999-999999999999',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(partialCorrection.status, 400);

    const failedReauth = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 1500,
        reversalType: 'refund',
        reasonCode: 'overpayment',
        idempotencyKey: '33333333-3333-4333-8333-333333333333',
        confirmPassword: 'incorrect-password'
      });
    assert.equal(failedReauth.status, 401);
    const failedReauthAudit = await withSuperAdminContext(client =>
      client.query(
        `SELECT count(*)::int AS count FROM audit_logs
          WHERE school_id=$1 AND action='payment_reversal_reauth_failed'`,
        [SCHOOL_A]
      )
    );
    assert.ok(failedReauthAudit.rows[0].count >= 1);

    const first = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 1500,
        reversalType: 'refund',
        reasonCode: 'overpayment',
        idempotencyKey: '33333333-3333-4333-8333-333333333333',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(first.status, 201);
    assert.equal(first.body.reversal.amount, 1500);

    const actorLedger = await withSuperAdminContext(client => client.query(
      `SELECT r.actor_user_id, r.actor_ref, m.actor_user_id_enc
         FROM payment_reversals r
         JOIN payment_reversal_actor_identity m
           ON m.school_id = r.school_id AND m.actor_ref = r.actor_ref
        WHERE r.id = $1 AND r.school_id = $2`,
      [first.body.reversal.id, SCHOOL_A]
    ));
    assert.equal(actorLedger.rows.length, 1);
    assert.equal(actorLedger.rows[0].actor_user_id, null);
    assert.ok(actorLedger.rows[0].actor_ref);
    const accountantActor = await withSuperAdminContext(client => client.query(
      'SELECT id FROM users WHERE email=$1 AND school_id=$2 LIMIT 1',
      ['accountant@api.test', SCHOOL_A]
    ));
    assert.equal(accountantActor.rows.length, 1);
    assert.notEqual(actorLedger.rows[0].actor_user_id_enc, accountantActor.rows[0].id);
    const crossTenantActorMap = await withTenantContext(
      { schoolId: SCHOOL_B, isSuperAdmin: false },
      client => client.query(
        'SELECT actor_ref FROM payment_reversal_actor_identity WHERE school_id=$1',
        [SCHOOL_A]
      )
    );
    assert.equal(crossTenantActorMap.rows.length, 0);
    const { decryptForSchool } = await import('../src/utils/encryption.js');
    assert.equal(
      decryptForSchool(SCHOOL_A, actorLedger.rows[0].actor_user_id_enc),
      accountantActor.rows[0].id
    );
    const reversalAudit = await withSuperAdminContext(client => client.query(
      `SELECT user_id, meta FROM audit_logs
        WHERE school_id=$1 AND action='payment_reversed'
          AND meta->>'reversalId'=$2 LIMIT 1`,
      [SCHOOL_A, first.body.reversal.id]
    ));
    assert.equal(reversalAudit.rows.length, 1);
    assert.equal(reversalAudit.rows[0].user_id, null);
    const reversalAuditMeta = typeof reversalAudit.rows[0].meta === 'string'
      ? JSON.parse(reversalAudit.rows[0].meta)
      : reversalAudit.rows[0].meta;
    assert.equal(reversalAuditMeta.actorRef, actorLedger.rows[0].actor_ref);

    const replay = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 1500,
        reversalType: 'refund',
        reasonCode: 'overpayment',
        idempotencyKey: '33333333-3333-4333-8333-333333333333',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.idempotentReplay, true);
    assert.equal(replay.body.reversal.id, first.body.reversal.id);

    const conflictingReplay = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 1499,
        reversalType: 'refund',
        reasonCode: 'overpayment',
        idempotencyKey: '33333333-3333-4333-8333-333333333333',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(conflictingReplay.status, 409);

    const second = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 3500,
        reversalType: 'refund',
        reasonCode: 'overpayment',
        idempotencyKey: '44444444-4444-4444-8444-444444444444',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(second.status, 201);

    const excessive = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 0.01,
        reversalType: 'refund',
        reasonCode: 'other',
        idempotencyKey: '55555555-5555-4555-8555-555555555555',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(excessive.status, 409);

    await assert.rejects(() => withSuperAdminContext(client =>
      client.query('UPDATE payments SET amount_enc=$1 WHERE id=$2',
        ['tampered-encrypted-amount', created.body.id])
    ));

    const statement = await request(app)
      .get(`/payments/student/${studentAId}`)
      .set('Authorization', `Bearer ${accountantToken}`);
    const statementRow = statement.body.find(row => row.id === created.body.id);
    assert.equal(statementRow.amount, 5000);
    assert.equal(statementRow.reversed_amount, 5000);
    assert.equal(statementRow.net_amount, 0);
    assert.equal(statementRow.reversals.length, 2);

    const originalAfter = await withSuperAdminContext(client =>
      client.query(
        'SELECT amount_enc, reference_enc, student_id, paid_at FROM payments WHERE id=$1',
        [created.body.id]
      )
    );
    assert.deepEqual(originalAfter.rows[0], originalBefore.rows[0]);

    await assert.rejects(() => withSuperAdminContext(client =>
      client.query('UPDATE payment_reversals SET reason_code=$1 WHERE id=$2',
        ['other', first.body.reversal.id])
    ));
    await assert.rejects(() => withSuperAdminContext(client =>
      client.query('DELETE FROM payment_reversals WHERE id=$1', [first.body.reversal.id])
    ));

    const tenantEraseAttempt = await withTenantContext(
      { schoolId: SCHOOL_A, isSuperAdmin: false },
      client => client.query(
        'DELETE FROM payment_reversal_actor_identity WHERE school_id=$1 AND actor_ref=$2 RETURNING actor_ref',
        [SCHOOL_A, actorLedger.rows[0].actor_ref]
      )
    );
    assert.equal(tenantEraseAttempt.rows.length, 0);
    await withSuperAdminContext(async client => {
      await client.query(
        "SELECT set_config('app.allow_payment_actor_mapping_erase','true',true)"
      );
      await client.query(
        'DELETE FROM payment_reversal_actor_identity WHERE school_id=$1 AND actor_ref=$2',
        [SCHOOL_A, actorLedger.rows[0].actor_ref]
      );
    });
    const retainedReversal = await withSuperAdminContext(client => client.query(
      'SELECT actor_user_id, actor_ref, amount_enc FROM payment_reversals WHERE id=$1',
      [first.body.reversal.id]
    ));
    assert.equal(retainedReversal.rows[0].actor_user_id, null);
    assert.equal(retainedReversal.rows[0].actor_ref, actorLedger.rows[0].actor_ref);
    const replayWithoutMapping = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 1500,
        reversalType: 'refund',
        reasonCode: 'overpayment',
        idempotencyKey: '33333333-3333-4333-8333-333333333333',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(replayWithoutMapping.status, 409);
  });

  test('full payment correction atomically creates and links one replacement receipt', async () => {
    const created = await request(app)
      .post('/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: studentAId,
        amount: 5000,
        method: 'cash',
        reference: 'CORRECTION-ORIGINAL',
        term: 'Term 1 2027'
      });
    assert.equal(created.status, 201);

    const correctionRequest = {
      amount: 5000,
      reversalType: 'correction',
      reasonCode: 'data_entry_error',
      replacementPayment: {
        amount: 4200,
        method: 'mpesa',
        reference: 'CORRECTION-REPLACEMENT',
        term: 'Term 2 2027'
      },
      idempotencyKey: 'abababab-abab-4bab-8bab-abababababab',
      confirmPassword: 'Passw0rd1'
    };

    const corrected = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send(correctionRequest);
    assert.equal(corrected.status, 201);
    assert.equal(corrected.body.reversal.reversal_type, 'correction');
    assert.equal(corrected.body.replacementPayment.amount, 4200);
    assert.equal(corrected.body.replacementPayment.method, 'mpesa');
    assert.equal(corrected.body.replacementPayment.corrects_payment_id, created.body.id);
    assert.equal(
      corrected.body.reversal.replacement_payment_id,
      corrected.body.replacementPayment.id
    );

    const replay = await request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send(correctionRequest);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.idempotentReplay, true);
    assert.equal(
      replay.body.replacementPayment.id,
      corrected.body.replacementPayment.id
    );

    const linked = await withSuperAdminContext(client => client.query(
      `SELECT p.id, p.student_id, p.corrects_payment_id, p.amount_enc,
              r.replacement_payment_id, r.reversal_type
         FROM payments p
         JOIN payment_reversals r
           ON r.school_id = p.school_id
          AND r.payment_id = p.corrects_payment_id
        WHERE p.id = $1 AND p.school_id = $2`,
      [corrected.body.replacementPayment.id, SCHOOL_A]
    ));
    assert.equal(linked.rows.length, 1);
    assert.equal(linked.rows[0].student_id, studentAId);
    assert.equal(linked.rows[0].corrects_payment_id, created.body.id);
    assert.equal(linked.rows[0].replacement_payment_id, corrected.body.replacementPayment.id);
    assert.equal(linked.rows[0].reversal_type, 'correction');

    const replacementCount = await withSuperAdminContext(client => client.query(
      'SELECT count(*)::int AS count FROM payments WHERE school_id=$1 AND corrects_payment_id=$2',
      [SCHOOL_A, created.body.id]
    ));
    assert.equal(replacementCount.rows[0].count, 1);

    await assert.rejects(() => withSuperAdminContext(client =>
      client.query(
        'UPDATE payments SET corrects_payment_id=NULL WHERE id=$1',
        [corrected.body.replacementPayment.id]
      )
    ));
  });

  test('only Principal and Accountant have the payment reversal capability', () => {
    assert.equal(hasPermission({ role: 'principal' }, 'payments', 'reverse'), true);
    assert.equal(hasPermission({ role: 'accountant' }, 'payments', 'reverse'), true);
    for (const role of ['admin', 'deputy_principal', 'teacher', 'student', 'super_admin']) {
      assert.equal(hasPermission({ role }, 'payments', 'reverse'), false);
    }
  });

  test('payment reversal permission is limited to principal and accountant roles', async () => {
    const denied = await request(app)
      .post('/payments/00000000-0000-4000-8000-000000000001/reversals')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        amount: 1,
        reversalType: 'refund',
        reasonCode: 'other',
        idempotencyKey: '66666666-6666-4666-8666-666666666666',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(denied.status, 403);
  });

  test('concurrent reversals cannot exceed the original receipt amount', async () => {
    const created = await request(app)
      .post('/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: studentAId,
        amount: 5000,
        method: 'bank',
        reference: 'CONCURRENT-REVERSAL-TEST',
        term: 'Term 2 2027'
      });
    assert.equal(created.status, 201);

    const submit = (amount, idempotencyKey) => request(app)
      .post(`/payments/${created.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount,
        reversalType: 'refund',
        reasonCode: 'other',
        idempotencyKey,
        confirmPassword: 'Passw0rd1'
      });

    const results = await Promise.all([
      submit(4000, '77777777-7777-4777-8777-777777777777'),
      submit(2000, '88888888-8888-4888-8888-888888888888')
    ]);
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);

    const ledger = await request(app)
      .get('/payments')
      .set('Authorization', `Bearer ${accountantToken}`);
    const row = ledger.body.find(payment => payment.id === created.body.id);
    assert.equal(row.amount, 5000);
    assert.equal(row.reversed_amount, 4000);
    assert.equal(row.net_amount, 1000);
  });

  test('super_admin changes School A subscription plan', async () => {
    const res = await request(app)
      .post(`/schools/${SCHOOL_A}/subscription-reset`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ plan: 'premium' });

    assert.equal(res.status, 200);
    assert.equal(res.body.school.plan, 'premium');
  });

  test('a school admin cannot change its own school plan', async () => {
    const res = await request(app)
      .post(`/schools/${SCHOOL_A}/subscription-reset`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ plan: 'basic' });

    assert.equal(res.status, 403);
  });

  test('suspension requires the super_admin password', async () => {
    const wrongPw = await request(app)
      .patch(`/schools/${SCHOOL_B}/status`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        status: 'suspended',
        confirmPassword: 'wrong-password'
      });

    assert.equal(wrongPw.status, 401);

    const rightPw = await request(app)
      .patch(`/schools/${SCHOOL_B}/status`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        status: 'suspended',
        confirmPassword: SUPER_PASSWORD
      });

    assert.equal(rightPw.status, 200);
    assert.equal(rightPw.body.status, 'suspended');
  });



  test('failed status reauthentication is durably audited', async () => {
    const response = await request(app)
      .patch(`/schools/${SCHOOL_B}/status`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        status: 'suspended',
        confirmPassword: 'incorrect-password'
      });

    assert.equal(response.status, 401);

    const actor = await withSuperAdminContext(client =>
      client.query(
        'SELECT id FROM users WHERE email = $1',
        [SUPER_EMAIL]
      )
    );

    assert.equal(actor.rows.length, 1);

    const audit = await withSuperAdminContext(client =>
      client.query(
        `SELECT action, meta
         FROM audit_logs
         WHERE school_id = $1
           AND user_id = $2
           AND action = 'school_status_reauth_failed'
         ORDER BY timestamp DESC
         LIMIT 1`,
        [SCHOOL_B, actor.rows[0].id]
      )
    );

    assert.equal(audit.rows.length, 1);
    assert.equal(
      audit.rows[0].action,
      'school_status_reauth_failed'
    );

    const meta = typeof audit.rows[0].meta === 'string'
      ? JSON.parse(audit.rows[0].meta)
      : audit.rows[0].meta;

    assert.equal(meta.attemptedStatus, 'suspended');
  });

  test('status changes keep active flag consistent', async () => {
    const suspended = await withSuperAdminContext(client =>
      client.query(
        `SELECT status, active
         FROM schools
         WHERE admin_key = $1`,
        [SCHOOL_B]
      )
    );

    assert.equal(suspended.rows[0].status, 'suspended');
    assert.equal(suspended.rows[0].active, false);
  });

  test('paid school cannot be marked trial_expired', async () => {
    const response = await request(app)
      .patch(`/schools/${SCHOOL_A}/status`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        status: 'trial_expired',
        confirmPassword: SUPER_PASSWORD
      });

    assert.equal(response.status, 400);

    const school = await withSuperAdminContext(client =>
      client.query(
        `SELECT plan, status, active
         FROM schools
         WHERE admin_key = $1`,
        [SCHOOL_A]
      )
    );

    assert.equal(school.rows[0].plan, 'premium');
    assert.equal(school.rows[0].status, 'active');
    assert.equal(school.rows[0].active, true);
  });

  test('a user from a suspended school cannot log in', async () => {
    const existing = await withSuperAdminContext(client =>
      client.query(
        `SELECT id FROM users WHERE email = $1`,
        ['teacherb@api.test']
      )
    );

    if (!existing.rows.length) {
      const created = await request(app)
        .post('/auth/register')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          email: 'teacherb@api.test',
          password: 'Passw0rd1',
          role: 'teacher',
          schoolId: SCHOOL_B,
          name: 'Teacher B'
        });

      assert.equal(created.status, 201);
    }

    const login = await request(app)
      .post('/auth/login')
      .send({
        email: 'teacherb@api.test',
        password: 'Passw0rd1',
        schoolId: SCHOOL_B
      });

    assert.equal(login.status, 403);
  });

  test('reactivating School B restores user login', async () => {
    const reactivate = await request(app)
      .patch(`/schools/${SCHOOL_B}/status`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        status: 'active',
        confirmPassword: SUPER_PASSWORD
      });

    assert.equal(reactivate.status, 200);

    const login = await request(app)
      .post('/auth/login')
      .send({
        email: 'teacherb@api.test',
        password: 'Passw0rd1',
        schoolId: SCHOOL_B
      });

    assert.equal(login.status, 200);
  });
  test('school deletion request is notified, scheduled, enforced, and restorable', async () => {
    const archivedPayment = await request(app)
      .post('/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: studentAId,
        amount: 2600,
        method: 'cash',
        reference: 'ARCHIVE-REVERSAL-FIXTURE',
        term: 'Term 1 2027'
      });
    assert.equal(archivedPayment.status, 201);
    const archivedReversal = await request(app)
      .post(`/payments/${archivedPayment.body.id}/reversals`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 600,
        reversalType: 'refund',
        reasonCode: 'other',
        idempotencyKey: 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
        confirmPassword: 'Passw0rd1'
      });
    assert.equal(archivedReversal.status, 201);
    const submitted = await request(app)
      .post('/school-deletion/request')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ reason: 'API integration test deletion request.' });
    assert.equal(submitted.status, 201);
    assert.equal(submitted.body.request.status, 'requested');
    const requestId = submitted.body.request.id;

    const queue = await request(app)
      .get('/school-deletion/requests')
      .set('Authorization', `Bearer ${superToken}`);
    assert.equal(queue.status, 200);
    assert.ok(queue.body.some(item => item.id === requestId));

    const initiated = await request(app)
      .post(`/school-deletion/requests/${requestId}/initiate`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({});
    assert.equal(initiated.status, 200);
    assert.equal(initiated.body.request.status, 'notice_period');

    const adminNotifications = await request(app)
      .get('/school-deletion/notifications')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(adminNotifications.status, 200);
    const notice = adminNotifications.body.find(item =>
      item.notification_type === 'school_deletion_notice' &&
      item.reference_id === requestId
    );
    assert.ok(notice);

    const accountantNotifications = await request(app)
      .get('/school-deletion/notifications')
      .set('Authorization', `Bearer ${accountantToken}`);
    assert.equal(accountantNotifications.status, 403);

    const accountantMarkRead = await request(app)
      .patch(`/school-deletion/notifications/${notice.id}/read`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({});
    assert.equal(accountantMarkRead.status, 403);

    await withSuperAdminContext(client => client.query(
      `UPDATE schools SET deletion_status='notice_period',
         deletion_blocked_at=now()-interval '1 second',
         deletion_recovery_expires_at=now()-interval '30 days'
       WHERE admin_key=$1`,
      [SCHOOL_A]
    ));
    await withSuperAdminContext(client => client.query(
      `UPDATE school_deletion_requests SET status='notice_period',
         access_blocked_at=now()-interval '1 second',
         recovery_expires_at=now()-interval '30 days'
       WHERE id=$1`,
      [requestId]
    ));

    const archiveGuardian = await withSuperAdminContext(client => client.query(
      `INSERT INTO guardians(school_id,name,phone,email,relation)
       VALUES($1,'Archive Recovery Fixture','+254700009991','archive-fixture@api.test','Parent')
       RETURNING id`,
      [SCHOOL_A]
    ));
    const guardianId = archiveGuardian.rows[0].id;

    const reversalCountBeforeArchive = await withSuperAdminContext(client => client.query(
      'SELECT count(*)::int AS count FROM payment_reversals WHERE school_id=$1',
      [SCHOOL_A]
    ));

    const workerResult = await processDueSchoolArchives();
    assert.equal(workerResult.archived, 1);

    const recoveryWindow = await withSuperAdminContext(client => client.query(
      `SELECT a.created_at, r.recovery_expires_at,
              s.deletion_recovery_expires_at,
              (r.recovery_expires_at = a.created_at + interval '1 year') AS full_year_from_archive,
              (s.deletion_recovery_expires_at = r.recovery_expires_at) AS school_deadline_matches
         FROM school_deletion_archives a
         JOIN school_deletion_requests r ON r.id = a.request_id
         JOIN schools s ON s.admin_key = r.school_id
        WHERE r.id = $1`,
      [requestId]
    ));
    assert.equal(recoveryWindow.rows.length, 1);
    assert.equal(recoveryWindow.rows[0].full_year_from_archive, true);
    assert.equal(recoveryWindow.rows[0].school_deadline_matches, true);
    assert.ok(
      new Date(recoveryWindow.rows[0].recovery_expires_at) >
      new Date(recoveryWindow.rows[0].created_at)
    );

    const blocked = await request(app)
      .get('/schools')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'SCHOOL_DELETION_ACCESS_BLOCKED');

    const forbiddenArchive = await request(app)
      .post(`/school-deletion/requests/${requestId}/archive`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({});
    assert.equal(forbiddenArchive.status, 403);

    const tenantArchiveVisibility = await withTenantContext(
      { schoolId: SCHOOL_A, isSuperAdmin: false },
      client => client.query('SELECT id FROM school_deletion_archives WHERE request_id=$1',[requestId])
    );
    assert.equal(tenantArchiveVisibility.rows.length, 0);

    const archived = await request(app)
      .post(`/school-deletion/requests/${requestId}/archive`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({});
    assert.equal(archived.status, 200);
    assert.equal(archived.body.archive.alreadyArchived, true);
    assert.ok(archived.body.archive.id);
    assert.ok(archived.body.archive.recordCounts.students >= 1);
    assert.equal(
      archived.body.archive.recordCounts.payment_reversals,
      reversalCountBeforeArchive.rows[0].count
    );
    assert.ok(archived.body.archive.recordCounts.payment_reversal_actor_identity >= 1);

    const duplicateArchive = await request(app)
      .post(`/school-deletion/requests/${requestId}/archive`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({});
    assert.equal(duplicateArchive.status, 200);
    assert.equal(duplicateArchive.body.archive.alreadyArchived, true);

    const archiveRecord = await withSuperAdminContext(client => client.query(
      `SELECT iv,auth_tag,ciphertext,record_counts
       FROM school_deletion_archives WHERE request_id=$1`,
      [requestId]
    ));
    const originalCiphertext = Buffer.from(archiveRecord.rows[0].ciphertext);
    const tamperedCiphertext = Buffer.from(originalCiphertext);
    tamperedCiphertext[0] ^= 1;
    await withSuperAdminContext(client => client.query(
      'UPDATE school_deletion_archives SET ciphertext=$1 WHERE request_id=$2',
      [tamperedCiphertext,requestId]
    ));
    const tamperedRestore = await request(app)
      .post(`/school-deletion/requests/${requestId}/restore`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({});
    assert.equal(tamperedRestore.status, 500);
    await withSuperAdminContext(client => client.query(
      'UPDATE school_deletion_archives SET ciphertext=$1 WHERE request_id=$2',
      [originalCiphertext,requestId]
    ));

    const archiveMetadata = await withSuperAdminContext(client => client.query(
      `SELECT octet_length(iv) AS iv_length, octet_length(auth_tag) AS tag_length,
              octet_length(ciphertext) AS ciphertext_length, record_counts
       FROM school_deletion_archives WHERE request_id=$1`,
      [requestId]
    ));
    assert.equal(Number(archiveMetadata.rows[0].iv_length),12);
    assert.equal(Number(archiveMetadata.rows[0].tag_length),16);
    assert.ok(Number(archiveMetadata.rows[0].ciphertext_length)>32);
    assert.ok(Number(archiveMetadata.rows[0].record_counts.students)>=1);
    await withSuperAdminContext(client => client.query(
      'DELETE FROM guardians WHERE id=$1 AND school_id=$2',[guardianId,SCHOOL_A]
    ));

    const archivedActorMap = await withSuperAdminContext(client => client.query(
      `SELECT actor_ref, actor_user_id_enc
         FROM payment_reversal_actor_identity
        WHERE school_id=$1 AND actor_ref=(
          SELECT actor_ref FROM payment_reversals WHERE id=$2 AND school_id=$1
        )`,
      [SCHOOL_A, archivedReversal.body.reversal.id]
    ));
    assert.equal(archivedActorMap.rows.length, 1);
    await withSuperAdminContext(async client => {
      await client.query(
        "SELECT set_config('app.allow_payment_actor_mapping_erase','true',true)"
      );
      await client.query(
        'DELETE FROM payment_reversal_actor_identity WHERE school_id=$1 AND actor_ref=$2',
        [SCHOOL_A, archivedActorMap.rows[0].actor_ref]
      );
    });

    const restored = await request(app)
      .post(`/school-deletion/requests/${requestId}/restore`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({});
    assert.equal(restored.status, 200);
    assert.equal(restored.body.status, 'restored');
    assert.ok(restored.body.recovery.archiveId);
    assert.ok(restored.body.recovery.restoredRows >= 1);
    const recoveredActorMap = await withSuperAdminContext(client => client.query(
      'SELECT actor_user_id_enc FROM payment_reversal_actor_identity WHERE school_id=$1 AND actor_ref=$2',
      [SCHOOL_A, archivedActorMap.rows[0].actor_ref]
    ));
    assert.equal(recoveredActorMap.rows.length, 1);
    const { decryptForSchool: decryptRecoveredActor } = await import('../src/utils/encryption.js');
    const recoveredReversalActor = await withSuperAdminContext(client => client.query(
      'SELECT id FROM payment_reversals WHERE id=$1 AND school_id=$2',
      [archivedReversal.body.reversal.id, SCHOOL_A]
    ));
    assert.equal(recoveredReversalActor.rows.length, 1);
    const archivedActorAccount = await withSuperAdminContext(client => client.query(
      'SELECT id FROM users WHERE email=$1 AND school_id=$2 LIMIT 1',
      ['accountant@api.test', SCHOOL_A]
    ));
    assert.equal(
      decryptRecoveredActor(SCHOOL_A, recoveredActorMap.rows[0].actor_user_id_enc),
      archivedActorAccount.rows[0].id
    );
    const recoveredGuardian = await withSuperAdminContext(client => client.query(
      'SELECT name,phone FROM guardians WHERE id=$1 AND school_id=$2',[guardianId,SCHOOL_A]
    ));
    assert.equal(recoveredGuardian.rows[0].name,'Archive Recovery Fixture');
    assert.equal(recoveredGuardian.rows[0].phone,'+254700009991');

    const login = await request(app)
      .post('/auth/login')
      .send({ email: 'admina@api.test', password: 'Passw0rd1', schoolId: SCHOOL_A });
    assert.equal(login.status, 200);
  });

});
