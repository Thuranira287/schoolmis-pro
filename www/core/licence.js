import { dbPut, dbGet } from './db.js';
import { LICENCE_PUBLIC_KEY_SPKI_B64 } from './licence-public-key.js';
import { featuresForPlan } from './plan-features.js';

const STORE = 'subscription_licence';
const CLOCK_KEY = 'smp_licence_clock';

const ALLOWED_PLANS = new Set(['trial', 'basic', 'premium']);
const ALLOWED_STATUSES = new Set(['active', 'suspended', 'trial_expired']);

const CLAIM_KEYS = [
  'v',
  'schoolId',
  'plan',
  'status',
  'expiresAt',
  'features',
  'issuedAt'
];

const SIGNED_KEYS = [...CLAIM_KEYS, 'sig'];

function normalizeSchoolId(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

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

function extractSignedClaims(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return null;
  }

  const source = record.claims &&
    typeof record.claims === 'object' &&
    !Array.isArray(record.claims)
      ? record.claims
      : record;

  const claims = {};

  for (const key of SIGNED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      claims[key] = source[key];
    }
  }

  return claims;
}

function hasExactSignedShape(licence) {
  if (!licence || typeof licence !== 'object' || Array.isArray(licence)) {
    return false;
  }

  const keys = Object.keys(licence).sort();
  const expected = [...SIGNED_KEYS].sort();

  return keys.length === expected.length &&
    keys.every((key, index) => key === expected[index]);
}

function validIsoDate(value) {
  if (typeof value !== 'string' || !value.trim()) return false;

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return false;
  return /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
}

function validateClaims(licence, expectedSchoolId = '') {
  if (!hasExactSignedShape(licence)) {
    return { valid: false, reason: 'invalid_licence_shape' };
  }

  if (licence.v !== 1) {
    return { valid: false, reason: 'unsupported_licence_version' };
  }

  if (
    typeof licence.schoolId !== 'string' ||
    !normalizeSchoolId(licence.schoolId)
  ) {
    return { valid: false, reason: 'invalid_school_id' };
  }

  if (
    expectedSchoolId &&
    normalizeSchoolId(licence.schoolId) !== normalizeSchoolId(expectedSchoolId)
  ) {
    return { valid: false, reason: 'school_mismatch' };
  }

  if (!ALLOWED_PLANS.has(licence.plan)) {
    return { valid: false, reason: 'invalid_plan' };
  }

  if (!ALLOWED_STATUSES.has(licence.status)) {
    return { valid: false, reason: 'invalid_status' };
  }

  if (!validIsoDate(licence.expiresAt) || !validIsoDate(licence.issuedAt)) {
    return { valid: false, reason: 'invalid_licence_dates' };
  }

  if (
    typeof licence.sig !== 'string' ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(licence.sig)
  ) {
    return { valid: false, reason: 'invalid_signature_format' };
  }

  let expectedFeatures;

  try {
    expectedFeatures = featuresForPlan(licence.plan);
  } catch {
    return { valid: false, reason: 'invalid_plan_features' };
  }

  if (
    !licence.features ||
    typeof licence.features !== 'object' ||
    Array.isArray(licence.features) ||
    canonicalPayload(licence.features) !== canonicalPayload(expectedFeatures)
  ) {
    return { valid: false, reason: 'invalid_features' };
  }

  return { valid: true };
}

function getClockStatus(now = Date.now()) {
  try {
    const previous = Number(localStorage.getItem(CLOCK_KEY) || '0');

    if (
      previous > 0 &&
      now + 5 * 60 * 1000 < previous
    ) {
      return false;
    }

    if (!previous || now > previous) {
      localStorage.setItem(CLOCK_KEY, String(now));
    }
  } catch {
    // Storage may be unavailable.
  }

  return true;
}

async function importPublicKey() {
  const testPublicKey =
    typeof process !== 'undefined' &&
    process.env?.NODE_ENV === 'test' &&
    typeof globalThis.__SMP_TEST_LICENCE_PUBLIC_KEY_SPKI_B64 === 'string'
      ? globalThis.__SMP_TEST_LICENCE_PUBLIC_KEY_SPKI_B64
      : null;

  const publicKeySpkiB64 =
    testPublicKey || LICENCE_PUBLIC_KEY_SPKI_B64;

  const raw = Uint8Array.from(
    atob(publicKeySpkiB64),
    character => character.charCodeAt(0)
  );

  return crypto.subtle.importKey(
    'spki',
    raw,
    { name: 'Ed25519' },
    false,
    ['verify']
  );
}

export async function verifyLicenceSignature(record) {
  const licence = extractSignedClaims(record);

  if (!licence || !hasExactSignedShape(licence)) {
    return false;
  }

  const validation = validateClaims(licence);
  if (!validation.valid) return false;

  try {
    const key = await importPublicKey();
    const message = new TextEncoder().encode(
      canonicalPayload({
        v: licence.v,
        schoolId: licence.schoolId,
        plan: licence.plan,
        status: licence.status,
        expiresAt: licence.expiresAt,
        features: licence.features,
        issuedAt: licence.issuedAt
      })
    );

    const signature = Uint8Array.from(
      atob(licence.sig),
      character => character.charCodeAt(0)
    );

    return await crypto.subtle.verify(
      { name: 'Ed25519' },
      key,
      signature,
      message
    );
  } catch (error) {
    console.error('Licence signature verification failed:', error);
    return false;
  }
}

