import { getStudent } from '../../modules/students.js';
import { getPaymentsForStudent } from '../../modules/payments.js';
import { getMarksForStudent } from '../../modules/marks.js';
import { getAttendanceForStudent } from '../../modules/attendance.js';
import { generateReportCardPDF } from '../../modules/reports.js';
import { generateLearnerSlipPdf } from '../../modules/sba-reports.js';
import { listMySbaResults, buildLearnerSlipFor } from '../../modules/sba.js';
import { stateLabel } from '../../core/sba/interpretation.js';
import { getSchoolConfig } from '../../modules/settings.js';
import { feeFieldsForReport } from '../../modules/report-fees.js';
import { positionInClass } from '../../modules/analytics.js';
import { classLabel } from '../../core/curriculum.js';
import { showToast, renderTable } from '../components.js';
import { sanitize } from '../../security/sanitize.js';

async function resolveMyStudent(user) {
  if (!user?.studentId) {
    throw new Error(
      'Your login is not linked to a learner record. Contact your school administrator.'
    );
  }

  const student = await getStudent(user, user.studentId);

  if (!student || student.id !== user.studentId) {
    throw new Error('Your linked learner record could not be verified.');
  }

  return student;
}

export async function renderStudentPortalPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>My Progress</h2><p class="hint">Your marks, attendance summary and report card.</p>';

  let student;
  try {
    student = await resolveMyStudent(user);
  } catch (err) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = err.message;
    page.appendChild(p);
    return page;
  }
  if (!student) {
    const miss = document.createElement('p');
    miss.className = 'hint';
    miss.textContent = 'Your login is not linked to a learner record. Complete Student portal verification again or ask an admin to link your account.';
    page.appendChild(miss);
    return page;
  }

  const head = document.createElement('div');
  head.className = 'card';
  head.innerHTML = `<p><strong>${sanitize(student.firstName)} ${sanitize(student.lastName)}</strong></p>
    <p>Admission: ${sanitize(student.admNo || '—')} · ${sanitize(classLabel(student))}</p>`;
  page.appendChild(head);

  let marks = [];
  let attendance = [];
  try { marks = await getMarksForStudent(user, student.id); } catch (e) { showToast(e.message, 'danger'); }
  try { attendance = await getAttendanceForStudent(user, student.id); } catch { attendance = []; }
  const present = attendance.filter(a => a.status === 'present').length;
  const pct = attendance.length ? Math.round((present / attendance.length) * 100) : null;

  const summary = document.createElement('div');
  summary.className = 'stats-row';
  summary.innerHTML = `
    <div class="stat-card"><div class="stat-value">${marks.length}</div><div class="stat-label">Marks</div></div>
    <div class="stat-card"><div class="stat-value">${pct != null ? pct + '%' : '—'}</div><div class="stat-label">Attendance</div></div>`;
  page.appendChild(summary);


  // My fee payments
  const feeSection = document.createElement('section');
  feeSection.className = 'card';

  feeSection.innerHTML = `
    <h3>My Fee Payments</h3>
    <p class="hint">Payments recorded by your school for your learner account.</p>
  `;

  try {
    const payments = await getPaymentsForStudent(user, student.id);

    const orderedPayments = [...payments].sort(
      (a, b) => new Date(b.paidAt || 0) - new Date(a.paidAt || 0)
    );

    const totalPaid = orderedPayments.reduce(
      (total, payment) => total + (
        Number.isFinite(Number(payment.amount))
          ? Number(payment.amount)
          : 0
      ),
      0
    );

    const formatter = new Intl.NumberFormat('en-KE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

    const total = document.createElement('div');
    total.className = 'stat-card';
    total.innerHTML = `
      <div class="stat-value">KES ${formatter.format(totalPaid)}</div>
      <div class="stat-label">Total Payments Recorded</div>
    `;
    feeSection.appendChild(total);

    feeSection.appendChild(
      Object.assign(document.createElement('h4'), {
        textContent: 'Payment History'
      })
    );

    if (orderedPayments.length) {
      feeSection.appendChild(renderTable([
        {
          label: 'Date',
          render: payment => {
            if (!payment.paidAt) return '—';

            const date = new Date(payment.paidAt);
            return Number.isNaN(date.getTime())
              ? '—'
              : date.toLocaleDateString('en-KE');
          }
        },
        {
          label: 'Amount (KES)',
          render: payment =>
            formatter.format(Number(payment.amount) || 0)
        },
        {
          key: 'method',
          label: 'Method'
        },
        {
          key: 'reference',
          label: 'Reference'
        },
        {
          key: 'term',
          label: 'Term'
        }
      ], orderedPayments));
    } else {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'No fee payments have been recorded for your account yet.';
      feeSection.appendChild(empty);
    }
  } catch (error) {
    const message = document.createElement('p');
    message.className = 'hint';
    message.textContent =
      'Your fee payment history could not be loaded. Please try again later.';
    feeSection.appendChild(message);
  }

  page.appendChild(feeSection);


  page.appendChild(Object.assign(document.createElement('h3'), { textContent: 'My marks' }));
  page.appendChild(renderTable([
    { key: 'subject', label: 'Subject' },
    { key: 'score', label: 'Score' },
    { key: 'grade', label: 'Grade' },
    { key: 'term', label: 'Term' }
  ], marks));

  const termForm = document.createElement('form');
  termForm.className = 'inline-form';
  termForm.innerHTML = `
    <label><span class="field-label">Term for report</span>
      <input name="term" required placeholder="e.g. Term 2 2025"></label>
    <button type="submit">Download my report card</button>`;
  termForm.onsubmit = async (e) => {
    e.preventDefault();
    const term = new FormData(termForm).get('term');
    const termMarks = marks.filter(m => String(m.term || '').toLowerCase() === String(term).toLowerCase());
    try {
      if (!termMarks.length) return showToast('No school examination marks are available for that term yet.', 'danger');
      const config = await getSchoolConfig(user);
      const fees = await feeFieldsForReport(user, student, term, config);
      let rank = null, totalStudents = null;
      try {
        const pos = await positionInClass(user, student);
        rank = pos.rank;
        totalStudents = pos.totalStudents;
      } catch { /* optional */ }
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
        attendancePercent: pct,
        feeBalance: fees.feeBalance,
        nextTermFee: fees.nextTermFee,
        nextTermName: fees.nextTermName,
        nextTermBegins: fees.nextTermBegins,
        nextTermEnds: fees.nextTermEnds,
        preview: false
      });
      showToast('Report downloaded', 'success');
    } catch (err) { showToast(err.message, 'danger'); }
  };
  page.appendChild(termForm);

  const sbaSection = document.createElement('section');
  sbaSection.className = 'card';
  sbaSection.innerHTML = '<h3>My SBA results</h3><p class="hint">Only finalized results linked to your own learner account are shown here. School-recorded evidence is recorded by your school and is not an official KNEC-issued result. Official KNEC results are imported from KNEC releases.</p>';
  try {
    const sbaRows = await listMySbaResults(user);
    if (sbaRows.length) {
      sbaSection.appendChild(renderTable([
        { key: 'assessmentTitle', label: 'Assessment' },
        { key: 'subject', label: 'Subject' },
        { key: 'term', label: 'Term' },
        { label: 'Source', render: row => row.sourceKind === 'school_recorded' ? 'School-recorded evidence (not KNEC-issued)' : row.localCorrection ? 'KNEC import — locally corrected by school (not KNEC-amended)' : row.sourceKind === 'knec_import' ? 'Official KNEC import (KNEC-released result)' : 'Unverified legacy source' },
        { label: 'Result', render: row => stateLabel(row.state) },
        { label: 'Score', render: row => row.state === 'assessed' ? `${row.rawScore} / ${row.maxScore ?? '—'}` : '—' },
        { label: 'Percent', render: row => row.percentage == null ? '—' : `${Math.round(row.percentage * 10) / 10}%` },
        { key: 'levelLabel', label: 'Current level' },
        { label: 'Original KNEC value', render: row => {
          if (row.sourceKind !== 'knec_import') return 'Not applicable';
          const original = row.originalKnec || {
            state: row.state, rawScore: row.rawScore, rawScoreText: row.rawScoreText,
            rawStatusText: row.rawStatusText, maxScore: row.maxScore, percentage: row.percentage,
            levelCode: row.levelCode, levelLabel: row.levelLabel, levelProvenance: row.levelProvenance,
            rawLevelText: row.rawLevelText, sourceRow: row.sourceRow, batchId: row.batchId,
            importedAt: row.importedAt
          };
          if (!original) return 'Original KNEC snapshot unavailable';
          const parts = [stateLabel(original.state)];
          if (original.rawScoreText || original.rawScore !== null && original.rawScore !== undefined) {
            parts.push(`Score ${original.rawScoreText || original.rawScore}`);
          }
          if (original.maxScore !== null && original.maxScore !== undefined) parts.push(`max ${original.maxScore}`);
          if (original.rawStatusText) parts.push(`status ${original.rawStatusText}`);
          const level = [original.levelCode, original.levelLabel || original.rawLevelText].filter(Boolean).join(' — ');
          if (level) parts.push(`level ${level}`);
          if (original.percentage !== null && original.percentage !== undefined) parts.push(`derived ${Math.round(original.percentage * 10) / 10}%`);
          if (original.sourceRow !== null && original.sourceRow !== undefined) parts.push(`row ${original.sourceRow}`);
          return parts.join(' · ') || 'Original KNEC snapshot unavailable';
        } },
        { label: 'School correction', render: row => row.localCorrection
          ? `${row.localCorrection.reason || 'Reason recorded'} (not KNEC-amended)`
          : '—' }
      ], sbaRows));
      const periods = [...new Map(sbaRows.map(row => [`${row.academicYear}|${row.term}`, { academicYear: row.academicYear, term: row.term }])).values()];
      for (const period of periods) {
        const download = document.createElement('button');
        download.type = 'button';
        download.textContent = `Download SBA results slip — ${period.academicYear} ${period.term}`;
        download.onclick = async () => {
          try {
            const slip = await buildLearnerSlipFor(user, {
              schoolId: user.schoolId,
              studentId: student.id,
              academicYear: period.academicYear,
              term: period.term
            });
            await generateLearnerSlipPdf(slip);
            showToast('Your SBA results slip downloaded', 'success');
          } catch (error) { showToast(error.message, 'danger'); }
        };
        sbaSection.appendChild(download);
      }
    } else {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'No finalized SBA results are available for your learner account yet.';
      sbaSection.appendChild(empty);
    }
  } catch (error) {
    const unavailable = document.createElement('p');
    unavailable.className = 'hint';
    unavailable.textContent = error.message || 'SBA results could not be loaded.';
    sbaSection.appendChild(unavailable);
  }
  page.appendChild(sbaSection);
  return page;
}
