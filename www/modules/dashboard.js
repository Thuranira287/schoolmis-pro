import { formatClassTeacherScope, getAssignedStreams, isClassTeacher } from '../core/class-teacher.js';
import { dbGetAll, dbGetAllForSchool, dbQueryByIndex } from '../core/db.js';
import { getPaymentsForSchool } from './payments.js';
import { listStudents } from './students.js';
import { listTeachers } from './teachers.js';
import { listUsersForSchool } from './users.js';
import { getAttendanceForDate } from './attendance.js';
import { statCard } from '../ui/components.js';
import { renderGradeDoughnut } from '../ui/charts.js';
import { gradeDistribution } from './analytics.js';
import { getSubscriptionDashboard } from './subscriptions.js';
import { isConfigured as isCloudConfigured } from '../sync/postgres-client.js';

const todayISO = () => new Date().toISOString().slice(0, 10);
const money = value => `KES ${Number(value || 0).toLocaleString('en-KE', { maximumFractionDigits: 0 })}`;
const safeCount = value => Number(value || 0).toLocaleString();

function section(title, subtitle = '') {
  const wrap = document.createElement('section');
  wrap.className = 'dashboard-section';
  const heading = document.createElement('div');
  heading.className = 'dashboard-section-heading';
  const h = document.createElement('h3'); h.textContent = title;
  heading.appendChild(h);
  if (subtitle) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = subtitle; heading.appendChild(p); }
  wrap.appendChild(heading);
  return wrap;
}

function makeTable(headers, rows, emptyText) {
  const table = document.createElement('table'); table.className = 'data-table dashboard-table';
  const thead = document.createElement('thead'); const tr = document.createElement('tr');
  headers.forEach(label => { const th = document.createElement('th'); th.textContent = label; tr.appendChild(th); });
  thead.appendChild(tr); table.appendChild(thead);
  const tbody = document.createElement('tbody');
  if (!rows.length) { const row = document.createElement('tr'); const cell = document.createElement('td'); cell.colSpan = headers.length; cell.textContent = emptyText; row.appendChild(cell); tbody.appendChild(row); }
  rows.forEach(values => { const row = document.createElement('tr'); values.forEach(value => { const cell = document.createElement('td'); cell.textContent = String(value ?? '—'); row.appendChild(cell); }); tbody.appendChild(row); });
  table.appendChild(tbody); return table;
}

function quickLinks(user) {
  const linksByRole = {
    super_admin: [['Schools', 'schools'], ['User accounts', 'users'], ['All learners', 'students'], ['Audit log', 'audit_logs']],
    admin: [['Add learner', 'students'], ['Record attendance', 'attendance'], ['Enter marks', 'marks'], ['SBA results', 'sba'], ['Fee payments', 'payments'], ['School users', 'users']],
    principal: [['Learners', 'students'], ['Teachers', 'teachers'], ['Reports', 'reports'], ['SBA results', 'sba']],
    teacher: [['Learners', 'students'], ['Enter marks', 'marks'], ['Attendance', 'attendance'], ['SBA results', 'sba'], ['Reports', 'reports']],
    accountant: [['Learners', 'students'], ['Fee payments', 'payments'], ['Reports', 'reports']],
    student: [['My reports', 'reports']]
  };
  const links = linksByRole[user.role] || [];
  const wrap = document.createElement('div'); wrap.className = 'dashboard-quick-links';
  links.forEach(([label, page]) => { const a = document.createElement('a'); a.href = `#${page}`; a.textContent = label; a.onclick = e => { e.preventDefault(); location.hash = page; }; wrap.appendChild(a); });
  return wrap;
}

async function getSchoolSnapshot(schoolId, user) {
  const [students, teachers, marks, attendance, users, assessments, payments] = await Promise.all([
    dbGetAllForSchool('students', schoolId), dbGetAllForSchool('teachers', schoolId),
    dbGetAllForSchool('marks', schoolId), dbGetAllForSchool('attendance', schoolId),
    listUsersForSchool(user), dbGetAllForSchool('sba_assessments', schoolId),
    getPaymentsForSchool(user, schoolId).catch(() => [])
  ]);
  const today = attendance.filter(a => a.date === todayISO());
  return { students, teachers, marks, attendance, users, assessments, payments, today };
}

