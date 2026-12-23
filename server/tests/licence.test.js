import test from 'node:test';
import assert from 'node:assert/strict';
import { issueLicenceForSchool, verifyLicenceSignature, buildLicenceClaims } from '../src/utils/licence.js';
import { featuresForPlan } from '../src/utils/plan-features.js';

const DEV_PUBLIC = process.env.LICENCE_TEST_PUBLIC_KEY_PEM;

test('plan features differ between basic and premium', () => {
  assert.equal(featuresForPlan('basic').sbaImport, false);
  assert.equal(featuresForPlan('premium').sbaImport, true);
  assert.ok(featuresForPlan('basic').maxStudents < featuresForPlan('premium').maxStudents);
});

test('issued licence verifies and encodes expiry', () => {
  const school = {
    admin_key: 'TEST01',
    plan: 'trial',
    status: 'active',
    active: true,
    trial_ends_at: '2030-12-01T00:00:00.000Z'
  };
  const licence = issueLicenceForSchool(school);
  assert.equal(licence.schoolId, 'TEST01');
  assert.equal(licence.plan, 'trial');
  assert.ok(licence.sig);
  assert.equal(verifyLicenceSignature(licence, DEV_PUBLIC), true);
  const tampered = { ...licence, plan: 'premium' };
  assert.equal(verifyLicenceSignature(tampered, DEV_PUBLIC), false);
});

test('buildLicenceClaims marks suspended schools', () => {
  const claims = buildLicenceClaims({
    admin_key: 'X',
    plan: 'premium',
    status: 'suspended',
    active: true,
    subscription_expires_at: '2030-01-01T00:00:00.000Z'
  });
  assert.equal(claims.status, 'suspended');
});
