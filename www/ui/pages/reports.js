import { listStudents } from '../../modules/students.js';
import { getMarksForStudent } from '../../modules/marks.js';
import { getAttendanceForStudent } from '../../modules/attendance.js';
import { getPaymentsForStudent } from '../../modules/payments.js';
import { generateReportCardPDF, generateClassSummaryPDF, generateClassMarksCSV } from '../../modules/reports.js';
import { listFinalizedSbaResultsForStudent } from '../../modules/sba.js';
import { predictPlacement } from '../../modules/predictor.js';
import {
  averagesBySubjectInGroup, rankStudentsInClass, positionInClass, gradeDistributionForClass, achievementDistributionForClass
} from '../../modules/analytics.js';
import { getSchoolConfig } from '../../modules/settings.js';
import { hasPermission } from '../../core/rbac.js';
import { canDownloadReports, canDownloadReportForStudent } from '../../core/class-teacher.js';
import { feeFieldsForReport } from '../../modules/report-fees.js';
import { classLabel } from '../../core/curriculum.js';
import { showToast } from '../components.js';
import { sanitize } from '../../security/sanitize.js';
import { iconHTML } from '../icons.js';

import { addStudentFilters, gradeOptions, downloadCsv } from '../filter-utils.js';

export async function renderReportsPage(user) {
  if (user.role === 'student') {
    const page = document.createElement('div');
    page.className = 'page';
    page.innerHTML = '<h2>My Report</h2><p class="hint">Preview or download your own report card only.</p>';
    let student = null;
    try {
      const { listStudents } = await import('../../modules/students.js');
      const { results } = await listStudents(user, { pageSize: 5 });
      student = results[0] || null;
      if (!student && user.studentId) {
        const { getStudent } = await import('../../modules/students.js');
        student = await getStudent(user, user.studentId);
      }
    } catch (err) {
      page.appendChild(Object.assign(document.createElement('p'), { className: 'hint', textContent: err.message }));
      return page;
    }
    if (!student) {
      page.appendChild(Object.assign(document.createElement('p'), { className: 'hint', textContent: 'No learner record linked to this account.' }));
      return page;
    }
    const info = document.createElement('p');
    info.textContent = `${student.firstName} ${student.lastName} · Adm ${student.admNo || '—'}`;
    page.appendChild(info);
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = `
      <label><span class="field-label">Term</span>
        <input name="term" required placeholder="e.g. Term 2 2025"></label>
      <button type="button" id="stu-preview">Preview</button>
      <button type="submit">Download</button>`;
    const run = async (preview) => {
      const term = form.querySelector('[name=term]').value.trim();
      if (!term) return showToast('Enter a term', 'danger');
      try {
        const marks = await getMarksForStudent(user, student.id);
        const termMarks = marks.filter(m => String(m.term || '').toLowerCase() === term.toLowerCase());
        const sbaResults = await listFinalizedSbaResultsForStudent(user, student.id, { term });
        if (!termMarks.length && !sbaResults.length) return showToast('No finalized marks or SBA results are available for that term yet.', 'danger');
        const config = await getSchoolConfig(user);
        const fees = await feeFieldsForReport(user, student, term, config);
        let rank = null, totalStudents = null, attendancePercent = null;
        try {
          const [att, pos] = await Promise.all([
            getAttendanceForStudent(user, student.id),
            positionInClass(user, student)
          ]);
          rank = pos.rank;
          totalStudents = pos.totalStudents;
          attendancePercent = att.length
            ? Math.round(att.filter(a => a.status === 'present').length / att.length * 100)
            : null;
        } catch { /*-----*/ }
        await generateReportCardPDF(student, termMarks, {
          schoolInfo: {
            name: config.schoolName || config.name || '',
            address: config.address || '',
            phone: config.phone || '',
            email: config.email || ''
          },
          term,
          rank,
          totalStudents,
          attendancePercent,
          feeBalance: fees.feeBalance,
          nextTermFee: fees.nextTermFee,
          nextTermName: fees.nextTermName,
          nextTermBegins: fees.nextTermBegins,
          nextTermEnds: fees.nextTermEnds,
          sbaResults,
          preview
        });
        showToast(preview ? 'Preview ready' : 'Downloaded', 'success');
      } catch (err) { showToast(err.message, 'danger'); }
    };
    form.onsubmit = async (e) => { e.preventDefault(); await run(false); };
    form.querySelector('#stu-preview').onclick = () => run(true);
    page.appendChild(form);
    return page;
  }

  const page = document.createElement('div');
  page.className = 'page';
  const mayDownload = await canDownloadReports(user);
  page.innerHTML = '<h2>Reports</h2><h3>Individual Student Report</h3><p class="hint">Generate or preview a one-page A4 portrait report using this school’s configured details and term settings.' + (mayDownload ? '' : ' Download is limited to class teachers, school admins, principals and super admins — you can preview only.') + '</p>';

  const { results: students } = await listStudents(user, { pageSize: 500 });
  const config = await getSchoolConfig(user).catch(() => ({}));
  const studentFilters = addStudentFilters(page, students);

  const form = document.createElement('form');
  form.className = 'inline-form';
  form.innerHTML = `
    <label><span class="field-label">Student</span>
      <select name="studentId" required>
        <option value="">Select student</option>
        ${students.map(s => `<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} (${classLabel(s)})</option>`).join('')}
      </select></label>
    <label><span class="field-label">Term</span>
      <input name="term" placeholder="e.g. Term 2 2025" required></label>
    <label><span class="field-label">Class teacher remarks</span>
      <input name="classTeacherRemarks" placeholder="Optional"></label>
    <label><span class="field-label">Principal remarks</span>
      <input name="principalRemarks" placeholder="Optional"></label>
    <button type="submit" name="action" value="preview">${iconHTML('reports', 15)}<span>Preview Report</span></button>
    ${mayDownload ? `<button type="submit" name="action" value="report">${iconHTML('reports', 15)}<span>Download Report PDF</span></button>` : ''}
    <button type="submit" name="action" value="predict">${iconHTML('analytics', 15)}<span>Predict Placement</span></button>
  `;
  const resultBox = document.createElement('div');
  studentFilters.element.addEventListener('filterschange', () => { const visible=studentFilters.apply(); const select=form.querySelector('select[name=studentId]'); const keep=select.value; select.innerHTML='<option value="">Select student</option>'+visible.map(s=>`<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} (${classLabel(s)})</option>`).join(''); if(visible.some(s=>s.id===keep)) select.value=keep; });
  resultBox.className = 'result-box';

  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const studentId = fd.get('studentId');
    const student = students.find(s => s.id === studentId);
    if (!student) return showToast('Select a student first', 'danger');
    const action = e.submitter?.value || e.submitter?.getAttribute?.('value') || 'preview';
    try {
      if (action === 'report' && !mayDownload) {
        return showToast('You can preview reports only. Download is restricted to class teachers, admins and principals.', 'danger');
      }
      if (['report', 'preview'].includes(action)) {
        const [marks, attendanceRecords, position] = await Promise.all([
          getMarksForStudent(user, studentId),
          getAttendanceForStudent(user, studentId),
          positionInClass(user, student)
        ]);
        const selectedTerm = String(fd.get('term') || '').trim().toLowerCase();
        const termMarks = marks.filter(m => String(m.term || '').trim().toLowerCase() === selectedTerm);
        const sbaResults = await listFinalizedSbaResultsForStudent(user, studentId, { term: fd.get('term') });
        if (!termMarks.length && !sbaResults.length) throw new Error('No finalized marks or SBA results are available for that term.');
        const presentCount = attendanceRecords.filter(a => a.status === 'present').length;
        const attendancePercent = attendanceRecords.length
          ? Math.round((presentCount / attendanceRecords.length) * 100)
          : null;

        if (action === 'report' && !(await canDownloadReportForStudent(user, student))) {
          throw new Error('You may only download reports for learners in your assigned Grade/Stream.');
        }
        if (action === 'preview' && user.role === 'teacher' && !(await canDownloadReportForStudent(user, student))) {
          throw new Error('You may only preview reports for learners in your assigned Grade/Stream.');
        }
        const fees = await feeFieldsForReport(user, student, fd.get('term'), config);

        const reportUrl = await generateReportCardPDF(student, termMarks, {
          schoolInfo: { name: config.schoolName || config.name, address: config.address, phone: config.phone, email: config.email },
          term: fd.get('term'),
          rank: position.rank,
          totalStudents: position.totalStudents,
          attendancePercent,
          feeBalance: fees.feeBalance,
          nextTermFee: fees.nextTermFee,
          nextTermName: fees.nextTermName,
          nextTermBegins: fees.nextTermBegins,
          nextTermEnds: fees.nextTermEnds,
          sbaResults,
          preview: action === 'preview',
          classTeacherRemarks: fd.get('classTeacherRemarks'),
          principalRemarks: fd.get('principalRemarks')
        });
        if (action === 'preview') {
          resultBox.innerHTML = '';
          const frame = document.createElement('iframe');
          frame.title = 'Student report preview';
          frame.src = reportUrl;
          frame.style.cssText = 'width:100%;height:780px;border:1px solid var(--border);border-radius:12px;background:white';
          resultBox.appendChild(frame);
          showToast('Report preview ready', 'success');
        } else {
          showToast('Report card downloaded', 'success');
        }
      } else {
        const result = await predictPlacement(user, studentId);
        resultBox.innerHTML = `<p><strong>${result.eligibility || 'N/A'}</strong> (avg ${result.average ?? '—'}%)</p>
          <p>${result.note || result.message || ''}</p>
          <p class="hint">${result.disclaimer || ''}</p>`;
      }
    } catch (err) { showToast(err.message, 'danger'); }
  };
  page.append(form, resultBox);

  //  Stream Summary PDF / Preview 
  const summaryHeading = document.createElement('h3');
  summaryHeading.textContent = 'Grade Performance Summary';
  page.appendChild(summaryHeading);

  // Class groups
  const classOptions = [];
  const seen = new Set();
  for (const s of students) {
    const key = `${s.grade}::${String(s.class || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    classOptions.push({ value: `${s.grade}::${s.class || ''}`, label: classLabel(s) });
  }
  classOptions.sort((a, b) => a.label.localeCompare(b.label));

  const summaryForm = document.createElement('form');
  summaryForm.className = 'inline-form';
  summaryForm.innerHTML = `
    <label><span class="field-label">Grade / Stream</span>
      <select name="class" required>
        <option value="">Select grade / stream</option>
        ${classOptions.map(c => `<option value="${sanitize(c.value)}">${sanitize(c.label)}</option>`).join('')}
      </select></label>
    <label><span class="field-label">Term</span>
      <input name="term" placeholder="e.g. Term 2 2025" required></label>
    <button type="submit" name="action" value="summary_preview">${iconHTML('reports', 15)}<span>Preview Stream Summary</span></button>
    ${mayDownload ? `<button type="submit" name="action" value="summary_pdf">${iconHTML('reports', 15)}<span>Download Stream Summary PDF</span></button>
    <button type="submit" name="action" value="marks_csv">${iconHTML('download', 15)}<span>Export Stream Marks (CSV)</span></button>` : ''}
  `;
  const summaryResult = document.createElement('div');
  summaryResult.className = 'result-box';
  summaryForm.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(summaryForm);
    const cls = fd.get('class');
    const [selectedGrade, selectedStream] = String(cls || '').split('::');
    const term = fd.get('term');
    const action = e.submitter?.value || 'summary_pdf';
    const label = classOptions.find(c => c.value === cls)?.label || cls;
    try {
      if (action === 'summary_pdf' || action === 'summary_preview') {
        const [ranked, subjectAverages, gradeDist] = await Promise.all([
          rankStudentsInClass(user, label),
          averagesBySubjectInGroup(user, { grade: selectedGrade || null, stream: selectedStream || null }),
          achievementDistributionForClass(user, label).catch(() => gradeDistributionForClass(user, label))
        ]);
        if (!ranked.length) return showToast('No students found in that class', 'danger');
        const url = await generateClassSummaryPDF(
          { className: label, term, schoolInfo: { name: config.schoolName || config.name, address: config.address } },
          ranked,
          { subjectAverages, gradeDistribution: gradeDist, preview: action === 'summary_preview' }
        );
        if (action === 'summary_preview') {
          summaryResult.innerHTML = '';
          const frame = document.createElement('iframe');
          frame.title = 'Stream summary preview';
          frame.style.cssText = 'width:100%;min-height:70vh;border:1px solid #d7e0eb;border-radius:8px;background:#fff';
          frame.src = url;
          summaryResult.appendChild(frame);
          showToast('Stream summary preview ready', 'success');
        } else {
          showToast('Stream summary generated', 'success');
        }
      } else {
        const classStudents = students.filter(s => String(s.grade) === String(selectedGrade) && String(s.class || '') === String(selectedStream));
        if (!classStudents.length) return showToast('No students found in that class', 'danger');
        const marksByStudentId = {};
        for (const s of classStudents) {
          marksByStudentId[s.id] = (await getMarksForStudent(user, s.id)).filter(m => String(m.term || '').trim().toLowerCase() === term.trim().toLowerCase());
        }
        await generateClassMarksCSV(label, term, classStudents, marksByStudentId);
        showToast('Class marks CSV exported', 'success');
      }
    } catch (err) { showToast(err.message, 'danger'); }
  };
  page.append(summaryForm, summaryResult);

  // Batch report-card download by grade, grade + stream, or pathway.
  const batchHeading = document.createElement('h3'); batchHeading.textContent = 'Batch Student Report Cards'; page.appendChild(batchHeading);
  const batchForm = document.createElement('form'); batchForm.className = 'inline-form';
  const gradeChoices = gradeOptions(students);
  batchForm.innerHTML = `
    <label><span class="field-label">Grade</span><select name="grade"><option value="">All grades</option>${gradeChoices.map(g=>`<option value="${g}">Grade ${g}</option>`).join('')}</select></label>
    <label><span class="field-label">Stream</span><select name="stream"><option value="">All streams</option>${[...new Set(students.map(s=>s.class).filter(Boolean))].sort().map(v=>`<option value="${sanitize(v)}">${sanitize(v)}</option>`).join('')}</select></label>
    <label><span class="field-label">Pathway</span><select name="pathway"><option value="">All pathways</option>${[...new Set(students.map(s=>s.pathway).filter(Boolean))].sort().map(v=>`<option value="${sanitize(v)}">${sanitize(v)}</option>`).join('')}</select></label>
    <label><span class="field-label">Term</span><input name="term" required placeholder="e.g. Term 2 2026"></label>
    <button type="submit">${iconHTML('download',15)}<span>Download selected reports</span></button>`;
  const batchStatus=document.createElement('p'); batchStatus.className='hint';
  batchForm.onsubmit=async e=>{ e.preventDefault(); if(!mayDownload) return showToast('You do not have permission to download reports.','danger');
     const fd=new FormData(batchForm); 
     const selected=students.filter(s=>(!fd.get('grade')||String(s.grade)===fd.get('grade'))&&(!fd.get('stream')||String(s.class||'')===fd.get('stream'))&&(!fd.get('pathway')||String(s.pathway||'')===fd.get('pathway'))); 
     if(!selected.length) return showToast('No students match the selected filters.','danger'); 
     batchStatus.className = "batch-status"; batchStatus.textContent=`Preparing ${selected.length} report(s)…`; 
     let completed=0; for(const student of selected){ try { const [marks,att,pos]=await Promise.all([getMarksForStudent(user,student.id),getAttendanceForStudent(user,student.id),positionInClass(user,student)]); 
      const term=String(fd.get('term')).trim(); 
      const termMarks=marks.filter(m=>String(m.term||'').trim().toLowerCase()===term.toLowerCase()); 
      if (!(await canDownloadReportForStudent(user, student))) continue;
      const sbaResults = await listFinalizedSbaResultsForStudent(user, student.id, { term });
      if (!termMarks.length && !sbaResults.length) continue;
      const fees = await feeFieldsForReport(user, student, term, config);
      await generateReportCardPDF(student,termMarks,{schoolInfo:{name:config.schoolName||config.name,address:config.address,phone:config.phone,email:config.email},term,rank:pos.rank,
        totalStudents:pos.totalStudents,
        attendancePercent:att.length?Math.round(att.filter(a=>a.status==='present').length/att.length*100):null,
        feeBalance: fees.feeBalance,
        nextTermFee: fees.nextTermFee,
        nextTermName: fees.nextTermName,
        nextTermBegins: fees.nextTermBegins,
        nextTermEnds: fees.nextTermEnds,
        sbaResults,
        preview:false}); completed++; } catch(err){ console.error('Batch report failed',student.id,err); } batchStatus.className = "batch-status"; batchStatus.textContent=`Generated ${completed} of ${selected.length} report(s).`; } showToast(`Generated ${completed} of ${selected.length} reports.`,
        completed===selected.length?'success':'warning'); };
  page.append(batchForm,batchStatus);

  return page;
}

