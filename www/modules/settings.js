import { dbPut, dbGet, dbGetAll, dbQueryByIndex } from '../core/db.js';
import { requirePermission } from '../core/rbac.js';
import { writeAuditLog } from '../core/audit.js';
import { encryptForSchool, decryptForSchool } from '../security/tenant-encryption.js';
import { sanitize } from '../security/sanitize.js';
import { verifyPassword } from '../core/auth.js';
import { verifyLicenceSignature } from '../core/licence.js';
import { apiFetch } from '../sync/postgres-client.js';

// TENANT REGISTRY 
function normalizeAdminKey(value) {
  return sanitize(value).trim().toUpperCase();
}

async function verifyServerLicence(licence, expectedSchoolId, expectedPlan) {
  if (!licence || typeof licence !== 'object') {
    throw new Error('The server did not return a signed school licence.');
  }

  if (String(licence.schoolId || '') !== String(expectedSchoolId)) {
    throw new Error('The returned licence belongs to a different school.');
  }

  if (licence.plan !== expectedPlan || licence.status !== 'active') {
    throw new Error('The returned licence does not match the requested active plan.');
  }

  if (!(await verifyLicenceSignature(licence))) {
    throw new Error('The server returned an invalid licence signature. No local changes were made.');
  }

  return true;
}

export async function createSchool(user, { name, adminKey, address }) {
  await requirePermission(user, 'schools', 'create');

  const cleanName = sanitize(name).trim();
  const cleanAdminKey = normalizeAdminKey(adminKey);
  const cleanAddress = sanitize(address || '');

  if (!cleanName) throw new Error('School name is required.');
  if (!cleanAdminKey) throw new Error('School Admin Key is required.');
  const data = await apiFetch('/schools', {
    method: 'POST',
    body: JSON.stringify({
      name: cleanName,
      adminKey: cleanAdminKey,
      address: cleanAddress
    })
  });

  if (!data?.licence) {
    throw new Error('School creation response did not include a signed licence.');
  }

  await verifyServerLicence(data.licence, cleanAdminKey, 'trial');

  const existing = await dbQueryByIndex('schools', 'adminKey', cleanAdminKey);
  const serverSchool = data;

  const school = await dbPut('schools', {
    ...(existing[0] || {}),
    ...(existing[0]?.id ? { id: existing[0].id } : {}),
    name: serverSchool.name || cleanName,
    adminKey: cleanAdminKey,
    address: serverSchool.address || cleanAddress,
    active: serverSchool.active !== false,
    status: serverSchool.status || 'active',
    plan: serverSchool.plan || 'trial',
    trialStartedAt: serverSchool.trial_started_at || serverSchool.trialStartedAt || new Date().toISOString(),
    trialEndsAt: serverSchool.trial_ends_at || serverSchool.trialEndsAt || data.licence.expiresAt,
    subscriptionExpiresAt: serverSchool.subscription_expires_at || serverSchool.subscriptionExpiresAt || null,
    updatedAt: serverSchool.updated_at || serverSchool.updatedAt || new Date().toISOString()
  });

  await writeAuditLog(user.id, 'school_created', {
    schoolId: cleanAdminKey,
    adminKey: cleanAdminKey,
    source: 'server'
  });

  // Important: do not save this school's licence in the Super Admin
  // browser's current-licence slot. That slot belongs to a school user.
  return school;
}

export async function listSchools(user) {
  await requirePermission(user, 'schools', 'view');
  return dbGetAll('schools');
}

export async function updateSchoolDetails(user, id, changes) {
  await requirePermission(user, 'schools', 'edit');

  const existing = await dbGet('schools', id);
  if (!existing) throw new Error('School not found.');

  const saved = await dbPut('schools', {
    ...existing,
    name: changes.name !== undefined ? sanitize(changes.name) : existing.name,
    address: changes.address !== undefined ? sanitize(changes.address) : existing.address,
    adminKey: existing.adminKey
  });

  await writeAuditLog(user.id, 'school_details_updated', {
    schoolId: id,
    fields: Object.keys(changes)
  });

  return saved;
}

