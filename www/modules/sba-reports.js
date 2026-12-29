import { stateLabel } from '../core/sba/interpretation.js';
function getJsPDF() {
  const mod = window.jspdf || window.jsPDF;
  if (!mod) throw new Error("jsPDF failed to load. Check CDN scripts / network.");
  const Ctor = mod.jsPDF || mod.default || (typeof mod === "function" ? mod : null);
  if (typeof Ctor !== "function") throw new Error("jsPDF is not available.");
  return Ctor;
}

const NAVY = [15, 52, 96];
const LIGHT = [240, 242, 250];
const MUTED = [90, 98, 112];

function saveOrDownload(doc, filename) {
  if (window.electronAPI?.isElectron) {
    const bytes = doc.output('arraybuffer');
    return window.electronAPI.saveFile(bytes, filename, [{ name: 'PDF Files', extensions: ['pdf'] }]);
  }
  doc.save(filename);
  return Promise.resolve();
}

async function loadLogoDataUrl() {
  try {
    const response = await fetch('assets/logo.png');
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function newDocument() {
  const jsPDF = getJsPDF();
  return new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
}

function drawHeader(doc, { schoolName, address, title, subtitle, logo }) {
  const width = doc.internal.pageSize.getWidth();
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, width, 38, 'F');
  if (logo) {
    try { doc.addImage(logo, 'PNG', 10, 8, 20, 20); } catch { /* logo is optional */ }
  }
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(schoolName || 'School', width / 2, 13, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  if (address) doc.text(address, width / 2, 19, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(title, width / 2, 27, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(subtitle, width / 2, 33, { align: 'center' });
  doc.setTextColor(0);
}

function drawFooters(doc, reportId) {
  const pages = doc.internal.getNumberOfPages();
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(`Report ID ${reportId}`, 10, height - 6);
    doc.text(`Page ${page} of ${pages}`, width - 10, height - 6, { align: 'right' });
  }
  doc.setTextColor(0);
}

function scoreText(entry) {
  if (entry.state !== 'assessed') return '—';
  if (entry.rawScore === null || entry.rawScore === undefined) return '—';
  const score = `${entry.rawScore} / ${entry.maxScore ?? '—'}`;
  return entry.percentage === null ? score : `${score} (${entry.percentage}%)`;
}

function levelText(entry) {
  if (!entry.levelLabel) return '—';
  return entry.levelSource ? `${entry.levelLabel} (${entry.levelSource})` : entry.levelLabel;
}

function originalKnecText(entry) {
  const original = entry.originalKnec;
  if (!original) return '—';
  const parts = [stateLabel(original.state)];
  if (original.rawScoreText || original.rawScore !== null && original.rawScore !== undefined) {
    parts.push(`Score ${original.rawScoreText || original.rawScore}`);
  }
  if (original.maxScore !== null && original.maxScore !== undefined) parts.push(`max ${original.maxScore}`);
  if (original.rawStatusText) parts.push(`source status: ${original.rawStatusText}`);
  const level = [original.levelCode, original.levelLabel || original.rawLevelText].filter(Boolean).join(' — ');
  if (level) parts.push(`level ${level}`);
  if (original.percentage !== null && original.percentage !== undefined) parts.push(`derived ${Math.round(original.percentage * 10) / 10}%`);
  return parts.join(' · ');
}

function sectionTitle(doc, y, text) {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...NAVY);
  doc.text(text, 10, y);
  doc.setTextColor(0);
  doc.setFont('helvetica', 'normal');
  return y + 2;
}

export async function generateLearnerSlipPdf(slip) {
  const logo = await loadLogoDataUrl();
  const doc = newDocument();
  drawHeader(doc, {
    schoolName: slip.school.name,
    address: slip.school.address,
    title: 'LEARNER RESULTS SLIP',
    subtitle: `${slip.term || 'Term'}  ·  Academic year ${slip.academicYear || '—'}`,
    logo
  });

  doc.autoTable({
    startY: 44,
    body: [
      [{ content: 'Learner', styles: { fontStyle: 'bold' } }, slip.learner.name, { content: 'KNEC assessment no.', styles: { fontStyle: 'bold' } }, slip.learner.knecNumber || 'Not recorded'],
      [{ content: 'Class', styles: { fontStyle: 'bold' } }, slip.learner.class, { content: 'Report ID', styles: { fontStyle: 'bold' } }, slip.reportId]
    ],
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 3 }
  });

  let y = doc.lastAutoTable.finalY + 6;
  if (!slip.subjects.length) {
    doc.setFontSize(9);
    doc.text('No results are recorded for this term.', 10, y + 4);
    y += 10;
  }

  for (const subject of slip.subjects) {
    doc.autoTable({
      startY: y,
      head: [
        [{ content: subject.subject, colSpan: 8, styles: { fillColor: LIGHT, textColor: NAVY, fontStyle: 'bold', fontSize: 10 } }],
        ['Assessment', 'Date', 'Source', 'Current score', 'Current level', 'Original KNEC value', 'Result', 'Local correction']
      ],
      body: subject.entries.map(entry => [
        entry.assessmentTitle, entry.date || '—',
        entry.sourceLabel || 'Official KNEC import (KNEC-released result)',
        scoreText(entry), levelText(entry),
        originalKnecText(entry),
        entry.stateLabel,
        entry.localCorrection ? 'School correction: ' + (entry.localCorrection.reason || 'Reason recorded') + '; not KNEC-amended' : '—'
      ]),
      theme: 'striped',
      headStyles: { fillColor: NAVY, textColor: 255, fontSize: 9 },
      styles: { fontSize: 9, cellPadding: 2.5 },
      columnStyles: { 3: { halign: 'center' } }
    });
    y = doc.lastAutoTable.finalY + 4;
    if (subject.competencies.length) {
      doc.autoTable({
        startY: y,
        head: [['Competency', 'Observation']],
        body: subject.competencies.map(item => [item.competency, item.observation]),
        theme: 'plain',
        headStyles: { fillColor: LIGHT, textColor: NAVY, fontSize: 8.5 },
        styles: { fontSize: 8.5, cellPadding: 2 }
      });
      y = doc.lastAutoTable.finalY + 4;
    }
    y += 2;
  }

  if (slip.missing.length) {
    doc.autoTable({
      startY: y,
      head: [[{ content: 'Assessments with no result recorded', colSpan: 3, styles: { fillColor: LIGHT, textColor: NAVY, fontStyle: 'bold' } }], ['Assessment', 'Subject', 'Source']],
      body: slip.missing.map(item => [item.assessmentTitle, item.subject, item.sourceLabel || 'Official KNEC import']),
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 2.5 }
    });
    y = doc.lastAutoTable.finalY + 6;
  }

  if (slip.comments.length) {
    y = sectionTitle(doc, y + 2, 'Teacher comments');
    doc.setFontSize(9);
    for (const comment of slip.comments) {
      const lines = doc.splitTextToSize(comment, 185);
      doc.text(lines, 10, y + 5);
      y += 5 * lines.length + 2;
    }
    y += 2;
  }

  const notes = doc.splitTextToSize(slip.provenanceNote, 185);
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED);
  doc.text(notes, 10, y + 6);
  doc.setTextColor(0);
  y += 6 + notes.length * 3.6 + 10;

  doc.setFontSize(10);
  doc.text(`Class teacher: ${slip.signOff.classTeacher || '______________________________'}`, 10, y);
  doc.text('Signature: ______________________', 10, y + 10);
  doc.text(`Principal: ${slip.signOff.principal || '______________________________'}`, 110, y);
  doc.text('Signature: ______________________', 110, y + 10);
  doc.text(`Date issued: ${new Date(slip.generatedAt).toLocaleDateString('en-KE')}`, 10, y + 22);

  drawFooters(doc, slip.reportId);
  const filename = `sba-slip-${slip.learner.knecNumber || 'no-knec-number'}-${slip.term.replace(/\s+/g, '-').toLowerCase()}.pdf`;
  await saveOrDownload(doc, filename);
  return doc.output('bloburl');
}

