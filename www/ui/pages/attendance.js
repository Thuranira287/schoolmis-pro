import { listStudents } from '../../modules/students.js';
import {
  markAttendance, getAttendanceForDate, getAttendanceForStudent,
  clockIn, clockOut, getTodayClockStatus, getTeacherAttendanceReport,
  getTeacherAssignedClasses, deleteAttendanceRecord
} from '../../modules/attendance.js';
import { listUsersForSchool } from '../../modules/users.js';
import { listSchools, getSchoolConfig } from '../../modules/settings.js';
import { hasPermission } from '../../core/rbac.js';
import { canMarkAttendance, teacherCoversStudent } from '../../core/class-teacher.js'; /* covers */
import { showToast, renderTable } from '../components.js';
import { sanitize } from '../../security/sanitize.js';
import { iconHTML } from '../icons.js';
import { addStudentFilters } from '../filter-utils.js';
import { classLabel } from '../../core/curriculum.js';

async function captureLocationForClock() {
  try {
    const { getCurrentPosition } = await import('../../core/geolocation.js');
    return await getCurrentPosition();
  } catch {
    return null;
  }
}

//  ATTENDANCE PAGE 

async function downloadStaffClockPdf(user) {
  const { dbGetAllForSchool, dbGetAll } = await import('../../core/db.js');
  const { getSchoolConfig } = await import('../../modules/settings.js');
  const mod = window.jspdf || window.jsPDF;
  const jsPDF = mod && (mod.jsPDF || mod.default || (typeof mod === 'function' ? mod : null));
  if (typeof jsPDF !== 'function') throw new Error('PDF library not loaded');
  const config = await getSchoolConfig(user).catch(() => ({}));
  const schoolName = config.schoolName || config.name || 'School';
  let rows = user.role === 'super_admin' ? await dbGetAll('teacher_attendance') : await dbGetAllForSchool('teacher_attendance', user.schoolId);
  rows = (rows || []).slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFontSize(14); doc.text(schoolName, 14, 16);
  doc.setFontSize(11); doc.text('Staff Clock In / Out Register', 14, 24);
  doc.setFontSize(9); doc.text('Generated: ' + new Date().toLocaleString('en-KE'), 14, 30);
  const body = rows.slice(0, 500).map(r => [
    r.date || '—',
    r.staffName || r.teacherId || '—',
    r.timeIn ? new Date(r.timeIn).toLocaleTimeString('en-KE') : '—',
    r.timeOut ? new Date(r.timeOut).toLocaleTimeString('en-KE') : '—',
    r.hoursWorked != null ? String(r.hoursWorked) : '—'
  ]);
  doc.autoTable({ startY: 34, head: [['Date', 'Staff', 'In', 'Out', 'Hours']], body: body.length ? body : [['—', 'No records', '—', '—', '—']], styles: { fontSize: 8 } });
  doc.save('staff-clock-' + new Date().toISOString().slice(0, 10) + '.pdf');
}

async function filterStudentsForRegister(user, { grade = '', stream = '' } = {}) {
  const { results } = await listStudents(user, { pageSize: 5000 });
  let list = results || [];
  if (user.role === 'teacher') {
    const { teacherCoversStudent } = await import('../../core/class-teacher.js');
    const flags = await Promise.all(list.map(s => teacherCoversStudent(user, s)));
    list = list.filter((_, i) => flags[i]);
  }
  if (grade) list = list.filter(s => String(s.grade) === String(grade));
  if (stream) list = list.filter(s => String(s.class || '').trim().toLowerCase() === String(stream).trim().toLowerCase());
  return list;
}

