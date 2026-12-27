import { dbGet, dbDelete, dbQueryByIndex, dbGetAllForSchool, dbTransaction, generateId } from '../core/db.js';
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
  return sanitize(term ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function validateMarkInput({ subject, score, term }) {
  if (!String(subject ?? '').trim()) {
    throw new Error('Select a subject before saving the mark.');
  }
  if (!Number.isInteger(score) || score < 0 || score > 100) {
    throw new Error('Score must be a whole number between 0 and 100.');
  }
  if (!normalizeTerm(term)) {
    throw new Error('Enter a valid term before saving the mark.');
  }
}

function duplicateMark(rows, record, excludeId = null) {
  const subjectKey = canonicalSubject(record.subject);
  const termKey = normalizeTerm(record.term);
  return rows.find(mark =>
    mark.id !== excludeId &&
    subjectsMatch(mark.subject, subjectKey) &&
    normalizeTerm(mark.term) === termKey
  ) || null;
}

// The read/check/write runs in one IndexedDB read-write transaction. This
// prevents two fast submissions from creating the same learner/subject/term.
async function saveMarkWithoutDuplicate(record, { update = false } = {}) {
  return dbTransaction('marks', 'readwrite', (tx, done, fail) => {
    const store = tx.objectStore('marks');
    const request = store.index('studentId').getAll(record.studentId);
    request.onsuccess = () => {
      const duplicate = duplicateMark(request.result || [], record, update ? record.id : null);
      if (duplicate) {
        fail(new Error(update
          ? `Another mark already exists for ${record.subject} (${record.term}) for this learner.`
          : `A mark for ${record.subject} (${record.term}) already exists for this learner. Edit the existing entry instead of creating a duplicate.`));
        return;
      }
      const write = update ? store.put(record) : store.add(record);
      write.onsuccess = () => done(record);
      write.onerror = () => fail(write.error);
    };
    request.onerror = () => fail(request.error);
  });
}

// RECORD A MARK 
export async function recordMark(user, { studentId, subject, score, term, remarks }) {
  await requirePermission(user, 'marks', 'create');

  const student = await dbGet('students', studentId);
  if (!student) throw new Error('Student not found.');
  assertSameSchool(student, user);

  const resolvedSubject = canonicalSubject(subject);
  validateMarkInput({ subject: resolvedSubject, score, term });
  assertValidSubject(student, resolvedSubject);
  await assertTeacherMayRecordSubject(user, resolvedSubject);

  const enrolled = subjectsForStudent(student);
  const storedSubject = enrolled.find(s => subjectsMatch(s, resolvedSubject)) || resolvedSubject;
  const now = new Date().toISOString();

  const record = scopeToSchool({
    id: generateId(),
    schoolId: student.schoolId,
    studentId,
    subject: sanitize(storedSubject),
    score,
    grade: scoreToGrade(score),
    term: sanitize(term).replace(/\s+/g, ' ').trim(),
    remarks: sanitize(remarks || ''),
    recordedBy: user.id,
    recordedAt: now,
    createdAt: now,
    updatedAt: now
  }, user);

  const saved = await saveMarkWithoutDuplicate(record);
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
  const records = await dbGetAllForSchool('marks', targetSchool);
  return records.filter(record => record.schoolId === targetSchool);
}

//  UPDATE 
export async function updateMark(user, id, changes) {
  await requirePermission(user, 'marks', 'edit');
  const existing = await dbGet('marks', id);
  if (!existing) throw new Error('Mark not found.');
  assertSameSchool(existing, user);

  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new Error('Provide valid mark changes.');
  }
  const allowedFields = new Set(['subject', 'score', 'term', 'remarks']);
  const unsupported = Object.keys(changes).filter(key => !allowedFields.has(key));
  if (unsupported.length) throw new Error(`Unsupported mark field(s): ${unsupported.join(', ')}.`);

  const student = await dbGet('students', existing.studentId);
  if (!student) throw new Error('The learner linked to this mark no longer exists.');
  assertSameSchool(student, user);

  const merged = { ...existing, id: existing.id, schoolId: existing.schoolId };
  if (changes.subject !== undefined) {
    const subjectForAuth = canonicalSubject(changes.subject);
    if (!String(subjectForAuth).trim()) throw new Error('Select a subject before saving the mark.');
    assertValidSubject(student, subjectForAuth);
    const enrolled = subjectsForStudent(student);
    merged.subject = sanitize(
      enrolled.find(s => subjectsMatch(s, subjectForAuth)) || subjectForAuth
    );
  }
  if (changes.term !== undefined) {
    const term = sanitize(changes.term).replace(/\s+/g, ' ').trim();
    if (!term) throw new Error('Enter a valid term before saving the mark.');
    merged.term = term;
  }
  assertValidSubject(student, merged.subject);
  if (changes.remarks !== undefined) {
    merged.remarks = sanitize(changes.remarks || '');
  }
  if (changes.score !== undefined) {
    validateMarkInput({ subject: merged.subject, score: changes.score, term: merged.term });
    merged.score = changes.score;
    merged.grade = scoreToGrade(changes.score);
  } else {
    validateMarkInput({ subject: merged.subject, score: merged.score, term: merged.term });
  }
  await assertTeacherMayRecordSubject(user, merged.subject);

  merged.updatedBy = user.id;
  merged.updatedAt = new Date().toISOString();

  const saved = await saveMarkWithoutDuplicate(merged, { update: true });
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
