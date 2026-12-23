import crypto from 'node:crypto';

import { dbPut } from '../../www/core/db.js';
import { saveLicence } from '../../www/core/licence.js';
import { featuresForPlan } from '../../www/core/plan-features.js';

const testLicences = new Map();

function sortRecursively(value) {
  if (Array.isArray(value)) {
    return value.map(sortRecursively);
  }

  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => {
        if (value[key] !== undefined) {
          result[key] = sortRecursively(value[key]);
        }
        return result;
      }, {});
  }

  return value;
}

function canonicalPayload(value) {
  return JSON.stringify(sortRecursively(value));
}

function createTestLicence(schoolId) {
  const privateKeyPem =
    globalThis.__SMP_TEST_LICENCE_PRIVATE_KEY_PEM;

  if (!privateKeyPem) {
    throw new Error(
      'Test licence signing key is unavailable. Import tests/setup.js before running tests.'
    );
  }

  const now = new Date();

  const claims = {
    v: 1,
    schoolId,
    plan: 'trial',
    status: 'active',
    expiresAt: new Date(
      now.getTime() + 365 * 24 * 60 * 60 * 1000
    ).toISOString(),
    features: featuresForPlan('trial'),
    issuedAt: now.toISOString()
  };

  const privateKey = crypto.createPrivateKey(privateKeyPem);

  const sig = crypto.sign(
    null,
    Buffer.from(canonicalPayload(claims), 'utf8'),
    privateKey
  ).toString('base64');

  return { ...claims, sig };
}

/**
 * Creates a local-only school fixture.
 * Stores its signed test licence without changing the active licence.
 */
export async function seedTestSchool({
  adminKey,
  name = 'Test School',
  address = '',
  active = true
}) {
  if (!adminKey || typeof adminKey !== 'string') {
    throw new Error('A valid test school adminKey is required.');
  }

  const cleanAdminKey = adminKey.trim().toUpperCase();

  if (!cleanAdminKey) {
    throw new Error('A valid test school adminKey is required.');
  }

  const now = new Date().toISOString();

  const school = await dbPut('schools', {
    id: cleanAdminKey,
    adminKey: cleanAdminKey,
    name,
    address,
    active,
    status: 'active',
    plan: 'trial',
    createdAt: now,
    updatedAt: now
  });

  await dbPut('settings', {
    key: `school:${cleanAdminKey}:config`,
    value: {
      schoolName: name,
      name,
      address,
      cloudProvider: 'none'
    },
    updatedAt: now
  });

  testLicences.set(
    cleanAdminKey,
    createTestLicence(cleanAdminKey)
  );

  return school;
}

/**
 * Activates the selected school's valid test licence.
 * Uses the real production signature-verification path.
 */
export async function activateTestSchool(adminKey) {
  if (!adminKey || typeof adminKey !== 'string') {
    throw new Error('A valid test school adminKey is required.');
  }

  const cleanAdminKey = adminKey.trim().toUpperCase();
  const licence = testLicences.get(cleanAdminKey);

  if (!licence) {
    throw new Error(
      `No test licence registered for school "${cleanAdminKey}".`
    );
  }

  await saveLicence(licence, cleanAdminKey);

  return licence;
}
