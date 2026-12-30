import { dbPut, dbGet, dbGetAll, dbDelete, dbGetAllForSchool, dbQueryByIndex, dbTransaction, generateId } from '../core/db.js';
import { requirePermission } from '../core/rbac.js';
import { scopeToSchool, assertSameSchool } from '../core/tenant.js';
import { writeAuditLog } from '../core/audit.js';
import { sanitize } from '../security/sanitize.js';
import { upsertGuardian, normalizePhone } from './guardians.js';
import { levelForGrade, SENIOR_SCHOOL_PATHWAYS, SCHOOL_LEVELS } from '../core/curriculum.js';
import { normalizeKnecNumber, knecNumberProblem } from '../core/learner-id.js';
import { teacherCoversStream, isClassTeacher, getAssignedStreams, getAssignedClassTeacherStreams, assignmentCoversLearner } from '../core/class-teacher.js';
import { requireActiveSubscription } from '../core/licence.js';
import { assertClientLimit } from '../core/plan-features.js';

function validateElectives(level, pathway, electives) {
  if (level !== SCHOOL_LEVELS.SENIOR) return [];
  if (!pathway || !SENIOR_SCHOOL_PATHWAYS[pathway]) {
    throw new Error('Senior School students must be enrolled in a pathway (STEM, SOCIAL_SCIENCES, or ARTS_SPORTS_SCIENCE).');
  }
  const allowed = SENIOR_SCHOOL_PATHWAYS[pathway].electives;
  const chosen = (electives || []).map(sanitize);
  if (chosen.length !== 3) {
    throw new Error(`Senior School students must choose exactly 3 electives (got ${chosen.length}).`);
  }
  const invalid = chosen.filter(e => !allowed.includes(e));
  if (invalid.length) {
    throw new Error(`${invalid.join(', ')} ${invalid.length > 1 ? 'are' : 'is'} not offered under the ${SENIOR_SCHOOL_PATHWAYS[pathway].label} pathway.`);
  }
  return chosen;
}

function knecNumberFor(value) {
  const problem = knecNumberProblem(value);
  if (problem) throw new Error(problem);
  return normalizeKnecNumber(value) || null;
}

async function assertKnecNumberFree(knecNumber, exceptId = null) {
  if (!knecNumber) return;
  const holders = await dbQueryByIndex('students', 'knecNumber', knecNumber);
  if (holders.some(holder => holder.id !== exceptId)) {
    throw new Error('Another learner already has this KNEC assessment number. Each learner needs their own.');
  }
}

function normalizeAdmissionNumber(value) {
  return sanitize(value).trim().replace(/\s+/g, '').toUpperCase();
}

async function assertAdmissionNumberFree(schoolId, admNo, exceptId = null) {
  const normalized = normalizeAdmissionNumber(admNo);
  if (!normalized) throw new Error('Admission number is required.');

  const [active, archived] = await Promise.all([
    dbGetAllForSchool('students', schoolId),
    dbGetAllForSchool('archived_students', schoolId)
  ]);

  const isArchivedMatch = (archived || []).some(record =>
    record.id !== exceptId && normalizeAdmissionNumber(record.admNo) === normalized
  );
  const isActiveMatch = (active || []).some(record =>
    record.id !== exceptId && normalizeAdmissionNumber(record.admNo) === normalized
  );

  if (isArchivedMatch) {
    throw new Error('This admission number belongs to an archived learner and cannot be registered again. Restore the original learner if they are returning.');
  }
  if (isActiveMatch) {
    throw new Error('This admission number is already used in your school.');
  }
}

