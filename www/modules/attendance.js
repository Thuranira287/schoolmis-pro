import { dbPut, dbGet, dbDelete, dbQueryByIndex, dbGetAll, dbTransaction, generateId } from '../core/db.js';
import { requirePermission } from '../core/rbac.js';
import { scopeToSchool, assertSameSchool } from '../core/tenant.js';
import { writeAuditLog } from '../core/audit.js';
import { sanitize } from '../security/sanitize.js';
import { isWithinRadius } from '../core/geolocation.js';
import { getSchoolLocation } from './settings.js';
import { findTeacherByEmail } from './teachers.js';
import { canMarkAttendance, teacherCoversStream, teacherCoversStudent } from '../core/class-teacher.js';

const STATUSES = ['present', 'absent', 'late', 'excused'];

function normalizeAttendanceDate(value) {
  const date = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Attendance date must use YYYY-MM-DD format.');
  }
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('Enter a valid calendar date for attendance.');
  }
  return date;
}

async function saveDailyAttendance(record) {
  return dbTransaction('attendance', 'readwrite', (tx, done, fail) => {
    const store = tx.objectStore('attendance');
    const request = store.index('studentId').getAll(record.studentId);
    request.onsuccess = () => {
      const existing = (request.result || []).find(row =>
        row.schoolId === record.schoolId && row.date === record.date
      );
      const now = new Date().toISOString();
      const saved = {
        ...record,
        id: existing?.id || generateId(),
        createdAt: existing?.createdAt || now,
        updatedAt: now
      };
      const write = store.put(saved);
      write.onsuccess = () => done(saved);
      write.onerror = () => fail(write.error);
    };
    request.onerror = () => fail(request.error);
  });
}

async function assertTeacherMayMarkClass(user, student) {
  if (!user || user.role !== 'teacher') return;
  const profile = await findTeacherByEmail(user, user.email);
  if (!profile) return;
  const assigned = profile.classesTaught || [];
  if (!assigned.length) return;
  if (await teacherCoversStudent(user, student)) return;
  const grade = student.grade != null ? student.grade : '';
  const stream = student.class || '';
  const where = [grade !== '' ? `Grade ${grade}` : null, stream || null].filter(Boolean).join(' ') || '—';
  throw new Error(
    `You may only mark attendance for your assigned groups (${assigned.join(', ')}). This learner is in "${where}".`
  );
}

export async function getTeacherAssignedClasses(user) {
  if (!user || user.role !== 'teacher') return null;
  const profile = await findTeacherByEmail(user, user.email);
  if (!profile || !(profile.classesTaught || []).length) return null;
  return profile.classesTaught;
}

export async function markAttendance(user, { studentId, date, status, note }) {
  await requirePermission(user, 'attendance', 'create');
  if (!(await canMarkAttendance(user))) {
    throw new Error('Only school admins and class teachers may mark student attendance.');
  }
  if (!STATUSES.includes(status)) throw new Error(`Status must be one of: ${STATUSES.join(', ')}`);
  const attendanceDate = normalizeAttendanceDate(date);

  const student = await dbGet('students', studentId);
  if (!student) throw new Error('Student not found.');
  assertSameSchool(student, user);
  await assertTeacherMayMarkClass(user, student);

  const record = scopeToSchool({
    schoolId: student.schoolId,
    studentId,
    date: attendanceDate,
    status,
    note: sanitize(note || ''),
    recordedBy: user.id
  }, user);

  const saved = await saveDailyAttendance(record);
  await writeAuditLog(user.id, 'attendance_marked', { studentId, date, status });
  return saved;
}

export async function getAttendanceForStudent(user, studentId) {
  await requirePermission(user, 'attendance', 'view');
  if (user.role === 'student' && (!user.studentId || String(studentId) !== String(user.studentId))) {
    throw new Error('You can only view your own attendance.');
  }
  const student = await dbGet('students', studentId);
  if (!student) throw new Error('Student not found.');
  assertSameSchool(student, user);
  if (user.role === 'teacher') {
    if (!(await canMarkAttendance(user))) {
      throw new Error('Only class teachers may view student attendance.');
    }
    if (!(await teacherCoversStudent(user, student))) {
      throw new Error('You may only view attendance for learners in your assigned Grade/Stream.');
    }
  }
  const records = await dbQueryByIndex('attendance', 'studentId', studentId);
  return records.filter(record => record.schoolId === student.schoolId);
}

export async function getAttendanceForDate(user, date, schoolId = null) {
  await requirePermission(user, 'attendance', 'view');
  if (user.role === 'student') {
    throw new Error('Students may only view their own attendance.');
  }
  if (user.role === 'teacher' && !(await canMarkAttendance(user))) {
    throw new Error('Only class teachers may view student attendance.');
  }
  const targetSchool = user.role === 'super_admin' ? (schoolId || user.schoolId) : user.schoolId;
  let dayRecords = await dbQueryByIndex('attendance', 'date', date);
  if (user.role !== 'super_admin' || schoolId) dayRecords = dayRecords.filter(r => r.schoolId === targetSchool);
  const assigned = await getTeacherAssignedClasses(user);
  if (assigned) {
    const filtered = [];
    for (const row of dayRecords) {
      const student = await dbGet('students', row.studentId);
      if (student && await teacherCoversStudent(user, student)) filtered.push(row);
    }
    dayRecords = filtered;
  }
  return dayRecords;
}