async function downloadStudentRegisterPdf(user, opts = {}) {
  const mod = window.jspdf || window.jsPDF;
  const jsPDF = mod && (mod.jsPDF || mod.default || (typeof mod === 'function' ? mod : null));
  if (typeof jsPDF !== 'function') throw new Error('PDF library not loaded');
  const { getSchoolConfig: gsc } = await import('../../modules/settings.js');
  const config = await gsc(user).catch(() => ({}));
  const schoolName = config.schoolName || config.name || 'School';
  const list = await filterStudentsForRegister(user, opts);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const scope = [opts.grade ? `Grade ${opts.grade}` : null, opts.stream || null].filter(Boolean).join(' · ') || 'Scoped class list';
  doc.setFontSize(14); doc.text(schoolName, 14, 16);
  doc.setFontSize(11); doc.text('Class list (with pathway)', 14, 24);
  doc.setFontSize(9); doc.text(scope + ' · ' + new Date().toLocaleString('en-KE') + ' · ' + list.length + ' learners', 14, 30);
  const body = list.map(s => [
    s.admNo || '—',
    ((s.firstName || '') + ' ' + (s.lastName || '')).trim(),
    classLabel(s),
    s.pathway || '—',
    s.gender || '—',
    s.guardianPhone || s.guardianContact || '—'
  ]);
  doc.autoTable({
    startY: 34,
    head: [['Adm No', 'Name', 'Grade / Stream', 'Pathway', 'Gender', 'Guardian phone']],
    body: body.length ? body : [['—', 'No students in scope', '—', '—', '—', '—']],
    styles: { fontSize: 8 }
  });
  doc.save(`class-list-${opts.grade || 'all'}-${opts.stream || 'all'}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

async function downloadAttendanceRegisterPdf(user, opts = {}) {
  const mod = window.jspdf || window.jsPDF;
  const jsPDF = mod && (mod.jsPDF || mod.default || (typeof mod === 'function' ? mod : null));
  if (typeof jsPDF !== 'function') throw new Error('PDF library not loaded');
  const { getAttendanceForDate } = await import('../../modules/attendance.js');
  const { getSchoolConfig: gsc } = await import('../../modules/settings.js');
  const config = await gsc(user).catch(() => ({}));
  const schoolName = config.schoolName || config.name || 'School';
  const date = opts.date || new Date().toISOString().slice(0, 10);
  const list = await filterStudentsForRegister(user, opts);
  let att = [];
  try { att = await getAttendanceForDate(user, date); } catch { att = []; }
  const byStudent = Object.fromEntries((att || []).map(a => [a.studentId, a]));
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const scope = [opts.grade ? `Grade ${opts.grade}` : null, opts.stream || null].filter(Boolean).join(' · ') || 'Scoped register';
  doc.setFontSize(14); doc.text(schoolName, 14, 16);
  doc.setFontSize(11); doc.text('Class attendance register', 14, 24);
  doc.setFontSize(9); doc.text(`${scope} · Date ${date} · ${list.length} learners`, 14, 30);
  const body = list.map(s => {
    const a = byStudent[s.id];
    const status = a ? (a.status || '—') : 'Not marked';
    return [s.admNo || '—', ((s.firstName || '') + ' ' + (s.lastName || '')).trim(), classLabel(s), status];
  });
  doc.autoTable({
    startY: 34,
    head: [['Adm No', 'Name', 'Grade / Stream', 'Attendance']],
    body: body.length ? body : [['—', 'No students', '—', '—']],
    styles: { fontSize: 8 }
  });
  doc.save(`attendance-register-${date}.pdf`);
}

export async function renderAttendancePage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>Attendance</h2>';

  //  PDF Attendace downloads
  const pdfTools = document.createElement('div');
  pdfTools.className = 'form-actions';
  pdfTools.style.flexWrap = 'wrap';
  pdfTools.style.gap = '0.5rem';
  const gradeSel = document.createElement('select');
  gradeSel.innerHTML = '<option value="">All grades (in scope)</option>' +
    [1,2,3,4,5,6,7,8,9,10,11,12].map(g => `<option value="${g}">Grade ${g}</option>`).join('');
  const streamInp = document.createElement('input');
  streamInp.placeholder = 'Stream (optional)';
  streamInp.style.maxWidth = '140px';
  const dateInp = document.createElement('input');
  dateInp.type = 'date';
  dateInp.value = new Date().toISOString().slice(0, 10);
  const classListBtn = document.createElement('button');
  classListBtn.type = 'button';
  classListBtn.className = 'btn-secondary';
  classListBtn.textContent = 'Class list (pathway) PDF';
  classListBtn.onclick = async () => {
    try {
      await downloadStudentRegisterPdf(user, { grade: gradeSel.value, stream: streamInp.value.trim() });
      showToast('Class list PDF downloaded', 'success');
    } catch (err) { showToast(err.message, 'danger'); }
  };
  const attRegBtn = document.createElement('button');
  attRegBtn.type = 'button';
  attRegBtn.className = 'btn-secondary';
  attRegBtn.textContent = 'Attendance register PDF';
  attRegBtn.onclick = async () => {
    try {
      await downloadAttendanceRegisterPdf(user, { grade: gradeSel.value, stream: streamInp.value.trim(), date: dateInp.value });
      showToast('Attendance register PDF downloaded', 'success');
    } catch (err) { showToast(err.message, 'danger'); }
  };
  pdfTools.append(gradeSel, streamInp, dateInp, classListBtn, attRegBtn);
  page.appendChild(pdfTools);

  // Staff clock in/out
  const canSelfClock = user.role && user.role !== 'student';
  const canDownloadStaffClockPdf = ['super_admin', 'admin', 'principal'].includes(user.role);
  if (canSelfClock) {
    const clockSection = document.createElement('div');
    clockSection.className = 'clock-section';
    const clockHeading = document.createElement('h3');
    clockHeading.textContent = 'Staff Clock In / Out';
    clockSection.appendChild(clockHeading);

    if (canDownloadStaffClockPdf) {
      const staffPdfBtn = document.createElement('button');
      staffPdfBtn.type = 'button';
      staffPdfBtn.className = 'btn-secondary';
      staffPdfBtn.textContent = 'Download staff clock PDF';
      staffPdfBtn.onclick = async () => {
        try { await downloadStaffClockPdf(user); showToast('Staff clock PDF downloaded', 'success'); }
        catch (err) { showToast(err.message, 'danger'); }
      };
      clockSection.appendChild(staffPdfBtn);
    }

    const clockStatus = document.createElement('p');
    clockSection.appendChild(clockStatus);

    const clockInBtn = document.createElement('button');
    clockInBtn.textContent = 'Clock In';
    clockInBtn.onclick = async () => {
      clockInBtn.disabled = true;
      try {
        const coords = await captureLocationForClock();
        await clockIn(user, user.id, coords);
        showToast('Clocked in', 'success');
        await refreshClockStatus();
      } catch (err) { showToast(err.message, 'danger'); }
      finally { clockInBtn.disabled = false; }
    };
    const clockOutBtn = document.createElement('button');
    clockOutBtn.textContent = 'Clock Out';
    clockOutBtn.onclick = async () => {
      clockOutBtn.disabled = true;
      try {
        const coords = await captureLocationForClock();
        await clockOut(user, user.id, coords);
        showToast('Clocked out', 'success');
        await refreshClockStatus();
        if (typeof renderTeacherReport === 'function') await renderTeacherReport();
      } catch (err) { showToast(err.message, 'danger'); }
      finally { clockOutBtn.disabled = false; }
    };
    clockSection.append(clockInBtn, clockOutBtn);
    page.appendChild(clockSection);

    async function refreshClockStatus() {
      const record = await getTodayClockStatus(user);
      if (!record) { clockStatus.textContent = 'Not clocked in today.'; clockInBtn.disabled = false; clockOutBtn.disabled = true; }
      else if (!record.timeOut) { clockStatus.textContent = `Clocked in at ${new Date(record.timeIn).toLocaleTimeString()}`; clockInBtn.disabled = true; clockOutBtn.disabled = false; }
      else { clockStatus.textContent = `Clocked out — worked ${record.hoursWorked}h today (${new Date(record.timeIn).toLocaleTimeString()} → ${new Date(record.timeOut).toLocaleTimeString()})`; clockInBtn.disabled = true; clockOutBtn.disabled = true; }
    }
    await refreshClockStatus();
  }

  const teacherReportContainer = document.createElement('div');
  page.appendChild(teacherReportContainer);


  async function renderTeacherReport() {
    const records = await getTeacherAttendanceReport(user, {});
    const staff = await listUsersForSchool(user).catch(() => []);
    const staffById = Object.fromEntries(staff.map(person => [person.id, person.displayName || person.fullName || `${person.firstName || ''} ${person.lastName || ''}`.trim() || person.email]));
    teacherReportContainer.innerHTML = '<h4>Time In / Time Out Report</h4>';
    const columns = [
      { label: 'Staff', render: r => staffById[r.teacherId] || r.staffName || r.teacherId },
      { key: 'date', label: 'Date' },
      { label: 'Time In', render: r => r.timeIn ? new Date(r.timeIn).toLocaleTimeString() : '—' },
      { label: 'Time Out', render: r => r.timeOut ? new Date(r.timeOut).toLocaleTimeString() : '—' },
      { label: 'Hours Worked', render: r => r.hoursWorked ?? '—' }
    ];
    if (user.role === 'super_admin') {
      const schools = await listSchools(user).catch(() => []);
      const names = Object.fromEntries(schools.map(s => [s.adminKey || s.id, s.name || s.adminKey]));
      const grouped = new Map();
      records.forEach(r => { const key=r.schoolId||'Unknown'; if(!grouped.has(key)) grouped.set(key,[]); grouped.get(key).push(r); });
      for (const [schoolId, rows] of grouped) { const heading=document.createElement('h5'); heading.textContent=names[schoolId]||schoolId; teacherReportContainer.appendChild(heading); teacherReportContainer.appendChild(renderTable(columns,rows)); }
    } else teacherReportContainer.appendChild(renderTable(columns, records));
  }
  await renderTeacherReport();
  // Student attendance register 
  const studentHeading = document.createElement('h3');
  studentHeading.textContent = 'Student Register';
  page.appendChild(studentHeading);

  const { results: allStudents } = await listStudents(user, { pageSize: 500 });
  const assignedClasses = await getTeacherAssignedClasses(user);
  let students = allStudents;
  if (user.role === 'teacher') {
    const covered = [];
    for (const s of allStudents) {
      if (await teacherCoversStudent(user, s)) covered.push(s);
    }
    students = covered;
  }
  const attendanceSchools = user.role === 'super_admin' ? await listSchools(user).catch(() => []) : [];
  const studentFilters = addStudentFilters(page, students, { includeSchool: user.role === 'super_admin', schools: attendanceSchools });
  const directoryHeading=document.createElement('h4'); directoryHeading.textContent='Student Register Directory'; page.appendChild(directoryHeading);
  const directoryContainer=document.createElement('div'); page.appendChild(directoryContainer);
  async function renderStudentDirectory(){
    const visible=studentFilters.apply(); directoryContainer.innerHTML='';
    const columns=[{key:'admNo',label:'Admission No'},{label:'Student',render:s=>`${s.firstName||''} ${s.lastName||''}`},{key:'grade',label:'Grade'},{label:'Stream',render:s=>s.class||'—'},{label:'Pathway',render:s=>s.pathway||'—'}];
    if(user.role==='super_admin'){
      const schools=await listSchools(user).catch(()=>[]); const names=Object.fromEntries(schools.map(s=>[s.adminKey||s.id,s.name||s.adminKey])); const groups=new Map();
      visible.forEach(s=>{const key=s.schoolId||'Unknown';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(s);});
      for(const [key,rows] of groups){const heading=document.createElement('h5');heading.textContent=names[key]||key;directoryContainer.appendChild(heading);directoryContainer.appendChild(renderTable(columns,rows));}
    } else directoryContainer.appendChild(renderTable(columns,visible));
  }
  studentFilters.element.addEventListener('filterschange', renderStudentDirectory);
  await renderStudentDirectory();
  const refreshAttendanceStudentOptions = () => {
    const visible = studentFilters.apply();
    const select = form?.querySelector?.('select[name=studentId]');
    if (select) { const keep=select.value; select.innerHTML='<option value="">Select Student</option>'+visible.map(s=>`<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} (Grade ${s.grade} ${sanitize(s.class||'')})</option>`).join(''); if (visible.some(s=>s.id===keep)) select.value=keep; }
  };
  if (assignedClasses) {
    const scopeHint = document.createElement('p');
    scopeHint.className = 'hint';
    scopeHint.textContent = `Class Teacher Grade: ${assignedClasses.join(', ')}`;
    page.appendChild(scopeHint);
  }
  const today = new Date().toISOString().split('T')[0];
  const canDelete = hasPermission(user, 'attendance', 'delete');
  const mayMark = await canMarkAttendance(user);

  if (!mayMark) {
    const denied = document.createElement('p');
    denied.className = 'hint';
    denied.textContent = 'Only school admins and class teachers (with assigned classes) may mark student attendance.';
    page.appendChild(denied);
  }

  const form = document.createElement('form');
  form.className = 'inline-form';
  form.innerHTML = `
    <label><span class="field-label">Student</span><select name="studentId" required>
      <option value="">Select Student</option>
      ${students.map(s => `<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} (${sanitize(s.class || '')})</option>`).join('')}
    </select></label>
    <label><span class="field-label">Date</span><input name="date" type="date" value="${today}" required></label>
    <label><span class="field-label">Status</span><select name="status" required>
      <option value="present">Present</option>
      <option value="absent">Absent</option>
      <option value="late">Late</option>
      <option value="excused">Excused</option>
    </select></label>
    <button type="submit">${iconHTML('attendance', 15)}<span>Mark</span></button>
  `;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      await markAttendance(user, { studentId: fd.get('studentId'), date: fd.get('date'), status: fd.get('status') });
      showToast('Attendance recorded', 'success');
      renderToday();
    } catch (err) { showToast(err.message, 'danger'); }
  };
  if (mayMark) page.appendChild(form);
  studentFilters.element.addEventListener('filterschange', () => { refreshAttendanceStudentOptions(); renderToday(); });
  refreshAttendanceStudentOptions();

  const listContainer = document.createElement('div');
  page.appendChild(listContainer);

  async function renderToday() {
    const dateVal = form.date?.value || today;
    const visibleStudentIds = new Set(studentFilters.apply().map(s=>s.id));
    const records = (await getAttendanceForDate(user, dateVal)).filter(r=>visibleStudentIds.has(r.studentId));
    const byId = Object.fromEntries(allStudents.map(s => [s.id, s]));
    listContainer.innerHTML = '';
    const columns = [
      { label: 'Student', render: r => byId[r.studentId] ? `${byId[r.studentId].firstName} ${byId[r.studentId].lastName}` : r.studentId },
      { label: 'Grade', render: r => byId[r.studentId]?.grade },
      { label: 'Stream', render: r => byId[r.studentId]?.class || '—' },
      { key: 'status', label: 'Status' }
    ];
    if (canDelete) {
      columns.push({
        label: 'Actions',
        render: r => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn-danger';
          btn.textContent = 'Delete';
          btn.onclick = async () => {
            if (!confirm('Remove this attendance record?')) return;
            try {
              await deleteAttendanceRecord(user, r.id);
              showToast('Attendance removed', 'success');
              await renderToday();
            } catch (err) { showToast(err.message, 'danger'); }
          };
          return btn;
        }
      });
    }
    listContainer.appendChild(renderTable(columns, records));
  }
  form.date?.addEventListener('change', () => renderToday());
  await renderToday();

  return page;
}

