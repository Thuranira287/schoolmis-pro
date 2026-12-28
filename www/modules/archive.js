import { dbPut, dbGet, dbGetAllForSchool, dbGetAll, dbTransaction } from '../core/db.js';
import { assertSameSchool } from '../core/tenant.js';
import { writeAuditLog } from '../core/audit.js';
import { requirePermission } from '../core/rbac.js';
import { levelForGrade } from '../core/curriculum.js';

export function canArchiveStudents(user) {
  return ["super_admin", "admin", "principal"].includes(user?.role);
}

export function canPromoteStudents(user) {
  return canArchiveStudents(user);
}

function normalizeAdmissionNumber(value) {
  return String(value || '').trim().replace(/\s+/g, '').toUpperCase();
}

async function moveLearnerBetweenStores({ fromStore, toStore, record, schoolId, restore = false }) {
  return dbTransaction([fromStore, toStore, 'users'], 'readwrite', (tx, done, fail) => {
    const source = tx.objectStore(fromStore);
    const target = tx.objectStore(toStore);
    const sourceRequest = source.get(record.id);

    sourceRequest.onsuccess = () => {
      const existing = sourceRequest.result;
      if (!existing || existing.schoolId !== schoolId) {
        fail(new Error('Learner record is missing or outside the selected school.'));
        return;
      }

      const targetRequest = target.index('schoolId').getAll(schoolId);
      targetRequest.onsuccess = () => {
        const admission = normalizeAdmissionNumber(record.admNo);
        const duplicate = (targetRequest.result || []).find(row =>
          row.id !== record.id && normalizeAdmissionNumber(row.admNo) === admission
        );
        if (restore && duplicate) {
          fail(new Error(`Admission ${record.admNo} is already active. Change the active learner first.`));
          return;
        }

        target.put(record);
        source.delete(record.id);

        const users = tx.objectStore('users');
        const usersRequest = users.index('schoolId').getAll(schoolId);
        usersRequest.onsuccess = () => {
          for (const linked of usersRequest.result || []) {
            if (linked.studentId === record.id) {
              const updatedUser = {
                ...linked,
                active: restore ? linked.archivedPortalWasActive === true : false,
                archivedStudent: !restore
              };
              if (restore) {
                delete updatedUser.archivedPortalWasActive;
              } else {
                // Preserve whether the account was active before archiving.
                // An independently disabled portal account must stay disabled.
                updatedUser.archivedPortalWasActive = linked.active !== false;
              }
              users.put(updatedUser);
            }
          }
          done(record);
        };
      };
      targetRequest.onerror = () => fail(targetRequest.error || new Error('Could not validate learner identity.'));
    };
    sourceRequest.onerror = () => fail(sourceRequest.error || new Error('Could not load learner record.'));
  });
}

export async function archiveStudentsByGrade(user, { grade, stream = "", reason = "graduated", note = "" }) {
  if (!canArchiveStudents(user)) throw new Error("Only school admin, principal or super admin can archive learners.");
  if (grade == null || grade === "") throw new Error("Select a grade to archive.");
  const { listStudents } = await import("./students.js");
  const { results } = await listStudents(user, { pageSize: 10000 });
  let list = (results || []).filter(s => String(s.grade) === String(grade));
  if (stream) list = list.filter(s => String(s.class || "").trim().toLowerCase() === String(stream).trim().toLowerCase());
  if (!list.length) throw new Error("No active learners match that grade/stream.");

  const archived = [];
  for (const student of list) {
    if (user.role !== "super_admin") assertSameSchool(student, user);
    const record = {
      ...student,
      archivedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      archiveReason: reason,
      archiveNote: note || "",
      archivedBy: user.id
    };
    await moveLearnerBetweenStores({
      fromStore: "students",
      toStore: "archived_students",
      record,
      schoolId: student.schoolId || user.schoolId
    });
    archived.push(record);
  }
  await writeAuditLog(user.id, "students_archived", { grade, stream, reason, count: archived.length });
  return archived;
}

