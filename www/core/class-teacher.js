import { findTeacherByEmail } from '../modules/teachers.js';

function norm(value) {
  return String(value || '').trim().toLowerCase();
}

function tokensForAssignment(label) {
  const raw = String(label || '').trim();
  if (!raw) return [];
  const n = norm(raw).replace(/^grade\s+/, '');
  const out = new Set([n]);
  const parts = n.split(/[\s\-/|]+/).filter(Boolean);
  parts.forEach(p => out.add(p));
  if (parts.length >= 2) {
    out.add(parts.slice(1).join(' '));
    out.add(parts[0]);
  }
  return [...out];
}

export function parseGradeStream(label) {
  const n = norm(label).replace(/^grade\s+/, '');
  if (!n) return { grade: null, stream: null };
  const parts = n.split(/[\s\-/|]+/).filter(Boolean);
  if (parts.length >= 2 && /^\d{1,2}$/.test(parts[0])) {
    return { grade: parts[0], stream: parts.slice(1).join(' ') };
  }
  if (/^\d{1,2}$/.test(n)) return { grade: n, stream: null };
  return { grade: null, stream: n };
}

export function assignmentCoversLearner(assignedLabel, studentStream, studentGrade) {
  const a = parseGradeStream(assignedLabel);
  const parsedStudentStream = parseGradeStream(studentStream);
  const sGrade = studentGrade != null && studentGrade !== ''
    ? String(studentGrade)
    : (parsedStudentStream.grade || null);
  const sStream = studentStream != null && String(studentStream).trim() !== ''
    ? norm(parsedStudentStream.grade ? parsedStudentStream.stream : studentStream)
    : null;

  if (a.grade && a.stream) {
    return sGrade === a.grade && sStream === a.stream;
  }
  if (a.grade && !a.stream) {
    return sGrade === a.grade;
  }
  if (!a.grade && a.stream) {
    return sStream === a.stream;
  }
  // Fallback token overlap
  const studentTokens = new Set([
    ...tokensForAssignment(studentStream),
    ...tokensForAssignment(sGrade || ''),
    ...tokensForAssignment(sGrade && studentStream ? `${sGrade} ${studentStream}` : '')
  ]);
  return tokensForAssignment(assignedLabel).some(t => t && studentTokens.has(t));
}

function streamMatchesAssignment(assignedList, studentStream, studentGrade) {
  if (!assignedList || !assignedList.length) return false;
  return assignedList.some(label => assignmentCoversLearner(label, studentStream, studentGrade));
}

export async function getAssignedStreams(user) {
  if (!user || !['teacher', 'principal', 'deputy_principal'].includes(user.role)) return null;
  const profile = await findTeacherByEmail(user, user.email);
  if (!profile) return user.role === 'teacher' ? [] : null;
  return profile.classesTaught || [];
}

export async function isClassTeacher(user) {
  if (!user) return false;
  if (['super_admin', 'admin', 'principal', 'deputy_principal'].includes(user.role)) return true;
  if (user.role !== 'teacher') return false;
  const streams = await getAssignedStreams(user);
  return Array.isArray(streams) && streams.length > 0;
}

export async function teacherCoversStream(user, stream, grade = null) {
  if (!user) return false;
  if (['super_admin', 'admin', 'principal', 'deputy_principal'].includes(user.role)) return true;
  if (user.role !== 'teacher') return false;
  const streams = await getAssignedStreams(user);
  if (!streams || !streams.length) return false;
  return streamMatchesAssignment(streams, stream, grade);
}

export async function teacherCoversStudent(user, student) {
  if (!student) return false;
  return teacherCoversStream(user, student.class, student.grade);
}

// Explicit report-card assignment. New records use classTeacherClasses; legacy
// records without that property retain their previous classesTaught scope.
export async function getAssignedClassTeacherStreams(user) {
  if (!user || user.role !== 'teacher') return [];
  const profile = await findTeacherByEmail(user, user.email);
  if (!profile) return [];
  return Array.isArray(profile.classTeacherClasses)
    ? profile.classTeacherClasses
    : (profile.classesTaught || []);
}

export async function isAssignedClassTeacher(user) {
  if (!user) return false;
  if (['super_admin', 'admin', 'principal', 'deputy_principal'].includes(user.role)) return true;
  if (user.role !== 'teacher') return false;
  const streams = await getAssignedClassTeacherStreams(user);
  return streams.length > 0;
}

export async function teacherCoversReportStudent(user, student) {
  if (!user || user.role !== 'teacher' || !student) return false;
  const streams = await getAssignedClassTeacherStreams(user);
  return streamMatchesAssignment(streams, student.class, student.grade);
}

export async function canDownloadReports(user) {
  if (!user) return false;
  if (['super_admin', 'admin', 'principal', 'deputy_principal'].includes(user.role)) return true;
  return isAssignedClassTeacher(user);
}

// Individual report
export async function canDownloadReportForStudent(user, student) {
  if (!user || !student) return false;
  if (user.role === 'student') {
    return !!(user.studentId && String(student.id) === String(user.studentId));
  }
  if (['super_admin', 'admin', 'principal', 'deputy_principal'].includes(user.role)) return true;
  if (user.role !== 'teacher') return false;
  return teacherCoversReportStudent(user, student);
}

export async function canMarkAttendance(user) {
  if (!user) return false;
  if (['super_admin', 'admin', 'principal', 'deputy_principal'].includes(user.role)) return true;
  return isClassTeacher(user);
}

export function formatClassTeacherScope(classesTaught) {
  if (!classesTaught || !classesTaught.length) return null;
  return classesTaught.map(label => {
    const { grade, stream } = parseGradeStream(label);
    if (grade && stream) return `Grade ${grade} · ${stream}`;
    if (grade) return `Grade ${grade}`;
    if (stream) return stream;
    return label;
  }).join(', ');
}
