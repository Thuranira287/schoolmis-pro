import { getMarksForSchool } from './marks.js';
import { listStudents } from './students.js';
import { scoreToGrade, scoreToAchievementLevel, overallGrade, overallAchievement, GRADE_BANDS, ACHIEVEMENT_LEVELS } from '../core/grading.js';
import { classLabel, classGroupKey } from '../core/curriculum.js';

export async function classAveragesBySubject(user, schoolId = null) {
  const marks = await getMarksForSchool(user, schoolId);
  const bySubject = {};
  marks.forEach(m => {
    if (!bySubject[m.subject]) bySubject[m.subject] = [];
    bySubject[m.subject].push(m.score);
  });
  return Object.entries(bySubject).map(([subject, scores]) => ({
    subject,
    average: Math.round(scores.reduce((s, n) => s + n, 0) / scores.length),
    count: scores.length
  }));
}

export async function gradeDistribution(user, schoolId = null) {
  const marks = await getMarksForSchool(user, schoolId);
  const counts = Object.fromEntries(GRADE_BANDS.map(b => [b.code, 0]));
  marks.forEach(m => { counts[m.grade ?? scoreToGrade(m.score)]++; });
  return counts;
}

export async function classAveragesByClass(user, schoolId = null) {
  const marks = await getMarksForSchool(user, schoolId);
  const { results: students } = await listStudents(user, { schoolId, pageSize: 100000 });
  const byId = Object.fromEntries(students.map(s => [s.id, s]));

  const byClass = {};
  marks.forEach(m => {
    const student = byId[m.studentId];
    if (!student) return;
    const key = classGroupKey(student);
    const label = classLabel(student);
    if (!byClass[key]) byClass[key] = { class: label, stream: student.class, grade: student.grade, scores: [] };
    byClass[key].scores.push(m.score);
  });
  return Object.values(byClass).map(row => ({
    class: row.class,
    stream: row.stream,
    grade: row.grade,
    average: Math.round(row.scores.reduce((s, n) => s + n, 0) / row.scores.length),
    count: row.scores.length
  })).sort((a, b) => String(a.grade).localeCompare(String(b.grade)) || String(a.stream).localeCompare(String(b.stream)));
}

export async function rankStudentsInClass(user, cls, schoolId = null) {
  const marks = await getMarksForSchool(user, schoolId);
  const requestedLabel = String(cls || '').trim();
  const gradeMatch = requestedLabel.match(/^(?:grade\s*)?(\d+)(?:\s*[-–:]\s*(.*)|\s+(.*))?$/i);
  const requestedGrade = gradeMatch ? gradeMatch[1] : null;
  const stream = gradeMatch ? String(gradeMatch[2] ?? gradeMatch[3] ?? '').trim() : requestedLabel;
  const { results: all } = await listStudents(user, { schoolId, pageSize: 100000 });
  const students = all.filter(s => {
    if (requestedGrade !== null && String(s.grade) !== requestedGrade) return false;
    if (!stream) return requestedGrade !== null;
    return String(s.class || '').trim().toLowerCase() === stream.toLowerCase() ||
      classLabel(s).toLowerCase() === requestedLabel.toLowerCase();
  });

  const marksByStudent = {};
  marks.forEach(m => {
    if (!marksByStudent[m.studentId]) marksByStudent[m.studentId] = [];
    marksByStudent[m.studentId].push(m.score);
  });

  const scored = students.map(student => {
    const { average, grade, points, band } = overallAchievement(marksByStudent[student.id] || []);
    return { student, average, grade, points, band };
  });

  scored.sort((a, b) => b.average - a.average);

  let rank = 0;
  let lastAverage = null;
  return scored.map((entry, i) => {
    if (entry.average !== lastAverage) rank = i + 1;
    lastAverage = entry.average;
    return { ...entry, rank };
  });
}

export async function positionInClass(user, student, schoolId = null) {
  const ranked = await rankStudentsInClass(user, classLabel(student), schoolId);
  const entry = ranked.find(r => r.student.id === student.id);
  return entry ? { rank: entry.rank, totalStudents: ranked.length } : { rank: null, totalStudents: ranked.length };
}

export async function gradeDistributionForClass(user, cls, schoolId = null) {
  const marks = await getMarksForSchool(user, schoolId);
  const ranked = await rankStudentsInClass(user, cls, schoolId);
  const studentIds = new Set(ranked.map(r => r.student.id));
  const counts = Object.fromEntries(GRADE_BANDS.map(b => [b.code, 0]));
  marks.filter(m => studentIds.has(m.studentId)).forEach(m => { counts[m.grade ?? scoreToGrade(m.score)]++; });
  return counts;
}

export async function averagesBySubjectInGroup(user, { grade = null, stream = null, subject = null, schoolId = null } = {}) {
  const marks = await getMarksForSchool(user, schoolId);
  const { results: students } = await listStudents(user, { schoolId, pageSize: 100000 });
  const byId = Object.fromEntries(students.map(s => [s.id, s]));

  const filtered = marks.filter(m => {
    const s = byId[m.studentId];
    if (!s) return false;
    if (grade != null && grade !== '' && String(s.grade) !== String(grade)) return false;
    if (stream != null && stream !== '' && String(s.class || '').trim().toLowerCase() !== String(stream).trim().toLowerCase()) return false;
    if (subject != null && subject !== '' && String(m.subject || '').toLowerCase() !== String(subject).toLowerCase()) return false;
    return true;
  });

  const bySubject = {};
  filtered.forEach(m => {
    if (!bySubject[m.subject]) bySubject[m.subject] = [];
    bySubject[m.subject].push(m.score);
  });
  return Object.entries(bySubject).map(([subj, scores]) => ({
    subject: subj,
    average: Math.round(scores.reduce((a, n) => a + n, 0) / scores.length),
    count: scores.length,
    grade: grade || null,
    stream: stream || null
  })).sort((a, b) => a.subject.localeCompare(b.subject));
}

export async function achievementDistributionForClass(user, cls, schoolId = null) {
  const ranked = await rankStudentsInClass(user, cls, schoolId);
  const counts = Object.fromEntries(ACHIEVEMENT_LEVELS.map(l => [l.code, 0]));
  ranked.forEach(r => {
    const code = r.grade || scoreToAchievementLevel(r.average);
    if (counts[code] != null) counts[code]++;
  });
  return counts;
}