export async function setSchoolActive(user, id, active, confirmPassword) {
  await requirePermission(user, 'schools', 'edit');

  const verified = await verifyPassword(user.id, confirmPassword || '');
  if (!verified) {
    await writeAuditLog(user.id, 'school_status_reauth_failed', {
      schoolId: id,
      attemptedActive: active
    });
    throw new Error('Password confirmation failed — school status was not changed.');
  }

  const school = await dbGet('schools', id);
  if (!school) throw new Error('School not found.');

  const saved = await dbPut('schools', { ...school, active });

  await writeAuditLog(user.id, active ? 'school_activated' : 'school_deactivated', {
    schoolId: id
  });

  return saved;
}

// PER-SCHOOL CONFIG 
function configKey(schoolId) {
  return `school:${schoolId}:config`;
}

function pendingConfigKey(schoolId) {
  return `school:${schoolId}:config:pending`;
}

const SETTINGS_VIEW_ROLES = new Set([
  'super_admin',
  'admin',
  'principal',
  'deputy_principal'
]);

const SETTINGS_EDIT_ROLES = new Set([
  'super_admin',
  'admin'
]);

const settingsReadCache = new Map();
const SETTINGS_CACHE_TTL = 15000;

function canReadServerSettings(user) {
  return SETTINGS_VIEW_ROLES.has(user?.role);
}

function canEditServerSettings(user) {
  return SETTINGS_EDIT_ROLES.has(user?.role);
}

function settingsPath(user, schoolId) {
  const query = user?.role === 'super_admin'
    ? `?schoolId=${encodeURIComponent(schoolId)}`
    : '';

  return `/settings${query}`;
}

function isBrowserOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isNetworkFailure(error) {
  return (
    error instanceof TypeError ||
    error?.name === 'AbortError' ||
    isBrowserOffline()
  );
}

function isUnconfiguredError(error) {
  return (
    error?.notConfigured === true &&
    String(error?.message || '').startsWith(
      'Cloud sync is not configured'
    )
  );
}

function defaultSchoolConfig(row) {
  return {
    schoolName: '',
    address: '',
    termStart: '',
    termEnd: '',
    feeAmounts: {},
    ...(row?.value || {})
  };
}

async function getLocalSchoolConfig(target) {
  const row = await dbGet('settings', configKey(target));
  const value = defaultSchoolConfig(row);

  if (!(value.schoolName || value.name) && target) {
    try {
      const schools = await dbQueryByIndex(
        'schools',
        'adminKey',
        target
      );

      if (schools[0]?.name) {
        value.schoolName = schools[0].name;

        if (!value.address && schools[0].address) {
          value.address = schools[0].address;
        }
      }
    } catch {
      // Keep the locally cached configuration if registry lookup fails.
    }
  }

  return value;
}

async function saveLocalSchoolConfig(target, value) {
  await dbPut('settings', {
    key: configKey(target),
    value
  });

  settingsReadCache.delete(target);
  return value;
}

async function readPendingConfigChanges(target) {
  const row = await dbGet('settings', pendingConfigKey(target));

  if (!row?.ciphertext) return null;

  const plaintext = await decryptForSchool(
    target,
    row.ciphertext
  );

  const changes = JSON.parse(plaintext);

  if (
    !changes ||
    typeof changes !== 'object' ||
    Array.isArray(changes)
  ) {
    throw new Error(
      'Pending school settings are invalid. No changes were synchronized.'
    );
  }

  return changes;
}

async function savePendingConfigChanges(target, changes) {
  const existing = await readPendingConfigChanges(target);
  const mergedChanges = {
    ...(existing || {}),
    ...changes
  };

  const ciphertext = await encryptForSchool(
    target,
    JSON.stringify(mergedChanges)
  );

  await dbPut('settings', {
    key: pendingConfigKey(target),
    ciphertext,
    updatedAt: new Date().toISOString()
  });
}

async function clearPendingConfigChanges(target) {
  // The settings store is a key/value store. A null marker is used
  // instead of introducing a new IndexedDB schema or delete API.
  await dbPut('settings', {
    key: pendingConfigKey(target),
    ciphertext: '',
    updatedAt: new Date().toISOString()
  });
}