function fmt(value, digits = 1) {
  return value === null || value === undefined ? '—' : Number(value).toFixed(digits);
}

function pct(rate) {
  return rate === null || rate === undefined ? '—' : `${Math.round(rate * 100)}%`;
}

// summary
export async function generateAnalysisSummaryPdf({ school, heading, filterLine, summary, generatedAt, reportId }) {
  const logo = await loadLogoDataUrl();
  const doc = newDocument();
  drawHeader(doc, { schoolName: school.name, address: school.address, title: heading, subtitle: filterLine, logo });

  const overall = summary.overall;
  const stats = overall.percentStats;
  doc.autoTable({
    startY: 44,
    head: [[{ content: 'OVERVIEW', colSpan: 4, styles: { fillColor: LIGHT, textColor: NAVY, fontStyle: 'bold' } }]],
    body: [
      [`Learners expected: ${overall.learnersExpected}`, `Assessed: ${overall.assessed}`, `Missing: ${overall.missing}`, `Absent: ${overall.absent}`],
      [`Exempt: ${overall.exempt}`, `Not assessed: ${overall.notAssessed}`, `Completion: ${pct(overall.completionRate)}`, `Mean: ${fmt(stats.mean)}%`],
      [`Median: ${fmt(stats.median)}%`, `Lowest: ${fmt(stats.min)}%`, `Highest: ${fmt(stats.max)}%`, `Scores counted: ${stats.n}`]
    ],
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 3 }
  });

  let y = doc.lastAutoTable.finalY + 6;
  if (summary.bySource?.length) {
    doc.autoTable({
      startY: y,
      head: [['Result source', 'Expected', 'Assessed', 'Missing', 'Completion', 'Mean']],
      body: summary.bySource.map(item => [item.key === 'school_recorded' ? 'School-recorded evidence (not KNEC-issued)' : 'Official KNEC import (KNEC-released result)', item.expected, item.assessed, item.missing, pct(item.completionRate), `${fmt(item.percentStats.mean)}%`]),
      theme: 'striped',
      headStyles: { fillColor: NAVY, textColor: 255, fontSize: 8.5 },
      styles: { fontSize: 8, cellPadding: 2 }
    });
    y = doc.lastAutoTable.finalY + 6;
  }
  doc.autoTable({
    startY: y,
    head: [['Percentage band', 'Assessed results']],
    body: overall.distribution.map(band => [`${band.label}%`, band.count]),
    theme: 'striped',
    headStyles: { fillColor: NAVY, textColor: 255, fontSize: 9 },
    styles: { fontSize: 9, cellPadding: 2 },
    tableWidth: 90
  });
  y = doc.lastAutoTable.finalY + 6;

  const comparisonHead = ['Expected', 'Assessed', 'Missing', 'Completion', 'Mean', 'Median'];
  const comparisonRow = item => [item.expected, item.assessed, item.missing, pct(item.completionRate), `${fmt(item.percentStats.mean)}%`, `${fmt(item.percentStats.median)}%`];
  if (summary.bySubject.length) {
    doc.autoTable({
      startY: y,
      head: [['Subject', ...comparisonHead]],
      body: summary.bySubject.map(item => [item.key, ...comparisonRow(item)]),
      theme: 'striped',
      headStyles: { fillColor: NAVY, textColor: 255, fontSize: 9 },
      styles: { fontSize: 8.5, cellPadding: 2 }
    });
    y = doc.lastAutoTable.finalY + 6;
  }
  if (summary.byClass.length) {
    doc.autoTable({
      startY: y,
      head: [['Class', ...comparisonHead]],
      body: summary.byClass.map(item => [item.key, ...comparisonRow(item)]),
      theme: 'striped',
      headStyles: { fillColor: NAVY, textColor: 255, fontSize: 9 },
      styles: { fontSize: 8.5, cellPadding: 2 }
    });
    y = doc.lastAutoTable.finalY + 6;
  }

  const competencies = summary.competencies;
  if (competencies.competencies.length) {
    doc.autoTable({
      startY: y,
      head: [['Competency', 'Observations', 'Assessed', 'Mean', 'Ranked']],
      body: competencies.competencies.map(item => [item.competency, item.observations, item.assessed, fmt(item.mean) + (item.mean === null ? '' : '%'), item.rankable ? 'Yes' : 'Too few results']),
      theme: 'striped',
      headStyles: { fillColor: NAVY, textColor: 255, fontSize: 9 },
      styles: { fontSize: 8.5, cellPadding: 2 }
    });
    y = doc.lastAutoTable.finalY + 6;
  }

  const notes = doc.splitTextToSize(
    'Definitions: completion is assessed results divided by expected learners. Mean, median, lowest and highest use assessed percentages only; missing, absent, exempt and not-assessed results are excluded, not counted as zero. Percentages from assessments with different maximum scores are not directly comparable. Performance levels are shown with their source (from the export or from the school band table).',
    185
  );
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED);
  doc.text(notes, 10, y + 4);
  doc.setTextColor(0);

  drawFooters(doc, reportId);
  const filename = `sba-summary-${heading.replace(/\s+/g, '-').toLowerCase()}.pdf`;
  await saveOrDownload(doc, filename);
  return doc.output('bloburl');
}
