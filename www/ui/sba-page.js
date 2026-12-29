import * as sba from '../modules/sba.js';
import { listSchools } from '../modules/settings.js';
import { listStudents } from '../modules/students.js';
import { hasPermission } from '../core/rbac.js';
import { suggestMapping, mappingFromProfile, profileFromMapping, mappingProblems, FIELDS } from '../core/sba/mapping.js';
import { checkImportFile, parseImportText, validationReportCsv, fieldLabel } from '../core/sba/import-engine.js';
import { parseLevelsText, formatLevelsText, stateLabel } from '../core/sba/interpretation.js';
import { renderTable, statCard, openModal, showToast } from './components.js';
import { el, note, fail, button, field, selectOf, downloadText, askConfirmation, pct, dateText } from './sba-common.js';
import { renderAnalysisView } from './sba-analysis.js';
import { followUpsView } from './sba-followups.js';

const STATUS_LABEL = { draft: 'Draft', imported: 'KNEC import — pending review', recorded: 'School-recorded — pending review', reviewed: 'Reviewed — pending finalization', finalized: 'Finalized' };
const BATCH_STATUS = { committed: 'Saved', partially_rejected: 'Partly saved', rejected: 'Nothing saved', failed: 'Failed, nothing saved', cancelled: 'Cancelled' };
const METHOD_OPTIONS = [['numeric', 'Score out of a maximum'], ['mixed', 'Score and performance level'], ['levels', 'Performance level only']];
const ACTION_LABEL = { create: 'Will be saved', unchanged: 'Already saved, same value', conflict: 'Changed: choose below', protected: 'Protected (reviewed or finalized)', skip: 'Skipped: needs attention' };
const PREVIEW_PAGE = 50;
const ISSUE_LIMIT = 200;

function scoringText(item) {
  if (item.scoringMethod === 'levels') return 'Level only';
  if (item.scoringMethod === 'mixed') return `Score of ${item.maxScore} and level`;
  return `Score of ${item.maxScore}`;
}

function sourceText(provenance) {
  if (provenance === 'imported') return 'from the export';
  if (provenance === 'configured') return 'school band';
  if (provenance === 'school_recorded') return 'school-recorded evidence';
  return '';
}

export async function renderSbaPage(user) {
  const needsSchool = user.role === 'super_admin';
  const state = { schoolId: null, tab: null, token: 0 };
  const panel = el('div', { class: 'sba-view', role: 'tabpanel' });
  const tabBar = el('div', { class: 'sba-tabs', role: 'tablist' });
  const tabs = [
    { id: 'assessments', label: 'Assessments', allowed: hasPermission(user, 'sba', 'view'), view: assessmentsView },
    { id: 'import', label: 'Import KNEC results', allowed: hasPermission(user, 'sba', 'import'), view: importView },
    { id: 'record', label: 'Record school SBA', allowed: hasPermission(user, 'sba', 'edit'), view: schoolRecordView },
    { id: 'history', label: 'Import history', allowed: hasPermission(user, 'sba', 'view'), view: historyView },
    { id: 'analysis', label: 'Analysis', allowed: hasPermission(user, 'sba', 'view'), view: renderAnalysisView },
    { id: 'followups', label: 'Follow-ups', allowed: hasPermission(user, 'sba', 'view'), view: followUpsView }
  ].filter(tab => tab.allowed);

  async function show(id) {
    const token = ++state.token;
    state.tab = id;
    tabBar.querySelectorAll('[role="tab"]').forEach(tabButton => tabButton.setAttribute('aria-selected', String(tabButton.dataset.tab === id)));
    if (needsSchool && !state.schoolId) {
      panel.replaceChildren(note('Choose a school above to see its SBA results.'));
      return;
    }
    panel.replaceChildren(note('Loading…'));
    const mounts = [];
    const ctx = {
      user,
      schoolId: state.schoolId || undefined,
      scope: { schoolId: state.schoolId || undefined },
      reload: () => show(state.tab),
      goTab: show,
      showNode: node => panel.replaceChildren(node),
      onMount: fn => mounts.push(fn)
    };
    try {
      const node = await tabs.find(tab => tab.id === id).view(ctx);
      if (token !== state.token) return;
      panel.replaceChildren(node);
      mounts.forEach(fn => fn());
    } catch (error) {
      if (token === state.token) panel.replaceChildren(note(error.message || 'These results could not be loaded.', 'blocking'));
    }
  }

  for (const tab of tabs) {
    tabBar.append(el('button', {
      type: 'button',
      role: 'tab',
      class: 'sba-tab',
      'data-tab': tab.id,
      'aria-selected': 'false',
      text: tab.label,
      onclick: () => show(tab.id)
    }));
  }

  const page = el('div', { class: 'page sba-page' },
    el('h2', { text: 'SBA Results' }),
    el('p', { class: 'hint', text: 'School-based assessment: set up assessments, import the KNEC export, check it, then analyse. Results are kept on this device.' }));

  if (needsSchool) {
    const schools = await listSchools(user);
    const picker = selectOf([['', 'Choose a school'], ...schools.map(school => [school.adminKey, `${school.name} (${school.adminKey})`])]);
    picker.setAttribute('aria-label', 'School');
    picker.onchange = () => {
      state.schoolId = picker.value || null;
      show(state.tab || tabs[0]?.id);
    };
    page.append(el('div', { class: 'sba-panel' }, field('School', picker)));
  }

  page.append(tabBar, panel);
  if (!tabs.length) {
    panel.replaceChildren(note('Your role has no access to SBA Results.'));
    return page;
  }
  show(tabs[0].id);
  return page;
}