async function syncPendingSchoolConfig(user, target) {
  if (!canEditServerSettings(user)) return false;

  const pending = await readPendingConfigChanges(target);
  if (!pending || !Object.keys(pending).length) return false;

  const updated = await apiFetch(settingsPath(user, target), {
    method: 'PUT',
    body: JSON.stringify(pending)
  });

  if (
    !updated ||
    typeof updated !== 'object' ||
    Array.isArray(updated)
  ) {
    throw new Error(
      'The server returned an invalid school settings response. Pending changes were retained.'
    );
  }

  await saveLocalSchoolConfig(target, updated);
  await clearPendingConfigChanges(target);

  return true;
}

async function fetchServerSchoolConfig(user, target) {
  const updated = await apiFetch(settingsPath(user, target));

  if (
    !updated ||
    typeof updated !== 'object' ||
    Array.isArray(updated)
  ) {
    throw new Error('The server returned invalid school settings.');
  }

  await saveLocalSchoolConfig(target, updated);
  return updated;
}


export async function getSchoolConfig(user, schoolId = null) {
  const reportReaders = [
    'super_admin',
    'admin',
    'principal',
    'deputy_principal',
    'teacher',
    'accountant',
    'student'
  ];

  if (!reportReaders.includes(user?.role)) {
    await requirePermission(user, 'settings', 'view');
  }

  const target = user.role === 'super_admin'
    ? (schoolId || user.schoolId)
    : user.schoolId;

  if (!target) {
    return defaultSchoolConfig(null);
  }

  // Keep local-only and Firebase schools away from PostgreSQL settings.
  const localConfig = await getLocalSchoolConfig(target);

  if (localConfig.cloudProvider !== 'postgres') {
    settingsReadCache.delete(target);
    return localConfig;
  }

  // Roles without server settings permission retain local read-only access.
  if (!canReadServerSettings(user)) {
    return localConfig;
  }

  const cached = settingsReadCache.get(target);

  if (
    cached &&
    Date.now() - cached.timestamp < SETTINGS_CACHE_TTL
  ) {
    return cached.value;
  }

  try {
    // Submit queued changes before retrieving the authoritative server copy.
    if (canEditServerSettings(user)) {
      await syncPendingSchoolConfig(user, target);
    }

    const value = await fetchServerSchoolConfig(user, target);

    settingsReadCache.set(target, {
      value,
      timestamp: Date.now()
    });

    return value;
  } catch (error) {
    // Only genuine connectivity/configuration problems permit local fallback.
    if (
      !isUnconfiguredError(error) &&
      !isNetworkFailure(error)
    ) {
      throw error;
    }

    return getLocalSchoolConfig(target);
  }
}

export async function updateSchoolConfig(user, changes, schoolId = null) {
  await requirePermission(user, 'settings', 'edit');

  if (
    !changes ||
    typeof changes !== 'object' ||
    Array.isArray(changes)
  ) {
    throw new Error('School settings changes must be an object.');
  }

  const target = user.role === 'super_admin'
    ? (schoolId || user.schoolId)
    : user.schoolId;

  if (!target) {
    throw new Error('School ID is required.');
  }

  let current = await getLocalSchoolConfig(target);

  const wasPostgres = current.cloudProvider === 'postgres';
  const effectiveProvider = changes.cloudProvider ?? current.cloudProvider ?? 'none';
  const usePostgres = effectiveProvider === 'postgres';

  if (usePostgres && canEditServerSettings(user)) {
    try {
      // Flush older changes before calculating the next merged configuration.
      await syncPendingSchoolConfig(user, target);

      // Refresh local settings because the pending sync may have updated them.
      current = await getLocalSchoolConfig(target);

      const merged = {
        ...current,
        ...changes
      };

      // When first enabling PostgreSQL, send the complete local configuration
      // so existing school settings are not left behind on the server.
      const payload = !wasPostgres
        ? merged
        : changes;

      const updated = await apiFetch(settingsPath(user, target), {
        method: 'PUT',
        body: JSON.stringify(payload)
      });

      if (
        !updated ||
        typeof updated !== 'object' ||
        Array.isArray(updated)
      ) {
        throw new Error(
          'The server returned invalid school settings. Local settings were not changed.'
        );
      }

      await saveLocalSchoolConfig(target, updated);
      await clearPendingConfigChanges(target);

      await writeAuditLog(user.id, 'settings_updated', {
        schoolId: target,
        changes: Object.keys(payload),
        source: 'server'
      });

      return updated;
    } catch (error) {
      const mayQueueOffline =
        isUnconfiguredError(error) ||
        isNetworkFailure(error);

      if (!mayQueueOffline) {
        throw error;
      }
    }
  }

  const merged = {
    ...current,
    ...changes
  };

  // Queue PostgreSQL changes only when PostgreSQL is the selected provider.
  // Local/Firebase configuration must not become a pending PostgreSQL write.
  if (usePostgres) {
    const pendingChanges = !wasPostgres
      ? merged
      : changes;

    await savePendingConfigChanges(target, pendingChanges);
  }

  await saveLocalSchoolConfig(target, merged);

  await writeAuditLog(user.id, 'settings_updated', {
    schoolId: target,
    changes: Object.keys(changes),
    source: usePostgres ? 'offline_pending' : 'local'
  });

  return merged;
}

