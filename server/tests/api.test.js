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
  let principalToken;
  let deputyToken;
  let teacherToken;
  let studentToken;
  let studentAId;
  let schoolAName;
  let studentAFullName;
  let studentAAdmissionNo;

  before(async () => {
    await resetTestEnvironment();
  });

  after(async () => {
    await closePool();
  });

  test('bootstrap requires the configured owner secret and refuses a second super_admin', async () => {
    const payload = {
      email: 'someone-else@api.test',
      password: 'Whatever1',
      name: 'Nope'
    };

    const missing = await request(app).post('/auth/bootstrap').send(payload);
    assert.equal(missing.status, 403);

    const incorrect = await request(app)
      .post('/auth/bootstrap')
      .set('x-bootstrap-secret', 'incorrect-test-secret')
      .send(payload);
    assert.equal(incorrect.status, 403);

    const authorized = await request(app)
      .post('/auth/bootstrap')
      .set('x-bootstrap-secret', process.env.SUPER_ADMIN_BOOTSTRAP_SECRET)
      .send(payload);
    assert.equal(authorized.status, 409);
  });

  test('temporary database diagnostic requires the bootstrap secret and returns sanitized connection metadata', async () => {
    const previousSecret = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const diagnosticSecret = 'test-only-database-diagnostic-secret-2027';
    process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = diagnosticSecret;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    try {
      const denied = await request(app).get('/diagnostics/database');
      assert.equal(denied.status, 403);

      const response = await request(app)
        .get('/diagnostics/database')
        .set('x-bootstrap-secret', diagnosticSecret);

      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.ok(response.body.databaseHost);
      assert.ok(response.body.configuredDatabase);
      assert.ok(response.body.database_name);
      assert.ok(response.body.database_role);
      assert.ok(response.body.search_path);
      assert.equal(typeof response.body.public_deletion_requests_exists, 'boolean');
      assert.equal(typeof response.body.public_deletion_archives_exists, 'boolean');
      assert.equal(typeof response.body.visible_deletion_requests_exists, 'boolean');
      assert.equal(typeof response.body.visible_deletion_archives_exists, 'boolean');
      assert.equal(typeof response.body.migration_ledger_exists, 'boolean');
      assert.equal(response.headers['cache-control'], 'no-store');
      const serialized = JSON.stringify(response.body);
      assert.equal(serialized.includes(diagnosticSecret), false);
      assert.equal(serialized.includes(process.env.DATABASE_URL), false);
      assert.equal(Object.hasOwn(response.body, 'password'), false);
    } finally {
      if (previousSecret === undefined) delete process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
      else process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = previousSecret;
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
    }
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
    assert.equal(loginA.headers['cache-control'], 'no-store');
    assert.notEqual(loginA.body.token, loginB.body.token);
    assert.equal(loginA.body.user.password_hash, undefined);
    assert.equal(loginA.body.user.password_salt, undefined);
    assert.equal(loginA.body.user.school_id, SCHOOL_A, 'school admin retains the visible school Admin Key context');
    assert.equal(JSON.stringify(loginA.body).includes('Passw0rd1'), false);

    adminAToken = loginA.body.token;
    adminBToken = loginB.body.token;
  });

  test('Super Admin owns plan pricing and the configured price governs school payment activation', async () => {
    const forbiddenUpdate = await request(app)
      .put('/subscriptions/plans/basic')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ monthlyPriceKes: 1234 });
    assert.equal(forbiddenUpdate.status, 403);

    const basicUpdate = await request(app)
      .put('/subscriptions/plans/basic')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ monthlyPriceKes: 1234 });
    assert.equal(basicUpdate.status, 200, JSON.stringify(basicUpdate.body));
    assert.equal(basicUpdate.body.plan, 'basic');
    assert.equal(basicUpdate.body.monthly_price_kes, 1234);

    const premiumUpdate = await request(app)
      .put('/subscriptions/plans/premium')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ monthlyPriceKes: 2345 });
    assert.equal(premiumUpdate.status, 200, JSON.stringify(premiumUpdate.body));
    assert.equal(premiumUpdate.body.monthly_price_kes, 2345);

    const catalog = await request(app)
      .get('/subscriptions/plans')
      .set('Authorization', `Bearer ${superToken}`);
    assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
    assert.deepEqual(
      catalog.body.map(({ id, plan, name, monthly_price_kes }) => ({
        id, plan, name, monthly_price_kes
      })),
      [
        { id: 'basic', plan: 'basic', name: 'Basic', monthly_price_kes: 1234 },
        { id: 'premium', plan: 'premium', name: 'Premium', monthly_price_kes: 2345 }
      ]
    );

    const submitted = await request(app)
      .post('/subscriptions/payments')
      .set('Authorization', `Bearer ${adminBToken}`)
      .send({ plan: 'basic', transactionCode: 'PRICETEST123' });
    assert.equal(submitted.status, 201, JSON.stringify(submitted.body));

    const pending = await request(app)
      .get('/subscriptions/payments/pending')
      .set('Authorization', `Bearer ${superToken}`);
    assert.equal(pending.status, 200, JSON.stringify(pending.body));
    const payment = pending.body.find(item => item.id === submitted.body.id);
    assert.ok(payment, 'new payment should appear in the Super Admin review queue');
    assert.equal(payment.expected_amount_kes, 1234);

    const reviewed = await request(app)
      .patch(`/subscriptions/payments/${submitted.body.id}/review`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        decision: 'approve',
        confirmedAmountKes: 1234,
        note: 'Verified against the test M-Pesa statement.'
      });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
    assert.equal(reviewed.body.status, 'verified');

    const schoolSubscription = await request(app)
      .get('/subscriptions/me')
      .set('Authorization', `Bearer ${adminBToken}`);
    assert.equal(schoolSubscription.status, 200, JSON.stringify(schoolSubscription.body));
    assert.equal(schoolSubscription.body.school.plan, 'basic');

    const events = await request(app)
      .get('/subscriptions/events')
      .set('Authorization', `Bearer ${superToken}`);
    assert.equal(events.status, 200, JSON.stringify(events.body));
    assert.ok(events.body.some(event => event.event_type === 'plan_price_changed'));
    assert.ok(events.body.some(event =>
      event.event_type === 'payment_manually_approved' &&
      event.event_data?.amountKes === 1234
    ));
  });

  test('different accounts remain independently authenticated on separate devices', async () => {
    const [meA, meB] = await Promise.all([
      request(app).get('/users/me').set('Authorization', `Bearer ${adminAToken}`),
      request(app).get('/users/me').set('Authorization', `Bearer ${adminBToken}`)
    ]);

    assert.equal(meA.status, 200, JSON.stringify(meA.body));
    assert.equal(meB.status, 200, JSON.stringify(meB.body));
    assert.equal(meA.body.email, 'admina@api.test');
    assert.equal(meB.body.email, 'adminb@api.test');
    assert.notEqual(meA.body.id, meB.body.id);
    assert.equal(meA.body.password_hash, undefined);
    assert.equal(meB.body.password_hash, undefined);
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
        `SELECT id, first_name, last_name, adm_no FROM students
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
    const [school, learner] = await Promise.all([
      withSuperAdminContext(client =>
        client.query('SELECT name FROM schools WHERE admin_key = $1', [SCHOOL_A])
      ),
      withSuperAdminContext(client =>
        client.query('SELECT first_name, last_name, adm_no FROM students WHERE id = $1', [studentAId])
      )
    ]);
    schoolAName = school.rows[0]?.name;
    studentAFullName = `${learner.rows[0]?.first_name || ''} ${learner.rows[0]?.last_name || ''}`.trim();
    studentAAdmissionNo = learner.rows[0]?.adm_no;
    assert.ok(schoolAName && studentAFullName && studentAAdmissionNo);
  });

  test('create and authenticate representative school roles for API integration coverage', async () => {
    const accounts = [
      ['principal@api.test', 'principal', 'API Test Principal'],
      ['deputy@api.test', 'deputy_principal', 'API Test Deputy'],
      ['teacher@api.test', 'teacher', 'API Test Teacher'],
      ['accountant@api.test', 'accountant', 'API Test Accountant']
    ];

    for (const [email, role, name] of accounts) {
      const existing = await withSuperAdminContext(client =>
        client.query('SELECT id FROM users WHERE email = $1 LIMIT 1', [email])
      );
      if (!existing.rows.length) {
        const created = await request(app)
          .post('/auth/register')
          .set('Authorization', `Bearer ${superToken}`)
          .send({ email, password: 'Passw0rd1', role, schoolId: SCHOOL_A, name });
        assert.equal(created.status, 201, JSON.stringify(created.body));
      }
    }

    const existingStudent = await withSuperAdminContext(client =>
      client.query('SELECT id FROM users WHERE email = $1 LIMIT 1', ['student@api.test'])
    );
    if (!existingStudent.rows.length) {
      const issuedCode = await request(app)
        .post(`/students/${studentAId}/activation-code`)
        .set('Authorization', `Bearer ${adminAToken}`)
        .send({ expiresInHours: 24 });
      assert.equal(issuedCode.status, 201, JSON.stringify(issuedCode.body));
      assert.match(issuedCode.body.code, /^[A-F0-9]{48}$/);

      const missingCode = await request(app)
        .post('/auth/student-register')
        .send({
          email: 'student-no-code@api.test',
          password: 'Passw0rd1',
          fullName: studentAFullName,
          studentCode: studentAAdmissionNo,
          schoolName: schoolAName
        });
      assert.equal(missingCode.status, 400);

      const createdStudent = await request(app)
        .post('/auth/student-register')
        .send({
          email: 'student@api.test',
          password: 'Passw0rd1',
          fullName: studentAFullName,
          studentCode: studentAAdmissionNo,
          schoolName: schoolAName,
          activationCode: issuedCode.body.code
        });
      assert.equal(createdStudent.status, 201, JSON.stringify(createdStudent.body));
      const reusedCode = await request(app)
        .post('/auth/student-register')
        .send({
          email: 'student-reuse@api.test',
          password: 'Passw0rd1',
          fullName: studentAFullName,
          studentCode: studentAAdmissionNo,
          schoolName: schoolAName,
          activationCode: issuedCode.body.code
        });
      assert.equal(reusedCode.status, 400, 'activation code must be single-use');
    } else {
      await withSuperAdminContext(client => client.query(
        "UPDATE users SET role = 'student', school_id = $1, student_id = $2 WHERE email = $3",
        [SCHOOL_A, studentAId, 'student@api.test']
      ));
    }

    const loginRole = async email => {
      const response = await request(app).post('/auth/login').send({
        email, password: 'Passw0rd1', schoolId: SCHOOL_A
      });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      return response.body.token;
    };

    const studentLogin = await request(app).post('/auth/login').send({
      email: 'student@api.test',
      password: 'Passw0rd1'
    });
    assert.equal(studentLogin.status, 200, JSON.stringify(studentLogin.body));
    studentToken = studentLogin.body.token;

    principalToken = await loginRole('principal@api.test');
    deputyToken = await loginRole('deputy@api.test');
    teacherToken = await loginRole('teacher@api.test');
    accountantToken = await loginRole('accountant@api.test');
  });

  test('authenticated role boundaries are enforced by API routes, not only frontend menus', async () => {
    const teacherPayment = await request(app)
      .post('/payments')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ studentId: studentAId, amount: 100, method: 'cash', term: 'Term 1' });
    assert.equal(teacherPayment.status, 403);

    const accountantMarks = await request(app)
      .get('/marks')
      .set('Authorization', `Bearer ${accountantToken}`);
    assert.equal(accountantMarks.status, 403);

    const deputyPayment = await request(app)
      .post('/payments')
      .set('Authorization', `Bearer ${deputyToken}`)
      .send({});
    assert.equal(deputyPayment.status, 403);

    // Principal has payment-create permission, so malformed input reaches
    // endpoint validation rather than being rejected by RBAC.
    const principalPayment = await request(app)
      .post('/payments')
      .set('Authorization', `Bearer ${principalToken}`)
      .send({});
    assert.equal(principalPayment.status, 400);

    const studentMark = await request(app)
      .post('/marks')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ studentId: studentAId, subject: 'Mathematics', score: 80, term: 'Term 1' });
    assert.equal(studentMark.status, 403);

    const schoolAdminPlatformList = await request(app)
      .get('/schools')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(schoolAdminPlatformList.status, 403);

    const superAdminPlatformList = await request(app)
      .get('/schools')
      .set('Authorization', `Bearer ${superToken}`);
    assert.equal(superAdminPlatformList.status, 200);
  });

  test('two authenticated devices converge on the newest timestamped record and stale retries cannot overwrite it', async () => {
    const { randomUUID } = await import('node:crypto');
    const markId = randomUUID();
    const base = Date.now() - 20_000;
    const t1 = new Date(base).toISOString();
    const t2 = new Date(base + 1_000).toISOString();
    const t3 = new Date(base + 2_000).toISOString();

    const initial = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [{ id: markId, studentId: studentAId, subject: 'Mathematics', score: 71, grade: 'ME', term: 'Multi-device conflict test', remarks: 'Device A initial', updatedAt: t1 }] });
    assert.equal(initial.status, 200, JSON.stringify(initial.body));
    assert.equal(initial.body.synced, 1);

    const [deviceA, deviceB] = await Promise.all([
      request(app)
        .post('/sync/push/marks')
        .set('Authorization', `Bearer ${adminAToken}`)
        .send({ records: [{ id: markId, studentId: studentAId, subject: 'Mathematics', score: 80, grade: 'EE', term: 'Multi-device conflict test', remarks: 'Device A older edit', updatedAt: t2 }] }),
      request(app)
        .post('/sync/push/marks')
        .set('Authorization', `Bearer ${principalToken}`)
        .send({ records: [{ id: markId, studentId: studentAId, subject: 'Mathematics', score: 90, grade: 'EE', term: 'Multi-device conflict test', remarks: 'Device B newest edit', updatedAt: t3 }] })
    ]);
    assert.equal(deviceA.status, 200, JSON.stringify(deviceA.body));
    assert.equal(deviceB.status, 200, JSON.stringify(deviceB.body));

    const staleRetry = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [{ id: markId, studentId: studentAId, subject: 'Mathematics', score: 71, grade: 'ME', term: 'Multi-device conflict test', remarks: 'Stale replay', updatedAt: t1 }] });
    assert.equal(staleRetry.status, 200, JSON.stringify(staleRetry.body));
    assert.equal(staleRetry.body.synced, 0);

    const equalTimestampReplay = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${principalToken}`)
      .send({ records: [{ id: markId, studentId: studentAId, subject: 'Mathematics', score: 55, grade: 'AE', term: 'Multi-device conflict test', remarks: 'Same timestamp changed payload', updatedAt: t3 }] });
    assert.equal(equalTimestampReplay.status, 200, JSON.stringify(equalTimestampReplay.body));
    assert.equal(equalTimestampReplay.body.synced, 0);

    const stored = await withSuperAdminContext(client => client.query(
      'SELECT score, remarks, synced_at FROM marks WHERE id = $1 AND school_id = $2',
      [markId, SCHOOL_A]
    ));
    assert.equal(stored.rows.length, 1);
    assert.equal(Number(stored.rows[0].score), 90);
    assert.equal(stored.rows[0].remarks, 'Device B newest edit');
    assert.equal(new Date(stored.rows[0].synced_at).toISOString(), t3);

    const pulled = await request(app)
      .get(`/sync/pull/marks?since=${encodeURIComponent(t2)}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(pulled.status, 200, JSON.stringify(pulled.body));
    assert.ok(pulled.body.records.some(row => row.id === markId && Number(row.score) === 90));
  });

  test('a failed multi-record push rolls back the whole batch and can be retried safely', async () => {
    const { randomUUID } = await import('node:crypto');
    const firstId = randomUUID();
    const secondId = randomUUID();
    const missingStudentId = randomUUID();
    const stamp = new Date(Date.now() - 5_000).toISOString();
    const makeRecord = (id, studentId, remarks) => ({
      id, studentId, subject: 'Mathematics', score: 65, grade: 'ME',
      term: 'Partial batch recovery', remarks, updatedAt: stamp
    });

    const failedBatch = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [
        makeRecord(firstId, studentAId, 'valid record before failure'),
        makeRecord(secondId, missingStudentId, 'invalid foreign key')
      ] });
    assert.notEqual(failedBatch.status, 200);

    const afterRollback = await withSuperAdminContext(client => client.query(
      'SELECT id FROM marks WHERE id = ANY($1::uuid[])',
      [[firstId, secondId]]
    ));
    assert.equal(afterRollback.rows.length, 0, 'first record must roll back with the failed batch');

    const retry = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [
        makeRecord(firstId, studentAId, 'valid record after retry'),
        makeRecord(secondId, studentAId, 'second record after retry')
      ] });
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.synced, 2);

    const afterRetry = await withSuperAdminContext(client => client.query(
      'SELECT id FROM marks WHERE id = ANY($1::uuid[])',
      [[firstId, secondId]]
    ));
    assert.equal(afterRetry.rows.length, 2);
  });

  test('a device reconnecting after a long offline period can pull all missed records', async () => {
    const { randomUUID } = await import('node:crypto');
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const oldest = Date.now() - 120 * 24 * 60 * 60 * 1000;
    const records = ids.map((id, index) => ({
      id,
      studentId: studentAId,
      subject: 'English',
      score: 60 + index,
      grade: 'ME',
      term: 'Long offline recovery',
      remarks: `Offline interval record ${index + 1}`,
      updatedAt: new Date(oldest + index * 24 * 60 * 60 * 1000).toISOString()
    }));

    const pushed = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records });
    assert.equal(pushed.status, 200, JSON.stringify(pushed.body));
    assert.equal(pushed.body.synced, 3);

    const since = new Date(oldest - 24 * 60 * 60 * 1000).toISOString();
    let cursor = null;
    const recovered = [];
    const seen = new Set();
    let pageCount = 0;
    do {
      const url = cursor == null
        ? `/sync/pull/marks?since=${encodeURIComponent(since)}&limit=2`
        : `/sync/pull/marks?cursor=${encodeURIComponent(cursor)}&limit=2`;
      const page = await request(app).get(url).set('Authorization', `Bearer ${principalToken}`);
      assert.equal(page.status, 200, JSON.stringify(page.body));
      assert.ok(Array.isArray(page.body.records));
      for (const row of page.body.records) {
        assert.equal(seen.has(row.id), false, 'keyset pages must not repeat records');
        seen.add(row.id);
        if (ids.includes(row.id)) recovered.push(row);
      }
      cursor = page.body.nextCursor;
      pageCount += 1;
      assert.ok(pageCount <= 20, 'pagination must terminate');
      if (page.body.hasMore) assert.ok(cursor, 'a non-final page must provide a cursor');
      if (!page.body.hasMore) break;
    } while (true);

    assert.ok(pageCount >= 2, 'the fixture must exercise multiple pages');
    assert.equal(recovered.length, 3);
    assert.deepEqual(recovered.map(row => row.id).sort(), [...ids].sort());
  });

  test('equal client timestamps resolve deterministically by stable device identifier', async () => {
    const { randomUUID } = await import('node:crypto');
    const id = randomUUID();
    const updatedAt = new Date(Date.now() - 10_000).toISOString();
    const make = (deviceId, remarks) => ({
      id, studentId: studentAId, subject: 'Science', score: 75, grade: 'ME',
      term: 'Equal timestamp ordering', remarks, updatedAt,
      _syncDeviceId: deviceId
    });

    const lowFirst = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [make('device_aaaaaaaa', 'lower device id')] });
    assert.equal(lowFirst.status, 200, JSON.stringify(lowFirst.body));
    assert.equal(lowFirst.body.synced, 1);

    const highSecond = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [make('device_zzzzzzzz', 'higher device id wins')] });
    assert.equal(highSecond.status, 200, JSON.stringify(highSecond.body));
    assert.equal(highSecond.body.synced, 1);

    const staleReplay = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [make('device_aaaaaaaa', 'stale equal timestamp replay')] });
    assert.equal(staleReplay.status, 200, JSON.stringify(staleReplay.body));
    assert.equal(staleReplay.body.synced, 0);

    const stored = await withSuperAdminContext(client => client.query(
      'SELECT remarks, sync_device_id, sync_version FROM marks WHERE id = $1',
      [id]
    ));
    assert.equal(stored.rows[0].remarks, 'higher device id wins');
    assert.equal(stored.rows[0].sync_device_id, 'device_zzzzzzzz');
    assert.ok(BigInt(stored.rows[0].sync_version) > 0n);
  });

  test('pull endpoint rejects page sizes above the configured maximum', async () => {
    const response = await request(app)
      .get('/sync/pull/marks?limit=201')
      .set('Authorization', `Bearer ${principalToken}`);
    assert.equal(response.status, 400);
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

  test('School A records learner marks and attendance before archive transition', async () => {
    await withSuperAdminContext(async client => {
      const { rows: users } = await client.query(
        'SELECT id FROM users WHERE email = $1 LIMIT 1',
        ['admina@api.test']
      );
      assert.equal(users.length, 1);
      await client.query(
        `INSERT INTO marks (school_id, student_id, subject, score, grade, term, recorded_by)
         VALUES ($1,$2,'Mathematics',85,'EE','Term 1',$3)`,
        [SCHOOL_A, studentAId, users[0].id]
      );
      await client.query(
        `INSERT INTO attendance (school_id, student_id, date, status, recorded_by)
         VALUES ($1,$2,'2026-12-26','present',$3)`,
        [SCHOOL_A, studentAId, users[0].id]
      );
    });
  });

  test('archiving a learner in cloud sync removes the active cloud row', async () => {
    const archivedAt = new Date().toISOString();
    const res = await request(app)
      .post('/sync/push/archived_students')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        records: [{
          id: studentAId,
          admNo: 'API-TEST-A1',
          firstName: 'Alice',
          lastName: 'Anderson',
          gender: 'female',
          grade: 8,
          level: 'junior',
          class: '8 East',
          archiveReason: 'graduated',
          archiveNote: 'API archive transition test',
          archivedBy: null,
          archivedAt,
          updatedAt: archivedAt
        }]
      });

    assert.equal(res.status, 200, JSON.stringify(res.body));

    const staleActiveReplay = await request(app)
      .post('/sync/push/students')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        records: [{
          id: studentAId, admNo: 'API-TEST-A1', firstName: 'Alice',
          lastName: 'Anderson', gender: 'female', grade: 8, level: 'junior',
          class: '8 East',
          updatedAt: new Date(new Date(archivedAt).getTime() - 1000).toISOString()
        }]
      });
    assert.equal(staleActiveReplay.status, 200, JSON.stringify(staleActiveReplay.body));
    assert.equal(staleActiveReplay.body.synced, 0, 'stale active replay must not undo archive');

    const state = await withSuperAdminContext(async client => {
      const active = await client.query(
        'SELECT id FROM students WHERE id = $1 AND school_id = $2',
        [studentAId, SCHOOL_A]
      );
      const archived = await client.query(
        'SELECT id FROM archived_students WHERE id = $1 AND school_id = $2',
        [studentAId, SCHOOL_A]
      );
      return { active: active.rows.length, archived: archived.rows.length };
    });
    assert.deepEqual(state, { active: 1, archived: 1 });

    const history = await withSuperAdminContext(async client => {
      const marks = await client.query(
        'SELECT COUNT(*)::int AS count FROM marks WHERE student_id = $1 AND school_id = $2 AND score = 85',
        [studentAId, SCHOOL_A]
      );
      const attendance = await client.query(
        'SELECT COUNT(*)::int AS count FROM attendance WHERE student_id = $1 AND school_id = $2',
        [studentAId, SCHOOL_A]
      );
      return { marks: marks.rows[0].count, attendance: attendance.rows[0].count };
    });
    assert.deepEqual(history, { marks: 1, attendance: 1 });

    const activeList = await request(app)
      .get('/students')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(activeList.body.results.some(row => row.id === studentAId), false);

    const activeDetail = await request(app)
      .get(`/students/${studentAId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(activeDetail.status, 404);

    const newMark = await request(app)
      .post('/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ studentId: studentAId, subject: 'Mathematics', score: 90, term: 'Term 2' });
    assert.equal(newMark.status, 404);

    const newAttendance = await request(app)
      .post('/attendance/students')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ studentId: studentAId, date: '2026-12-27', status: 'present' });
    assert.equal(newAttendance.status, 404);
  });

  test('restoring a learner in cloud sync removes the archived cloud row', async () => {
    const updatedAt = new Date(Date.now() + 1000).toISOString();
    const res = await request(app)
      .post('/sync/push/students')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        records: [{
          id: studentAId,
          admNo: 'API-TEST-A1',
          firstName: 'Alice',
          lastName: 'Anderson',
          gender: 'female',
          grade: 8,
          level: 'junior',
          class: '8 East',
          restoredAt: updatedAt,
          updatedAt
        }]
      });

    assert.equal(res.status, 200, JSON.stringify(res.body));
    const state = await withSuperAdminContext(async client => {
      const active = await client.query(
        'SELECT id FROM students WHERE id = $1 AND school_id = $2',
        [studentAId, SCHOOL_A]
      );
      const archived = await client.query(
        'SELECT id FROM archived_students WHERE id = $1 AND school_id = $2',
        [studentAId, SCHOOL_A]
      );
      return { active: active.rows.length, archived: archived.rows.length };
    });
    assert.deepEqual(state, { active: 1, archived: 0 });

    const staleArchiveReplay = await request(app)
      .post('/sync/push/archived_students')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        records: [{
          id: studentAId, admNo: 'API-TEST-A1', firstName: 'Alice',
          lastName: 'Anderson', gender: 'female', grade: 8, level: 'junior',
          class: '8 East', archiveReason: 'graduated',
          archivedAt: new Date(Date.now() - 5000).toISOString(),
          updatedAt: new Date(Date.now() - 5000).toISOString()
        }]
      });
    assert.equal(staleArchiveReplay.status, 200, JSON.stringify(staleArchiveReplay.body));
    assert.equal(staleArchiveReplay.body.synced, 0, 'stale archive replay must not undo restore');

    const finalState = await withSuperAdminContext(async client => {
      const active = await client.query(
        'SELECT id FROM students WHERE id = $1 AND school_id = $2',
        [studentAId, SCHOOL_A]
      );
      const archived = await client.query(
        'SELECT id FROM archived_students WHERE id = $1 AND school_id = $2',
        [studentAId, SCHOOL_A]
      );
      return { active: active.rows.length, archived: archived.rows.length };
    });
    assert.deepEqual(finalState, { active: 1, archived: 0 });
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

    // The two requests race for the same row lock; either may win. The
    // invariant is that exactly one succeeds and the recorded reversal equals
    // that winning request, never the sum of both requests.
    const winningAmount = results[0].status === 201 ? 4000 : 2000;
    const ledger = await request(app)
      .get('/payments')
      .set('Authorization', `Bearer ${accountantToken}`);
    const row = ledger.body.find(payment => payment.id === created.body.id);
    assert.equal(row.amount, 5000);
    assert.equal(row.reversed_amount, winningAmount);
    assert.equal(row.net_amount, 5000 - winningAmount);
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

  test('stale base revisions are quarantined as reviewable sync conflicts', async () => {
    const { randomUUID } = await import('node:crypto');
    const id = randomUUID();
    const baseTime = Date.now() - 30_000;
    const make = (score, remarks, updatedAt, baseVersion) => ({
      id, studentId: studentAId, subject: 'Mathematics', score, grade: 'ME',
      term: 'Explicit conflict review', remarks, updatedAt,
      ...(baseVersion == null ? {} : { _syncVersion: String(baseVersion) })
    });

    const initial = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [make(60, 'Initial version', new Date(baseTime).toISOString(), null)] });
    assert.equal(initial.status, 200, JSON.stringify(initial.body));
    assert.equal(initial.body.synced, 1);

    const pulled = await request(app)
      .get('/sync/pull/marks?limit=200')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(pulled.status, 200, JSON.stringify(pulled.body));
    const base = pulled.body.records.find(row => row.id === id);
    assert.ok(base?.sync_version, 'initial cloud record must expose a server revision');

    const firstEdit = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [make(75, 'Device A edit', new Date(baseTime + 1000).toISOString(), base.sync_version)] });
    assert.equal(firstEdit.status, 200, JSON.stringify(firstEdit.body));
    assert.equal(firstEdit.body.synced, 1);
    assert.deepEqual(firstEdit.body.conflicts, []);

    const concurrentEdit = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [make(92, 'Device B competing edit', new Date(baseTime + 2000).toISOString(), base.sync_version)] });
    assert.equal(concurrentEdit.status, 200, JSON.stringify(concurrentEdit.body));
    assert.equal(concurrentEdit.body.synced, 0);
    assert.equal(concurrentEdit.body.conflicts.length, 1);
    assert.equal(concurrentEdit.body.conflicts[0].recordId, id);

    const identicalRetry = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${principalToken}`)
      .send({ records: [make(92, 'Device B competing edit', new Date(baseTime + 2_000).toISOString(), base.sync_version)] });
    assert.equal(identicalRetry.status, 200, JSON.stringify(identicalRetry.body));
    assert.equal(identicalRetry.body.synced, 0);
    assert.equal(identicalRetry.body.conflicts[0].id, concurrentEdit.body.conflicts[0].id,
      'an identical retry must reuse the pending conflict rather than duplicate it');

    const stored = await withSuperAdminContext(client => client.query(
      'SELECT score, remarks FROM marks WHERE id=$1 AND school_id=$2',
      [id, SCHOOL_A]
    ));
    assert.equal(Number(stored.rows[0].score), 75);
    assert.equal(stored.rows[0].remarks, 'Device A edit');

    const review = await request(app)
      .get('/sync/conflicts')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(review.status, 200, JSON.stringify(review.body));
    const conflict = review.body.conflicts.find(item => item.recordId === id);
    assert.ok(conflict, 'administrator must be able to review the pending conflict');
    assert.equal(conflict.store, 'marks');
    assert.equal(conflict.baseSyncVersion, String(base.sync_version));
    assert.equal(conflict.incoming.remarks, 'Device B competing edit');
    assert.equal(conflict.current.remarks, 'Device A edit');

    const laterCloudEdit = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${principalToken}`)
      .send({ records: [make(88, 'Later cloud edit while review was pending',
        new Date(baseTime + 3_000).toISOString(), conflict.currentSyncVersion)] });
    assert.equal(laterCloudEdit.status, 200, JSON.stringify(laterCloudEdit.body));
    assert.equal(laterCloudEdit.body.synced, 1);

    const refreshedReview = await request(app)
      .get('/sync/conflicts')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(refreshedReview.status, 200, JSON.stringify(refreshedReview.body));
    const refreshedConflict = refreshedReview.body.conflicts.find(item => item.id === conflict.id);
    assert.equal(refreshedConflict.current.remarks, 'Later cloud edit while review was pending');
    assert.notEqual(refreshedConflict.currentSyncVersion, conflict.currentSyncVersion);

    const isolatedReview = await request(app)
      .get('/sync/conflicts')
      .set('Authorization', `Bearer ${adminBToken}`);
    assert.equal(isolatedReview.status, 200, JSON.stringify(isolatedReview.body));
    assert.equal(isolatedReview.body.conflicts.some(item => item.id === conflict.id), false,
      'another school must never see this conflict');

    const resolved = await request(app)
      .post(`/sync/conflicts/${conflict.id}/resolve`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ resolution: 'keep_incoming' });
    assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
    assert.equal(resolved.body.status, 'resolved');
    assert.equal(Number(resolved.body.record.score), 92);
    assert.ok(BigInt(resolved.body.record.sync_version) > BigInt(base.sync_version));

    const afterResolution = await request(app)
      .get('/sync/conflicts')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(afterResolution.status, 200, JSON.stringify(afterResolution.body));
    assert.equal(afterResolution.body.conflicts.some(item => item.id === conflict.id), false);

    const canonical = await withSuperAdminContext(client => client.query(
      'SELECT score, remarks FROM marks WHERE id=$1 AND school_id=$2',
      [id, SCHOOL_A]
    ));
    assert.equal(Number(canonical.rows[0].score), 92);
    assert.equal(canonical.rows[0].remarks, 'Device B competing edit');
  });


  test('a stale unchanged snapshot is ignored without creating a false conflict', async () => {
    const { randomUUID } = await import('node:crypto');
    const id = randomUUID();
    const t1 = new Date(Date.now() - 20_000).toISOString();
    const t2 = new Date(Date.now() - 10_000).toISOString();
    const baseRecord = {
      id, studentId: studentAId, subject: 'English', score: 68, grade: 'ME',
      term: 'Stale unchanged snapshot', remarks: 'unchanged copy', updatedAt: t1
    };
    const initial = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [baseRecord] });
    assert.equal(initial.status, 200, JSON.stringify(initial.body));

    const pulled = await request(app)
      .get('/sync/pull/marks?limit=200')
      .set('Authorization', `Bearer ${adminAToken}`);
    const base = pulled.body.records.find(row => row.id === id);
    assert.ok(base?.sync_version);

    const remoteEdit = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${principalToken}`)
      .send({ records: [{ ...baseRecord, score: 84, remarks: 'newer cloud edit', updatedAt: t2, _syncVersion: base.sync_version, _syncDeviceId: 'device_zzzzzzzz' }] });
    assert.equal(remoteEdit.status, 200, JSON.stringify(remoteEdit.body));
    assert.equal(remoteEdit.body.synced, 1);

    const staleReplay = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [{ ...baseRecord, _syncVersion: base.sync_version, _syncDeviceId: 'device_aaaaaaaa' }] });
    assert.equal(staleReplay.status, 200, JSON.stringify(staleReplay.body));
    assert.equal(staleReplay.body.synced, 0);
    assert.deepEqual(staleReplay.body.conflicts, []);

    const review = await request(app)
      .get('/sync/conflicts')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(review.status, 200, JSON.stringify(review.body));
    assert.equal(review.body.conflicts.some(item => item.recordId === id), false);
  });


  test('simultaneous writes from two devices converge to the deterministic winner without a lost cloud update', async () => {
    const { randomUUID } = await import('node:crypto');
    const id = randomUUID();
    const t1 = new Date(Date.now() - 30_000).toISOString();
    const t2 = new Date(Date.now() - 20_000).toISOString();
    const t3 = new Date(Date.now() - 10_000).toISOString();
    const initial = await request(app)
      .post('/sync/push/marks')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ records: [{
        id, studentId: studentAId, subject: 'Science', score: 60, grade: 'ME',
        term: 'Concurrent write lock test', remarks: 'base', updatedAt: t1
      }] });
    assert.equal(initial.status, 200, JSON.stringify(initial.body));

    const basePage = await request(app)
      .get('/sync/pull/marks?limit=200')
      .set('Authorization', `Bearer ${adminAToken}`);
    const base = basePage.body.records.find(row => row.id === id);
    assert.ok(base?.sync_version);

    const make = (score, remarks, updatedAt, deviceId) => ({
      id, studentId: studentAId, subject: 'Science', score, grade: 'ME',
      term: 'Concurrent write lock test', remarks, updatedAt,
      _syncVersion: base.sync_version, _syncDeviceId: deviceId
    });
    const results = await Promise.all([
      request(app).post('/sync/push/marks').set('Authorization', `Bearer ${adminAToken}`)
        .send({ records: [make(70, 'device A lower logical tuple', t2, 'device_aaaaaaaa')] }),
      request(app).post('/sync/push/marks').set('Authorization', `Bearer ${principalToken}`)
        .send({ records: [make(95, 'device B higher logical tuple', t3, 'device_zzzzzzzz')] })
    ]);
    for (const response of results) assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(results.reduce((sum, response) => sum + response.body.synced, 0), 1);

    const conflicts = await request(app)
      .get('/sync/conflicts')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(conflicts.status, 200, JSON.stringify(conflicts.body));
    const relevant = conflicts.body.conflicts.filter(item => item.recordId === id);
    assert.ok(relevant.length <= 1);

    const stored = await withSuperAdminContext(client => client.query(
      'SELECT score, remarks FROM marks WHERE id=$1 AND school_id=$2',
      [id, SCHOOL_A]
    ));
    if (relevant.length) {
      assert.equal(Number(stored.rows[0].score), 70);
      assert.equal(stored.rows[0].remarks, 'device A lower logical tuple');
      assert.equal(relevant[0].incoming.remarks, 'device B higher logical tuple');
    } else {
      assert.equal(Number(stored.rows[0].score), 95);
      assert.equal(stored.rows[0].remarks, 'device B higher logical tuple');
    }
  });


  test('three-device conflict resolution converges for learners, marks, attendance and encrypted payments after a 120-day offline interval', async () => {
    const { randomUUID } = await import('node:crypto');
    const learnerId = randomUUID();
    const admissionNo = `SYNC-CONFLICT-${learnerId.slice(0, 8).toUpperCase()}`;
    const offlineBase = Date.now() - 120 * 24 * 60 * 60 * 1000;
    const t0 = new Date(offlineBase).toISOString();
    const t1 = new Date(offlineBase + 24 * 60 * 60 * 1000).toISOString();
    const t2 = new Date(offlineBase + 2 * 24 * 60 * 60 * 1000).toISOString();
    const devices = [
      { token: adminAToken, id: 'device_offline_a' },
      { token: principalToken, id: 'device_offline_b' },
      { token: accountantToken, id: 'device_reconnect_c' }
    ];

    const learnerBase = {
      id: learnerId, admNo: admissionNo, knecNumber: null,
      firstName: 'Offline', lastName: 'Learner', gender: null,
      grade: 8, level: 'junior', class: '8 East',
      pathway: null, electives: [], guardianContact: null, guardianId: null,
      guardianName: null, guardianPhone: null, guardianRelation: null,
      guardianEmail: null, updatedAt: t0, _syncDeviceId: devices[0].id
    };

    const scenarios = [
      {
        store: 'students',
        initial: learnerBase,
        deviceA: { ...learnerBase, firstName: 'Offline-A', updatedAt: t1, _syncDeviceId: devices[0].id },
        deviceB: { ...learnerBase, firstName: 'Offline-B-final', updatedAt: t2, _syncDeviceId: devices[1].id },
        verify: row => assert.equal(row.first_name, 'Offline-B-final')
      },
      {
        store: 'marks',
        initial: { id: randomUUID(), studentId: learnerId, subject: 'Mathematics', score: 61, grade: 'ME', term: '120-day recovery', remarks: 'base mark', updatedAt: t0, _syncDeviceId: devices[0].id },
        deviceA: null,
        deviceB: null,
        makeA: (base, record) => ({ ...record, score: 74, grade: 'ME', remarks: 'device A mark', updatedAt: t1, _syncVersion: base, _syncDeviceId: devices[0].id }),
        makeB: (base, record) => ({ ...record, score: 93, grade: 'EE', remarks: 'device B resolved mark', updatedAt: t2, _syncVersion: base, _syncDeviceId: devices[1].id }),
        verify: row => { assert.equal(Number(row.score), 93); assert.equal(row.remarks, 'device B resolved mark'); }
      },
      {
        store: 'attendance',
        initial: { id: randomUUID(), studentId: learnerId, date: '2026-08-30', status: 'absent', note: 'base attendance', updatedAt: t0, _syncDeviceId: devices[0].id },
        makeA: (base, record) => ({ ...record, status: 'late', note: 'device A attendance', updatedAt: t1, _syncVersion: base, _syncDeviceId: devices[0].id }),
        makeB: (base, record) => ({ ...record, status: 'present', note: 'device B resolved attendance', updatedAt: t2, _syncVersion: base, _syncDeviceId: devices[1].id }),
        verify: row => { assert.equal(row.status, 'present'); assert.equal(row.note, 'device B resolved attendance'); }
      },
      {
        store: 'payments',
        initial: { id: randomUUID(), studentId: learnerId, amount: 1200, method: 'mpesa', reference: 'OFFLINE-BASE-120D', term: 'Term 2 2026', paidAt: t0, updatedAt: t0, _syncDeviceId: devices[0].id },
        makeA: (base, record) => ({ ...record, amount: 1500, reference: 'OFFLINE-DEVICE-A', paidAt: t1, updatedAt: t1, _syncVersion: base, _syncDeviceId: devices[0].id }),
        makeB: (base, record) => ({ ...record, amount: 1800, reference: 'OFFLINE-DEVICE-B-FINAL', paidAt: t2, updatedAt: t2, _syncVersion: base, _syncDeviceId: devices[1].id }),
        verify: row => { assert.equal(Number(row.amount), 1800); assert.equal(row.reference, 'OFFLINE-DEVICE-B-FINAL'); }
      }
    ];

    for (const scenario of scenarios) {
      const { store } = scenario;
      const initial = scenario.initial;
      // Payments are restricted to the accountant role; other test stores
      // use the school administrator. Device identity remains independent.
      const storeToken = store === 'payments' ? accountantToken : adminAToken;
      const initialPush = await request(app)
        .post(`/sync/push/${store}`)
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ records: [initial] });
      assert.equal(initialPush.status, 200, `${store} base push: ${JSON.stringify(initialPush.body)}`);
      assert.equal(initialPush.body.synced, 1, `${store} base record must be created`);

      const basePage = await request(app)
        .get(`/sync/pull/${store}?limit=200`)
        .set('Authorization', `Bearer ${storeToken}`);
      assert.equal(basePage.status, 200, `${store} base pull: ${JSON.stringify(basePage.body)}`);
      const baseRecord = basePage.body.records.find(row => row.id === initial.id);
      assert.ok(baseRecord?.sync_version, `${store} base revision must be available to all offline devices`);

      const makeA = scenario.makeA
        ? scenario.makeA(String(baseRecord.sync_version), initial)
        : { ...initial, firstName: 'Offline-A', updatedAt: t1, _syncVersion: String(baseRecord.sync_version), _syncDeviceId: devices[0].id };
      const makeB = scenario.makeB
        ? scenario.makeB(String(baseRecord.sync_version), initial)
        : { ...initial, firstName: 'Offline-B-final', updatedAt: t2, _syncVersion: String(baseRecord.sync_version), _syncDeviceId: devices[1].id };

      const firstEdit = await request(app)
        .post(`/sync/push/${store}`)
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ records: [makeA] });
      assert.equal(firstEdit.status, 200, `${store} first offline edit: ${JSON.stringify(firstEdit.body)}`);
      assert.equal(firstEdit.body.synced, 1, `${store} first edit becomes cloud current`);

      const competingEdit = await request(app)
        .post(`/sync/push/${store}`)
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ records: [makeB] });
      assert.equal(competingEdit.status, 200, `${store} competing edit: ${JSON.stringify(competingEdit.body)}`);
      assert.equal(competingEdit.body.synced, 0, `${store} stale-base edit must not overwrite cloud`);
      assert.equal(competingEdit.body.conflicts.length, 1, `${store} must create one reviewable conflict`);

      const conflictId = competingEdit.body.conflicts[0].id;
      const review = await request(app)
        .get('/sync/conflicts')
        .set('Authorization', `Bearer ${adminAToken}`);
      assert.equal(review.status, 200, JSON.stringify(review.body));
      const conflict = review.body.conflicts.find(item => item.id === conflictId);
      assert.ok(conflict, `${store} conflict must be visible to school admin`);
      assert.equal(conflict.store, store);
      assert.equal(conflict.incoming.id, initial.id);

      const resolved = await request(app)
        .post(`/sync/conflicts/${conflictId}/resolve`)
        .set('Authorization', `Bearer ${adminAToken}`)
        .send({ resolution: 'keep_incoming' });
      assert.equal(resolved.status, 200, `${store} resolution: ${JSON.stringify(resolved.body)}`);
      assert.equal(resolved.body.status, 'resolved');
      assert.equal(resolved.body.store, store);
      assert.ok(resolved.body.record?.sync_version, `${store} resolution must return canonical revision`);
      scenario.verify(resolved.body.record);

      // Three independent device pulls simulate the devices reconnecting after
      // the long offline interval. Each must receive the same canonical row.
      const devicePulls = await Promise.all(devices.map(device =>
        request(app)
          .get(`/sync/pull/${store}?limit=200`)
          .set('Authorization', `Bearer ${storeToken}`)
      ));
      for (const pull of devicePulls) {
        assert.equal(pull.status, 200, `${store} reconnect pull: ${JSON.stringify(pull.body)}`);
      }
      const converged = devicePulls.map(pull => pull.body.records.find(row => row.id === initial.id));
      assert.ok(converged.every(Boolean), `${store} record must be present on every reconnected device`);
      for (const row of converged) {
        assert.equal(String(row.sync_version), String(resolved.body.record.sync_version));
        scenario.verify(row);
      }
      assert.deepEqual(converged[1], converged[0], `${store} second device must receive the identical canonical snapshot`);
      assert.deepEqual(converged[2], converged[0], `${store} third device must receive the identical canonical snapshot`);

      const remaining = await request(app)
        .get('/sync/conflicts')
        .set('Authorization', `Bearer ${adminAToken}`);
      assert.equal(remaining.status, 200);
      assert.equal(remaining.body.conflicts.some(item => item.id === conflictId), false,
        `${store} resolved conflict must no longer be pending`);
    }
  });

  test('account deactivation, role changes and school reassignment immediately invalidate existing sessions', async () => {
    const fixtures = [
      { email: 'deactivate-session@api.test', role: 'teacher', change: "UPDATE users SET active = false WHERE email = $1" },
      { email: 'role-change-session@api.test', role: 'teacher', change: "UPDATE users SET role = 'principal' WHERE email = $1" },
      { email: 'school-change-session@api.test', role: 'teacher', change: "UPDATE users SET school_id = $2 WHERE email = $1" }
    ];

    for (const fixture of fixtures) {
      const existing = await withSuperAdminContext(client =>
        client.query('SELECT id FROM users WHERE email = $1 LIMIT 1', [fixture.email])
      );
      if (!existing.rows.length) {
        const created = await request(app)
          .post('/auth/register')
          .set('Authorization', `Bearer ${superToken}`)
          .send({
            email: fixture.email,
            password: 'Passw0rd1',
            role: fixture.role,
            schoolId: SCHOOL_B,
            name: fixture.email
          });
        assert.equal(created.status, 201, JSON.stringify(created.body));
      }

      const login = await request(app).post('/auth/login')
        .set('X-Forwarded-For', `192.0.2.${fixtures.indexOf(fixture) + 10}`)
        .send({
        email: fixture.email,
        password: 'Passw0rd1',
        schoolId: SCHOOL_B
      });
      assert.equal(login.status, 200, JSON.stringify(login.body));

      await withSuperAdminContext(client => fixture.email === 'school-change-session@api.test'
        ? client.query(fixture.change, [fixture.email, SCHOOL_A])
        : client.query(fixture.change, [fixture.email]));

      const staleSession = await request(app)
        .get('/users/me')
        .set('Authorization', `Bearer ${login.body.token}`);
      assert.equal(staleSession.status, 401, `${fixture.email} must lose its old session after identity changes`);
    }
  });

  test('School B cannot retrieve School A teacher records by identifier', async () => {
    const created = await request(app)
      .post('/teachers')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        firstName: 'Tenant',
        lastName: 'Isolation',
        email: 'tenant-isolation-teacher@api.test',
        subjects: ['Mathematics'],
        classesTaught: ['8 East']
      });
    assert.equal(created.status, 201, JSON.stringify(created.body));

    const denied = await request(app)
      .get(`/teachers/${created.body.id}`)
      .set('Authorization', `Bearer ${adminBToken}`);
    assert.equal(denied.status, 404, 'School B must not retrieve a School A teacher by ID');
  });

  test('password changes and administrator resets immediately revoke all existing sessions', async () => {
    const oldAdminBToken = adminBToken;
    const changed = await request(app)
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${oldAdminBToken}`)
      .send({ currentPassword: 'Passw0rd1', newPassword: 'Passw0rd2' });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));

    const revokedAfterSelfChange = await request(app)
      .get('/users/me')
      .set('Authorization', `Bearer ${oldAdminBToken}`);
    assert.equal(revokedAfterSelfChange.status, 401);

    const loginAfterSelfChange = await request(app)
      .post('/auth/login')
      .set('X-Forwarded-For', '192.0.2.20')
      .send({ email: 'adminb@api.test', password: 'Passw0rd2', schoolId: SCHOOL_B });
    assert.equal(loginAfterSelfChange.status, 200, JSON.stringify(loginAfterSelfChange.body));
    const tokenBeforeAdminReset = loginAfterSelfChange.body.token;

    const resetTargetEmail = 'reset-target-b@api.test';
    const existingTarget = await withSuperAdminContext(client =>
      client.query('SELECT id FROM users WHERE email = $1 AND school_id = $2 LIMIT 1', [resetTargetEmail, SCHOOL_B])
    );
    let resetTargetId = existingTarget.rows[0]?.id;
    if (!resetTargetId) {
      const createdTarget = await request(app)
        .post('/auth/register')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ email: resetTargetEmail, password: 'Passw0rd1', role: 'teacher', schoolId: SCHOOL_B, name: 'Reset Target B' });
      assert.equal(createdTarget.status, 201, JSON.stringify(createdTarget.body));
      resetTargetId = createdTarget.body.id;
    }

    const targetLoginBeforeReset = await request(app)
      .post('/auth/login')
      .set('X-Forwarded-For', '192.0.2.21')
      .send({ email: resetTargetEmail, password: 'Passw0rd1', schoolId: SCHOOL_B });
    assert.equal(targetLoginBeforeReset.status, 200, JSON.stringify(targetLoginBeforeReset.body));

    const reset = await request(app)
      .post('/auth/reset-password')
      .set('Authorization', `Bearer ${tokenBeforeAdminReset}`)
      .send({
        targetUserId: resetTargetId,
        newPassword: 'Passw0rd3',
        confirmPassword: 'Passw0rd2'
      });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));

    const revokedTargetSession = await request(app)
      .get('/users/me')
      .set('Authorization', `Bearer ${targetLoginBeforeReset.body.token}`);
    assert.equal(revokedTargetSession.status, 401);

    const adminSessionRemainsValid = await request(app)
      .get('/users/me')
      .set('Authorization', `Bearer ${tokenBeforeAdminReset}`);
    assert.equal(adminSessionRemainsValid.status, 200);

    const finalLogin = await request(app)
      .post('/auth/login')
      .set('X-Forwarded-For', '192.0.2.22')
      .send({ email: resetTargetEmail, password: 'Passw0rd3', schoolId: SCHOOL_B });
    assert.equal(finalLogin.status, 200, JSON.stringify(finalLogin.body));
    assert.ok(finalLogin.body.token);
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
    const feeArchiveFixture = await withSuperAdminContext(async client => {
      const { rows: actors } = await client.query(
        'SELECT id FROM users WHERE email=$1 AND school_id=$2 LIMIT 1',
        ['admina@api.test', SCHOOL_A]
      );
      assert.equal(actors.length, 1);
      const { rows: assessments } = await client.query(
        `INSERT INTO fee_assessments
          (school_id,student_id,academic_year,term_code,term_name,student_level,grade_snapshot,amount,idempotency_key,assessed_by)
         VALUES($1,$2,'2098/2099','term1','Archive Fixture Term','junior',8,5000,'archive-fixture-assessment',$3)
         RETURNING id`,
        [SCHOOL_A, studentAId, actors[0].id]
      );
      const { rows: transactions } = await client.query(
        `INSERT INTO fee_ledger_transactions
          (school_id,student_id,transaction_type,amount,method,idempotency_key,created_by)
         VALUES($1,$2,'payment',1200,'cash','archive-fixture-ledger-payment',$3)
         RETURNING id`,
        [SCHOOL_A, studentAId, actors[0].id]
      );
      const { rows: allocations } = await client.query(
        `INSERT INTO fee_ledger_allocations
          (school_id,transaction_id,assessment_id,allocation_type,amount,idempotency_key,created_by)
         VALUES($1,$2,$3,'apply',1200,'archive-fixture-allocation',$4)
         RETURNING id`,
        [SCHOOL_A, transactions[0].id, assessments[0].id, actors[0].id]
      );
      return {
        assessmentId: assessments[0].id,
        transactionId: transactions[0].id,
        allocationId: allocations[0].id
      };
    });
    assert.ok(feeArchiveFixture.assessmentId);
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

    // Authentication enforces the due deadline without mutating workflow state;
    // the worker owns the atomic blocked-and-archive transition.
    const blockedByAuth = await request(app)
      .get('/schools')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(blockedByAuth.status, 403);
    assert.equal(blockedByAuth.body.code, 'SCHOOL_DELETION_ACCESS_BLOCKED');
    const beforeWorker = await withSuperAdminContext(client => client.query(
      'SELECT status FROM school_deletion_requests WHERE id=$1',
      [requestId]
    ));
    assert.equal(beforeWorker.rows[0].status, 'notice_period');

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
    assert.equal(archived.body.archive.recordCounts.fee_assessments, 1);
    assert.ok(archived.body.archive.recordCounts.fee_ledger_transactions >= 1);
    assert.ok(archived.body.archive.recordCounts.fee_ledger_allocations >= 1);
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

    const originalCounts = archiveRecord.rows[0].record_counts;
    const tamperedCounts = { ...originalCounts, students: 0 };
    await withSuperAdminContext(client => client.query(
      'UPDATE school_deletion_archives SET record_counts=$1::jsonb WHERE request_id=$2',
      [JSON.stringify(tamperedCounts),requestId]
    ));
    const tamperedInventoryRestore = await request(app)
      .post(`/school-deletion/requests/${requestId}/restore`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({});
    assert.equal(tamperedInventoryRestore.status, 500);
    await withSuperAdminContext(client => client.query(
      'UPDATE school_deletion_archives SET record_counts=$1::jsonb WHERE request_id=$2',
      [JSON.stringify(originalCounts),requestId]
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

    await withSuperAdminContext(client => client.query(
      `UPDATE school_deletion_requests
          SET recovery_expires_at=now()-interval '1 second'
        WHERE id=$1`,
      [requestId]
    ));
    const expiredRestore = await request(app)
      .post(`/school-deletion/requests/${requestId}/restore`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({});
    assert.equal(expiredRestore.status, 410);
    await withSuperAdminContext(client => client.query(
      `UPDATE school_deletion_requests r
          SET recovery_expires_at=a.created_at+interval '1 year'
         FROM school_deletion_archives a
        WHERE r.id=$1 AND a.request_id=r.id`,
      [requestId]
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

    const staleSession = await request(app)
      .get('/schools')
      .set('Authorization', `Bearer ${adminAToken}`);
    assert.equal(staleSession.status, 401, 'pre-closure sessions must be revoked on restoration');

    const login = await request(app)
      .post('/auth/login')
      .send({ email: 'admina@api.test', password: 'Passw0rd1', schoolId: SCHOOL_A });
    assert.equal(login.status, 200);
  });


});