// ASSESSMENTS 

async function assessmentsView(ctx) {
  const { user } = ctx;
  const items = await sba.listAssessments(user, ctx.scope);
  const canCreate = hasPermission(user, 'sba', 'create');
  const formHost = el('div');
  const children = [];
  if (canCreate) {
    children.push(el('div', { class: 'sba-toolbar' }, button('New assessment', () => formHost.replaceChildren(assessmentForm(ctx, null)))));
  }
  children.push(formHost);
  if (!items.length) {
    children.push(note(canCreate
      ? 'No assessments yet. Create an official KNEC import assessment or a separate school-recorded assessment.'
      : 'No assessments have been set up for your classes yet.'));
  } else {
    children.push(el('div', { class: 'table-scroll' }, renderTable([
      { label: 'Assessment', render: item => item.title },
      { label: 'Code', render: item => item.code },
      { label: 'Class', render: item => item.classLabel },
      { label: 'Subject', render: item => item.subject },
      { label: 'Term', render: item => `${item.academicYear} · ${item.term}` },
      { label: 'Date', render: item => item.assessmentDate || '—' },
      { label: 'Scoring', render: item => scoringText(item) },
      { label: 'Status', render: item => STATUS_LABEL[item.status] || item.status },
      { label: 'Actions', render: item => assessmentActions(ctx, item, formHost) }
    ], items)));
  }
  return el('div', { class: 'sba-view-inner' }, children);
}

function assessmentActions(ctx, item, formHost) {
  const { user, scope } = ctx;
  const can = action => hasPermission(user, 'sba', action);
  const run = (work, success) => async () => {
    try {
      await work();
      showToast(success, 'success');
      ctx.reload();
    } catch (error) {
      fail(error);
    }
  };
  const actions = [button('Results', async () => {
    try {
      ctx.showNode(await resultsView(ctx, item));
    } catch (error) {
      fail(error);
    }
  }, { quiet: true })];

  if (can('edit') && item.status !== 'finalized') {
    actions.push(button('Edit', () => {
      formHost.replaceChildren(assessmentForm(ctx, item));
      formHost.scrollIntoView?.({ block: 'start' });
    }, { quiet: true }));
  }
  if (can('edit') && ['imported', 'recorded'].includes(item.status)) {
    actions.push(button('Mark reviewed', run(() => sba.markAssessmentReviewed(user, item.id, scope), 'Marked as reviewed')));
  }
  if (can('finalize') && item.status === 'reviewed') {
    actions.push(button('Finalize local review', async () => {
      const answer = await askConfirmation({
        message: 'This locks the school’s local SBA record for audit and makes finalized results available in the learner portal. It does not generate, change, or release official KNEC results; KNEC values remain as imported.',
        password: true,
        actionLabel: 'Finalize'
      });
      if (answer === null) return;
      await run(() => sba.finalizeAssessment(user, item.id, answer.password, scope), 'Assessment finalized')();
    }));
  }
  if (can('finalize') && item.status === 'finalized') {
    actions.push(button('Reopen', async () => {
      const answer = await askConfirmation({
        message: 'Reopening unlocks this school’s local SBA record for an audited correction. It does not change the official KNEC source record. Give a reason and confirm your password.',
        password: true,
        reason: true,
        actionLabel: 'Reopen'
      });
      if (answer === null) return;
      await run(() => sba.reopenAssessment(user, item.id, answer.reason, answer.password, scope), 'Assessment reopened')();
    }));
  }
  if (can('delete') && item.status === 'draft') {
    actions.push(button('Delete', async () => {
      const answer = await askConfirmation({ message: `Delete the draft "${item.title}"? This cannot be undone.`, actionLabel: 'Delete' });
      if (answer === null) return;
      await run(() => sba.deleteAssessment(user, item.id, scope), 'Draft deleted')();
    }));
  }
  return el('div', { class: 'sba-actions' }, actions);
}

