import { dbPut, dbGet, dbGetAll, dbDelete, dbGetAllForSchool } from '../core/db.js';
import { requirePermission } from '../core/rbac.js';
import { scopeToSchool, assertSameSchool } from '../core/tenant.js';
import { writeAuditLog } from '../core/audit.js';
import { sanitize } from '../security/sanitize.js';
import { canonicalSubject } from '../core/subject-aliases.js';
import { requireActiveSubscription } from '../core/licence.js';
import { assertClientLimit } from '../core/plan-features.js';

function normalizeSubjectList(list) {
  return (list || [])
    .map(s => canonicalSubject(sanitize(s)))
    .filter(Boolean)
    .filter((s, i, arr) => arr.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i);
}

function normalizeClassList(list) {
  return (list || [])
    .map(s => sanitize(s))
    .filter(Boolean)
    .filter((s, i, arr) => arr.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i);
}

export async function createTeacher(user, teacherData) {
  await requirePermission(user, 'teachers', 'create');
  if (user.role !== 'super_admin') {
    const ent = await requireActiveSubscription(user.schoolId);
    const existing = await listTeachers(user);
    assertClientLimit(ent.plan || ent.licence?.plan, 'maxTeachers', existing.length);
  }

  const record = scopeToSchool({
    firstName: sanitize(teacherData.firstName),
    lastName: sanitize(teacherData.lastName),
    email: sanitize(teacherData.email).toLowerCase(),
    phone: sanitize(teacherData.phone || ''),
    subjects: normalizeSubjectList(teacherData.subjects),
    classesTaught: normalizeClassList(teacherData.classesTaught),
    classTeacherClasses: normalizeClassList(teacherData.classTeacherClasses)
  }, user);

  const saved = await dbPut('teachers', record);
  await writeAuditLog(user.id, 'teacher_created', { teacherId: saved.id, email: saved.email });
  return saved;
}

export async function getTeacher(user, id) {
  await requirePermission(user, 'teachers', 'view');
  const teacher = await dbGet('teachers', id);
  if (!teacher) return null;
  assertSameSchool(teacher, user);
  return teacher;
}

export async function listTeachers(user, { schoolId = null } = {}) {
  await requirePermission(user, 'teachers', 'view');
  if (user.role === 'super_admin') {
    return schoolId ? dbGetAllForSchool('teachers', schoolId) : dbGetAll('teachers');
  }
  return dbGetAllForSchool('teachers', user.schoolId);
}

export async function findTeacherByEmail(user, email) {
  const normalized = sanitize(email || '').toLowerCase();
  if (!normalized) return null;
  const teachers = user.role === 'super_admin'
    ? await dbGetAll('teachers')
    : await dbGetAllForSchool('teachers', user.schoolId);
  return teachers.find(t => String(t.email || '').toLowerCase() === normalized) || null;
}

export async function updateTeacher(user, id, changes) {
  await requirePermission(user, 'teachers', 'edit');
  const existing = await dbGet('teachers', id);
  if (!existing) throw new Error('Teacher not found.');
  assertSameSchool(existing, user);

  const merged = {
    ...existing,
    id: existing.id,
    schoolId: existing.schoolId
  };
  if (changes.firstName !== undefined) merged.firstName = sanitize(changes.firstName);
  if (changes.lastName !== undefined) merged.lastName = sanitize(changes.lastName);
  if (changes.email !== undefined) merged.email = sanitize(changes.email).toLowerCase();
  if (changes.phone !== undefined) merged.phone = sanitize(changes.phone || '');
  if (changes.subjects !== undefined) merged.subjects = normalizeSubjectList(changes.subjects);
  if (changes.classesTaught !== undefined) merged.classesTaught = normalizeClassList(changes.classesTaught);
  if (changes.classTeacherClasses !== undefined) merged.classTeacherClasses = normalizeClassList(changes.classTeacherClasses);

  const saved = await dbPut('teachers', merged);
  await writeAuditLog(user.id, 'teacher_updated', { teacherId: id, changes: Object.keys(changes) });
  return saved;
}

export async function deleteTeacher(user, id) {
  await requirePermission(user, 'teachers', 'delete');
  const existing = await dbGet('teachers', id);
  if (!existing) throw new Error('Teacher not found.');
  assertSameSchool(existing, user);

  await dbDelete('teachers', id);
  await writeAuditLog(user.id, 'teacher_deleted', { teacherId: id, email: existing.email });
  return true;
}

