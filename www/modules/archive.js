import { dbPut, dbGet, dbDelete, dbGetAllForSchool, dbGetAll } from '../core/db.js';
import { scopeToSchool, assertSameSchool } from '../core/tenant.js';
import { writeAuditLog } from '../core/audit.js';
import { requirePermission } from '../core/rbac.js';
import { levelForGrade } from '../core/curriculum.js';

export function canArchiveStudents(user) {
  return ["super_admin", "admin", "principal"].includes(user?.role);
}

export function canPromoteStudents(user) {
  return canArchiveStudents(user);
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
      archiveReason: reason,
      archiveNote: note || "",
      archivedBy: user.id
    };
    await dbPut("archived_students", record);
    await dbDelete("students", student.id);
    try {
      const users = await dbQueryUsers(student.schoolId || user.schoolId);
      for (const u of users || []) {
        if (u.studentId === student.id) {
          await dbPut("users", { ...u, active: false, archivedStudent: true });
        }
      }
    } catch { /* optional */ }
    archived.push(record);
  }
  await writeAuditLog(user.id, "students_archived", { grade, stream, reason, count: archived.length });
  return archived;
}

async function dbQueryUsers(schoolId) {
  try {
    const { dbQueryByIndex } = await import("../core/db.js");
    return await dbQueryByIndex("users", "schoolId", schoolId);
  } catch {
    return [];
  }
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
  await dbPut("students", { ...live, restoredAt: new Date().toISOString() });
  await dbDelete("archived_students", archivedId);
  try {
    const users = await dbQueryUsers(live.schoolId || user.schoolId);
    for (const u of users || []) {
      if (u.studentId === live.id) {
        await dbPut("users", { ...u, active: true, archivedStudent: false });
      }
    }
  } catch { /* optional */ }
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