function assessmentForm(ctx, existing) {
  const current = existing || {};
  const text = key => (current[key] === undefined || current[key] === null ? '' : String(current[key]));
  const controls = {
    title: el('input', { value: text('title'), required: true, maxlength: '120' }),
    code: el('input', { value: text('code'), required: true, maxlength: '40' }),
    type: selectOf(sba.ASSESSMENT_TYPES, current.type || 'Test'),
    sourceKind: selectOf([['knec_import', 'Official KNEC import'], ['school_recorded', 'School-recorded assessment']], current.sourceKind || (current.source === 'School record' || current.source === 'Manual entry' ? 'school_recorded' : 'knec_import')),
    academicYear: el('input', { value: text('academicYear'), placeholder: '2026 or 2025/2026', required: true }),
    term: el('input', { value: text('term'), placeholder: 'Term 2', required: true }),
    assessmentDate: el('input', { type: 'date', value: text('assessmentDate') }),
    classLabel: el('input', { value: text('classLabel'), placeholder: '8 East', required: true }),
    subject: el('input', { value: text('subject'), placeholder: 'Mathematics', required: true }),
    scoringMethod: selectOf(METHOD_OPTIONS, current.scoringMethod || 'numeric'),
    maxScore: el('input', { type: 'number', min: '1', step: 'any', value: text('maxScore') }),
    levels: el('textarea', { rows: '4', text: formatLevelsText(current.performanceLevels || []) })
  };
  const save = el('button', { type: 'submit', text: existing ? 'Save changes' : 'Create assessment' });
  const form = el('form', { class: 'sba-panel sba-form' },
    el('h3', { text: existing ? 'Edit assessment' : 'New assessment' }),
    field('Assessment title', controls.title),
    field('Unique code', controls.code, 'Matches the export. Unique within this school.'),
    field('Type', controls.type),
    field('Source provenance', controls.sourceKind, 'Official KNEC imports and school-recorded evidence remain separate.'),
    field('Academic year', controls.academicYear),
    field('Term', controls.term),
    field('Assessment date', controls.assessmentDate, 'Optional.'),
    field('Class', controls.classLabel),
    field('Subject or learning area', controls.subject),
    field('Scoring', controls.scoringMethod),
    field('Maximum score', controls.maxScore, 'Not needed for performance-level-only assessments.'),
    field('Performance levels (optional)', controls.levels, 'Used only for school-recorded assessments. Never applied to official KNEC imports; imported KNEC levels are preserved as supplied.'),
    el('div', { class: 'sba-actions' }, save, button('Cancel', () => form.remove(), { quiet: true })));

  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    const payload = {
      title: controls.title.value,
      code: controls.code.value,
      type: controls.type.value,
      sourceKind: controls.sourceKind.value,
      source: controls.sourceKind.value === 'school_recorded' ? 'School record' : 'KNEC portal export',
      academicYear: controls.academicYear.value,
      term: controls.term.value,
      assessmentDate: controls.assessmentDate.value,
      classLabel: controls.classLabel.value,
      subject: controls.subject.value,
      scoringMethod: controls.scoringMethod.value,
      maxScore: controls.maxScore.value,
      performanceLevels: parseLevelsText(controls.levels.value)
    };
    try {
      if (existing) await sba.updateAssessment(ctx.user, existing.id, payload, ctx.scope);
      else await sba.createAssessment(ctx.user, payload, ctx.scope);
      showToast('Assessment saved', 'success');
      ctx.reload();
    } catch (error) {
      fail(error);
      save.disabled = false;
    }
  };
  return form;
}


async function schoolRecordView(ctx) {
  const items = (await sba.listAssessments(ctx.user, ctx.scope)).filter(item => item.sourceKind === 'school_recorded');
  const host = el('div', { class: 'sba-view-inner' });
  if (!items.length) { host.append(note('No school-recorded assessments are configured. Create an assessment and select “School-recorded assessment” as its source provenance.')); return host; }
  const selector = selectOf([['', 'Choose a school-recorded assessment'], ...items.map(item => [item.id, `${item.title} · ${item.classLabel} · ${item.subject}`])]);
  const rosterHost = el('div');
  const load = button('Load class register', async () => {
    load.disabled = true;
    try {
      const assessment = items.find(item => item.id === selector.value);
      if (!assessment) throw new Error('Choose an assessment first.');
      const roster = await sba.listSchoolAssessmentRoster(ctx.user, assessment.id, ctx.scope);
      if (!roster.length) { rosterHost.replaceChildren(note('No learners were found in this grade/stream register.')); return; }
      const controls = roster.map(student => ({
        student,
        include: el('input', { type: 'checkbox', checked: true, 'aria-label': `Include ${student.firstName} ${student.lastName}` }),
        score: el('input', { type: 'number', min: '0', max: String(assessment.maxScore || ''), step: 'any', placeholder: 'Score' }),
        level: el('input', { type: 'text', maxlength: '80', placeholder: 'Level / evidence' }),
        remarks: el('input', { type: 'text', maxlength: '500', placeholder: 'Optional remarks' })
      }));
      const table = el('div', { class: 'table-scroll' }, el('table', { class: 'data-table' },
        el('thead', {}, el('tr', {}, ...['Include','Admission no.','Learner','Score / level','Remarks'].map(label => el('th', { text: label })))),
        el('tbody', {}, ...controls.map(row => el('tr', {},
          el('td', {}, row.include), el('td', { text: row.student.admNo || '—' }),
          el('td', { text: `${row.student.firstName} ${row.student.lastName}` }),
          el('td', {}, assessment.scoringMethod === 'levels' ? row.level : row.score), el('td', {}, row.remarks)
        )))
      ));
      const save = button('Save school-recorded results', async () => {
        save.disabled = true;
        try {
          const entries = controls.filter(row => row.include.checked).map(row => ({ studentId: row.student.id, score: row.score.value, level: row.level.value, remarks: row.remarks.value }));
          const result = await sba.recordSchoolAssessmentResults(ctx.user, assessment.id, entries, ctx.scope);
          showToast(`Saved ${result.saved} learner result(s). These are school-recorded SBA records, not official KNEC results.`, 'success');
          ctx.reload();
        } catch (error) { fail(error); save.disabled = false; }
      });
      rosterHost.replaceChildren(
        note(assessment.scoringMethod === 'levels'
          ? `Register: ${assessment.classLabel}. Enter the school's observed level/evidence exactly as recorded. Blank entries remain missing; no grade bands are inferred.`
          : `Register: ${assessment.classLabel}. Enter scores out of ${assessment.maxScore}; blank scores are stored as missing, not zero. No achievement grade is generated.`),
        table, el('div', { class: 'sba-actions' }, save)
      );
    } catch (error) { fail(error); } finally { load.disabled = false; }
  });
  host.append(el('h3', { text: 'Record school-based assessment evidence' }),
    note('Learners are loaded from the selected grade/stream register. These records are labelled school_recorded and are never treated as official KNEC imports.'),
    field('School-recorded assessment', selector), el('div', { class: 'sba-actions' }, load), rosterHost);
  return host;
}