// Identity checks and the final student write share one read-write transaction.
// This closes the race where two enrolments both pass a separate preflight query.
async function saveStudentWithUniqueIdentity(record, { update = false } = {}) {
  const normalizedAdmNo = normalizeAdmissionNumber(record.admNo);
  const normalizedKnec = normalizeKnecNumber(record.knecNumber);
  if (!normalizedAdmNo) throw new Error('Admission number is required.');

  return dbTransaction(['students', 'archived_students'], 'readwrite', (tx, done, fail) => {
    const activeStore = tx.objectStore('students');
    const archivedStore = tx.objectStore('archived_students');
    const requests = [
      ['active', activeStore.index('schoolId').getAll(record.schoolId)],
      ['archived', archivedStore.index('schoolId').getAll(record.schoolId)]
    ];
    if (normalizedKnec) {
      requests.push(['knec', activeStore.index('knecNumber').getAll(normalizedKnec)]);
    }

    const results = {};
    let pending = requests.length;
    const finishChecks = () => {
      const activeMatch = (results.active || []).some(student =>
        student.id !== record.id && normalizeAdmissionNumber(student.admNo) === normalizedAdmNo
      );
      if (activeMatch) {
        fail(new Error('This admission number is already used in your school.'));
        return;
      }

      const archivedMatch = (results.archived || []).some(student =>
        student.id !== record.id && normalizeAdmissionNumber(student.admNo) === normalizedAdmNo
      );
      if (archivedMatch) {
        fail(new Error('This admission number belongs to an archived learner and cannot be registered again. Restore the original learner if they are returning.'));
        return;
      }

      const knecMatch = (results.knec || []).some(student => student.id !== record.id);
      if (knecMatch) {
        fail(new Error('Another learner already has this KNEC assessment number. Each learner needs their own.'));
        return;
      }

      const write = update ? activeStore.put(record) : activeStore.add(record);
      write.onsuccess = () => done(record);
      write.onerror = () => fail(write.error);
    };

    for (const [key, request] of requests) {
      request.onsuccess = () => {
        results[key] = request.result || [];
        pending -= 1;
        if (pending === 0) finishChecks();
      };
      request.onerror = () => fail(request.error);
    }
  });
}

// CREATE 
export async function createStudent(user, studentData) {
  await requirePermission(user, 'students', 'create');
  if (user.role !== 'super_admin') {
    const ent = await requireActiveSubscription(user.schoolId);
    const { dbGetAllForSchool } = await import('../core/db.js');
    const existing = await dbGetAllForSchool('students', user.schoolId);
    assertClientLimit(ent.plan || ent.licence?.plan, 'maxStudents', existing.length);
  }
  if (user.role === 'teacher') {
    const allowed = await isClassTeacher(user);
    if (!allowed) throw new Error('Only class teachers may enrol learners.');
    const stream = studentData.class;
    const grade = studentData.grade;
    if (!(await teacherCoversStream(user, stream, grade))) {
      const label = [grade != null && grade !== '' ? `Grade ${grade}` : null, stream || null].filter(Boolean).join(' ') || '—';
      throw new Error(`You may only enrol learners into your assigned Grade/Stream groups. "${label}" is not in your assignment.`);
    }
  }

  const level = levelForGrade(studentData.grade);
  const electives = validateElectives(level, studentData.pathway, studentData.electives);
  if (!user.schoolId) throw new Error('Select a school before enrolling a learner.');
  const admNo = sanitize(studentData.admNo);
  await assertAdmissionNumberFree(user.schoolId, admNo);
  const knecNumber = knecNumberFor(studentData.knecNumber);
  await assertKnecNumberFree(knecNumber);
  const guardianName = sanitize(studentData.guardianName || studentData.parentName || '');
  const guardianPhoneRaw = studentData.guardianPhone || studentData.guardianContact || '';
  const guardianRelation = sanitize(studentData.guardianRelation || 'Parent/Guardian');
  const guardianEmail = sanitize(studentData.guardianEmail || '');
  let guardianId = null;
  let guardianPhone = normalizePhone(guardianPhoneRaw);
  if (guardianName && guardianPhone) {
    const guardian = await upsertGuardian(user, {
      name: guardianName,
      phone: guardianPhone,
      email: guardianEmail,
      relation: guardianRelation
    });
    guardianId = guardian.id;
    guardianPhone = guardian.phone;
  } else if (guardianPhoneRaw) {
    guardianPhone = normalizePhone(guardianPhoneRaw);
  }

  const now = new Date().toISOString();
  const record = scopeToSchool({
    id: generateId(),
    admNo,
    knecNumber,
    firstName: sanitize(studentData.firstName),
    lastName: sanitize(studentData.lastName),
    gender: sanitize(studentData.gender || ''),
    grade: studentData.grade,
    level,
    class: sanitize(studentData.class),
    pathway: level === SCHOOL_LEVELS.SENIOR ? studentData.pathway : null,
    electives,               
    guardianName: guardianName || '',
    guardianPhone: guardianPhone || '',
    guardianRelation: guardianRelation || '',
    guardianEmail: guardianEmail || '',
    guardianContact: guardianPhone || sanitize(studentData.guardianContact || ''),
    createdAt: now,
    updatedAt: now
  }, user);

  const saved = await saveStudentWithUniqueIdentity(record);
  await writeAuditLog(user.id, 'student_created', { studentId: saved.id, admNo: saved.admNo });
  return saved;
}

