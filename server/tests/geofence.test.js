
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import request from 'supertest';
import { resetTestEnvironment } from './setup.js';

dotenv.config();

const { default: app } = await import('../src/index.js');
const { withSuperAdminContext, closePool } = await import('../src/db.js');

const SCHOOL = 'SCH-GEOFENCE-API-TEST';

const NAIROBI_CBD = {
  latitude: -1.2921,
  longitude: 36.8219
};

const JKIA_AIRPORT = {
  latitude: -1.3192,
  longitude: 36.9278
};

describe('Geofenced clock in/out — server API', () => {
  let superToken;
  let teacherToken;

  before(async () => {
    await resetTestEnvironment();
    // Reuse persistent fixtures. Only clear attendance generated
    // by this test so repeated runs remain independent.
    await withSuperAdminContext(async (client) => {
      const school = await client.query(
        'SELECT admin_key FROM schools WHERE admin_key = $1',
        [SCHOOL]
      );

      assert.equal(school.rowCount, 1, 'Geofence test school must exist');

      const teacher = await client.query(
        `SELECT id FROM users
         WHERE email = $1 AND school_id = $2 AND role = 'teacher'`,
        ['teacher@geofence-api.test', SCHOOL]
      );

      assert.equal(teacher.rowCount, 1, 'Geofence test teacher must exist');

      await client.query(
        'DELETE FROM teacher_attendance WHERE school_id = $1',
        [SCHOOL]
      );
    });

    const superLogin = await request(app)
      .post('/auth/login')
      .send({
        email: 'super@geofence-api.test',
        password: 'Sup3rSecret1'
      });

    assert.equal(superLogin.status, 200, 'Geofence super_admin login failed');
    superToken = superLogin.body.token;

    const teacherLogin = await request(app)
      .post('/auth/login')
      .send({
        email: 'teacher@geofence-api.test',
        password: 'Passw0rd1',
        schoolId: SCHOOL
      });

    assert.equal(teacherLogin.status, 200, 'Geofence teacher login failed');
    teacherToken = teacherLogin.body.token;

    await withSuperAdminContext((client) =>
      client.query(
        `INSERT INTO school_settings (school_id, config)
         VALUES ($1, $2)
         ON CONFLICT (school_id)
         DO UPDATE SET config = EXCLUDED.config`,
        [
          SCHOOL,
          JSON.stringify({
            location: {
              ...NAIROBI_CBD,
              radiusMeters: 150
            }
          })
        ]
      )
    );
  });

  after(async () => {
    // Preserve schools, users and audit history.
    await closePool();
  });

  test('clock-in far from the school is rejected (403)', async () => {
    const res = await request(app)
      .post('/attendance/clock-in')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send(JKIA_AIRPORT);

    assert.equal(res.status, 403);
  });

  test('clock-in with no coordinates is rejected once a geofence is configured', async () => {
    const res = await request(app)
      .post('/attendance/clock-in')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({});

    assert.equal(res.status, 400);
  });

  test('clock-in at the school succeeds and records coordinates', async () => {
    const nearby = {
      latitude: -1.2921,
      longitude: 36.8220
    };

    const res = await request(app)
      .post('/attendance/clock-in')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send(nearby);

    assert.equal(res.status, 201);
    assert.equal(Number(res.body.clock_in_latitude), nearby.latitude);
  });

  test('clock-out far from the school is also rejected', async () => {
    const res = await request(app)
      .post('/attendance/clock-out')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send(JKIA_AIRPORT);

    assert.equal(res.status, 403);
  });

  test('clock-out at the school succeeds', async () => {
    const nearby = {
      latitude: -1.2921,
      longitude: 36.8220
    };

    const res = await request(app)
      .post('/attendance/clock-out')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send(nearby);

    assert.equal(res.status, 200);
    assert.ok(res.body.hours_worked !== null);
  });
});