async function resultsView(ctx, item) {
  const rows = await sba.listResultsForAssessment(ctx.user, item.id, ctx.scope);
  const canCorrect = hasPermission(ctx.user, 'sba', 'edit') && item.status !== 'finalized';
  const refresh = async () => {
    try {
      ctx.showNode(await resultsView(ctx, item));
    } catch (error) {
      fail(error);
    }
  };
  const columns = [
    { label: 'KNEC No (if recorded)', render: row => row.knecNumber || 'Not recorded' },
    { label: 'Learner', render: row => row.learnerName },
    { label: 'Competency', render: row => row.competency || 'Overall' },
    { label: 'Source', render: row => row.sourceKind === 'school_recorded' ? 'School-recorded evidence (not KNEC-issued)' : row.sourceKind === 'knec_import' ? 'Official KNEC import (KNEC-released result)' : 'Unverified legacy source' },
    { label: 'Review status', render: row => STATUS_LABEL[row.reviewState] || row.reviewState || 'Unknown' },
    { label: 'Result', render: row => stateLabel(row.state) },
    { label: 'Score', render: row => row.state === 'assessed' ? `${row.rawScore ?? '—'} / ${row.maxScore ?? '—'}` : '—' },
    { label: 'Percent', render: row => pct(row.percentage) },
    {
      label: 'Level',
      render: row => {
        if (!row.levelLabel) return '—';
        const source = sourceText(row.levelProvenance);
        return source ? `${row.levelLabel} (${source})` : row.levelLabel;
      }
    },
    { label: 'Source row', render: row => row.sourceRow ?? '—' },
    { label: 'Remarks', render: row => row.remarks || '—' }
  ];
  columns.push({
    label: 'Revision history',
    render: row => button('View history', () => openResultHistory(ctx, row), { quiet: true })
  });
  if (canCorrect) {
    columns.push({ label: '', render: row => button('Correct', () => openCorrection(ctx, item, row, refresh), { quiet: true }) });
  }
  return el('div', { class: 'sba-view-inner' },
    button('Back to assessments', () => ctx.goTab('assessments'), { quiet: true }),
    el('h3', { text: `${item.title} · results` }),
    note(`${rows.length} result row(s). Missing, absent and exempt results are shown as they are, never as zero. School-recorded evidence is not an official KNEC-issued result.`),
    rows.length
      ? el('div', { class: 'table-scroll' }, renderTable(columns, rows))
      : note('No results have been recorded for this assessment yet.'));
}

async function openResultHistory(ctx, row) {
  try {
    const revisions = await sba.listResultRevisions(ctx.user, row.resultId, ctx.scope);
    const original = row.originalKnec || null;
    const value = (snapshot, key) => {
      if (!snapshot) return '—';
      if (key === 'state') return stateLabel(snapshot.state);
      if (key === 'score') return snapshot.state === 'assessed'
        ? `${snapshot.rawScore ?? '—'} / ${snapshot.maxScore ?? '—'}`
        : stateLabel(snapshot.state);
      if (key === 'level') return snapshot.levelLabel || snapshot.rawLevelText || '—';
      return snapshot[key] ?? '—';
    };
    const originalDetails = original
      ? [
          `Result: ${stateLabel(original.state)}`,
          `Original KNEC status text: ${original.rawStatusText || '—'}`,
          `Raw score: ${(original.rawScoreText || original.rawScore) ?? '—'}`,
          `Maximum score: ${original.maxScore ?? '—'}`,
          `Derived percentage at import: ${original.percentage == null ? '—' : `${original.percentage}%`}`,
          `Level: ${original.levelCode || original.levelLabel || original.rawLevelText || '—'}`,
          `Level source: ${original.levelProvenance || '—'}`,
          `Source row: ${original.sourceRow ?? '—'}`,
          `Import batch: ${original.batchId || '—'}`,
          `Imported: ${dateText(original.importedAt)}`
        ]
      : ['No explicit original KNEC snapshot is stored on this legacy result.'];
    const timeline = revisions.length
      ? el('div', { class: 'table-scroll' }, renderTable([
          { label: 'When', render: revision => dateText(revision.timestamp) },
          { label: 'Action', render: revision => revision.action === 'corrected' ? 'School correction' : revision.action === 'replaced' ? 'KNEC re-import replacement' : revision.action || 'Revision' },
          { label: 'Previous result', render: revision => value(revision.previous, 'score') },
          { label: 'New result', render: revision => value(revision.next, 'score') },
          { label: 'Previous level', render: revision => value(revision.previous, 'level') },
          { label: 'New level', render: revision => value(revision.next, 'level') },
          { label: 'Reason', render: revision => revision.reason || '—' }
        ], revisions))
      : note('No revisions have been recorded for this result.');
    const body = el('div', { class: 'sba-view-inner' },
      el('p', { text: `${row.learnerName} · ${row.knecNumber || 'No KNEC number'} · ${row.competency || 'Overall result'}` }),
      el('h4', { text: 'Original KNEC source values' }),
      note('These are the values retained from the first official import. A school correction does not amend the KNEC source record.'),
      el('ul', { class: 'sba-list' }, originalDetails.map(line => el('li', { text: line }))),
      el('h4', { text: `Revision timeline (${revisions.length})` }),
      timeline);
    openModal({ title: 'SBA result revision history', bodyEl: body });
  } catch (error) {
    fail(error);
  }
}