// READ 
export async function getStudent(user, id) {
  await requirePermission(user, 'students', 'view');
  const student = await dbGet('students', id);
  if (!student) return null;
  if (user.role === 'student') {
    if (!user.studentId) {
      throw new Error('Your student account is not linked to a learner record.');
    }
    if (String(student.id) !== String(user.studentId) || String(id) !== String(user.studentId)) {
      throw new Error('You can only view your own learner record.');
    }
  }
  assertSameSchool(student, user);
  if (user.role === 'teacher' && !(await teacherCoversStream(user, student.class, student.grade))) {
    throw new Error('Teachers may only view learners in their assigned Grade/Stream groups.');
  }
  return student;
}

export async function listStudents(user, { search = '', grade = null, cls = null, schoolId = null, page = 1, pageSize = 25, reportCardScope = false } = {}) {
  await requirePermission(user, 'students', 'view');
  if (user.role === 'student') {
    if (!user.studentId) {
      throw new Error('Your student account is not linked to a learner record.');
    }
    const mine = await dbGet('students', user.studentId);
    if (!mine) throw new Error('Your linked learner record could not be found.');
    assertSameSchool(mine, user);
    const results = [mine];
    return { results, total: 1, page: 1, pageSize };
  }

  let students;
  if (user.role === 'super_admin') {
    students = schoolId ? await dbGetAllForSchool('students', schoolId) : await dbGetAll('students');
  } else {
    students = await dbGetAllForSchool('students', user.schoolId);
  }

  if (user.role === 'teacher') {
    const assignments = reportCardScope
      ? await getAssignedClassTeacherStreams(user)
      : await getAssignedStreams(user);
    students = students.filter(student =>
      (assignments || []).some(assignment =>
        assignmentCoversLearner(assignment, student.class, student.grade)
      )
    );
  }

  if (grade) students = students.filter(s => s.grade === grade);
  if (cls) students = students.filter(s => s.class === cls);
  if (search) {
    const q = search.toLowerCase();
    students = students.filter(s =>
    s.admNo.toLowerCase().includes(q) ||
      String(s.knecNumber || '').toLowerCase().includes(q) ||
      `${s.firstName} ${s.lastName}`.toLowerCase().includes(q)
    );
  }

  const total = students.length;
  const start = (page - 1) * pageSize;
  return {
    total,
    page,
    pageSize,
    results: students.slice(start, start + pageSize)
  };
}

