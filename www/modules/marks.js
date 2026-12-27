import { dbPut, dbGet, dbDelete, dbQueryByIndex, dbGetAllForSchool } from '../core/db.js';
import { requirePermission } from '../core/rbac.js';
import { scopeToSchool, assertSameSchool } from '../core/tenant.js';
import { writeAuditLog } from '../core/audit.js';
import { sanitize } from '../security/sanitize.js';
import { subjectsForStudent } from '../core/curriculum.js';
import { scoreToGrade } from '../core/grading.js';
import { canonicalSubject, subjectsMatch } from '../core/subject-aliases.js';
import { findTeacherByEmail } from './teachers.js';

function assertValidSubject(student, subject) {
  const enrolled = subjectsForStudent(student);
  const ok = enrolled.some(s => subjectsMatch(s, subject));
  if (!ok) {
    throw new Error(`"${subject}" is not on ${student.firstName}'s enrolled subject list.`);
  }
}

async function assertTeacherMayRecordSubject(user, subject) {
  if (!user) return;
  if (['super_admin', 'admin', 'accountant'].includes(user.role)) return;
  if (!['teacher', 'principal', 'deputy_principal'].includes(user.role)) return;

  const profile = await findTeacherByEmail(user, user.email);
  if (!profile) {
    if (user.role === 'teacher') {
      throw new Error('No teacher profile is linked to your account. Ask an admin to register you under Teachers with matching email.');
    }
    return;
  }
  const assigned = profile.subjects || [];
  if (!assigned.length) {
    if (user.role === 'teacher') {
      throw new Error('Your teacher profile has no assigned subjects. Ask an admin to set your teaching subjects.');
    }
    return;
  }
  const allowed = assigned.some(s => subjectsMatch(s, subject));
  if (!allowed) {
    throw new Error(`You are not assigned to teach "${subject}". Assigned: ${assigned.join(', ')}.`);
  }
}

function normalizeTerm(term) {
  return sanitize(term).replace(/\s+/g, ' ').trim().toLowerCase();
}

async function findExistingMark(studentId, subject, term) {
  const rows = await dbQueryByIndex('marks', 'studentId', studentId);
  const termKey = normalizeTerm(term);
  const subjectKey = canonicalSubject(subject);
  return rows.find(m =>
    subjectsMatch(m.subject, subjectKey) &&
    normalizeTerm(m.term) === termKey
  ) || null;
}

// RECORD A MARK 
export async function recordMark(user, { studentId, subject, score, term, remarks }) {
  await requirePermission(user, 'marks', 'create');

  const student = await dbGet('students', studentId);
  if (!student) throw new Error('Student not found.');
  assertSameSchool(student, user);

  const resolvedSubject = canonicalSubject(subject);
  assertValidSubject(student, resolvedSubject);
  await assertTeacherMayRecordSubject(user, resolvedSubject);

  if (score < 0 || score > 100) throw new Error('Score must be between 0 and 100.');

  const duplicate = await findExistingMark(studentId, resolvedSubject, term);
  if (duplicate) {
    throw new Error(
      `A mark for ${resolvedSubject} (${sanitize(term)}) already exists for this learner. Edit the existing entry instead of creating a duplicate.`
    );
  }
  const enrolled = subjectsForStudent(student);
  const storedSubject = enrolled.find(s => subjectsMatch(s, resolvedSubject)) || resolvedSubject;

  const record = scopeToSchool({
    studentId,
    subject: sanitize(storedSubject),
    score,
    grade: scoreToGrade(score),
    term: sanitize(term),
    remarks: sanitize(remarks || ''),
    recordedBy: user.id,
    recordedAt: new Date().toISOString()
  }, user);

  const saved = await dbPut('marks', record);
  await writeAuditLog(user.id, 'mark_recorded', { studentId, subject: storedSubject, score });
  return saved;
}

// READ
export async function getMarksForStudent(user, studentId) {
  await requirePermission(user, 'marks', 'view');
  if (user.role === 'student' && (!user.studentId || String(studentId) !== String(user.studentId))) {
    throw new Error('You can only view your own marks.');
  }
  const student = await dbGet('students', studentId);
  if (!student) throw new Error('Student not found.');
  assertSameSchool(student, user);
  const records = await dbQueryByIndex('marks', 'studentId', studentId);
  return records.filter(record => record.schoolId === student.schoolId);
}

export async function getMarksForSchool(user, schoolId = null) {
  await requirePermission(user, 'marks', 'view');
  if (user.role === 'student') {
    throw new Error('Students may only view their own marks.');
  }
  const targetSchool = user.role === 'super_admin' ? (schoolId || user.schoolId) : user.schoolId;
  return dbGetAllForSchool('marks', targetSchool);
}

//  UPDATE 
export async function updateMark(user, id, changes) {
  await requirePermission(user, 'marks', 'edit');
  const existing = await dbGet('marks', id);
  if (!existing) throw new Error('Mark not found.');
  assertSameSchool(existing, user);

  const subjectForAuth = changes.subject !== undefined
    ? canonicalSubject(changes.subject)
    : existing.subject;
  await assertTeacherMayRecordSubject(user, subjectForAuth);

  const merged = { ...existing, id: existing.id, schoolId: existing.schoolId };

  if (changes.subject !== undefined) {
    const student = await dbGet('students', existing.studentId);
    if (student) assertValidSubject(student, subjectForAuth);
    const enrolled = student ? subjectsForStudent(student) : [];
    merged.subject = sanitize(
      enrolled.find(s => subjectsMatch(s, subjectForAuth)) || subjectForAuth
    );
  }
  if (changes.term !== undefined) {
    merged.term = sanitize(changes.term);
  }
  if (changes.remarks !== undefined) {
    merged.remarks = sanitize(changes.remarks || '');
  }
  if (changes.score !== undefined) {
    if (changes.score < 0 || changes.score > 100) throw new Error('Score must be between 0 and 100.');
    merged.score = changes.score;
    merged.grade = scoreToGrade(changes.score);
  }

  const collision = await findExistingMark(merged.studentId, merged.subject, merged.term);
  if (collision && collision.id !== existing.id) {
    throw new Error(
      `Another mark already exists for ${merged.subject} (${merged.term}) for this learner.`
    );
  }

  merged.updatedBy = user.id;
  merged.updatedAt = new Date().toISOString();

  const saved = await dbPut('marks', merged);
  await writeAuditLog(user.id, 'mark_updated', { markId: id, changes: Object.keys(changes) });
  return saved;
}

// DELETE 
export async function deleteMark(user, id) {
  await requirePermission(user, 'marks', 'delete');
  const existing = await dbGet('marks', id);
  if (!existing) throw new Error('Mark not found.');
  assertSameSchool(existing, user);
  await assertTeacherMayRecordSubject(user, existing.subject);

  await dbDelete('marks', id);
  await writeAuditLog(user.id, 'mark_deleted', { markId: id });
  return true;
}