function openCorrection(ctx, item, row, refresh) {
  let overlay;
  const stateSelect = selectOf(['assessed', 'absent', 'exempt', 'not_assessed', 'missing'].map(value => [value, stateLabel(value)]), row.state);
  const scoreInput = el('input', { type: 'number', step: 'any', min: '0', value: row.rawScore ?? '', 'aria-label': 'Raw score' });
  const levelInput = el('input', { value: row.levelLabel || '', 'aria-label': 'Performance level' });
  const remarksInput = el('textarea', { rows: '2', 'aria-label': 'Remarks', text: row.remarks || '' });
  const reasonInput = el('textarea', { rows: '2', required: true, 'aria-label': 'Reason for the correction', placeholder: 'Why is this changing? At least 5 characters.' });
  const save = el('button', { type: 'submit', text: 'Save correction' });
  const form = el('form', { class: 'sba-confirm' },
    el('p', { text: `${row.learnerName} · ${row.knecNumber || 'no KNEC number'}${row.competency ? ` · ${row.competency}` : ''}` }),
    field('Result', stateSelect),
    item.scoringMethod === 'levels' ? null : field(`Raw score (out of ${item.maxScore ?? '—'})`, scoreInput),
    field('Performance level', levelInput),
    field('Remarks', remarksInput),
    field('Reason for the correction', reasonInput),
    el('div', { class: 'sba-actions' }, save, button('Cancel', () => overlay.remove(), { quiet: true })));

  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await sba.correctResult(ctx.user, row.resultId, {
        state: stateSelect.value,
        rawScore: scoreInput.value,
        levelLabel: levelInput.value,
        remarks: remarksInput.value
      }, reasonInput.value, ctx.scope);
      overlay.remove();
      showToast('Correction saved', 'success');
      await refresh();
    } catch (error) {
      fail(error);
      save.disabled = false;
    }
  };
  overlay = openModal({ title: 'Correct a result', bodyEl: form });
}

