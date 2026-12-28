import { scoreToGrade, scoreToAchievementLevel, achievementPoints, gradeLabel, GRADE_BANDS, ACHIEVEMENT_LEVELS } from '../core/grading.js';
import { toCsvCell } from '../core/csv.js';

function getJsPDF() {
  const mod = window.jspdf || window.jsPDF;
  if (!mod) {
    throw new Error('PDF library (jsPDF) failed to load. Check your internet connection or the jsPDF script in index.html, then hard-refresh.');
  }
  const Ctor = mod.jsPDF || mod.default || (typeof mod === 'function' ? mod : null);
  if (typeof Ctor !== 'function') {
    throw new Error('jsPDF is loaded but not usable. Hard-refresh the page or re-check CDN scripts in index.html.');
  }
  return Ctor;
}


const GRADE_COLORS = {
  EE: [30, 185, 84], ME: [59, 130, 246],
  AE: [245, 158, 11], BE: [239, 68, 68],
  EE1: [16, 185, 129], EE2: [30, 185, 84],
  ME1: [37, 99, 235], ME2: [59, 130, 246],
  AE1: [217, 119, 6], AE2: [245, 158, 11],
  BE1: [220, 38, 38], BE2: [239, 68, 68]
};

function saveOrDownload(doc, filename) {
  if (window.electronAPI?.isElectron) {
    const bytes = doc.output('arraybuffer');
    return window.electronAPI.saveFile(bytes, filename, [{ name: 'PDF Files', extensions: ['pdf'] }]);
  }
  doc.save(filename);
  return Promise.resolve();
}

// Build one chronological assessment ledger for a learner report card.
// Ordinary school examination marks and finalized KNEC-aligned SBA results share
// the same table while retaining their own score and grading semantics.
export function buildCombinedAssessmentRows(marks = [], sbaResults = []) {
  const subjectMap = {};
  (Array.isArray(marks) ? marks : []).forEach(mark => {
    if (!subjectMap[mark.subject] || String(mark.recordedAt || '') > String(subjectMap[mark.subject].recordedAt || '')) {
      subjectMap[mark.subject] = mark;
    }
  });

  const schoolRows = Object.entries(subjectMap).map(([subject, mark]) => ({
    type: 'School Examination',
    assessment: 'School Exam',
    subject,
    score: `${mark.score}/100`,
    grade: scoreToAchievementLevel(mark.score),
    remarks: mark.remarks || '—',
    sortDate: String(mark.recordedAt || '')
  }));

  const sbaRows = (Array.isArray(sbaResults) ? sbaResults : [])
    .filter(result => result && result.reviewState === 'finalized')
    .map(result => ({
      type: 'KNEC SBA',
      assessment: result.assessmentTitle || 'SBA Assessment',
      subject: result.subject || '—',
      score: result.state === 'assessed'
        ? `${result.rawScore} / ${result.maxScore ?? '—'}${result.percentage == null ? '' : ` (${Math.round(result.percentage * 10) / 10}%)`}`
        : result.state === 'missing' ? 'Missing' : result.state === 'absent' ? 'Absent' : '—',
      grade: result.levelLabel || '—',
      remarks: result.remarks || '—',
      sortDate: String(result.assessmentDate || '')
    }));

  return [...schoolRows, ...sbaRows].sort((a, b) =>
    a.sortDate && b.sortDate ? a.sortDate.localeCompare(b.sortDate) : 0
  ).map(({ sortDate, ...row }) => row);
}