export async function saveLicence(record, expectedSchoolId) {
  if (!expectedSchoolId) {
    throw new Error('Expected school ID is required to save a licence.');
  }

  const licence = extractSignedClaims(record);

  if (!licence) {
    throw new Error('Invalid licence response.');
  }

  const validation = validateClaims(licence, expectedSchoolId);

  if (!validation.valid) {
    throw new Error(`Licence rejected: ${validation.reason}`);
  }

  if (!(await verifyLicenceSignature(licence))) {
    throw new Error('Licence signature verification failed.');
  }

  const storedRecord = {
    id: 'current',
    claims: licence,
    savedAt: new Date().toISOString()
  };

  await dbPut(STORE, storedRecord);
  return licence;
}

export async function getStoredLicence() {
  const record = await dbGet(STORE, 'current');
  if (!record) return null;

  return extractSignedClaims(record);
}

export async function clearLicence() {
  const { dbDelete } = await import('./db.js');

  try {
    await dbDelete(STORE, 'current');
  } catch {
    // Nothing to clear.
  }
}

export function evaluateLicence(licence, now = Date.now(), expectedSchoolId = '') {
  if (!licence) {
    return { allowed: false, reason: 'no_licence', billingOnly: true };
  }

  const validation = validateClaims(licence, expectedSchoolId);

  if (!validation.valid) {
    return {
      allowed: false,
      reason: validation.reason,
      billingOnly: true,
      licence
    };
  }

  if (!getClockStatus(now)) {
    return {
      allowed: false,
      reason: 'clock_skew',
      billingOnly: true,
      licence
    };
  }

  if (licence.status !== 'active') {
    return {
      allowed: false,
      reason: licence.status === 'suspended'
        ? 'suspended'
        : 'trial_expired',
      billingOnly: true,
      licence
    };
  }

  const expiry = Date.parse(licence.expiresAt);
  const issued = Date.parse(licence.issuedAt);

  if (expiry <= now) {
    return {
      allowed: false,
      reason: 'expired',
      billingOnly: true,
      licence,
      expiresAt: licence.expiresAt
    };
  }

  if (issued > now + 5 * 60 * 1000) {
    return {
      allowed: false,
      reason: 'invalid_issued_at',
      billingOnly: true,
      licence
    };
  }

  return {
    allowed: true,
    licence,
    plan: licence.plan,
    features: licence.features,
    expiresAt: licence.expiresAt
  };
}

export async function getEntitlement(expectedSchoolId, now = Date.now()) {
  if (!expectedSchoolId) {
    return {
      allowed: false,
      reason: 'missing_school_context',
      billingOnly: true
    };
  }

  const licence = await getStoredLicence();

  if (!licence) {
    return {
      allowed: false,
      reason: 'no_licence',
      billingOnly: true
    };
  }

  const validation = validateClaims(licence, expectedSchoolId);

  if (!validation.valid) {
    return {
      allowed: false,
      reason: validation.reason,
      billingOnly: true,
      licence
    };
  }

  const signatureValid = await verifyLicenceSignature(licence);

  if (!signatureValid) {
    return {
      allowed: false,
      reason: 'tampered',
      billingOnly: true,
      licence
    };
  }

  return evaluateLicence(licence, now, expectedSchoolId);
}

export async function startLocalTrial() {
  const error = new Error(
    'Offline trial creation is disabled. Register the school through the Cloud API to obtain a signed trial licence.'
  );
  error.code = 'SIGNED_LICENCE_REQUIRED';
  throw error;
}

export async function refreshLicenceFromServer(expectedSchoolId) {
  if (!expectedSchoolId) {
    throw new Error('Expected school ID is required to refresh a licence.');
  }

  const { isConfigured, apiFetch } = await import('../sync/postgres-client.js');

  if (!isConfigured()) return null;

  let response;

  try {
    response = await apiFetch('/subscriptions/licence');
  } catch (error) {
    console.warn('Licence refresh unavailable; cached licence was retained:', error.message);
    return null;
  }

  const licence = extractSignedClaims(response);

  if (!licence || !hasExactSignedShape(licence)) {
    throw new Error('Cloud API returned an invalid licence response.');
  }

  const validation = validateClaims(licence, expectedSchoolId);

  if (!validation.valid) {
    throw new Error(`Cloud licence rejected: ${validation.reason}`);
  }

  if (!(await verifyLicenceSignature(licence))) {
    throw new Error('Cloud API returned an invalid licence signature.');
  }

  await saveLicence(licence, expectedSchoolId);
  return licence;
}

export async function requireActiveSubscription(expectedSchoolId) {
  const entitlement = await getEntitlement(expectedSchoolId);

  if (!entitlement.allowed) {
    const messages = {
      suspended: 'This school account is suspended. Contact the platform administrator.',
      tampered: 'The subscription licence is invalid or has been tampered with. Connect to the Cloud API to renew.',
      school_mismatch: 'This licence belongs to a different school. Contact the platform administrator.',
      clock_skew: 'The device clock moved backwards. Correct the system date and time to continue.',
      no_licence: 'No valid subscription licence was found. Connect to the Cloud API to activate this school.'
    };

    const error = new Error(
      messages[entitlement.reason] ||
      'Subscription expired or not activated. Open Settings to renew via M-Pesa.'
    );

    error.code = 'SUBSCRIPTION';
    error.billingOnly = true;
    error.reason = entitlement.reason;

    throw error;
  }

  return entitlement;
}
