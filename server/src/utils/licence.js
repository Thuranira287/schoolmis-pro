import crypto from 'node:crypto';
import { featuresForPlan } from './plan-features.js';

const ALLOWED_PLANS = new Set(['trial', 'basic', 'premium']);
const ALLOWED_STATUSES = new Set(['active', 'suspended', 'trial_expired']);

function sortRecursively(value) {
  if (Array.isArray(value)) {
    return value.map(sortRecursively);
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => value[key] !== undefined)
        .map((key) => [key, sortRecursively(value[key])])
    );
  }

  return value;
}

export function canonicalPayload(value) {
  return JSON.stringify(sortRecursively(value));
}

function privateKeyObject() {
  const configuredKey = process.env.LICENCE_PRIVATE_KEY_PEM;

  if (typeof configuredKey !== 'string' || !configuredKey.trim()) {
    throw new Error('LICENCE_PRIVATE_KEY_PEM is not configured.');
  }

  const value = configuredKey.trim();
  let key;

  try {
    if (value.includes('-----BEGIN')) {
      const pem = value.replace(/\\n/g, '\n');
      key = crypto.createPrivateKey(pem);
    } else {
      const der = Buffer.from(value, 'base64');

      if (!der.length || der.toString('base64') !== value) {
        throw new Error('Invalid Base64 private key encoding.');
      }

      key = crypto.createPrivateKey({
        key: der,
        format: 'der',
        type: 'pkcs8'
      });
    }
  } catch {
    throw new Error(
      'LICENCE_PRIVATE_KEY_PEM must contain a valid Ed25519 PKCS#8 private key.'
    );
  }

  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(
      'LICENCE_PRIVATE_KEY_PEM must be an Ed25519 private key.'
    );
  }

  return key;
}

function validDate(value) {
  if (!value) return null;

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : null;
}

export function buildLicenceClaims(school, now = new Date()) {
  if (!school || typeof school !== 'object' || Array.isArray(school)) {
    throw new TypeError(
      'A valid school record is required to issue a licence.'
    );
  }

  const schoolId = String(
    school.admin_key ||
    school.adminKey ||
    school.schoolId ||
    ''
  ).trim();

  if (!schoolId) {
    throw new Error(
      'Cannot issue a licence without a school Admin Key.'
    );
  }

  const plan = String(school.plan || '').toLowerCase();

  if (!ALLOWED_PLANS.has(plan)) {
    throw new Error(
      `Cannot issue a licence for unknown plan: ${plan || '(empty)'}.`
    );
  }

  const rawStatus = String(school.status || 'active').toLowerCase();

  const status =
    school.active === false || rawStatus === 'suspended'
      ? 'suspended'
      : rawStatus;

  if (!ALLOWED_STATUSES.has(status)) {
    throw new Error(
      `Cannot issue a licence for unknown school status: ${status}.`
    );
  }

  if (status === 'trial_expired') {
    throw new Error(
      'Cannot issue a licence for an expired trial.'
    );
  }

  const expiresAt = plan === 'trial'
    ? validDate(school.trial_ends_at || school.trialEndsAt)
    : validDate(
        school.subscription_expires_at ||
        school.subscriptionExpiresAt
      );

  if (!expiresAt) {
    throw new Error(
      `Cannot issue a ${plan} licence without a valid expiry date.`
    );
  }

  const issuedAt = validDate(now);

  if (!issuedAt) {
    throw new Error('Invalid licence issue timestamp.');
  }

  if (Date.parse(expiresAt) <= Date.parse(issuedAt)) {
    throw new Error(
      'Cannot issue a licence that is already expired.'
    );
  }

  return {
    v: 1,
    schoolId,
    plan,
    status,
    expiresAt,
    features: featuresForPlan(plan),
    issuedAt
  };
}

export function signLicence(claims) {
  if (
    !claims ||
    typeof claims !== 'object' ||
    Array.isArray(claims)
  ) {
    throw new TypeError('Licence claims must be an object.');
  }

  const body = { ...claims };
  delete body.sig;

  if (
    body.v !== 1 ||
    typeof body.schoolId !== 'string' ||
    !body.schoolId.trim() ||
    !ALLOWED_PLANS.has(body.plan) ||
    !ALLOWED_STATUSES.has(body.status) ||
    body.status === 'trial_expired' ||
    !validDate(body.expiresAt) ||
    !validDate(body.issuedAt) ||
    Date.parse(body.expiresAt) <= Date.parse(body.issuedAt)
  ) {
    throw new Error(
      'Refusing to sign incomplete, invalid, or expired licence claims.'
    );
  }

  body.features = featuresForPlan(body.plan);

  const message = Buffer.from(
    canonicalPayload(body),
    'utf8'
  );

  const signature = crypto.sign(
    null,
    message,
    privateKeyObject()
  );

  return {
    ...body,
    sig: signature.toString('base64')
  };
}

export function issueLicenceForSchool(school, now = new Date()) {
  const claims = buildLicenceClaims(school, now);

  return signLicence(claims);
}

export function verifyLicenceSignature(licence, publicKeyPem) {
  try {
    if (
      !licence ||
      typeof licence !== 'object' ||
      Array.isArray(licence) ||
      typeof licence.sig !== 'string' ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(licence.sig)
    ) {
      return false;
    }

    const { sig, ...claims } = licence;

    const key = crypto.createPublicKey(publicKeyPem);

    if (key.asymmetricKeyType !== 'ed25519') {
      return false;
    }

    return crypto.verify(
      null,
      Buffer.from(canonicalPayload(claims), 'utf8'),
      key,
      Buffer.from(sig, 'base64')
    );
  } catch {
    return false;
  }
}