// CBC STUDENT REPORT CARD 
async function generateReportCardPDF(student, marks, options = {}) {
  const {
    schoolInfo = {}, term = '',
    rank = null, totalStudents = null, attendancePercent = null,
    feeBalance = null, nextTermFee = null, nextTermName = '', nextTermBegins = '', nextTermEnds = '',
    classTeacherRemarks = '', principalRemarks = '', sbaResults = [], preview = false
  } = options;

  const jsPDF = getJsPDF();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const school = { name: schoolInfo.name || schoolInfo.schoolName || '', address: schoolInfo.address || '', phone: schoolInfo.phone || '', email: schoolInfo.email || '' };
  if (!school.name) throw new Error('School name is not configured for this school. Please update School Settings before generating reports.');

  // HEADER BLOCK 
  doc.setFillColor(15, 52, 96);
  doc.rect(0, 0, W, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(school.name, W / 2, 14, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text([school.address, school.phone, school.email].filter(Boolean).join('  |  '), W / 2, 19, { align: 'center', maxWidth: W - 24 });
  doc.setFontSize(11);
  doc.text(`${term || 'TERM'} — STUDENT PROGRESS REPORT`.toUpperCase(), W / 2, 27, { align: 'center' });
  if (nextTermBegins) {
    doc.setFontSize(8);
    doc.text(`Next term: ${nextTermName || ''}  Begins: ${nextTermBegins}${nextTermEnds ? `  Ends: ${nextTermEnds}` : ''}`, W / 2, 32, { align: 'center' });
  }

  //  STUDENT INFO TABLE
  doc.setTextColor(0);
  const rawGrade = student.grade == null ? '' : String(student.grade).trim();
  const rawStream = student.class == null ? '' : String(student.class).trim();
  const gradeLabelText = rawGrade
    ? (/^grade\s/i.test(rawGrade) ? rawGrade : `Grade ${rawGrade}`) + (rawStream && !rawStream.toLowerCase().includes(rawGrade.toLowerCase()) ? ` - ${rawStream}` : '')
    : (rawStream || '—');
  const infoRow2 = [`Grade: ${gradeLabelText}`, `Gender: ${student.gender || '—'}`];
  if (student.level === 'senior' && student.pathway) infoRow2.push(`Pathway: ${student.pathway}`);

  doc.autoTable({
    startY: 39,
    head: [[{ content: 'STUDENT INFORMATION', colSpan: 4, styles: { fillColor: [240, 242, 250], textColor: [15, 52, 96], fontStyle: 'bold', fontSize: 10 } }]],
    body: [
      [
        { content: `Name: ${student.firstName} ${student.lastName}`, styles: { fontStyle: 'bold' } },
        `Adm No: ${student.admNo}`,
        `Grade: ${gradeLabelText}`,
        `Gender: ${student.gender || '—'}`
      ]
    ],
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2.2 }
  });

  // COMBINED SCHOOL EXAMINATION + KNEC SBA ASSESSMENT LEDGER
  const assessmentRows = buildCombinedAssessmentRows(marks, sbaResults);
  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 3,
    head: [['Assessment Type', 'Assessment', 'Subject', 'Score', 'Grade / Level', 'Remarks']],
    body: assessmentRows.map(row => [
      row.type, row.assessment, row.subject, row.score, row.grade, row.remarks
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 52, 96], textColor: 255, fontSize: 8, fontStyle: 'bold' },
    styles: { fontSize: 7, cellPadding: 2, overflow: 'linebreak' },
    columnStyles: {
      0: { cellWidth: 27 },
      1: { cellWidth: 35 },
      2: { cellWidth: 28 },
      3: { cellWidth: 23, halign: 'center' },
      4: { cellWidth: 25, halign: 'center' },
      5: { cellWidth: 'auto' }
    },
    showHead: 'everyPage'
  });

  // SUMMARY
  const avg = marks.length ? Math.round(marks.reduce((s, m) => s + m.score, 0) / marks.length) : null;
  const overallLevel = marks.length ? scoreToAchievementLevel(avg) : null;
  const overallPts = marks.length ? achievementPoints(avg) : null;
  const overallBand = marks.length ? scoreToGrade(avg) : null;
  const totalPts = marks.reduce((s, m) => s + achievementPoints(m.score), 0);

  const summaryBody = [[
    { content: `School Exam Average: ${avg === null ? '—' : `${avg}%`}`, styles: { fontStyle: 'bold', fontSize: 11 } },
    { content: overallLevel ? `Overall Grade: ${overallLevel} — ${gradeLabel(overallLevel)} (${overallPts} pts)` : 'Overall Grade: —', styles: { fontStyle: 'bold', textColor: GRADE_COLORS[overallBand] || [15, 52, 96] } },
   ]];
  summaryBody.push([
    { content: `Total subject points: ${marks.length ? totalPts : '—'}`, styles: { fontStyle: 'bold', fontSize: 9 } },
    {content: `Mean points: ${marks.length ? (totalPts / marks.length).toFixed(1) : '—'}`, styles: { fontStyle: 'bold', fontSize: 9} }
  ]);
  const secondLine = [];
  if (rank && totalStudents) secondLine.push({ content: `Class Position: ${rank} of ${totalStudents}`, styles: { fontStyle: 'bold' } });
  if (attendancePercent !== null) secondLine.push({ content: `Attendance: ${attendancePercent}%`, styles: { fontStyle: 'bold' } });
  if (secondLine.length) summaryBody.push(secondLine);
  if (feeBalance !== null) {
    summaryBody.push([{ content: `Fee Balance: KES ${Number(feeBalance).toLocaleString()}`, colSpan: 2, styles: { fontStyle: 'bold', textColor: feeBalance > 0 ? [239, 68, 68] : [30, 185, 84] } }]);
  }
  if (nextTermFee !== null && nextTermFee !== '') summaryBody.push([{ content: `Next Term Fee: KES ${Number(nextTermFee).toLocaleString()}`, colSpan: 2, styles: { fontStyle: 'bold' } }]);

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 3,
    body: summaryBody,
    theme: 'grid',
    styles: { fillColor: [248, 248, 252], fontSize: 8, cellPadding: 2.5 }
  });

  //  REMARKS
  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 3,
    head: [[{ content: 'REMARKS', colSpan: 1, styles: { fillColor: [240, 242, 250], textColor: [15, 52, 96], fontStyle: 'bold', fontSize: 9 } }]],
    body: [
      [`Class Teacher: ${classTeacherRemarks || '_________________________________________________'}`],
      [`Principal: ${principalRemarks || '_________________________________________________________'}`]
    ],
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2.5 }
  });

  // GRADE KEY BOX 
  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 3,
    head: [[{ content: 'CBC ACHIEVEMENT KEY (points per subject)', colSpan: 4, styles: { fillColor: [248, 248, 252], textColor: [15, 52, 96], fontStyle: 'bold', fontSize: 9 } }]],
    body: [
      ACHIEVEMENT_LEVELS.slice(0, 4).map(b => `${b.code} (${b.points} pts) ${b.min}-${b.max}`),
      ACHIEVEMENT_LEVELS.slice(4).map(b => `${b.code} (${b.points} pts) ${b.min}-${b.max}`)
    ],
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 2 }
  });

  // SIGNATURE LINES 
  const sigY = Math.min(doc.lastAutoTable.finalY + 8, 278);
  doc.setFontSize(8);
  doc.text('Class Teacher Signature: __________________', 15, sigY);
  doc.text('Principal Signature: __________________', W / 2 + 5, sigY);
  doc.text(`Date Issued: ${new Date().toLocaleDateString('en-KE')}`, 15, Math.min(sigY + 7, 285));

  const filename = `report-${student.admNo}-${(term || 'term').replace(/\s+/g, '-').toLowerCase()}.pdf`;
  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  if (!preview) await saveOrDownload(doc, filename);
  return blobUrl;
}

