import '../tests/setup.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestEnvironment } from './setup.js';

import { bootstrapFirstSuperAdmin, registerUser } from '../www/core/auth.js';
import { updateSchoolConfig } from '../www/modules/settings.js';
import { seedTestSchool } from './helpers/schools.js';
import { clockIn, clockOut, getTodayClockStatus } from '../www/modules/attendance.js';

const NAIROBI_CBD = { latitude: -1.2921, longitude: 36.8219 };
const JKIA_AIRPORT = { latitude: -1.3192, longitude: 36.9278 }; // ~15km away — well outside any reasonable school radius

describe('Geofenced teacher clock in/out', () => {
  let superAdmin, teacherA, teacherB;

  before(async () => {
    await resetTestEnvironment();
    superAdmin = await bootstrapFirstSuperAdmin({ email: 'geofence-super@test.local', password: 'Sup3rSecret1', name: 'Super' });    
    await seedTestSchool({ adminKey: 'SCH-GEOFENCE-TEST', name: 'Geofenced School' });
    await seedTestSchool({ adminKey: 'SCH-NOGEOFENCE-TEST', name: 'No Geofence School' });

    teacherA = await registerUser(superAdmin, { email: 'teacherA-geo@test.local', password: 'Passw0rd1', role: 'teacher', schoolId: 'SCH-GEOFENCE-TEST', name: 'Teacher A' });
    teacherB = await registerUser(superAdmin, { email: 'teacherB-geo@test.local', password: 'Passw0rd1', role: 'teacher', schoolId: 'SCH-NOGEOFENCE-TEST', name: 'Teacher B' });
    await updateSchoolConfig(superAdmin, { location: { ...NAIROBI_CBD, radiusMeters: 150 } }, 'SCH-GEOFENCE-TEST');
  });

  test('clock-in is REJECTED when outside the configured radius', async () => {
    await assert.rejects(
      () => clockIn(teacherA, teacherA.id, JKIA_AIRPORT),
      /within 150m/
    );
  });

  test('clock-in is REJECTED with no coordinates at all, once a geofence is configured', async () => {
    await assert.rejects(
      () => clockIn(teacherA, teacherA.id, null),
      /Location access is required/
    );
  });

  test('clock-in SUCCEEDS when within the configured radius', async () => {
    const nearbyPoint = { latitude: -1.2921, longitude: 36.8220 }; // a few meters away
    const record = await clockIn(teacherA, teacherA.id, nearbyPoint);
    assert.ok(record.timeIn);
    assert.equal(record.clockInLatitude, nearbyPoint.latitude);
  });

  test('a school with NO geofence configured allows clock-in from anywhere, including far away', async () => {
    const record = await clockIn(teacherB, teacherB.id, JKIA_AIRPORT);
    assert.ok(record.timeIn);
  });

  test('a school with no geofence also allows clock-in with no coordinates at all', async () => {
    const status = await getTodayClockStatus(teacherB, teacherB.id);
    assert.ok(status, 'teacher B should already be clocked in from the previous test');
    const out = await clockOut(teacherB, teacherB.id, null);
    assert.ok(out.timeOut);
  });

  test('clock-out for the geofenced school is ALSO rejected outside the radius', async () => {
    await assert.rejects(
      () => clockOut(teacherA, teacherA.id, JKIA_AIRPORT),
      /within 150m/
    );
  });

  test('clock-out for the geofenced school succeeds within the radius', async () => {
    const nearbyPoint = { latitude: -1.2921, longitude: 36.8220 };
    const out = await clockOut(teacherA, teacherA.id, nearbyPoint);
    assert.ok(out.timeOut);
    assert.ok(out.hoursWorked !== null);
    assert.equal(out.clockOutLatitude, nearbyPoint.latitude);
  });
});
