import { dbPut, dbGet, dbQueryByIndex, dbGetAllForSchool } from '../core/db.js';
import { scopeToSchool } from '../core/tenant.js';
import { sanitize } from '../security/sanitize.js';

export function normalizePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0') && d.length >= 9) d = '254' + d.slice(1);
  if (d.startsWith('2540')) d = '254' + d.slice(4);
  return d;
}

export function displayPhone(raw) {
  const n = normalizePhone(raw);
  if (!n) return '';
  if (n.startsWith('254') && n.length === 12) return '0' + n.slice(3);
  return n;
}

export async function upsertGuardian(user, { name, phone, email = '', relation = 'Parent/Guardian' }) {
  const phoneNorm = normalizePhone(phone);
  if (!phoneNorm || phoneNorm.length < 9) {
    throw new Error('Guardian phone number is required (at least 9 digits).');
  }
  const nameClean = sanitize(String(name || '').trim());
  if (!nameClean) throw new Error('Guardian full name is required.');
  const schoolId = user.schoolId;
  if (!schoolId && user.role !== 'super_admin') throw new Error('School context required.');

  let existing = [];
  try {
    existing = await dbQueryByIndex('guardians', 'schoolId_phone', [schoolId, phoneNorm]);
  } catch {
    const all = await dbGetAllForSchool('guardians', schoolId);
    existing = (all || []).filter(g => normalizePhone(g.phone) === phoneNorm);
  }

  if (existing[0]) {
    const g = { ...existing[0] };
    g.name = nameClean;
    g.phone = phoneNorm;
    g.email = sanitize(email || g.email || '');
    g.relation = sanitize(relation || g.relation || 'Parent/Guardian');
    g.updatedAt = new Date().toISOString();
    return dbPut('guardians', g);
  }

  const record = scopeToSchool({
    name: nameClean,
    phone: phoneNorm,
    email: sanitize(email || ''),
    relation: sanitize(relation || 'Parent/Guardian'),
    createdAt: new Date().toISOString()
  }, user);
  return dbPut('guardians', record);
}

export async function getGuardian(user, id) {
  if (!id) return null;
  return dbGet('guardians', id);
}

export async function listGuardians(user) {
  return dbGetAllForSchool('guardians', user.schoolId);
}

export async function listStudentsForGuardian(user, guardian) {
  const { listStudents } = await import('./students.js');
  const { results } = await listStudents(user, { pageSize: 10000 });
  const phone = normalizePhone(guardian.phone);
  return results.filter(s =>
    (guardian.id && s.guardianId === guardian.id) ||
    normalizePhone(s.guardianPhone || s.guardianContact) === phone
  );
}