export async function listArchivedStudents(user, { grade = "", stream = "" } = {}) {
  await requirePermission(user, "students", "view");
  let rows;
  if (user.role === "super_admin" && !user.schoolId) {
    rows = await dbGetAll("archived_students");
  } else {
    rows = await dbGetAllForSchool("archived_students", user.schoolId);
  }
  if (grade) rows = (rows || []).filter(s => String(s.grade) === String(grade));
  if (stream) rows = (rows || []).filter(s => String(s.class || "").trim().toLowerCase() === String(stream).trim().toLowerCase());
  return (rows || []).slice().sort((a, b) => String(b.archivedAt || "").localeCompare(String(a.archivedAt || "")));
}

export async function restoreArchivedStudent(user, archivedId) {
  if (!canArchiveStudents(user)) throw new Error("Only admin, principal or super admin can restore archived learners.");
  const row = await dbGet("archived_students", archivedId);
  if (!row) throw new Error("Archived record not found.");
  if (user.role !== "super_admin") assertSameSchool(row, user);
  const {
    archivedAt, archiveReason, archiveNote, archivedBy, archivedStudent, ...live
  } = row;
  // Ensure still unique adm no among active
  const { listStudents } = await import("./students.js");
  const { results } = await listStudents(user, { pageSize: 10000 });
  if ((results || []).some(s => String(s.admNo) === String(live.admNo) && s.schoolId === live.schoolId)) {
    throw new Error(`Admission ${live.admNo} is already active. Change the active learner first.`);
  }
  const restored = {
    ...live,
    restoredAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await moveLearnerBetweenStores({
    fromStore: "archived_students",
    toStore: "students",
    record: restored,
    schoolId: live.schoolId || user.schoolId,
    restore: true
  });
  await writeAuditLog(user.id, "student_restored_from_archive", { studentId: live.id, admNo: live.admNo });
  return live;
}

export async function isStudentArchived(schoolId, studentId, admNo) {
  try {
    if (studentId) {
      const row = await dbGet("archived_students", studentId);
      if (row) return true;
    }
    if (schoolId && admNo) {
      const all = await dbGetAllForSchool("archived_students", schoolId);
      return (all || []).some(s => String(s.admNo) === String(admNo));
    }
  } catch { /* ignore */ }
  return false;
}

/** Move learners up one grade (not archive). Stream kept. Grade 12 cannot promote. */
export async function promoteStudentsByGrade(user, { fromGrade, stream = "", toGrade = null }) {
  if (!canPromoteStudents(user)) throw new Error("Only admin, principal or super admin can promote learners.");
  const from = Number(fromGrade);
  if (!from || from < 1 || from > 12) throw new Error("Select a valid current grade.");
  const next = toGrade != null && toGrade !== "" ? Number(toGrade) : from + 1;
  if (next < 1 || next > 12) throw new Error("Cannot promote beyond Grade 12. Use Archive for school leavers.");
  if (from === 12) throw new Error("Grade 12 learners should be archived when they complete school, not promoted.");

  const { listStudents } = await import("./students.js");
  const { results } = await listStudents(user, { pageSize: 10000 });
  let list = (results || []).filter(s => String(s.grade) === String(from));
  if (stream) list = list.filter(s => String(s.class || "").trim().toLowerCase() === String(stream).trim().toLowerCase());
  if (!list.length) throw new Error("No active learners match that grade/stream.");

  const updated = [];
  for (const student of list) {
    if (user.role !== "super_admin") assertSameSchool(student, user);
    const nextLevel = levelForGrade(next);
    const patch = {
      ...student,
      grade: next,
      level: nextLevel,
      pathway: nextLevel === "senior" ? student.pathway : null,
      electives: nextLevel === "senior" ? student.electives : [],
      promotedAt: new Date().toISOString(),
      promotedFrom: from
    };
    await dbPut("students", patch);
    updated.push(patch);
  }
  await writeAuditLog(user.id, "students_promoted", { fromGrade: from, toGrade: next, stream, count: updated.length });
  return updated;
}