// IMPORT WIZARD 
async function importView(ctx) {
  const { user } = ctx;
  const open = (await sba.listAssessments(user, ctx.scope))
    .filter(item => item.sourceKind === 'knec_import' && item.status !== 'finalized');
  if (!open.length) {
    return note('No eligible official KNEC-import assessment is open. School-recorded assessments must be entered separately in “Record school SBA”.');
  }
  const students = (await listStudents(user, { schoolId: ctx.schoolId, pageSize: Number.MAX_SAFE_INTEGER })).results;
  const byId = new Map(students.map(student => [student.id, student]));
  const wizard = { file: null, text: '', headers: [], mapping: null, manualMatches: {}, decision: null, skipInvalid: false, preview: null };

  const assessmentSelect = selectOf(open.map(item => [item.id, `${item.title} · ${item.classLabel} · ${item.term}`]));
  const fileInput = el('input', { type: 'file', accept: '.csv,text/csv', 'aria-label': 'KNEC export file' });
  const mappingBox = el('div', {}, note('Choose a file to see its columns.'));
  const previewBox = el('div');

  const buildInput = () => ({
    assessmentId: assessmentSelect.value,
    file: wizard.file,
    text: wizard.text,
    mapping: wizard.mapping,
    manualMatches: wizard.manualMatches,
    decision: wizard.decision,
    skipInvalid: wizard.skipInvalid,
    sourceFormat: 'KNEC export (CSV)'
  });
  const resetPreview = () => {
    wizard.preview = null;
    previewBox.replaceChildren();
  };
  assessmentSelect.onchange = resetPreview;

  async function renderMapping(message) {
    const profiles = await sba.listMappingProfiles(user, ctx.scope);
    const selects = FIELDS.map(item => {
      const current = wizard.mapping[item.key];
      const select = selectOf(
        [['', 'Not in this file'], ...wizard.headers.map((header, index) => [String(index), header])],
        current === null || current === undefined ? '' : String(current)
      );
      select.onchange = () => {
        wizard.mapping[item.key] = select.value === '' ? null : Number(select.value);
        resetPreview();
      };
      return field(`${item.label}${item.required ? ' (required)' : ''}`, select);
    });
    const profileSelect = selectOf([['', 'Choose a saved mapping'], ...profiles.map(profile => [profile.id, profile.name])]);
    profileSelect.onchange = () => {
      const profile = profiles.find(entry => entry.id === profileSelect.value);
      if (!profile) return;
      const restored = mappingFromProfile(profile, wizard.headers);
      wizard.mapping = restored.mapping;
      resetPreview();
      renderMapping(restored.missingHeaders.length
        ? `These saved columns are not in this file: ${restored.missingHeaders.join(', ')}. Choose them below.`
        : 'Saved mapping applied. Check it, then check the file.');
    };
    const profileName = el('input', { placeholder: 'e.g. KNEC Term 2 export', maxlength: '60', 'aria-label': 'Name for this mapping' });
    const saveProfile = button('Save mapping', async () => {
      try {
        await sba.saveMappingProfile(user, {
          schoolId: ctx.schoolId,
          name: profileName.value,
          headers: profileFromMapping(wizard.mapping, wizard.headers).headers
        });
        showToast('Mapping saved', 'success');
        renderMapping('Mapping saved for this school.');
      } catch (error) {
        fail(error);
      }
    }, { quiet: true });

    mappingBox.replaceChildren(
      el('h3', { text: 'Step 2: match the columns' }),
      message ? note(message) : null,
      el('p', { class: 'hint', text: `${wizard.headers.length} column(s) found. Suggested matches are filled in. Check each one.` }),
      el('div', { class: 'sba-panel sba-form' }, field('Saved mapping', profileSelect), field('Save this mapping as', profileName), saveProfile),
      el('div', { class: 'sba-form' }, selects),
      el('div', { class: 'sba-actions' }, button('Check the file', runPreview)));
  }

  async function runPreview() {
    if (!wizard.file) return;
    const problems = mappingProblems(wizard.mapping);
    if (problems.length) {
      previewBox.replaceChildren(...problems.map(problem => note(problem, 'blocking')));
      return;
    }
    previewBox.replaceChildren(note('Checking every row against this school\'s learners…'));
    try {
      wizard.preview = await sba.previewImport(user, buildInput(), ctx.scope);
      renderPreview();
    } catch (error) {
      previewBox.replaceChildren(note(error.message, 'blocking'));
    }
  }

  function renderPreview() {
    const preview = wizard.preview;
    const summary = preview.summary;
    const plan = preview.plan;
    const metrics = [
      ['Rows in file', summary.totalRows], ['Ready to save', summary.validRows], ['Need attention', summary.invalidRows],
      ['Matched learners', summary.matchedRows], ['Not in the register', summary.unmatchedRows], ['Ambiguous numbers', summary.ambiguousRows],
      ['Duplicate rows', summary.duplicateRows], ['Missing scores or levels', summary.missingResults], ['Invalid numbers', summary.invalidNumbers],
      ['Out of range', summary.outOfRange], ['Missing KNEC numbers', summary.missingIdentifiers], ['Assessment details differ', summary.metadataMismatches],
      ['Unrecognised status', summary.unsupportedStatus], ['Unknown levels', summary.unsupportedLevels], ['Outside the class', summary.outsideClass],
      ['Level differs from band (warning)', summary.levelMismatches], ['Name differs (warning)', summary.nameMismatches], ['Blank lines skipped', summary.blankRows]
    ];

    // Problems
    let issueFilter = 'all';
    const issueSelect = selectOf([['all', 'All problems and warnings'], ['blocking', 'Blocking problems only'], ['warning', 'Warnings only']]);
    const issueHost = el('div', { class: 'table-scroll' });
    const drawIssues = () => {
      const list = preview.issues.filter(item => issueFilter === 'all' || item.severity === issueFilter);
      issueHost.replaceChildren(list.length
        ? renderTable([
          { label: 'Source row', render: item => item.rowNumber },
          { label: 'Severity', render: item => item.severity === 'blocking' ? 'Blocks this row' : 'Warning' },
          { label: 'Column', render: item => item.field ? fieldLabel(item.field) : '—' },
          { label: 'What to fix', render: item => item.message }
        ], list.slice(0, ISSUE_LIMIT))
        : note('No problems match this filter.'));
      if (list.length > ISSUE_LIMIT) issueHost.append(note(`Showing ${ISSUE_LIMIT} of ${list.length}. Download the problems list for all of them.`));
    };
    issueSelect.onchange = () => { issueFilter = issueSelect.value; drawIssues(); };
    const report = button('Download the problems list', () => downloadText(
      `sba-validation-${(wizard.file?.name || 'import').replace(/\.csv$/i, '')}.csv`,
      validationReportCsv(preview.issues)
    ), { quiet: true });

    // Rows
    let rowFilter = 'all';
    let pageIndex = 0;
    const rowFilterSelect = selectOf([['all', 'All rows'], ['valid', 'Ready to save'], ['invalid', 'Need attention']]);
    const rowHost = el('div', { class: 'table-scroll' });
    const pager = el('div', { class: 'sba-actions' });
    const drawRows = () => {
      const list = preview.rows.filter(row => rowFilter === 'all' || (rowFilter === 'valid' ? row.valid : !row.valid));
      const pages = Math.max(1, Math.ceil(list.length / PREVIEW_PAGE));
      pageIndex = Math.min(pageIndex, pages - 1);
      const slice = list.slice(pageIndex * PREVIEW_PAGE, (pageIndex + 1) * PREVIEW_PAGE);
      rowHost.replaceChildren(renderTable([
        { label: 'Source row', render: row => row.rowNumber },
        { label: 'KNEC No', render: row => row.identifier || '—' },
        {
          label: 'Learner',
          render: row => {
            const learner = row.studentId ? byId.get(row.studentId) : null;
            return learner ? `${learner.firstName} ${learner.lastName}` : 'Not matched';
          }
        },
        { label: 'Result', render: row => stateLabel(row.state) },
        { label: 'Score', render: row => row.rawScore ?? '—' },
        { label: 'Percent', render: row => pct(row.percentage) },
        { label: 'Level', render: row => row.level ? row.level.label : '—' },
        {
          label: 'Action',
          render: row => row.valid
            ? ACTION_LABEL[row.action] || row.action
            : `Skipped: ${row.issues.filter(item => item.severity === 'blocking').map(item => item.message).join(' ')}`
        }
      ], slice));
      pager.replaceChildren(
        button('Previous', () => { pageIndex -= 1; drawRows(); }, { quiet: true, disabled: pageIndex === 0 }),
        el('span', { text: `Page ${pageIndex + 1} of ${pages} · ${list.length} row(s)` }),
        button('Next', () => { pageIndex += 1; drawRows(); }, { quiet: true, disabled: pageIndex >= pages - 1 }));
    };
    rowFilterSelect.onchange = () => { rowFilter = rowFilterSelect.value; pageIndex = 0; drawRows(); };
    const confirmKeys = new Set();
    const confirmFields = [];
    for (const row of preview.rows.filter(item => item.matchStatus === 'ambiguous' || (item.matchStatus === 'manual' && item.candidateIds.length > 1))) {
      if (confirmKeys.has(row.key)) continue;
      confirmKeys.add(row.key);
      const options = [['', 'Choose the correct learner'], ...row.candidateIds.map(id => {
        const learner = byId.get(id);
        return [id, learner ? `${learner.knecNumber || 'no KNEC number'} · ${learner.firstName} ${learner.lastName} · ${learner.class}` : id];
      })];
      const select = selectOf(options, wizard.manualMatches[row.key] || '');
      select.onchange = () => {
        if (select.value) wizard.manualMatches[row.key] = select.value;
        else delete wizard.manualMatches[row.key];
        runPreview();
      };
      confirmFields.push(field(`KNEC assessment number ${row.identifier} (source row ${row.rowNumber})`, select,
        'More than one learner has this number. Choose the right one. Nothing is merged automatically.'));
    }

    // Decisions
    const radio = (value, text) => {
      const input = el('input', { type: 'radio', name: 'sba-conflict-decision', value, checked: wizard.decision === value });
      input.onchange = () => { wizard.decision = value; };
      return el('label', { class: 'sba-radio' }, input, el('span', { text }));
    };
    const decisionBox = plan.conflicts
      ? el('fieldset', { class: 'sba-decision' },
        el('legend', { text: `${plan.conflicts} result(s) changed since the last import. Choose what to do with them:` }),
        radio('retain', 'Keep the saved results (recommended)'),
        radio('replace', 'Replace them with the values in this file. The earlier values stay in the history.'))
      : null;
    const skipInput = el('input', { type: 'checkbox', checked: wizard.skipInvalid });
    skipInput.onchange = () => { wizard.skipInvalid = skipInput.checked; };
    const skipBox = summary.invalidRows
      ? el('label', { class: 'sba-radio' }, skipInput, el('span', { text: `Skip the ${summary.invalidRows} row(s) that need attention. They are not saved.` }))
      : null;

    const commit = button('Import these results', async () => {
      if (plan.conflicts && !wizard.decision) {
        fail(new Error('Choose whether to keep or replace the changed results first.'));
        return;
      }
      if (summary.invalidRows && !wizard.skipInvalid) {
        fail(new Error(`Fix the ${summary.invalidRows} row(s) that need attention, or tick the box to skip them.`));
        return;
      }
      commit.disabled = true;
      try {
        showImportResult(await sba.commitImport(user, buildInput(), ctx.scope));
      } catch (error) {
        fail(error);
        commit.disabled = false;
      }
    }, { disabled: summary.validRows === 0 });

    const cancel = button('Cancel this import', async () => {
      try {
        await sba.recordCancelledImport(user, { schoolId: ctx.schoolId, assessmentId: assessmentSelect.value, file: wizard.file, summary });
        showToast('Import cancelled. Nothing was saved.', 'info');
        ctx.reload();
      } catch (error) {
        fail(error);
      }
    }, { quiet: true });

    previewBox.replaceChildren(
      el('h3', { text: 'Step 3: check the preview' }),
      el('div', { class: 'sba-grid' }, metrics.map(([label, value]) => statCard(label, value))),
      note(`Plan: ${plan.willCreate} to save · ${plan.unchanged} already saved · ${plan.conflicts} changed · ${plan.protected} protected · ${plan.skipped} need attention.`),
      summary.unmatchedRows
        ? note(`${summary.unmatchedRows} row(s) have a KNEC assessment number this school does not have. Nothing is created from them. Add the KNEC number on the learner's record in Students, or correct the number in the file.`, 'blocking')
        : null,
      confirmFields.length ? el('div', { class: 'sba-panel sba-form' }, el('h4', { text: 'Confirm learners for repeated numbers' }), confirmFields) : null,
      el('h4', { text: 'Problems' }),
      el('div', { class: 'sba-toolbar' }, issueSelect, report),
      issueHost,
      el('h4', { text: 'Rows' }),
      el('div', { class: 'sba-toolbar' }, rowFilterSelect),
      rowHost,
      pager,
      decisionBox,
      skipBox,
      el('div', { class: 'sba-actions' }, commit, cancel));
    drawIssues();
    drawRows();
  }

  function showImportResult(result) {
    const counts = result.counts;
    const headline = {
      committed: 'All rows were saved.',
      partially_rejected: 'Some rows were saved. The others were left out and are listed in the import history.',
      rejected: 'No rows were saved.'
    }[result.status] || 'The import finished.';
    wizard.file = null;
    wizard.preview = null;
    fileInput.value = '';
    mappingBox.replaceChildren();
    previewBox.replaceChildren(
      note(`${headline} Created ${counts.created}, replaced ${counts.replaced}, already saved ${counts.unchanged}, kept ${counts.retained}, protected ${counts.protected}, skipped ${counts.skipped}.`),
      button('View import history', () => ctx.goTab('history')));
  }

  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    resetPreview();
    if (!file) {
      wizard.file = null;
      mappingBox.replaceChildren(note('Choose a file to see its columns.'));
      return;
    }
    const errors = checkImportFile(file);
    if (errors.length) {
      wizard.file = null;
      mappingBox.replaceChildren(note(errors.join(' '), 'blocking'));
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseImportText(text);
      Object.assign(wizard, {
        file,
        text,
        headers: parsed.headers,
        mapping: suggestMapping(parsed.headers).mapping,
        manualMatches: {},
        decision: null,
        skipInvalid: false
      });
      await renderMapping(`Read ${parsed.rows.length} learner row(s) from ${file.name}.`);
    } catch (error) {
      wizard.file = null;
      mappingBox.replaceChildren(note(error.message, 'blocking'));
    }
  };

  return el('div', { class: 'sba-view-inner' },
    el('div', { class: 'sba-panel sba-form' },
      el('h3', { text: 'Step 1: choose the file' }),
      field('Assessment', assessmentSelect),
      field('KNEC export file (CSV)', fileInput, 'Export the results as CSV from the KNEC portal. Excel and PDF files are not accepted yet.')),
    mappingBox,
    previewBox);
}

