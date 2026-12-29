import * as sba from '../modules/sba.js';
import { generateLearnerSlipPdf, generateAnalysisSummaryPdf } from '../modules/sba-reports.js';
import { learnerHistory, scaleKeyOf, MIN_SAMPLE_FOR_RANKING } from '../core/sba/analytics.js';
import { stateLabel } from '../core/sba/interpretation.js';
import { statCard, renderTable, showToast } from './components.js';
import { renderLineChart } from './charts.js';
import { el, note, fail, button, field, selectOf, downloadText, pct, pctRate } from './sba-common.js';

const STATUS_OPTIONS = [['', 'Any status'], ['draft', 'Draft'], ['imported', 'Imported'], ['reviewed', 'Reviewed'], ['finalized', 'Finalized']];
const ROW_LIMIT = 300;
const DEFINITIONS = 'Completion is assessed results divided by expected results. Mean, median, lowest and highest use assessed percentages only. Missing, absent, exempt and not-assessed results are never counted as zero.';

function sourceText(provenance) {
  if (provenance === 'imported') return 'from the export';
  if (provenance === 'configured') return 'school band';
  return '';
}

function levelCell(row) {
  if (!row.levelLabel) return '—';
  const source = sourceText(row.levelProvenance);
  return source ? `${row.levelLabel} (${source})` : row.levelLabel;
}

function filterLine(filters) {
  const source = filters.sourceKind === 'knec_import' ? 'Official KNEC imports' : filters.sourceKind === 'school_recorded' ? 'School-recorded' : '';
  const status = filters.status ? ({
    draft: 'Draft',
    imported: 'Imported — pending review',
    recorded: 'School-recorded — pending review',
    reviewed: 'Reviewed — pending finalization',
    finalized: 'Finalized'
  }[filters.status] || filters.status) : '';
  return [source, status, filters.academicYear, filters.term, filters.classLabel, filters.subject].filter(Boolean).join(' · ') || 'All results';
}

function section(title, ...children) {
  return el('section', { class: 'sba-panel' }, el('h3', { text: title }), children);
}

function comparisonTable(items, nameLabel, onRecords) {
  return el('div', { class: 'table-scroll' }, renderTable([
    { label: nameLabel, render: item => item.key },
    { label: 'Expected', render: item => item.expected },
    { label: 'Assessed', render: item => item.assessed },
    { label: 'Missing', render: item => item.missing },
    { label: 'Completion', render: item => pctRate(item.completionRate) },
    { label: 'Mean', render: item => pct(item.percentStats.mean) },
    { label: 'Median', render: item => pct(item.percentStats.median) },
    { label: 'Records', render: item => button('View records', () => onRecords(item), { quiet: true }) }
  ], items));
}

const PAIR_COLUMNS = [
  { label: 'Assessment', render: pair => pair.assessmentTitle },
  { label: 'Source', render: pair => pair.sourceKind === 'school_recorded' ? 'School-recorded evidence (not KNEC-issued)' : 'Official KNEC import (KNEC-released result)' },
  { label: 'Subject', render: pair => pair.subject },
  { label: 'Grade / Stream', render: pair => pair.classLabel },
  { label: 'KNEC No', render: pair => pair.knecNumber || 'Not recorded' },
  { label: 'Learner', render: pair => pair.learnerName },
  { label: 'Result', render: pair => stateLabel(pair.state) },
  { label: 'Score', render: pair => pair.row && pair.state === 'assessed' ? `${pair.row.rawScore} / ${pair.row.maxScore ?? '—'}` : '—' },
  { label: 'Percent', render: pair => pct(pair.percentage) },
  { label: 'Level', render: pair => pair.levelLabel || '—' },
  { label: 'Teacher remarks', render: pair => pair.row?.remarks || '—' }
];

