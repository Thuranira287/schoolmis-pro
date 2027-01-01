import test from 'node:test';
import assert from 'node:assert/strict';
import { getSubscriptionAccess, isBillingRoute } from '../src/utils/subscription-access.js';
import { issueLicenceForSchool, verifyLicenceSignature, buildLicenceClaims } from '../src/utils/licence.js';
import { featuresForPlan, assertFeature, assertWithinLimit } from '../src/utils/plan-features.js';
import {
  normalizeMpesaCode,
  hashTransactionCode,
  darajaResultMatches
} from '../src/utils/subscription-security.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const DEV_PUBLIC = process.env.LICENCE_TEST_PUBLIC_KEY_PEM;

const now = Date.parse('2026-11-17T08:00:00Z');

test('acceptance: Basic plan rejects SBA import feature', () => {
  assert.throws(() => assertFeature('basic', 'sbaImport'), /Premium|does not include/);
});

test('acceptance: Premium and trial allow SBA import', () => {
  assert.doesNotThrow(() => assertFeature('premium', 'sbaImport'));
  assert.doesNotThrow(() => assertFeature('trial', 'sbaImport'));
});

test('acceptance: Basic plan enforces student limit', () => {
  const max = featuresForPlan('basic').maxStudents;
  assert.throws(() => assertWithinLimit('basic', 'maxStudents', max), /limit/i);
  assert.doesNotThrow(() => assertWithinLimit('basic', 'maxStudents', max - 1));
});

test('acceptance: Premium allows higher student counts than Basic', () => {
  const basicMax = featuresForPlan('basic').maxStudents;
  assert.doesNotThrow(() => assertWithinLimit('premium', 'maxStudents', basicMax));
});

test('acceptance: expired offline-style licence claims fail closed', () => {
  const school = {
    admin_key: 'SCH001',
    plan: 'basic',
    status: 'active',
    active: true,
    subscription_expires_at: '2026-11-01T00:00:00.000Z'
  };

  assert.equal(getSubscriptionAccess(school, now).allowed, false);

  assert.throws(
    () => issueLicenceForSchool(school, new Date(now)),
    /already expired/i
  );
});

test('acceptance: modified licence payload fails signature verification', () => {
  const licence = issueLicenceForSchool({
    admin_key: 'SCH001',
    plan: 'premium',
    status: 'active',
    active: true,
    subscription_expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
  });
  const tampered = { ...licence, plan: 'basic', expiresAt: '2099-01-01T00:00:00.000Z' };
  assert.equal(verifyLicenceSignature(tampered, DEV_PUBLIC), false);
});

test('acceptance: suspended school blocked; super-admin path is separate', () => {
  assert.equal(
    getSubscriptionAccess({
      active: true,
      status: 'suspended',
      plan: 'premium',
      subscription_expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
    }, now).allowed,
    false
  );
  const claims = buildLicenceClaims({
    admin_key: 'X',
    plan: 'premium',
    status: 'suspended',
    active: true,
    subscription_expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
  });
  assert.equal(claims.status, 'suspended');
});

test('acceptance: billing routes remain reachable when expired', () => {
  assert.equal(isBillingRoute('/subscriptions', '/licence', 'GET'), true);
  assert.equal(isBillingRoute('/subscriptions', '/payments', 'POST'), true);
  assert.equal(isBillingRoute('/students', '/', 'GET'), false);
});

test('acceptance: M-Pesa code hashing is case/whitespace insensitive and stable', () => {
  assert.equal(hashTransactionCode('abc123xy9'), hashTransactionCode(' ABC123XY9 '));
});

test('acceptance: Daraja match requires amount + receipt + success code (pending alone is not activation)', () => {
  const code = 'ABC123XY90';
  const hash = hashTransactionCode(code);
  assert.equal(
    darajaResultMatches({
      resultCode: 0,
      amount: 1500,
      receipt: code,
      expectedAmount: 1500,
      expectedCodeHash: hash
    }),
    true
  );
  assert.equal(
    darajaResultMatches({
      resultCode: 1,
      amount: 1500,
      receipt: code,
      expectedAmount: 1500,
      expectedCodeHash: hash
    }),
    false
  );
  assert.equal(
    darajaResultMatches({
      resultCode: 0,
      amount: 1,
      receipt: code,
      expectedAmount: 1500,
      expectedCodeHash: hash
    }),
    false
  );
});

test('acceptance: client public key file has no private PEM', () => {
  const pub = readFileSync(join(here, '../../www/core/licence-public-key.js'), 'utf8');
  assert.ok(!/BEGIN PRIVATE KEY/.test(pub));
  assert.match(pub, /LICENCE_PUBLIC_KEY_SPKI_B64/);
});