// UPDATE 
export async function updateStudent(user, id, changes) {
  await requirePermission(user, 'students', 'edit');
  const existing = await dbGet('students', id);
  if (!existing) throw new Error('Student not found.');
  assertSameSchool(existing, user);
  if (user.role === 'teacher') {
    if (!(await teacherCoversStream(user, existing.class, existing.grade))) {
      throw new Error('Class teachers may only edit learners in their assigned Grade/Stream groups.');
    }
    const nextStream = changes.class !== undefined ? changes.class : existing.class;
    const nextGrade = changes.grade !== undefined ? changes.grade : existing.grade;
    if (!(await teacherCoversStream(user, nextStream, nextGrade))) {
      throw new Error('You cannot move a learner outside your assigned Grade/Stream groups.');
    }
  }

  const merged = { ...existing, id: existing.id, schoolId: existing.schoolId };
  if (changes.firstName !== undefined) merged.firstName = sanitize(changes.firstName);
  if (changes.lastName !== undefined) merged.lastName = sanitize(changes.lastName);
  if (changes.class !== undefined) merged.class = sanitize(changes.class);
  if (changes.gender !== undefined) merged.gender = sanitize(changes.gender || '');
  if (changes.guardianContact !== undefined) merged.guardianContact = sanitize(changes.guardianContact || '');
  if (changes.guardianName !== undefined || changes.guardianPhone !== undefined ||
      changes.guardianRelation !== undefined || changes.guardianEmail !== undefined ||
      changes.guardianContact !== undefined) {
    const gName = changes.guardianName !== undefined ? sanitize(changes.guardianName || '') : (merged.guardianName || '');
    const gPhoneRaw = changes.guardianPhone !== undefined
      ? changes.guardianPhone
      : (changes.guardianContact !== undefined ? changes.guardianContact : (merged.guardianPhone || merged.guardianContact || ''));
    const gRel = changes.guardianRelation !== undefined ? sanitize(changes.guardianRelation || 'Parent/Guardian') : (merged.guardianRelation || 'Parent/Guardian');
    const gEmail = changes.guardianEmail !== undefined ? sanitize(changes.guardianEmail || '') : (merged.guardianEmail || '');
    const gPhone = normalizePhone(gPhoneRaw);
    if (gName && gPhone) {
      const guardian = await upsertGuardian(user, { name: gName, phone: gPhone, email: gEmail, relation: gRel });
      merged.guardianId = guardian.id;
      merged.guardianName = guardian.name;
      merged.guardianPhone = guardian.phone;
      merged.guardianRelation = guardian.relation;
      merged.guardianEmail = guardian.email || '';
      merged.guardianContact = guardian.phone;
    } else {
      merged.guardianName = gName;
      merged.guardianPhone = gPhone;
      merged.guardianRelation = gRel;
      merged.guardianEmail = gEmail;
      merged.guardianContact = gPhone || sanitize(changes.guardianContact || merged.guardianContact || '');
      if (!gPhone) merged.guardianId = null;
    }
  }
  if (changes.pathway !== undefined) merged.pathway = changes.pathway || null;
  if (changes.grade !== undefined) {
    merged.grade = Number(changes.grade);
    merged.level = levelForGrade(merged.grade);
  }
  if (changes.admNo !== undefined) {
    merged.admNo = sanitize(changes.admNo);
    await assertAdmissionNumberFree(existing.schoolId, merged.admNo, id);
  }
  if (changes.knecNumber !== undefined) {
    merged.knecNumber = knecNumberFor(changes.knecNumber);
    await assertKnecNumberFree(merged.knecNumber, id);
  }
  if (changes.grade !== undefined || changes.pathway !== undefined || changes.electives !== undefined) {
    merged.electives = validateElectives(merged.level, merged.pathway, changes.electives !== undefined ? changes.electives : merged.electives);
    if (merged.level !== SCHOOL_LEVELS.SENIOR) merged.pathway = null;
  }

  merged.updatedAt = new Date().toISOString();
  const identityChanged = changes.admNo !== undefined || changes.knecNumber !== undefined;
  const saved = identityChanged
    ? await saveStudentWithUniqueIdentity(merged, { update: true })
    : await dbPut('students', merged);
  await writeAuditLog(user.id, 'student_updated', { studentId: id, changes: Object.keys(changes) });
  return saved;
}

export async function deleteStudent(user, id) {
  await requirePermission(user, 'students', 'delete');
  const existing = await dbGet('students', id);
  if (!existing) throw new Error('Student not found.');
  assertSameSchool(existing, user);
  if (user.role === 'teacher') {
    if (!(await teacherCoversStream(user, existing.class, existing.grade))) {
      throw new Error('Class teachers may only delete learners in their assigned Grade/Stream groups.');
    }
  }

  await dbDelete('students', id);
  await writeAuditLog(user.id, 'student_deleted', { studentId: id, admNo: existing.admNo });
  return true;
}

export async function getStudentByAdmNo(user, admNo) {
  await requirePermission(user, 'students', 'view');
  if (user.role === 'student') {
    if (!user.studentId) throw new Error('Your student account is not linked to a learner record.');
    const own = await dbGet('students', user.studentId);
    if (!own) throw new Error('Your linked learner record could not be found.');
    assertSameSchool(own, user);
    if (sanitize(own.admNo) !== sanitize(admNo)) {
      throw new Error('You can only view your own learner record.');
    }
    return own;
  }
  if (user.role === 'super_admin') {
    const all = await dbGetAll('students');
    const matches = all.filter(row => row.admNo === sanitize(admNo));
    if (matches.length > 1) throw new Error('More than one school uses this admission number. Specify the school to identify the learner.');
    return matches[0] || null;
  }
  const matches = await dbQueryByIndex('students', 'schoolId_admNo', [user.schoolId, sanitize(admNo)]);
  const learner = matches[0] || null;
  if (learner && user.role === 'teacher' && !(await teacherCoversStream(user, learner.class, learner.grade))) {
    throw new Error('Teachers may only view learners in their assigned Grade/Stream groups.');
  }
  return learner;
}