function renderBody(ctx, data, summary, filters, host) {
  const mounts = [];
  const overall = summary.overall;
  const sourceBreakdown = summary.bySource || [];
  const stats = overall.percentStats;
  const recordsHost = el('div', { class: 'sba-records' });

  const showRecords = (title, pairs) => {
    const shown = pairs.slice(0, ROW_LIMIT);
    recordsHost.replaceChildren(
      el('h4', { text: `Records behind: ${title}` }),
      note(`${pairs.length} expected result(s), including missing ones.${pairs.length > ROW_LIMIT ? ` Showing the first ${ROW_LIMIT}.` : ''}`),
      el('div', { class: 'table-scroll' }, renderTable(PAIR_COLUMNS, shown)));
    recordsHost.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  const overview = section('Overview',
    el('div', { class: 'sba-grid' },
      statCard('Learners expected', overall.learnersExpected),
      statCard('Learners assessed', overall.learnersAssessed),
      statCard('Missing results', overall.missing),
      statCard('Completion', pctRate(overall.completionRate), 'green'),
      statCard('Mean', pct(stats.mean), 'purple'),
      statCard('Median', pct(stats.median), 'purple'),
      statCard('Lowest', pct(stats.min), 'gold'),
      statCard('Highest', pct(stats.max), 'gold')),
    note(`Absent: ${overall.absent} · Exempt: ${overall.exempt} · Not assessed: ${overall.notAssessed}. ${DEFINITIONS}`));

  const sourceSection = section('Source breakdown',
    note('School-recorded evidence and official KNEC-imported results are separate sources. Combined overview figures below include both only when “All SBA sources” is selected; use the source filter for source-specific analysis.'),
    sourceBreakdown.length ? el('div', { class: 'table-scroll' }, renderTable([
      { label: 'Source', render: item => item.key === 'school_recorded' ? 'School-recorded evidence (not KNEC-issued)' : 'Official KNEC import (KNEC-released result)' },
      { label: 'Expected', render: item => item.expected },
      { label: 'Assessed', render: item => item.assessed },
      { label: 'Missing', render: item => item.missing },
      { label: 'Completion', render: item => pctRate(item.completionRate) },
      { label: 'Mean', render: item => pct(item.percentStats.mean) }
    ], sourceBreakdown)) : note('No SBA source records match these filters.'));

  const scaleKeys = new Set(data.assessments.map(scaleKeyOf));
  const scaleNote = scaleKeys.size > 1
    ? note('These assessments use different scales. Percentages from different maximum scores are only compared within the same scale, in Trends.', 'info')
    : null;

  const maxBand = Math.max(1, ...overall.distribution.map(band => band.count));
  const distribution = section('Percentage distribution',
    note('Assessed results grouped into 10-point bands.'),
    el('div', { class: 'table-scroll' }, renderTable([
      { label: 'Band', render: band => `${band.label}%` },
      { label: 'Results', render: band => band.count },
      { label: 'Share', render: band => el('div', { class: 'sba-bar-track' }, el('div', { class: 'sba-bar', style: `width:${(band.count / maxBand) * 100}%` })) }
    ], overall.distribution)));

  const levelRows = Object.entries(overall.levelCounts).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
  const levels = section('Performance levels',
    note('Levels are shown as the export gave them, or as the school\'s band table gave them.'),
    levelRows.length
      ? el('div', { class: 'table-scroll' }, renderTable([
        { label: 'Level', render: row => row.label },
        { label: 'Assessed results', render: row => row.count }
      ], levelRows))
      : note('No levels are recorded for these results yet.'));

  const subjects = section('By subject',
    summary.bySubject.length
      ? comparisonTable(summary.bySubject, 'Subject', item => showRecords(item.key, data.pairs.filter(pair => pair.subject === item.key)))
      : note('No subjects match these filters.'));

  const classes = section('By stream',
    summary.byClass.length
      ? comparisonTable(summary.byClass, 'Class', item => showRecords(item.key, data.pairs.filter(pair => pair.classLabel === item.key)))
      : note('No classes match these filters.'));

  const comp = summary.competencies;
  const competencies = section('Competencies',
    comp.competencies.length
      ? [
        el('div', { class: 'table-scroll' }, renderTable([
          { label: 'Competency', render: item => item.competency },
          { label: 'Observations', render: item => item.observations },
          { label: 'Assessed', render: item => item.assessed },
          { label: 'Mean', render: item => pct(item.mean) },
          { label: 'Ranked', render: item => item.rankable ? 'Yes' : `Needs ${MIN_SAMPLE_FOR_RANKING}+ results` }
        ], comp.competencies)),
        note(comp.strengths.length
          ? `Strongest: ${comp.strengths.map(item => item.competency).join(', ')}. Gaps: ${comp.gaps.map(item => item.competency).join(', ') || 'none ranked yet'}.`
          : `Strengths and gaps are shown once a competency has at least ${MIN_SAMPLE_FOR_RANKING} assessed results.`)
      ]
      : note('No competency observations are recorded in these results.'));

  const trendNodes = [];
  for (const series of summary.trends.comparable) {
    const canvas = el('canvas', { role: 'img', 'aria-label': `Mean percentage over time, ${series.scaleLabel}` });
    mounts.push(() => renderLineChart(canvas, series.points.map(point => ({
      label: point.title,
      value: point.mean === null ? null : Math.round(point.mean * 10) / 10
    })), { label: `Mean % (${series.scaleLabel})` }));
    trendNodes.push(el('h4', { text: series.scaleLabel }), el('div', { class: 'sba-chart' }, canvas),
      el('div', { class: 'table-scroll' }, renderTable([
        { label: 'Assessment', render: point => point.title },
        { label: 'Date', render: point => point.date || '—' },
        { label: 'Expected', render: point => point.expected },
        { label: 'Assessed', render: point => point.assessed },
        { label: 'Completion', render: point => pctRate(point.completionRate) },
        { label: 'Mean', render: point => pct(point.mean) }
      ], series.points)));
  }
  const notComparable = summary.trends.notComparable.map(series => series.points[0]?.title).filter(Boolean);
  const trends = section('Trends',
    trendNodes.length ? trendNodes : note('A trend needs two or more assessments on the same scale.'),
    notComparable.length ? note(`Not compared with other assessments yet (no other assessment on the same scale): ${notComparable.join(', ')}.`) : null);

  const follow = summary.followUp;
  const followUp = section('Learners to review',
    note('These are prompts to check with the class teacher: an incomplete result, or a result in the lowest configured band. They are not a ranking and not a judgement of ability.'),
    follow.length
      ? el('div', { class: 'table-scroll' }, renderTable([
        { label: 'Learner', render: item => item.learnerName },
        { label: 'KNEC No', render: item => item.knecNumber || 'Not recorded' },
        { label: 'Why to check', render: item => item.reasons.join('; ') }
      ], follow))
      : note('No learners need a follow-up check in these results.'));

  const learners = [...new Map(data.pairs.map(pair => [pair.studentId, pair])).values()]
    .sort((a, b) => a.learnerName.localeCompare(b.learnerName));
  const learnerHost = el('div');
  const learnerSelect = selectOf([['', 'Choose a learner'], ...learners.map(pair => [pair.studentId, `${pair.learnerName} · ${pair.knecNumber || 'no KNEC number'}`])]);
  learnerSelect.setAttribute('aria-label', 'Learner');
  const showLearner = (studentId) => {
    if (!studentId) { learnerHost.replaceChildren(); return; }
    const history = learnerHistory(data.rows, studentId);
    const learner = learners.find(pair => pair.studentId === studentId);
    const classTeacher = el('input', { placeholder: 'Class teacher name', 'aria-label': 'Class teacher name' });
    const principal = el('input', { placeholder: 'Principal name', 'aria-label': 'Principal name' });
    const slipButton = button('Download results slip (PDF)', async () => {
      try {
        const slip = await sba.buildLearnerSlipFor(ctx.user, {
          schoolId: ctx.schoolId,
          studentId,
          academicYear: filters.academicYear,
          term: filters.term,
          signOff: { classTeacher: classTeacher.value.trim(), principal: principal.value.trim() }
        });
        await generateLearnerSlipPdf(slip);
        showToast('Results slip downloaded', 'success');
      } catch (error) { fail(error); }
    });
    learnerHost.replaceChildren(
      el('h4', { text: `${learner.learnerName} · ${learner.knecNumber || 'no KNEC number'}` }),
      history.results.length
        ? el('div', { class: 'table-scroll' }, renderTable([
          { label: 'Assessment', render: row => row.assessmentTitle },
          { label: 'Source', render: row => row.sourceKind === 'school_recorded' ? 'School-recorded evidence (not KNEC-issued)' : 'Official KNEC import (KNEC-released result)' },
          { label: 'Date', render: row => row.assessmentDate || '—' },
          { label: 'Subject', render: row => row.subject },
          { label: 'Result', render: row => stateLabel(row.state) },
          { label: 'Score', render: row => row.state === 'assessed' ? `${row.rawScore} / ${row.maxScore ?? '—'}` : '—' },
          { label: 'Percent', render: row => pct(row.percentage) },
          { label: 'Level', render: row => levelCell(row) },
          { label: 'Teacher remarks', render: row => row.remarks || '—' }
        ], history.results))
        : note('No results recorded for this learner in these filters.'),
      history.progress.length
        ? el('ul', { class: 'sba-list' }, history.progress.map(item => el('li', {
          text: `${item.subject}: ${pct(item.from)} to ${pct(item.to)} (${item.change >= 0 ? '+' : ''}${Math.round(item.change * 10) / 10} points, ${item.comparedCount} results on the same scale)`
        })))
        : note('Progress appears once a learner has two or more results on the same scale in one subject.'),
      history.incomplete.length ? note(`${history.incomplete.length} incomplete result(s) for this learner.`) : null,
      el('div', { class: 'sba-form' }, field('Class teacher', classTeacher), field('Principal', principal)),
      el('div', { class: 'sba-actions' }, slipButton));
  };
  learnerSelect.onchange = () => showLearner(learnerSelect.value);
  const learnerSection = section('Learner view',
    learners.length
      ? [field('Learner', learnerSelect), learnerHost]
      : note('No learners match these filters.'));

  const slug = filterLine(filters).replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '') || 'all';
  const exports = section('Export',
    note('Exports are recorded in the audit log. They include only what your role may see.'),
    el('div', { class: 'sba-actions' },
      button('Download results (CSV)', async () => {
        try {
          const text = await sba.exportResultsCsv(ctx.user, { schoolId: ctx.schoolId, filters });
          await downloadText(`sba-results-${slug}.csv`, text);
          showToast('Results CSV downloaded', 'success');
        } catch (error) { fail(error); }
      }),
      button('Download stream summary (PDF)', async () => {
        try {
          const report = await sba.summaryForReport(ctx.user, { schoolId: ctx.schoolId, filters });
          const school = await sba.schoolProfileFor(ctx.user, ctx.schoolId);
          await generateAnalysisSummaryPdf({
            school: { name: school.name || 'School', address: school.address || '' },
            heading: 'SBA summary',
            filterLine: filterLine(filters),
            summary: report.summary,
            generatedAt: new Date().toISOString(),
            reportId: `SBA-SUMMARY-${Date.now().toString(36).toUpperCase()}`
          });
          showToast('Class summary downloaded', 'success');
        } catch (error) { fail(error); }
      })));

  host.replaceChildren(
    overview,
    sourceSection,
    scaleNote,
    distribution,
    levels,
    subjects,
    classes,
    competencies,
    trends,
    followUp,
    learnerSection,
    recordsHost,
    exports);
  mounts.forEach(mount => mount());
}