function appendSchoolMetrics(container, snapshot, isPlatform) {
  const stats = document.createElement('div'); stats.className = 'stats-row dashboard-stats';
  const present = snapshot.today.filter(a => a.status === 'present').length;
  const absent = snapshot.today.filter(a => a.status === 'absent').length;
  const collected = snapshot.payments.reduce((sum, p) => sum + Number(p.net_amount ?? p.netAmount ?? p.amount ?? 0), 0);
  stats.append(
    statCard('Learners', safeCount(snapshot.students.length), 'primary'),
    statCard('Teachers', safeCount(snapshot.teachers.length), 'purple'),
    statCard('Marks recorded', safeCount(snapshot.marks.length), 'gold'),
    statCard('Present today', safeCount(present), 'green'),
    statCard('Absent today', safeCount(absent), 'gold'),
    statCard('Fees recorded', money(collected), 'purple'),
    statCard('SBA assessments', safeCount(snapshot.assessments.length), 'primary')
  );
  if (isPlatform) stats.append(statCard('School users', safeCount(snapshot.users.length), 'green'));
  container.appendChild(stats);
}

async function appendSubscriptionDashboard(container, user, isSuper) {
  if (!isSuper && !['admin','principal'].includes(user.role)) return;
  const panel = section(isSuper ? 'Subscription analysis' : 'School subscription',
    isSuper ? 'Platform-wide trial conversion, active plans, renewals, expiry risk and verified subscription revenue. This is separate from ordinary school fee collections.' : 'Your school’s private subscription status and payment history.');
  if (!isCloudConfigured()) {
    if (isSuper) {
      try {
        const { listSchools } = await import('./settings.js');
        const schools = await listSchools(user);
        const now = Date.now();
        const trials = schools.filter(s => (s.plan || 'trial') === 'trial' && s.active !== false);
        const paid = schools.filter(s => ['basic','premium'].includes(s.plan));
        const expired = schools.filter(s => {
          const exp = s.plan === 'trial' ? (s.trialEndsAt || s.trial_ends_at) : (s.subscriptionExpiresAt || s.subscription_expires_at);
          return exp && new Date(exp).getTime() <= now;
        });
        const stats = document.createElement('div'); stats.className = 'stats-row dashboard-stats';
        stats.append(
          statCard('Registered schools (local)', safeCount(schools.length), 'primary'),
          statCard('Active trials (local)', safeCount(trials.length), 'purple'),
          statCard('Paid plans (local)', safeCount(paid.length), 'green'),
          statCard('Expired (local)', safeCount(expired.length), 'gold')
        );
        panel.appendChild(stats);
        const rows = schools.map(s => {
          const plan = s.plan || 'trial';
          const exp = plan === 'trial' ? (s.trialEndsAt || s.trial_ends_at) : (s.subscriptionExpiresAt || s.subscription_expires_at);
          return [s.name || s.adminKey, String(plan).toUpperCase(), s.active === false ? 'inactive' : (s.status || 'active'), exp ? new Date(exp).toLocaleDateString() : '—'];
        });
        panel.appendChild(makeTable(['School','Plan','Status','Expiry'], rows, 'No schools in the local registry yet.'));
        const note = document.createElement('p'); note.className = 'hint';
        note.textContent = 'Showing local registry. Connect PostgreSQL (Settings → Cloud Sync) for live SaaS revenue, M-Pesa queue and cross-device subscription analysis.';
        panel.appendChild(note);
      } catch (err) {
        const note = document.createElement('p'); note.className = 'hint';
        note.textContent = 'Connect the PostgreSQL cloud backend to load live subscription analysis. Local school list unavailable: ' + err.message;
        panel.appendChild(note);
      }
      container.appendChild(panel);
    }
    return;
  }
  try {
    const data = await getSubscriptionDashboard();
    if (data.scope === 'platform') {
      const summary = data.summary || {};
      const stats = document.createElement('div'); stats.className = 'stats-row dashboard-stats';
      stats.append(
        statCard('Verified subscription revenue', money(summary.verified_revenue_kes), 'green'),
        statCard('Estimated monthly recurring revenue', money(data.schoolOverview?.estimated_monthly_recurring_revenue_kes), 'green'),
        statCard('Active paid schools', safeCount(data.schoolOverview?.active_paid), 'primary'),
        statCard('Active 14-day trials', safeCount(data.schoolOverview?.active_trials), 'purple'),
        statCard('Paid school share', `${Number(data.schoolOverview?.paid_school_share || 0).toLocaleString()}%`, 'primary')
      );
      panel.appendChild(stats);
      const health = document.createElement('div'); health.className = 'stats-row dashboard-stats';
      health.append(
        statCard('Total registered schools', safeCount(data.schoolOverview?.total_schools), 'primary'),
        statCard('Expired trials', safeCount(data.schoolOverview?.expired_trials), 'gold'),
        statCard('Expired paid plans', safeCount(data.schoolOverview?.expired_paid), 'gold'),
        statCard('Suspended / inactive', safeCount(data.schoolOverview?.suspended_or_inactive), 'purple'),
        statCard('Expiring in 30 days', safeCount(data.schoolOverview?.expiring_within_30_days), 'gold')
      );
      panel.appendChild(health);
      const planRows = (data.byPlan || []).map(p => [String(p.plan).toUpperCase(), safeCount(p.verified_count), money(p.revenue_kes)]);
      panel.appendChild(makeTable(['Plan','Verified payments','Verified revenue'], planRows, 'No verified plan payments yet.'));
      const expiryRows = (data.expiringSchools || []).map(s => [s.name || s.admin_key, String(s.plan || '').toUpperCase(), s.status, s.expires_at ? new Date(s.expires_at).toLocaleDateString() : '—']);
      panel.appendChild(makeTable(['School approaching expiry','Plan','Status','Expiry date'], expiryRows, 'No active trials or paid plans are due to expire in the next 30 days.'));
      const rows = (data.recentPayments || []).map(p => [p.school_name, String(p.plan || '').toUpperCase(), money(p.expected_amount_kes), p.status, new Date(p.created_at).toLocaleDateString()]);
      panel.appendChild(makeTable(['School','Plan','Amount','Status','Submitted'], rows, 'No subscription payment requests yet.'));
      const hint = document.createElement('p'); hint.className = 'hint'; hint.textContent = 'Approve or reject individual M-Pesa references in Platform Command Center → SchoolMIS Pro Subscription. MRR is an estimate based on active paid schools and configured monthly plan prices.'; panel.appendChild(hint);
    } else if (data.school) {
      const school = data.school;
      const expiry = school.plan === 'trial' ? school.trial_ends_at : school.subscription_expires_at;
      const status = document.createElement('p'); status.className = 'dashboard-school-context';
      status.textContent = `${school.name} · ${String(school.plan).toUpperCase()} · ${school.status} · ${expiry ? `Expires ${new Date(expiry).toLocaleDateString()}` : 'Expiry not configured'}`;
      panel.appendChild(status);
      const rows = (data.payments || []).map(p => [String(p.plan).toUpperCase(), money(p.expected_amount_kes), p.status, new Date(p.created_at).toLocaleDateString()]);
      panel.appendChild(makeTable(['Plan','Amount','Payment status','Date'], rows, 'No subscription payments submitted yet.'));
      const link = document.createElement('a'); link.href = '#settings'; link.textContent = 'Manage subscription / renew';
      link.onclick = event => { event.preventDefault(); location.hash = 'settings'; };
      panel.appendChild(link);
    }
  } catch (error) {
    const note = document.createElement('p'); note.className = 'hint'; note.textContent = `Subscription dashboard unavailable: ${error.message}`; panel.appendChild(note);
  }
  container.appendChild(panel);
}