export async function deleteAttendanceRecord(user, id) {
  await requirePermission(user, 'attendance', 'delete');
  const existing = await dbGet('attendance', id);
  if (!existing) throw new Error('Attendance record not found.');
  assertSameSchool(existing, user);

  await dbDelete('attendance', id);
  await writeAuditLog(user.id, 'attendance_deleted', { attendanceId: id });
  return true;
}

//TEACHER CLOCK IN / OUT

function todayISO() {
  return new Date().toISOString().split('T')[0];
}

function hoursBetween(startIso, endIso) {
  return Math.round(((new Date(endIso) - new Date(startIso)) / 3600000) * 100) / 100;
}

async function assertWithinSchoolGeofence(user, coords) {
  const location = await getSchoolLocation(user);
  if (!location || location.latitude == null || location.longitude == null || !location.radiusMeters) {
    return;
  }
  if (!coords) {
    throw new Error('Location access is required to clock in/out at this school.');
  }
  if (!isWithinRadius(location, coords, location.radiusMeters)) {
    throw new Error(`You must be within ${location.radiusMeters}m of the school to clock in/out.`);
  }
}

export async function clockIn(user, teacherId = user.id, coords = null) {
  if (user.role === 'teacher' && teacherId !== user.id) throw new Error('Teachers can only clock in for their own account.');
  await requirePermission(user, 'attendance', teacherId === user.id ? 'create' : 'edit');
  await assertWithinSchoolGeofence(user, coords);

  const date = todayISO();
  const existing = (await dbQueryByIndex('teacher_attendance', 'teacherId', teacherId))
    .find(a => a.date === date);
  if (existing) return existing;

  const record = scopeToSchool({
    teacherId,
    date,
    timeIn: new Date().toISOString(),
    timeOut: null,
    hoursWorked: null,
    clockInLatitude: coords?.latitude ?? null,
    clockInLongitude: coords?.longitude ?? null,
    staffName: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.name || user.fullName || user.email || user.id
  }, user);

  const saved = await dbPut('teacher_attendance', record);
  await writeAuditLog(user.id, 'teacher_clock_in', { teacherId, date });
  return saved;
}

export async function clockOut(user, teacherId = user.id, coords = null) {
  if (user.role === 'teacher' && teacherId !== user.id) throw new Error('Teachers can only clock out for their own account.');
  await requirePermission(user, 'attendance', teacherId === user.id ? 'create' : 'edit');
  await assertWithinSchoolGeofence(user, coords);

  const date = todayISO();
  const existing = (await dbQueryByIndex('teacher_attendance', 'teacherId', teacherId))
    .find(a => a.date === date);
  if (!existing) throw new Error('No clock-in record found for today.');
  if (existing.timeOut) return existing;

  const timeOut = new Date().toISOString();
  const saved = await dbPut('teacher_attendance', {
    ...existing,
    timeOut,
    hoursWorked: hoursBetween(existing.timeIn, timeOut),
    clockOutLatitude: coords?.latitude ?? null,
    clockOutLongitude: coords?.longitude ?? null
  });
  await writeAuditLog(user.id, 'teacher_clock_out', { teacherId, date, hoursWorked: saved.hoursWorked });
  return saved;
}

export async function getTodayClockStatus(user, teacherId = user.id) {
  if (user.role === 'teacher' && teacherId !== user.id) throw new Error('Teachers can only view their own clock status.');
  const date = todayISO();
  const record = (await dbQueryByIndex('teacher_attendance', 'teacherId', teacherId))
    .find(a => a.date === date);
  return record || null;
}

// Time-in / time-out / hours-worked
export async function getTeacherAttendanceReport(user, { from, to, teacherId = null, schoolId = null } = {}) {
  await requirePermission(user, 'attendance', 'view');
  if (user.role === 'student') {
    throw new Error('Students cannot access staff attendance reports.');
  }
  if (user.role === 'teacher') teacherId = user.id;
  const targetSchool = user.role === 'super_admin' ? (schoolId || user.schoolId) : user.schoolId;

  let records = teacherId
    ? await dbQueryByIndex('teacher_attendance', 'teacherId', teacherId)
    : (user.role === 'super_admin' && !schoolId ? await dbGetAll('teacher_attendance') : await dbQueryByIndex('teacher_attendance', 'schoolId', targetSchool));

  if (teacherId) records = records.filter(r => r.schoolId === targetSchool);
  else if (user.role !== 'super_admin' || schoolId) records = records.filter(r => r.schoolId === targetSchool);
  if (from) records = records.filter(r => r.date >= from);
  if (to) records = records.filter(r => r.date <= to);

  return records.sort((a, b) => b.date.localeCompare(a.date));
}