export async function renderAnalysisView(ctx) {
  const assessments = await sba.listAssessments(ctx.user, ctx.scope);
  const classes = [...new Set(assessments.map(item => item.classLabel))].sort();
  const subjects = [...new Set(assessments.map(item => item.subject))].sort();
  const controls = {
    academicYear: el('input', { placeholder: 'e.g. 2026', 'aria-label': 'Academic year' }),
    term: el('input', { placeholder: 'e.g. Term 2', 'aria-label': 'Term' }),
    classLabel: selectOf([['', 'All classes'], ...classes.map(name => [name, name])]),
    subject: selectOf([['', 'All subjects'], ...subjects.map(name => [name, name])]),
    sourceKind: selectOf([['', 'All SBA sources'], ['knec_import', 'Official KNEC imports only'], ['school_recorded', 'School-recorded only']]),
    assessmentId: selectOf([['', 'All assessments'], ...assessments.map(item => [item.id, `${item.title} · ${item.classLabel}`])]),
    status: selectOf(STATUS_OPTIONS)
  };
  const body = el('div', { class: 'sba-analysis-body', 'aria-live': 'polite' });
  const readFilters = () => Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value.trim()]));

  async function run() {
    const filters = readFilters();
    body.replaceChildren(note('Calculating…'));
    try {
      const data = await sba.loadAnalysis(ctx.user, { schoolId: ctx.schoolId, filters });
      if (!data.assessments.length) {
        body.replaceChildren(note('No assessments match these filters. Change the filters, or create assessments first.'));
        return;
      }
      renderBody(ctx, data, sba.analysisSummaryFor(data), filters, body);
    } catch (error) {
      body.replaceChildren(note(error.message || 'The analysis could not be calculated.', 'blocking'));
    }
  }

  const form = el('form', {
    class: 'sba-panel sba-form',
    onsubmit: (event) => { event.preventDefault(); run(); }
  },
    field('Academic year', controls.academicYear),
    field('Term', controls.term),
    field('Class', controls.classLabel),
    field('Subject', controls.subject),
    field('Result source', controls.sourceKind),
    field('Assessment', controls.assessmentId),
    field('Status', controls.status),
    el('div', { class: 'sba-actions' }, el('button', { type: 'submit', text: 'Apply filters' })));

  run();
  return el('div', { class: 'sba-view-inner' }, form, body);
}