//  FEE RECEIPT PDF 
function generateReceiptPDF(student, payment, school = {}) {
  const jsPDF = getJsPDF();
  const doc = new jsPDF({ format: [80, 120], unit: 'mm' }); // Receipt size
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text(school.name || 'SCHOOL NAME NOT CONFIGURED', 40, 10, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text('FEE RECEIPT', 40, 16, { align: 'center' });
  doc.line(5, 18, 75, 18);
  doc.autoTable({
    startY: 20,
    body: [
      ['Student', `${student.firstName} ${student.lastName}`],
      ['Adm No', student.admNo],
      ['Amount', `KES ${payment.amount.toLocaleString()}`],
      ['Method', payment.method],
      ['Ref', payment.reference || '—'],
      ['Term', payment.term],
      ['Date', new Date(payment.paidAt).toLocaleDateString('en-KE')]
    ],
    styles: { fontSize: 8, cellPadding: 2 },
    columnStyles: { 0: { fontStyle: 'bold', textColor: [80, 80, 80] } },
    theme: 'plain'
  });
  doc.save(`receipt-${student.admNo}-${Date.now()}.pdf`);
}

//  CLASS PERFORMANCE SUMMARY PDF 
async function generateClassSummaryPDF(classInfo, rankedStudents, { subjectAverages = [], gradeDistribution = {}, preview = false } = {}) {
  const { className, term = '', schoolInfo = {} } = classInfo;
  const school = { name: schoolInfo.name || schoolInfo.schoolName || '', address: schoolInfo.address || '' };
  if (!school.name) school.name = 'School name not configured';

  const jsPDF = getJsPDF();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();

  //  HEADER 
  doc.setFillColor(15, 52, 96);
  doc.rect(0, 0, W, 32, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(school.name, W / 2, 12, { align: 'center' });
  doc.setFontSize(12);
  doc.text(`GRADE PERFORMANCE SUMMARY — ${className}`, W / 2, 20, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(term, W / 2, 27, { align: 'center' });

  //  CLASS STATISTICS 
  doc.setTextColor(0);
  const averages = rankedStudents.map(r => r.average);
  const meanScore = averages.length ? Math.round(averages.reduce((s, n) => s + n, 0) / averages.length) : 0;
  const highest = averages.length ? Math.max(...averages) : 0;
  const lowest = averages.length ? Math.min(...averages) : 0;

  doc.autoTable({
    startY: 38,
    head: [[{ content: 'CLASS STATISTICS', colSpan: 4, styles: { fillColor: [240, 242, 250], textColor: [15, 52, 96], fontStyle: 'bold', fontSize: 10 } }]],
    body: [[
      `Learners: ${rankedStudents.length}`,
      `Mean Score: ${meanScore}%`,
      `Highest: ${highest}%`,
      `Lowest: ${lowest}%`
    ]],
    theme: 'grid',
    styles: { fontSize: 10, cellPadding: 4 }
  });

  //  GRADE DISTRIBUTION 
  const distCodes = ['EE1','EE2','ME1','ME2','AE1','AE2','BE1','BE2'];
  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 6,
    head: [[{ content: 'GRADE DISTRIBUTION', colSpan: 4, styles: { fillColor: [240, 242, 250], textColor: [15, 52, 96], fontStyle: 'bold', fontSize: 9 } }]],
    body: [
      distCodes.slice(0, 4).map(code => `${code}: ${gradeDistribution[code] || 0}`),
      distCodes.slice(4).map(code => `${code}: ${gradeDistribution[code] || 0}`)
    ],
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 3, halign: 'center' },
    tableWidth: 'auto'
  });

  // SUBJECT AVERAGES 
  if (subjectAverages.length) {
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 6,
      head: [['Subject', 'Average', 'Entries']],
      body: subjectAverages.map(s => [s.subject, `${s.average}%`, s.count]),
      theme: 'striped',
      headStyles: { fillColor: [15, 52, 96], textColor: 255, fontSize: 9 },
      styles: { fontSize: 9, cellPadding: 3 }
    });
  }

  //  RANKED STUDENT TABLE 
  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 6,
    head: [['Position', 'Adm No', 'Name', 'Average', 'Grade']],
    body: rankedStudents.map(r => [
      r.rank, r.student.admNo, `${r.student.firstName} ${r.student.lastName}`, `${r.average}%`, r.grade
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 52, 96], textColor: 255, fontSize: 9, fontStyle: 'bold' },
    styles: { fontSize: 9, cellPadding: 3 },
    columnStyles: { 0: { halign: 'center', fontStyle: 'bold' }, 3: { halign: 'center' }, 4: { halign: 'center', fontStyle: 'bold' } },
    didParseCell(data) {
      if (data.column.index === 4 && data.section === 'body') {
        const g = data.cell.raw;
        if (GRADE_COLORS[g]) { data.cell.styles.fillColor = GRADE_COLORS[g]; data.cell.styles.textColor = 255; }
      }
      // Highlight top 3 performers
      if (data.section === 'body' && data.row.index < 3) {
        data.cell.styles.fillColor = data.cell.styles.fillColor || [255, 249, 219];
      }
    }
  });

  //  SIGNATURE 
  const sigY = doc.lastAutoTable.finalY + 14;
  doc.setFontSize(10);
  doc.text('Class Teacher: _______________________', 20, sigY);
  doc.text('Principal: ___________________________', W / 2, sigY);
  doc.text(`Date: ${new Date().toLocaleDateString('en-KE')}`, 20, sigY + 12);

  const filename = `class-summary-${className.replace(/\s+/g, '-')}-${(term || 'term').replace(/\s+/g, '-')}.pdf`;
  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  if (!preview) await saveOrDownload(doc, filename);
  return blobUrl;
  return doc.output('bloburl');
}

