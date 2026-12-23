import { bootstrapFirstSuperAdmin, registerUser, login } from '/core/auth.js';
import { createSchool, updateSchoolConfig } from '/modules/settings.js';
import { createStudent, listStudents } from '/modules/students.js';
import { createTeacher } from '/modules/teachers.js';
import { recordMark } from '/modules/marks.js';
import { markAttendance, clockIn, clockOut } from '/modules/attendance.js';
import { recordPayment } from '/modules/payments.js';

const DEMO_SCHOOL_KEY = 'SCH-DEMO-001';
const DEMO_SUPER_ADMIN_EMAIL = 'demo-super@school-mis-pro.local';
const DEMO_ADMIN_EMAIL = 'demo-admin@school-mis-pro.local';
const DEMO_PASSWORD = 'DemoPass123';
async function getOrCreateSuperAdmin() {
  try {
    return await bootstrapFirstSuperAdmin({ email: DEMO_SUPER_ADMIN_EMAIL, password: DEMO_PASSWORD, name: 'Demo Super Admin' });
  } catch {
    return login(DEMO_SUPER_ADMIN_EMAIL, DEMO_PASSWORD, '');
  }
}

async function getOrCreateSchool(superAdmin) {
  try {
    await createSchool(superAdmin, { name: 'Demo CBC Academy', adminKey: DEMO_SCHOOL_KEY, address: 'P.O Box 100, Nairobi' });
  } catch (err) {
    if (!/already exists/.test(err.message)) throw err;
  }
}

async function getOrCreateAdmin(superAdmin) {
  try {
    return await registerUser(superAdmin, {
      email: DEMO_ADMIN_EMAIL, password: DEMO_PASSWORD, role: 'admin', schoolId: DEMO_SCHOOL_KEY, name: 'Demo Admin'
    });
  } catch (err) {
    if (!/already exists/.test(err.message)) throw err;
    return login(DEMO_ADMIN_EMAIL, DEMO_PASSWORD, DEMO_SCHOOL_KEY);
  }
}

// One representative student per level
const DEMO_STUDENTS = [
  { admNo: 'DEMO-001', firstName: 'Amina', lastName: 'Hassan', gender: 'Female', grade: 2, class: '2 Blue' },
  { admNo: 'DEMO-002', firstName: 'Brian', lastName: 'Otieno', gender: 'Male', grade: 5, class: '5 Green' },
  { admNo: 'DEMO-003', firstName: 'Cynthia', lastName: 'Wanjiru', gender: 'Female', grade: 8, class: '8 East' },
  { admNo: 'DEMO-004', firstName: 'John', lastName: 'Kamau', gender: 'Male', grade: 10, class: '10 STEM A', pathway: 'STEM', electives: ['Biology', 'Chemistry', 'Computer Studies'] },
  { admNo: 'DEMO-005', firstName: 'Mary', lastName: 'Achieng', gender: 'Female', grade: 10, class: '10 STEM A', pathway: 'STEM', electives: ['Physics', 'Advanced Mathematics', 'Drawing and Design'] }
];

const SAMPLE_SUBJECT_SCORES = {
  'DEMO-001': [['Mathematical Activities', 82], ['English Language Activities', 74]],
  'DEMO-002': [['Mathematics', 65], ['Science and Technology', 71]],
  'DEMO-003': [['Mathematics', 58], ['Integrated Science', 90], ['Social Studies', 44]],
  'DEMO-004': [['Mathematics', 88], ['Biology', 76], ['Chemistry', 69], ['Computer Studies', 95]],
  'DEMO-005': [['Mathematics', 55], ['Physics', 61], ['Advanced Mathematics', 48]]
};

export async function seedDemoData() {
  const superAdmin = await getOrCreateSuperAdmin();
  await getOrCreateSchool(superAdmin);
  const admin = await getOrCreateAdmin(superAdmin);

  await updateSchoolConfig(admin, {
    schoolName: 'Demo CBC Academy',
    address: 'P.O Box 100, Nairobi',
    termStart: '2026-05-04',
    termEnd: '2026-08-14',
    feeAmounts: { lower_primary: 15000, upper_primary: 18000, junior: 22000, senior: 28000 }
  });

  const teacher = await createTeacher(admin, {
    firstName: 'Grace', lastName: 'Mwangi', email: 'grace.mwangi@school-mis-pro.local',
    subjects: ['Mathematics', 'Integrated Science']
  });

  // Students
  const { results: existing } = await listStudents(admin, { pageSize: 1000 });
  const existingAdmNos = new Set(existing.map(s => s.admNo));
  const savedStudents = {};

  for (const s of DEMO_STUDENTS) {
    if (existingAdmNos.has(s.admNo)) {
      savedStudents[s.admNo] = existing.find(e => e.admNo === s.admNo);
      continue;
    }
    savedStudents[s.admNo] = await createStudent(admin, s);
  }

  // Marks
  for (const [admNo, subjectScores] of Object.entries(SAMPLE_SUBJECT_SCORES)) {
    const student = savedStudents[admNo];
    for (const [subject, score] of subjectScores) {
      await recordMark(admin, { studentId: student.id, subject, score, term: 'Term 2 2026' });
    }
  }

  // Attendance
  const today = new Date().toISOString().split('T')[0];
  for (const student of Object.values(savedStudents)) {
    await markAttendance(admin, { studentId: student.id, date: today, status: 'present' });
  }

  await clockIn(admin, teacher.id);
  await clockOut(admin, teacher.id);
  await recordPayment(admin, { studentId: savedStudents['DEMO-003'].id, amount: 10000, method: 'mpesa', reference: 'SDF12GH3K', term: 'Term 2 2026' });
  await recordPayment(admin, { studentId: savedStudents['DEMO-004'].id, amount: 28000, method: 'bank', reference: 'BNK-000921', term: 'Term 2 2026' });

  console.log('Demo data seeded. Log in as:', DEMO_ADMIN_EMAIL, '/', DEMO_PASSWORD, '/ Admin Key:', DEMO_SCHOOL_KEY);
  return { school: DEMO_SCHOOL_KEY, admin: DEMO_ADMIN_EMAIL, students: Object.keys(savedStudents).length };
}