export async function getSchoolLocation(user, schoolId = null) {
  const target = user.role === 'super_admin'
    ? (schoolId || user.schoolId)
    : user.schoolId;

  if (!target) return null;

  const row = await dbGet('settings', configKey(target));
  return row?.value?.location || null;
}

//  SUPER ADMIN
function requireSuperAdmin(user) {
  if (user?.role !== 'super_admin') {
    throw new Error('Only Super Admin may reset school subscriptions.');
  }
}

export async function resetSchoolSubscription(user, schoolRecordId, plan, options = {}) {
  requireSuperAdmin(user);
  await requirePermission(user, 'schools', 'edit');

  if (!['trial', 'basic', 'premium'].includes(plan)) {
    throw new Error('Plan must be trial, basic, or premium.');
  }

  const school = await dbGet('schools', schoolRecordId);
  if (!school) throw new Error('School not found.');

  const suppliedDuration = options.durationDays;
  const durationDays = suppliedDuration === undefined || suppliedDuration === null
    ? (plan === 'trial' ? 14 : 30)
    : Number(suppliedDuration);

  if (
    !Number.isInteger(durationDays) ||
    durationDays < 1 ||
    durationDays > 365
  ) {
    throw new Error('Duration must be a whole number between 1 and 365 days.');
  }

  const adminKey = normalizeAdminKey(school.adminKey || school.id);
  if (!adminKey) throw new Error('School Admin Key is missing.');

  const data = await apiFetch(
    `/schools/${encodeURIComponent(adminKey)}/subscription-reset`,
    {
      method: 'POST',
      body: JSON.stringify({ plan, durationDays })
    }
  );

  if (!data?.school || !data?.licence) {
    throw new Error('Subscription reset response is incomplete. No local changes were made.');
  }

  await verifyServerLicence(data.licence, adminKey, plan);

  const serverSchool = data.school;

  if (
    serverSchool.adminKey &&
    normalizeAdminKey(serverSchool.adminKey) !== adminKey
  ) {
    throw new Error('The server returned subscription details for a different school.');
  }

  const now = new Date().toISOString();

  const updated = {
    ...school,
    adminKey,
    name: serverSchool.name || school.name,
    plan: serverSchool.plan || plan,
    status: serverSchool.status || 'active',
    active: serverSchool.active !== false,
    trialEndsAt: serverSchool.trialEndsAt || (
      plan === 'trial' ? data.licence.expiresAt : school.trialEndsAt
    ),
    subscriptionExpiresAt: serverSchool.subscriptionExpiresAt || (
      plan !== 'trial' ? data.licence.expiresAt : null
    ),
    updatedAt: now
  };

  const saved = await dbPut('schools', updated);

  await writeAuditLog(user.id, 'subscription_reset', {
    schoolId: adminKey,
    plan,
    durationDays,
    expiresAt: data.licence.expiresAt,
    source: 'server'
  });
  return saved;
}