export async function renderDashboard(user) {
  const container = document.createElement('div');
  container.className = 'page dashboard-page';
  const isSuper = user.role === 'super_admin';
  const title = document.createElement('h2');
  title.textContent = isSuper ? 'Platform Command Centre' : 'School Dashboard';
  container.appendChild(title);
  const intro = document.createElement('p'); intro.className = 'dashboard-intro';
  intro.textContent = isSuper
    ? 'System-wide overview of school activity, enrolment, users, finance records and assessment operations.'
    : 'Your school at a glance: learner enrolment, teaching activity, attendance, fees and assessment progress.';
  container.appendChild(intro);


  container.appendChild(quickLinks(user));

  if (isSuper) {
    const [schools, allUsers, students, teachers, marks, attendance, assessments] = await Promise.all([
      dbGetAll('schools'), listUsersForSchool(user), dbGetAll('students'), dbGetAll('teachers'),
      dbGetAll('marks'), dbGetAll('attendance'), dbGetAll('sba_assessments')
    ]);
    const platformPayments = (await Promise.all(schools.map(s => getPaymentsForSchool(user, s.adminKey).catch(() => [])))).flat();
    const totalCollected = platformPayments.reduce((sum, payment) => sum + Number(payment.net_amount ?? payment.netAmount ?? payment.amount ?? 0), 0);
    const activeSchools = schools.filter(s => s.active !== false);
    const activeUsers = allUsers.filter(u => u.active !== false);
    const today = attendance.filter(a => a.date === todayISO());
    const platform = document.createElement('div'); platform.className = 'stats-row dashboard-stats';
    platform.append(
      statCard('Registered schools', safeCount(schools.length), 'primary'),
      statCard('Active schools', safeCount(activeSchools.length), 'green'),
      statCard('Inactive schools', safeCount(schools.length - activeSchools.length), 'gold'),
      statCard('System users', safeCount(allUsers.length), 'purple'),
      statCard('Active accounts', safeCount(activeUsers.length), 'green'),
      statCard('Total learners', safeCount(students.length), 'primary'),
      statCard('Total teachers', safeCount(teachers.length), 'purple'),
      statCard('Marks recorded', safeCount(marks.length), 'gold'),
      statCard('Attendance today', safeCount(today.length), 'green'),
      statCard('Fees recorded', money(totalCollected), 'purple'),
      statCard('SBA assessments', safeCount(assessments.length), 'primary')
    );
    container.appendChild(platform);

    const bySchool = await Promise.all(schools.map(async school => {
      const sid = school.adminKey;
      const [schoolStudents, schoolTeachers, schoolUsers, schoolMarks, schoolAttendance, schoolPayments] = await Promise.all([
        dbGetAllForSchool('students', sid), dbGetAllForSchool('teachers', sid),
        listUsersForSchool(user, sid), dbGetAllForSchool('marks', sid),
        dbGetAllForSchool('attendance', sid), getPaymentsForSchool(user, sid).catch(() => [])
      ]);
      const present = schoolAttendance.filter(record => record.date === todayISO() && record.status === 'present').length;
      const collected = schoolPayments.reduce((sum, payment) => sum + Number(payment.net_amount ?? payment.netAmount ?? payment.amount ?? 0), 0);
      return [school.name || sid, school.active === false ? 'Inactive' : 'Active', schoolStudents.length, schoolTeachers.length, schoolUsers.length, schoolMarks.length, present, money(collected)];
    }));
    const schoolSection = section('School performance overview', 'A platform-wide comparison. Select a school from the Schools page to manage its records.');
    schoolSection.appendChild(makeTable(['School', 'Status', 'Learners', 'Teachers', 'Users', 'Marks', 'Present today', 'Fees recorded'], bySchool, 'No schools have been registered yet.'));
    container.appendChild(schoolSection);

    const roleCounts = ['super_admin', 'admin', 'principal', 'teacher', 'accountant', 'student'].map(role => [role.replace('_', ' '), allUsers.filter(u => u.role === role).length]);
    const rolesSection = section('User account distribution', 'Accounts across all registered schools.');
    rolesSection.appendChild(makeTable(['Role', 'Accounts'], roleCounts, 'No user accounts found.'));
    container.appendChild(rolesSection);
    await appendSubscriptionDashboard(container, user, true);
    return container;
  }

  if (user.role !== 'admin') {
    const [studentsResult, teachers, attendanceToday, grades] = await Promise.all([
      listStudents(user, { pageSize: 100000 }).catch(() => ({ total: 0 })),
      listTeachers(user).catch(() => []),
      getAttendanceForDate(user, todayISO()).catch(() => []),
      gradeDistribution(user).catch(() => ({}))
    ]);
    const stats = document.createElement('div'); stats.className = 'stats-row dashboard-stats';
    stats.append(
      statCard('Learners', safeCount(studentsResult.total), 'primary'),
      statCard('Teachers', safeCount(teachers.length), 'purple'),
      statCard('Attendance today', safeCount(attendanceToday.length), 'green'),
      statCard('Marks graded', safeCount(Object.values(grades).reduce((sum, count) => sum + Number(count || 0), 0)), 'gold')
    );
    container.appendChild(stats);
    const note = document.createElement('p'); note.className = 'hint';
    note.textContent = 'Dashboard figures are limited to the information your account is permitted to view.';
    container.appendChild(note);
    await appendSubscriptionDashboard(container, user, false);
    return container;
  }
  
  if (!user.schoolId) throw new Error('Your account is not linked to a school. Contact the system administrator.');
  const [snapshot, schoolRows, grades] = await Promise.all([
    getSchoolSnapshot(user.schoolId, user), dbQueryByIndex('schools', 'adminKey', user.schoolId),
    gradeDistribution(user).catch(() => ({}))
  ]);
  const schoolName = schoolRows[0]?.name || user.schoolId;
  const schoolHeading = document.createElement('p'); schoolHeading.className = 'dashboard-school-context';
  schoolHeading.textContent = `${schoolName} · ${user.role.replace('_', ' ').toUpperCase()}`;
  container.insertBefore(schoolHeading, container.children[2] || null);
  appendSchoolMetrics(container, snapshot, true);

  const overview = section('Learning progress', 'Current grade-band distribution from recorded marks.');
  const gradeTotal = Object.values(grades).reduce((sum, count) => sum + Number(count || 0), 0);
  if (gradeTotal) {
    const chartWrap = document.createElement('div'); chartWrap.className = 'chart-wrap chart-wrap-small';
    const canvas = document.createElement('canvas'); chartWrap.appendChild(canvas); overview.appendChild(chartWrap);
    container.appendChild(overview); renderGradeDoughnut(canvas, grades);
  } else {
    const empty = document.createElement('p'); empty.className = 'hint'; empty.textContent = 'No learner marks have been recorded yet.'; overview.appendChild(empty); container.appendChild(overview);
  }

  const activity = section('Recent school activity', 'Latest records from your school only.');
  const learnerNames = new Map(snapshot.students.map(student => [student.id, `${student.firstName || ''} ${student.lastName || ''}`.trim()]));
  const recent = [
    ...snapshot.attendance.map(item => ({ date: item.date, type: 'Attendance', detail: `${learnerNames.get(item.studentId) || 'Learner'} · ${item.status}` })),
    ...snapshot.marks.map(item => ({ date: item.recordedAt || item.updatedAt || item.createdAt, type: 'Mark', detail: `${learnerNames.get(item.studentId) || 'Learner'} · ${item.subject || 'Subject'} · ${item.score ?? '—'}%` })),
    ...snapshot.payments.map(item => ({ date: item.paidAt || item.createdAt, type: 'Payment', detail: `${learnerNames.get(item.studentId) || 'Learner'} · ${money(item.amount)} · ${item.method || 'Payment'}` }))
  ].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0)).slice(0, 8)
    .map(item => [item.date ? new Date(item.date).toLocaleString() : '—', item.type, item.detail]);
  activity.appendChild(makeTable(['Date', 'Activity', 'Details'], recent, 'No recent attendance, marks or payment activity found.'));
  container.appendChild(activity);
  await appendSubscriptionDashboard(container, user, false);
  return container;
}