// IMPORT HISTORY 
async function historyView(ctx) {
  const batches = await sba.listBatches(ctx.user, ctx.scope);
  if (!batches.length) return note('No imports yet. Each import appears here with its outcome.');
  return el('div', { class: 'table-scroll' }, renderTable([
    { label: 'When', render: batch => dateText(batch.startedAt) },
    { label: 'File', render: batch => batch.sourceFilename || '—' },
    { label: 'Outcome', render: batch => BATCH_STATUS[batch.status] || batch.status },
    { label: 'Rows', render: batch => batch.totalRows ?? '—' },
    { label: 'Created', render: batch => batch.counts?.created ?? '—' },
    { label: 'Kept, protected or skipped', render: batch => batch.counts ? (batch.counts.retained + batch.counts.protected + batch.counts.skipped) : '—' },
    { label: 'Problems', render: batch => batch.issueCount ?? 0 },
    { label: '', render: batch => button('Details', () => openBatch(ctx, batch.id), { quiet: true }) }
  ], batches));
}

async function openBatch(ctx, id) {
  try {
    const batch = await sba.getBatch(ctx.user, id, ctx.scope);
    const counts = batch.counts || {};
    const issues = batch.issues || [];
    const body = el('div', {},
      note(BATCH_STATUS[batch.status] || batch.status),
      batch.failureReason ? note(batch.failureReason, 'blocking') : null,
      el('ul', { class: 'sba-list' }, [
        `Source file: ${batch.sourceFilename || '—'}`,
        `Started: ${dateText(batch.startedAt)}`,
        `Rows in file: ${batch.totalRows ?? 0}`,
        `Created ${counts.created ?? 0} · replaced ${counts.replaced ?? 0} · already saved ${counts.unchanged ?? 0} · kept ${counts.retained ?? 0} · protected ${counts.protected ?? 0} · skipped ${counts.skipped ?? 0}`
      ].map(line => el('li', { text: line }))),
      issues.length
        ? el('div', { class: 'table-scroll' }, renderTable([
          { label: 'Source row', render: item => item.rowNumber },
          { label: 'Severity', render: item => item.severity === 'blocking' ? 'Blocks this row' : 'Warning' },
          { label: 'What to fix', render: item => item.message }
        ], issues.slice(0, ISSUE_LIMIT)))
        : note('No problems were recorded for this import.'),
      button('Download the problems list', () => downloadText('sba-import-problems.csv', validationReportCsv(issues)), { quiet: true }));
    openModal({ title: 'Import details', bodyEl: body });
  } catch (error) {
    fail(error);
  }
}