// CSV BATCH EXPORT 
async function downloadFile(filename, content, mimeType) {
  if (window.electronAPI?.isElectron) {
    const bytes = new TextEncoder().encode(content);
    return window.electronAPI.saveFile(bytes, filename, [{ name: 'CSV Files', extensions: ['csv'] }]);
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// students
async function generateClassMarksCSV(className, term, students, marksByStudentId) {
  const subjectSet = new Set();
  students.forEach(s => (marksByStudentId[s.id] || []).forEach(m => subjectSet.add(m.subject)));
  const subjects = [...subjectSet];

  const header = ['Admission No', 'Name', 'Grade', ...subjects, 'Average (%)', 'Overall Grade'];
  const rows = students.map(s => {
    const marks = marksByStudentId[s.id] || [];
    const scoreBySubject = Object.fromEntries(marks.map(m => [m.subject, m.score]));
    const scores = marks.map(m => m.score);
    const average = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : '';
    const grade = scores.length ? scoreToAchievementLevel(average) : '';
    return [
      s.admNo, `${s.firstName} ${s.lastName}`, s.grade ?? '',
      ...subjects.map(subj => scoreBySubject[subj] ?? ''),
      average, grade
    ];
  });

  const csv = [header, ...rows].map(row => row.map(toCsvCell).join(',')).join('\r\n');
  const filename = `class-marks-${className.replace(/\s+/g, '-')}-${(term || 'term').replace(/\s+/g, '-')}.csv`;
  await downloadFile(filename, csv, 'text/csv;charset=utf-8;');
  return csv;
}

export { generateReportCardPDF, generateReceiptPDF, generateClassSummaryPDF, generateClassMarksCSV };
