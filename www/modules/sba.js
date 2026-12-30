import { dbGet, dbPut, dbDelete, dbGetAllForSchool, dbQueryByIndex, dbTransaction, generateId } from '../core/db.js';
import { requirePermission } from '../core/rbac.js';
import { writeAuditLog } from '../core/audit.js';
import { assertSameSchool } from '../core/tenant.js';
import { originalKnecForResult, originalKnecSnapshotOf } from '../core/sba/provenance.js';
import { canDownloadReportForStudent, teacherCoversReportStudent } from '../core/class-teacher.js';
import { classLabel } from '../core/curriculum.js';
import { verifyPassword } from '../core/auth.js';
import { listStudents } from './students.js';
import { getSchoolConfig } from './settings.js';
import { parseImportText, checkImportFile, analyseImport, classifyAgainstExisting, planWrites, buildRevision, DEFAULT_LIMITS } from '../core/sba/import-engine.js';
import { SCORING_METHODS, interpretResult, validateLevels } from '../core/sba/interpretation.js';
import { mappingProblems, profileFromMapping } from '../core/sba/mapping.js';
import { joinResults, filterAssessments, filterStudents, buildPairs, summarizePairs, subjectComparison, classComparison, competencySummary, trendAnalysis, followUpList, groupPairs } from '../core/sba/analytics.js';
import { buildLearnerSlip, resultsCsv } from '../core/sba/slip.js';
import { requireActiveSubscription } from '../core/licence.js';
import { assertClientFeature } from '../core/plan-features.js';

export const ASSESSMENT_TYPES = ['Test', 'Exam', 'Assignment', 'Written', 'Practical', 'Project', 'Observation', 'Other'];
export const ASSESSMENT_SOURCES = ['KNEC portal export', 'School record', 'Manual entry'];
export const ASSESSMENT_SOURCE_KINDS = ['knec_import', 'school_recorded'];
export const ASSESSMENT_STATUSES = ['draft', 'imported', 'recorded', 'reviewed', 'finalized'];
const MAX_ISSUES_STORED = 5000;

const normalize = text => String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const classKey = value => normalize(value).replace(/^grade\s*/, '').replace(/[^a-z0-9]+/g, ' ').trim();
const learnerMatchesAssessmentClass = (student, assessmentClass) => {
  const target = classKey(assessmentClass);
  const stream = String(student.class || student.stream || '').trim();
  const candidates = [classLabel(student), stream, student.grade != null && stream ? `${student.grade} ${stream}` : ''];
  return candidates.some(value => value && classKey(value) === target);
};
const sourceKindOf = assessment => assessment.sourceKind || (assessment.source === 'School record' || assessment.source === 'Manual entry' ? 'school_recorded' : 'knec_import');
const resultSourceKindOf = (result, assessment) => {
  const sourceKind = result?.sourceKind || assessment?.sourceKind;
  if (sourceKind === 'school_recorded' || sourceKind === 'knec_import') return sourceKind;
  return sourceKindOf({ source: result?.source || assessment?.source });
};
const nowIso = () => new Date().toISOString();
const entry = (userId, action, meta) => ({ id: generateId(), userId, action, meta, timestamp: nowIso() });

function schoolIdFor(user, requested) {
  if (requested && user.role !== 'super_admin' && requested !== user.schoolId) {
    throw new Error('That record belongs to a different school.');
  }
  const target = user.role === 'super_admin' ? (requested || user.schoolId) : user.schoolId;
  if (!target) throw new Error('Choose a school first. SBA results are kept per school.');
  return target;
}

async function scopeFor(user, schoolId) {
  if (user.role !== 'teacher') return null;
  const teachers = await dbGetAllForSchool('teachers', schoolId);
  const mine = teachers.filter(teacher => normalize(teacher.email) === normalize(user.email));
  return {
    classes: new Set(mine.flatMap(teacher => teacher.classesTaught || []).map(normalize)),
    subjects: new Set(mine.flatMap(teacher => teacher.subjects || []).map(normalize))
  };
}

function inScope(scope, assessment) {
  if (!scope) return true;
  return scope.classes.has(normalize(assessment.classLabel))
    && (scope.subjects.size === 0 || scope.subjects.has(normalize(assessment.subject)));
}

async function assessmentFor(user, id, schoolId, { write = false } = {}) {
  const assessment = await dbGet('sba_assessments', id);
  if (!assessment) throw new Error('Assessment not found.');
  assertSameSchool(assessment, { ...user, schoolId });
  const scope = await scopeFor(user, schoolId);
  if (!inScope(scope, assessment)) {
    throw new Error(write
      ? 'You can only work with assessments for your assigned classes and subjects.'
      : 'You do not have access to this assessment.');
  }
  return { ...assessment, sourceKind: sourceKindOf(assessment) };
}

async function schoolConfigFor(user, schoolId) {
  try {
    return await getSchoolConfig(user, schoolId);
  } catch {
    return {};
  }
}

function text(value, max, label) {
  const cleaned = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) throw new Error(`${label} is required.`);
  if (cleaned.length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
  return cleaned;
}

function choice(value, options, label) {
  if (!options.includes(value)) throw new Error(`${label} must be one of: ${options.join(', ')}.`);
  return value;
}

export function normalizeAssessmentInput(input) {
  const scoringMethod = choice(input.scoringMethod, SCORING_METHODS, 'Scoring method');
  const needsMax = scoringMethod !== 'levels';
  let maxScore = null;
  if (needsMax) {
    maxScore = Number(input.maxScore);
    if (!Number.isFinite(maxScore) || maxScore <= 0) {
      throw new Error('Maximum score must be a number greater than zero for a score-based assessment.');
    }
  }
  const performanceLevels = (input.performanceLevels || []).map(level => ({
    code: String(level.code ?? '').trim(),
    label: String(level.label ?? '').trim(),
    minPercent: Number(level.minPercent)
  }));
  if (scoringMethod === 'levels' && !performanceLevels.length) {
    throw new Error('A levels-only assessment needs its performance level scale.');
  }
  const levelErrors = validateLevels(performanceLevels);
  if (levelErrors.length) throw new Error(levelErrors[0]);
  const academicYear = text(input.academicYear, 9, 'Academic year');
  if (!/^\d{4}(\/\d{4})?$/.test(academicYear)) throw new Error('Academic year must look like 2026 or 2025/2026.');
  const assessmentDate = String(input.assessmentDate || '').trim();
  if (assessmentDate && !/^\d{4}-\d{2}-\d{2}$/.test(assessmentDate)) throw new Error('Assessment date must be a date.');
  return {
    title: text(input.title, 120, 'Title'),
    code: text(input.code, 40, 'Assessment code'),
    type: choice(input.type, ASSESSMENT_TYPES, 'Type'),
    source: choice(input.source, ASSESSMENT_SOURCES, 'Source'),
    sourceKind: choice(input.sourceKind || (input.source === 'School record' || input.source === 'Manual entry' ? 'school_recorded' : 'knec_import'), ASSESSMENT_SOURCE_KINDS, 'Source provenance'),
    academicYear,
    term: text(input.term, 40, 'Term'),
    assessmentDate: assessmentDate || null,
    classLabel: text(input.classLabel, 40, 'Class'),
    subject: text(input.subject, 80, 'Subject or learning area'),
    scoringMethod,
    maxScore,
    performanceLevels
  };
}

async function assertUniqueCode(schoolId, code, exceptId = null) {
  const others = await dbGetAllForSchool('sba_assessments', schoolId);
  if (others.some(item => item.id !== exceptId && normalize(item.code) === normalize(code))) {
    throw new Error('An assessment with this code already exists. Use a different code.');
  }
}

export async function createAssessment(user, input, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'create');
  const schoolId = schoolIdFor(user, requested || input.schoolId);
  const record = normalizeAssessmentInput(input);
  const scope = await scopeFor(user, schoolId);
  if (!inScope(scope, record)) throw new Error('You can only create assessments for your assigned classes and subjects.');
  await assertUniqueCode(schoolId, record.code);
  const saved = await dbPut('sba_assessments', {
    ...record,
    schoolId,
    status: 'draft',
    importBatchIds: [],
    createdBy: user.id,
    updatedBy: user.id
  });
  await writeAuditLog(user.id, 'sba_assessment_created', { schoolId, assessmentId: saved.id, code: saved.code });
  return saved;
}


export async function listSchoolAssessmentRoster(user, assessmentId, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'view');
  const schoolId = schoolIdFor(user, requested);
  const assessment = await assessmentFor(user, assessmentId, schoolId);
  if (assessment.sourceKind !== 'school_recorded') throw new Error('Only school-recorded assessments use the school register recording workflow.');
  const students = (await listStudents(user, { schoolId, pageSize: Number.MAX_SAFE_INTEGER })).results;
  return students.filter(student => learnerMatchesAssessmentClass(student, assessment.classLabel))
    .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`))
    .map(student => ({ id: student.id, admNo: student.admNo || '', knecNumber: student.knecNumber || '', firstName: student.firstName, lastName: student.lastName, classLabel: classLabel(student) || student.class || '' }));
}

export async function recordSchoolAssessmentResults(user, assessmentId, entries, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'edit');
  const schoolId = schoolIdFor(user, requested);
  const assessment = await assessmentFor(user, assessmentId, schoolId, { write: true });
  if (assessment.sourceKind !== 'school_recorded') throw new Error('This assessment is not designated for school-recorded results.');
  if (assessment.status === 'finalized') throw new Error('This assessment is finalized and cannot be changed.');
  if (!Array.isArray(entries) || !entries.length) throw new Error('Select at least one learner result to save.');
  const roster = await listSchoolAssessmentRoster(user, assessmentId, { schoolId });
  const allowed = new Set(roster.map(student => student.id));
  const seen = new Set(), now = nowIso(), writes = [];
  for (const item of entries) {
    const studentId = String(item.studentId || '');
    if (!allowed.has(studentId)) throw new Error('A selected learner is not in this assessment’s school register.');
    if (seen.has(studentId)) throw new Error('A learner can appear only once in a single save.');
    seen.add(studentId);
    const scoreText = item.score == null ? '' : String(item.score).trim();
    const levelText = String(item.level || '').trim();
    let state = 'missing', rawScore = null, percentage = null;
    if (assessment.scoringMethod === 'levels' || (assessment.scoringMethod === 'mixed' && !scoreText)) { if (levelText) state = 'assessed'; }
    else if (scoreText !== '') {
      rawScore = Number(scoreText);
      if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > assessment.maxScore) throw new Error(`Each score must be between 0 and ${assessment.maxScore}.`);
      state = 'assessed'; percentage = rawScore / assessment.maxScore * 100;
    }
    if (levelText.length > 80) throw new Error('Level/evidence must be 80 characters or fewer.');
    const remarks = String(item.remarks || '').trim();
    if (remarks.length > 500) throw new Error('Remarks must be 500 characters or fewer.');
    writes.push({
      id: `${assessment.id}::${studentId}::_overall`, schoolId, assessmentId, studentId,
      competencyKey: '_overall', competency: '', state, rawScore, rawScoreText: scoreText,
      rawStatusText: '', maxScore: assessment.maxScore, percentage, percentageReason: null,
      levelCode: null, levelLabel: levelText || null, levelProvenance: levelText ? 'school_recorded' : null,
      rawLevelText: levelText, remarks, sourceKind: 'school_recorded', reviewState: 'recorded',
      batchId: null, sourceRow: null, revision: 1, updatedAt: now, recordedBy: user.id, recordedAt: now
    });
  }
  const oldRows = await dbQueryByIndex('sba_results', 'assessmentId', assessmentId);
  const oldById = new Map(oldRows.map(row => [row.id, row])), revisions = [];
  for (const row of writes) {
    const previous = oldById.get(row.id);
    if (previous?.sourceKind && previous.sourceKind !== 'school_recorded') throw new Error('An official imported KNEC result cannot be overwritten by a school-recorded assessment.');
    if (previous) {
      row.revision = (previous.revision || 1) + 1;
      revisions.push(buildRevision(previous, row, { actorId: user.id, now, batchId: null, reason: 'School-recorded assessment updated' }));
    }
  }
  const nextAssessment = { ...assessment, status: 'recorded', updatedAt: now, updatedBy: user.id };
  await dbTransaction(['sba_assessments', 'sba_results', 'sba_result_revisions', 'audit_logs'], 'readwrite', (tx, done, fail) => {
    const store = tx.objectStore('sba_assessments'), current = store.get(assessmentId);
    current.onsuccess = () => {
      if (!current.result || current.result.status !== assessment.status) return fail(new Error('This assessment changed while you were recording results. Refresh and try again.'));
      const results = tx.objectStore('sba_results');
      const latestRows = results.index('assessmentId').getAll(assessmentId);
      latestRows.onsuccess = () => {
        const latestById = new Map(latestRows.result.map(row => [row.id, row]));
        for (const row of writes) {
          const expected = oldById.get(row.id);
          const latest = latestById.get(row.id);
          if ((expected?.revision ?? null) !== (latest?.revision ?? null)) {
            return fail(new Error('A learner result changed while you were recording. Refresh the register and try again.'));
          }
          if (latest?.sourceKind && latest.sourceKind !== 'school_recorded') {
            return fail(new Error('An official imported KNEC result cannot be overwritten by a school-recorded assessment.'));
          }
        }
        store.put(nextAssessment);
        for (const row of writes) results.put(row);
        const revisionStore = tx.objectStore('sba_result_revisions');
        for (const revision of revisions) revisionStore.put({ id: generateId(), ...revision });
        tx.objectStore('audit_logs').put(entry(user.id, 'sba_school_results_recorded', { schoolId, assessmentId, count: writes.length, learnerIds: writes.map(row => row.studentId) }));
        done({ saved: writes.length, updated: revisions.length, status: 'recorded' });
      };
    };
  });
  return { saved: writes.length, updated: revisions.length, status: 'recorded' };
}

export async function listAssessments(user, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'view');
  const schoolId = schoolIdFor(user, requested);
  const scope = await scopeFor(user, schoolId);
  const all = await dbGetAllForSchool('sba_assessments', schoolId);
  return all
    .map(item => ({ ...item, sourceKind: sourceKindOf(item) }))
    .filter(item => inScope(scope, item))
    .sort((a, b) => String(b.assessmentDate || '').localeCompare(String(a.assessmentDate || '')) || a.title.localeCompare(b.title));
}

export async function getAssessment(user, id, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'view');
  const schoolId = schoolIdFor(user, requested);
  return assessmentFor(user, id, schoolId);
}

export async function updateAssessment(user, id, input, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'edit');
  const schoolId = schoolIdFor(user, requested);
  const existing = await assessmentFor(user, id, schoolId, { write: true });
  if (existing.status === 'finalized') throw new Error('This assessment is finalized. Reopen it before changing its details.');
  const record = normalizeAssessmentInput(input);
  if (record.sourceKind !== existing.sourceKind) {
    const [results, batches] = await Promise.all([
      dbQueryByIndex('sba_results', 'assessmentId', id),
      dbQueryByIndex('sba_import_batches', 'assessmentId', id)
    ]);
    if (results.length || batches.length || (existing.importBatchIds || []).length) {
      throw new Error('Assessment source provenance cannot be changed after results or import history exist. Create a separate assessment instead.');
    }
  }
  if (!inScope(await scopeFor(user, schoolId), record)) throw new Error('You can only use your assigned classes and subjects.');
  await assertUniqueCode(schoolId, record.code, id);
  const saved = await dbPut('sba_assessments', { ...existing, ...record, updatedBy: user.id });
  const changed = Object.keys(record).filter(key => JSON.stringify(record[key]) !== JSON.stringify(existing[key]));
  await writeAuditLog(user.id, 'sba_assessment_updated', { schoolId, assessmentId: id, changes: changed });
  return saved;
}

export async function deleteAssessment(user, id, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'delete');
  const schoolId = schoolIdFor(user, requested);
  const existing = await assessmentFor(user, id, schoolId, { write: true });
  if (existing.status !== 'draft') throw new Error('Only a draft assessment with no results can be deleted.');
  const results = await dbQueryByIndex('sba_results', 'assessmentId', id);
  if (results.length) throw new Error('This assessment has results. It cannot be deleted.');
  await dbDelete('sba_assessments', id);
  await writeAuditLog(user.id, 'sba_assessment_deleted', { schoolId, assessmentId: id, code: existing.code });
  return true;
}

async function transitionAssessment(user, schoolId, id, { allowedFrom, to, resultState, action, meta }) {
  const assessment = await assessmentFor(user, id, schoolId, { write: true });
  if (!allowedFrom.includes(assessment.status)) {
    throw new Error(`This assessment is ${assessment.status}, so this step is not available.`);
  }
  const now = nowIso();
  const updated = { ...assessment, status: to, updatedAt: now, updatedBy: user.id };
  const audit = entry(user.id, action, { schoolId, assessmentId: id, from: assessment.status, to, ...meta });
  await dbTransaction(['sba_assessments', 'sba_results', 'audit_logs'], 'readwrite', (tx, done, fail) => {
    const assessments = tx.objectStore('sba_assessments');
    const current = assessments.get(id);
    current.onsuccess = () => {
      if (!current.result || current.result.status !== assessment.status) {
        return fail(new Error('This assessment changed while you were working. Refresh and try again.'));
      }
      assessments.put(updated);
      const results = tx.objectStore('sba_results');
      const rows = results.index('assessmentId').getAll(id);
      rows.onsuccess = () => {
        for (const row of rows.result) results.put({ ...row, reviewState: resultState });
        tx.objectStore('audit_logs').put(audit);
        done(true);
      };
    };
  });
  return updated;
}

export async function markAssessmentReviewed(user, id, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'edit');
  const schoolId = schoolIdFor(user, requested);
  return transitionAssessment(user, schoolId, id, {
    allowedFrom: ['imported', 'recorded'], to: 'reviewed', resultState: 'reviewed', action: 'sba_assessment_reviewed'
  });
}

async function confirmPassword(user, password, action, id) {
  const ok = await verifyPassword(user.id, password || '');
  if (!ok) {
    await writeAuditLog(user.id, `${action}_reauth_failed`, { assessmentId: id });
    throw new Error('Password confirmation failed. Nothing was changed.');
  }
}

export async function finalizeAssessment(user, id, password, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'finalize');
  const schoolId = schoolIdFor(user, requested);
  await confirmPassword(user, password, 'sba_finalize', id);
  return transitionAssessment(user, schoolId, id, {
    allowedFrom: ['reviewed'], to: 'finalized', resultState: 'finalized', action: 'sba_assessment_finalized'
  });
}

export async function reopenAssessment(user, id, reason, password, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'finalize');
  const schoolId = schoolIdFor(user, requested);
  if (String(reason || '').trim().length < 5) throw new Error('Give a reason for reopening (at least 5 characters).');
  const assessment = await assessmentFor(user, id, schoolId, { write: true });
  await confirmPassword(user, password, 'sba_reopen', id);
  const pendingState = sourceKindOf(assessment) === 'school_recorded' ? 'recorded' : 'imported';
  return transitionAssessment(user, schoolId, id, {
    allowedFrom: ['finalized'],
    to: pendingState,
    resultState: pendingState,
    action: 'sba_assessment_reopened',
    meta: { reason: String(reason).trim(), requiresReview: true }
  });
}

export function batchStatusFor(counts) {
  const rejected = counts.skipped + counts.protected + counts.retained;
  if (!rejected) return 'committed';
  if (counts.created + counts.replaced + counts.unchanged === 0) return 'rejected';
  return 'partially_rejected';
}

async function sha256Hex(source) {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

async function importContext(user, input, requested) {
  await requirePermission(user, 'sba', 'import');
  const schoolId = schoolIdFor(user, requested || input.schoolId);
  const assessment = await assessmentFor(user, input.assessmentId, schoolId, { write: true });
  if (assessment.sourceKind !== 'knec_import') throw new Error('This assessment is not an official KNEC import. Use the school register recording workflow for school-recorded evidence.');
  if (assessment.status === 'finalized') throw new Error('This assessment is finalized. Reopen it before importing.');
  const config = await schoolConfigFor(user, schoolId);
  const limits = { ...DEFAULT_LIMITS, ...(config.sbaLimits || {}) };
  const fileErrors = checkImportFile(input.file, limits);
  if (fileErrors.length) throw new Error(fileErrors.join(' '));
  const parsed = parseImportText(input.text, limits);
  const problems = mappingProblems(input.mapping);
  if (problems.length) throw new Error(problems.join(' '));
  const students = (await listStudents(user, { schoolId, pageSize: Number.MAX_SAFE_INTEGER })).results;
  const existing = await dbQueryByIndex('sba_results', 'assessmentId', assessment.id);
  const analysis = analyseImport({ parsed, mapping: input.mapping, assessment, students, manualMatches: input.manualMatches || {} });
  classifyAgainstExisting(analysis, existing, assessment);
  return { schoolId, assessment, analysis, parsed, limits };
}

export async function previewImport(user, input, { schoolId } = {}) {
  if (user.role !== 'super_admin') {
    const ent = await requireActiveSubscription(user.schoolId);
    assertClientFeature(ent.plan || ent.licence?.plan, 'sbaImport');
  }
  const context = await importContext(user, input, schoolId);
  const { analysis, assessment, parsed } = context;
  await writeAuditLog(user.id, 'sba_import_initiated', {
    schoolId: context.schoolId, assessmentId: assessment.id, rows: analysis.summary.totalRows
  });
  return {
    assessment,
    summary: analysis.summary,
    plan: analysis.plan,
    rows: analysis.rows,
    issues: analysis.issues,
    headers: parsed.headers,
    delimiter: parsed.delimiter,
    limits: context.limits
  };
}

export async function commitImport(user, input, { schoolId: requested } = {}) {
  if (user.role !== 'super_admin') {
    const ent = await requireActiveSubscription(user.schoolId);
    assertClientFeature(ent.plan || ent.licence?.plan, 'sbaImport');
  }
  const context = await importContext(user, input, requested);
  const { schoolId, assessment, analysis, parsed, limits } = context;
  const { summary, plan } = analysis;
  if (plan.conflicts > 0 && input.decision !== 'retain' && input.decision !== 'replace') {
    throw new Error(`${plan.conflicts} result(s) already exist with different values. Choose whether to keep the stored results or replace them.`);
  }
  if (summary.invalidRows > 0 && !input.skipInvalid) {
    throw new Error(`${summary.invalidRows} row(s) have problems. Fix them, or confirm that those rows should be skipped.`);
  }

  const batchId = generateId();
  const now = nowIso();
  const sourceHash = await sha256Hex(input.text);
  const manualUsed = analysis.rows
    .filter(row => row.matchStatus === 'manual')
    .map(row => ({ rowNumber: row.rowNumber, key: row.key, studentId: row.studentId }));
  const profileHeaders = profileFromMapping(input.mapping, parsed.headers).headers;

  try {
    return await dbTransaction(
      ['sba_assessments', 'sba_results', 'sba_result_revisions', 'sba_import_batches', 'audit_logs'],
      'readwrite',
      (tx, done, fail) => {
        const assessments = tx.objectStore('sba_assessments');
        const current = assessments.get(assessment.id);
        current.onsuccess = () => {
          const stored = current.result;
          if (!stored || stored.status === 'finalized') {
            return fail(new Error('This assessment was finalized while the import was open.'));
          }
          const rows = tx.objectStore('sba_results').index('assessmentId').getAll(assessment.id);
          rows.onsuccess = () => {
            let planned;
            try {
              planned = planWrites(classifyAgainstExisting(analysis, rows.result, stored), {
                decision: input.decision, batchId, actorId: user.id, now, assessment: stored
              });
            } catch (error) {
              return fail(error);
            }
            const { counts } = planned;
            const status = batchStatusFor(counts);
            const results = tx.objectStore('sba_results');
            for (const record of planned.writes) results.put(record);
            const revisions = tx.objectStore('sba_result_revisions');
            for (const revision of planned.revisions) revisions.put({ id: generateId(), ...revision, batchId });
            const batch = {
              id: batchId,
              schoolId,
              assessmentId: assessment.id,
              sourceFilename: input.file.name,
              sourceFormat: input.sourceFormat || 'KNEC export (CSV)',
              sourceBytes: input.file.size,
              sourceSha256: sourceHash,
              delimiter: parsed.delimiter,
              headers: parsed.headers,
              mapping: profileHeaders,
              limits,
              totalRows: summary.totalRows,
              blankRows: summary.blankRows,
              validRows: summary.validRows,
              invalidRows: summary.invalidRows,
              counts,
              conflictDecision: input.decision || null,
              skipInvalid: Boolean(input.skipInvalid),
              manualMatches: manualUsed,
              status,
              initiatedBy: user.id,
              startedAt: now,
              completedAt: now,
              issues: analysis.issues.slice(0, MAX_ISSUES_STORED),
              createdAt: now,
              updatedAt: now
            };
            tx.objectStore('sba_import_batches').put(batch);
            const changedAny = counts.created + counts.replaced > 0;
            const touched = changedAny || counts.unchanged > 0;
            const nextStatus = (stored.status === 'draft' && touched) || (changedAny && stored.status === 'reviewed')
              ? 'imported'
              : stored.status;
            assessments.put({
              ...stored,
              status: nextStatus,
              importBatchIds: [...(stored.importBatchIds || []), batchId],
              updatedAt: now,
              updatedBy: user.id
            });
            const audit = tx.objectStore('audit_logs');
            audit.put(entry(user.id, 'sba_import_committed', { schoolId, assessmentId: assessment.id, batchId, status, counts }));
            if (summary.invalidRows && input.skipInvalid) {
              audit.put(entry(user.id, 'sba_validation_override', { schoolId, batchId, skippedRows: summary.invalidRows }));
            }
            for (const match of manualUsed) {
              audit.put(entry(user.id, 'sba_manual_match', { schoolId, batchId, rowNumber: match.rowNumber, studentId: match.studentId }));
            }
            if (counts.replaced) {
              audit.put(entry(user.id, 'sba_result_replaced', { schoolId, batchId, count: counts.replaced }));
            }
            done({ batchId, status, counts });
          };
        };
      }
    );
  } catch (error) {
    const failedBatch = {
      id: generateId(),
      schoolId,
      assessmentId: assessment.id,
      sourceFilename: input.file.name,
      status: 'failed',
      failureReason: error.message,
      initiatedBy: user.id,
      startedAt: now,
      completedAt: nowIso(),
      totalRows: summary.totalRows,
      issues: [],
      counts: {}
    };
    await dbPut('sba_import_batches', failedBatch).catch(() => null);
    await writeAuditLog(user.id, 'sba_import_failed', { schoolId, assessmentId: assessment.id, batchId: failedBatch.id });
    throw new Error(`The import was not saved and nothing was changed. ${error.message}`);
  }
}

export async function recordCancelledImport(user, { schoolId: requested, assessmentId, file, summary }) {
  await requirePermission(user, 'sba', 'import');
  const schoolId = schoolIdFor(user, requested);
  const now = nowIso();
  const batch = await dbPut('sba_import_batches', {
    schoolId,
    assessmentId,
    sourceFilename: file?.name || '',
    status: 'cancelled',
    initiatedBy: user.id,
    startedAt: now,
    completedAt: now,
    totalRows: summary?.totalRows || 0,
    issues: [],
    counts: {}
  });
  await writeAuditLog(user.id, 'sba_import_cancelled', { schoolId, assessmentId, batchId: batch.id });
  return batch;
}

export async function listBatches(user, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'view');
  const schoolId = schoolIdFor(user, requested);
  const scope = await scopeFor(user, schoolId);
  const assessments = new Map((await dbGetAllForSchool('sba_assessments', schoolId)).map(item => [item.id, item]));
  return (await dbGetAllForSchool('sba_import_batches', schoolId))
    .filter(batch => !batch.assessmentId || (assessments.has(batch.assessmentId) && inScope(scope, assessments.get(batch.assessmentId))))
    .map(({ issues, ...summary }) => ({ ...summary, issueCount: issues?.length || 0 }))
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

export async function getBatch(user, id, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'view');
  const schoolId = schoolIdFor(user, requested);
  const batch = await dbGet('sba_import_batches', id);
  if (!batch) throw new Error('Import batch not found.');
  assertSameSchool(batch, { ...user, schoolId });
  if (batch.assessmentId) await assessmentFor(user, batch.assessmentId, schoolId);
  return batch;
}

export async function saveMappingProfile(user, { schoolId: requested, name, headers }) {
  await requirePermission(user, 'sba', 'import');
  const schoolId = schoolIdFor(user, requested);
  const cleaned = text(name, 60, 'Profile name');
  const saved = await dbPut('sba_mapping_profiles', {
    id: `${schoolId}::${normalize(cleaned)}`,
    schoolId,
    name: cleaned,
    headers,
    savedBy: user.id
  });
  await writeAuditLog(user.id, 'sba_mapping_profile_saved', { schoolId, name: cleaned });
  return saved;
}

export async function listMappingProfiles(user, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'import');
  const schoolId = schoolIdFor(user, requested);
  return dbGetAllForSchool('sba_mapping_profiles', schoolId);
}

export async function listResultsForAssessment(user, assessmentId, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'view');
  const schoolId = schoolIdFor(user, requested);
  await assessmentFor(user, assessmentId, schoolId);
  const students = (await listStudents(user, { schoolId, pageSize: Number.MAX_SAFE_INTEGER })).results;
  const results = await dbQueryByIndex('sba_results', 'assessmentId', assessmentId);
  return joinResults({ assessments: [await dbGet('sba_assessments', assessmentId)], students, results });
}

export async function correctResult(user, resultId, changes, reason, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'edit');
  const schoolId = schoolIdFor(user, requested);
  const previous = await dbGet('sba_results', resultId);
  if (!previous) throw new Error('Result not found.');
  assertSameSchool(previous, { ...user, schoolId });
  const assessment = await assessmentFor(user, previous.assessmentId, schoolId, { write: true });
  if (assessment.status === 'finalized') throw new Error('This assessment is finalized, so its results cannot be corrected.');
  if (previous.reviewState === 'finalized') throw new Error('This result is finalized and cannot be corrected.');
  const why = String(reason || '').trim();
  if (why.length < 5) throw new Error('Give a reason for the correction (at least 5 characters).');

  const state = changes.state || previous.state;
  let rawScore = null;
  if (state === 'assessed' && assessment.scoringMethod !== 'levels') {
    rawScore = Number(changes.rawScore);
    if (changes.rawScore === '' || changes.rawScore === null || changes.rawScore === undefined || !Number.isFinite(rawScore)) {
      throw new Error('Enter the raw score as a number.');
    }
    if (rawScore < 0 || rawScore > assessment.maxScore) {
      throw new Error(`The score must be between 0 and ${assessment.maxScore}.`);
    }
  }
  const resultSourceKind = resultSourceKindOf(previous, assessment);
  const levelLabel = changes.levelLabel !== undefined ? String(changes.levelLabel).trim() : (previous.rawLevelText || '');
  const interpreted = interpretResult({
    state,
    rawScore,
    rawLevel: levelLabel,
    maxScore: assessment.maxScore,
    method: assessment.scoringMethod,
    levels: resultSourceKind === 'school_recorded' ? (assessment.performanceLevels || []) : [],
    competency: previous.competency
  });
  const remarks = changes.remarks !== undefined ? String(changes.remarks).trim() : previous.remarks;
  const correctedAt = nowIso();
  const originalKnec = resultSourceKind === 'knec_import'
    ? (previous.originalKnec || originalKnecSnapshotOf({ ...previous, maxScore: previous.maxScore ?? assessment.maxScore }))
    : previous.originalKnec || null;
  const next = {
    ...previous,
    sourceKind: resultSourceKind,
    originalKnec,
    localCorrection: { actorId: user.id, correctedAt, reason: why, revision: (previous.revision || 1) + 1, sourceKind: resultSourceKind },
    state,
    rawScore: interpreted.rawScore,
    rawScoreText: rawScore === null ? '' : String(rawScore),
    percentage: interpreted.percentage,
    percentageReason: interpreted.percentageReason,
    levelCode: interpreted.level ? interpreted.level.code : null,
    levelLabel: interpreted.level ? interpreted.level.label : null,
    levelProvenance: interpreted.level
      ? (resultSourceKind === 'school_recorded' && interpreted.level.provenance === 'imported' ? 'school_recorded' : interpreted.level.provenance)
      : null,
    rawLevelText: levelLabel,
    remarks,
    reviewState: resultSourceKind === 'school_recorded' ? 'recorded' : 'imported',
    revision: (previous.revision || 1) + 1,
    updatedAt: correctedAt
  };
  const revision = { ...buildRevision(previous, next, { actorId: user.id, now: nowIso(), batchId: null, reason: why }), action: 'corrected' };
  const changedFields = ['state', 'rawScore', 'levelLabel', 'remarks'].filter(field => {
    const before = field === 'levelLabel' ? previous.levelLabel : previous[field];
    const after = field === 'levelLabel' ? next.levelLabel : next[field];
    return (before ?? null) !== (after ?? null);
  });
  const pendingState = sourceKindOf(assessment) === 'school_recorded' ? 'recorded' : 'imported';
  await dbTransaction(['sba_assessments', 'sba_results', 'sba_result_revisions', 'audit_logs'], 'readwrite', (tx, done, fail) => {
    const results = tx.objectStore('sba_results');
    const current = results.get(resultId);
    const assessments = tx.objectStore('sba_assessments');
    const currentAssessment = assessments.get(assessment.id);
    let resultLoaded = false;
    let assessmentLoaded = false;
    const commitCorrection = () => {
      if (!resultLoaded || !assessmentLoaded) return;
      if (!current.result || current.result.revision !== previous.revision) {
        return fail(new Error('This result changed while you were working. Refresh and try again.'));
      }
      if (!currentAssessment.result || currentAssessment.result.status === 'finalized') {
        return fail(new Error('This assessment was finalized while the correction was open. Refresh and try again.'));
      }
      if (current.result.reviewState === 'finalized') {
        return fail(new Error('This result was finalized while the correction was open. Refresh and try again.'));
      }
      const currentAssessmentStatus = currentAssessment.result.status;
      const reviewReset = currentAssessmentStatus === 'reviewed';
      const nextAssessmentStatus = reviewReset ? pendingState : currentAssessmentStatus;
      const nextAssessment = reviewReset
        ? { ...currentAssessment.result, status: pendingState, updatedAt: nowIso(), updatedBy: user.id }
        : currentAssessment.result;
      const correctedResult = { ...next, reviewState: pendingState };
      const persistCorrection = () => {
        results.put(correctedResult);
        if (reviewReset) assessments.put(nextAssessment);
        tx.objectStore('sba_result_revisions').put({ id: generateId(), ...revision });
        tx.objectStore('audit_logs').put(entry(user.id, 'sba_result_corrected', {
          schoolId, resultId, assessmentId: previous.assessmentId, fields: changedFields,
          reason: why, reviewReset, assessmentStatus: nextAssessmentStatus
        }));
        done(true);
      };
      if (reviewReset) {
        const assessmentRows = results.index('assessmentId').getAll(assessment.id);
        assessmentRows.onsuccess = () => {
          for (const row of assessmentRows.result) {
            if (row.id !== resultId) results.put({ ...row, reviewState: pendingState, updatedAt: nowIso() });
          }
          persistCorrection();
        };
        assessmentRows.onerror = () => fail(assessmentRows.error || new Error('Could not reset the assessment review state.'));
      } else {
        persistCorrection();
      }
    };
    current.onsuccess = () => { resultLoaded = true; commitCorrection(); };
    currentAssessment.onsuccess = () => { assessmentLoaded = true; commitCorrection(); };
  });
  return next;
}

export async function listResultRevisions(user, resultId, { schoolId: requested } = {}) {
  if (user?.role === 'student') throw new Error('Students cannot view SBA revision history.');
  await requirePermission(user, 'sba', 'view');
  const schoolId = schoolIdFor(user, requested);
  const result = await dbGet('sba_results', resultId);
  if (!result) throw new Error('Result not found.');
  assertSameSchool(result, { ...user, schoolId });
  const assessment = await assessmentFor(user, result.assessmentId, schoolId);
  const learner = await dbGet('students', result.studentId);
  if (!learner) throw new Error('Learner record not found.');
  assertSameSchool(learner, { ...user, schoolId });
  if (user.role === 'teacher' && !(await canDownloadReportForStudent(user, learner))) {
    throw new Error('You are not allowed to view this learner’s result history.');
  }
  const history = (await dbGetAllForSchool('sba_result_revisions', schoolId))
    .filter(item => item.resultId === resultId && item.assessmentId === assessment.id && item.studentId === learner.id)
    .sort((a, b) => String(a.timestamp || '').localeCompare(String(b.timestamp || '')));
  await writeAuditLog(user.id, 'sba_result_history_viewed', {
    schoolId, resultId, assessmentId: assessment.id, studentId: learner.id, revisions: history.length
  });
  return history;
}

export async function loadAnalysis(user, { schoolId: requested, filters = {} } = {}) {
  await requirePermission(user, 'sba', 'view');
  const schoolId = schoolIdFor(user, requested);
  const scope = await scopeFor(user, schoolId);
  const visibleAssessments = (await dbGetAllForSchool('sba_assessments', schoolId))
    .map(item => ({ ...item, sourceKind: sourceKindOf(item) }))
    .filter(item => inScope(scope, item));
  const allStudents = (await listStudents(user, { schoolId, pageSize: Number.MAX_SAFE_INTEGER })).results;
  const allResults = await dbGetAllForSchool('sba_results', schoolId);
  const assessments = filterAssessments(visibleAssessments, filters);
  const students = filterStudents(allStudents, filters);
  const rows = joinResults({ assessments, students, results: allResults });
  const pairs = buildPairs({ assessments, students, rows });
  return { schoolId, assessments, students, rows, pairs };
}

export async function listMySbaResults(user, { academicYear = '', term = '' } = {}) {
  if (user?.role !== 'student' || !user.studentId) {
    throw new Error('Only a linked student account can view personal SBA results.');
  }
  const schoolId = schoolIdFor(user);
  const learner = await dbGet('students', user.studentId);
  if (!learner) throw new Error('Your linked learner record could not be found.');
  assertSameSchool(learner, user);
  const assessments = (await dbGetAllForSchool('sba_assessments', schoolId))
    .filter(item => learnerMatchesAssessmentClass(learner, item.classLabel))
    .filter(item => !academicYear || item.academicYear === academicYear)
    .filter(item => !term || normalize(item.term) === normalize(term))
    .filter(item => item.status === 'finalized');
  const results = [];
  for (const assessment of assessments) {
    const rows = await dbQueryByIndex('sba_results', 'assessmentId', assessment.id);
    for (const row of rows) {
      if (row.studentId === learner.id && row.reviewState === 'finalized') {
        results.push({
          assessmentTitle: assessment.title,
          assessmentDate: assessment.assessmentDate,
          subject: assessment.subject,
          academicYear: assessment.academicYear,
          term: assessment.term,
          sourceKind: resultSourceKindOf(row, assessment),
          localCorrection: row.localCorrection ? { correctedAt: row.localCorrection.correctedAt, reason: row.localCorrection.reason } : null,
          originalKnec: originalKnecForResult(row, resultSourceKindOf(row, assessment)),
          state: row.state,
          reviewState: row.reviewState,
          rawScore: row.rawScore,
          maxScore: row.maxScore ?? assessment.maxScore,
          percentage: row.percentage,
          levelLabel: row.levelLabel || '',
          remarks: row.remarks || ''
        });
      }
    }
  }
  await writeAuditLog(user.id, 'sba_student_results_viewed', { schoolId, studentId: learner.id, count: results.length });
  return results.sort((a, b) => String(b.assessmentDate || '').localeCompare(String(a.assessmentDate || '')));
}

export async function listFinalizedSbaResultsForStudent(user, studentId, { academicYear = '', term = '', schoolId: requested } = {}) {
  const schoolId = schoolIdFor(user, requested);
  const learner = await dbGet('students', studentId);
  if (!learner) throw new Error('Learner record not found.');
  assertSameSchool(learner, { ...user, schoolId });
  if (!(await canDownloadReportForStudent(user, learner))) {
    throw new Error('You are not allowed to view this learner’s report data.');
  }
  const assessments = (await dbGetAllForSchool('sba_assessments', schoolId))
    .filter(item => learnerMatchesAssessmentClass(learner, item.classLabel))
    .filter(item => !academicYear || item.academicYear === academicYear)
    .filter(item => !term || normalize(item.term) === normalize(term))
    .filter(item => item.status === 'finalized');
  const results = [];
  for (const assessment of assessments) {
    const rows = await dbQueryByIndex('sba_results', 'assessmentId', assessment.id);
    for (const row of rows) {
      if (row.studentId !== learner.id || row.reviewState !== 'finalized') continue;
      results.push({
        assessmentTitle: assessment.title,
        assessmentDate: assessment.assessmentDate,
        subject: assessment.subject,
        academicYear: assessment.academicYear,
        term: assessment.term,
        sourceKind: resultSourceKindOf(row, assessment),
        localCorrection: row.localCorrection ? { correctedAt: row.localCorrection.correctedAt, reason: row.localCorrection.reason } : null,
        originalKnec: originalKnecForResult(row, resultSourceKindOf(row, assessment)),
        state: row.state,
        reviewState: row.reviewState,
        rawScore: row.rawScore,
        maxScore: row.maxScore ?? assessment.maxScore,
        percentage: row.percentage,
        levelLabel: row.levelLabel || '',
        remarks: row.remarks || ''
      });
    }
  }
  await writeAuditLog(user.id, 'sba_report_card_results_viewed', {
    schoolId, studentId: learner.id, count: results.length
  });
  return results.sort((a, b) => String(b.assessmentDate || '').localeCompare(String(a.assessmentDate || '')));
}

export function analysisSummaryFor(data) {
  return {
    overall: summarizePairs(data.pairs),
    bySource: groupPairs(data.pairs, pair => pair.sourceKind || 'knec_import'),
    bySubject: subjectComparison(data.pairs),
    byClass: classComparison(data.pairs),
    competencies: competencySummary(data.rows),
    trends: trendAnalysis(data.assessments, data.pairs),
    followUp: followUpList(data.pairs)
  };
}

function managementCanDownload(user) {
  return ['super_admin', 'admin', 'principal', 'deputy_principal'].includes(user?.role);
}

async function isDesignatedClassTeacher(user, learner, schoolId) {
  if (user?.role !== 'teacher' || user.schoolId !== schoolId) return false;
  // Use the same grade+stream matcher as individual report-card authorization.
  // Learner records may store grade and stream separately (grade: 8, class: "East"),
  // while an assignment is stored as "8 East".
  return teacherCoversReportStudent(user, learner);
}

async function requireBulkDownload(user, schoolId, learners) {
  if (managementCanDownload(user)) return;
  if (user?.role !== 'teacher' || !learners.length) throw new Error('You are not permitted to download bulk SBA results.');
  for (const learner of learners) {
    if (!(await isDesignatedClassTeacher(user, learner, schoolId))) {
      throw new Error('Batch downloads are restricted to the class teacher assigned to the selected grade and stream.');
    }
  }
}

export async function summaryForReport(user, { schoolId: requested, filters = {} } = {}) {
  const data = await loadAnalysis(user, { schoolId: requested, filters });
  await requireBulkDownload(user, data.schoolId, [...new Map(data.pairs.map(pair => [pair.studentId, { id: pair.studentId, class: pair.classLabel, grade: pair.grade }])).values()]);
  await writeAuditLog(user.id, 'sba_summary_report_generated', { schoolId: data.schoolId, filters, learners: data.students.length });
  return { schoolId: data.schoolId, summary: analysisSummaryFor(data) };
}

export async function exportResultsCsv(user, { schoolId: requested, filters = {} } = {}) {
  const data = await loadAnalysis(user, { schoolId: requested, filters });
  await requireBulkDownload(user, data.schoolId, data.students);
  await writeAuditLog(user.id, 'sba_bulk_export', { schoolId: data.schoolId, format: 'csv', rows: data.rows.length, filters });
  return resultsCsv(data.rows);
}

export async function buildLearnerSlipFor(user, { schoolId: requested, studentId, academicYear, term, signOff }) {
  const schoolId = schoolIdFor(user, requested);
  const learner = await dbGet('students', studentId);
  if (!learner) throw new Error('Learner not found.');
  assertSameSchool(learner, { ...user, schoolId });
  if (user?.role === 'student') {
    if (!user.studentId || user.studentId !== studentId) throw new Error('Students may only download their own results slip.');
  } else if (!managementCanDownload(user) && !(await isDesignatedClassTeacher(user, learner, schoolId))) {
    throw new Error('Only school management or the assigned class teacher may download this learner results slip.');
  }
  const data = await loadAnalysis({ ...user, role: user.role === 'student' ? 'admin' : user.role }, { schoolId, filters: { academicYear, term, studentId } });
  // A learner slip is a publication surface: include only assessments and rows
  // that have both completed the assessment-level and result-level finalization.
  const finalizedAssessments = data.assessments.filter(item => {
    if (item.status !== 'finalized') return false;
    const learnerRows = data.rows.filter(row => row.assessmentId === item.id && row.studentId === studentId);
    // A genuinely missing result may be shown as missing, but an existing
    // unfinalized learner row must not be disguised as a published missing result.
    return learnerRows.length === 0 || learnerRows.every(row => row.reviewState === 'finalized');
  });
  const finalizedAssessmentIds = new Set(finalizedAssessments.map(item => item.id));
  const finalizedRows = data.rows.filter(row =>
    row.studentId === studentId
    && finalizedAssessmentIds.has(row.assessmentId)
    && row.reviewState === 'finalized'
  );
  const slip = buildLearnerSlip({
    school: await schoolProfileFor(user, schoolId),
    learner,
    academicYear,
    term,
    assessments: finalizedAssessments,
    rows: finalizedRows,
    generatedAt: nowIso(),
    signOff
  });
  await writeAuditLog(user.id, 'sba_slip_generated', {
    schoolId, studentId, reportId: slip.reportId, academicYear, term
  });
  return slip;
}

export const FOLLOW_UP_STATUSES = ['open', 'in_progress', 'done'];
const FOLLOW_UP_REASON_LIMIT = 5;
const FOLLOW_UP_REASON_LENGTH = 200;

function dueDateFor(value) {
  const cleaned = String(value ?? '').trim();
  if (!cleaned) return null;
  const date = new Date(`${cleaned}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== cleaned) {
    throw new Error('The due date must be a real date in the form YYYY-MM-DD.');
  }
  return cleaned;
}

function reasonsFor(value) {
  return (Array.isArray(value) ? value : [])
    .map(item => String(item ?? '').trim().replace(/\s+/g, ' ').slice(0, FOLLOW_UP_REASON_LENGTH))
    .filter(Boolean)
    .slice(0, FOLLOW_UP_REASON_LIMIT);
}

async function assertLearnerInScope(user, schoolId, learner) {
  assertSameSchool(learner, { ...user, schoolId });
  const scope = await scopeFor(user, schoolId);
  if (scope && !scope.classes.has(normalize(learner.class))) {
    throw new Error('You can only work with follow-ups for learners in your assigned classes.');
  }
}

export async function listFollowUps(user, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'view');
  const schoolId = schoolIdFor(user, requested);
  const scope = await scopeFor(user, schoolId);
  const students = (await listStudents(user, { schoolId, pageSize: Number.MAX_SAFE_INTEGER })).results;
  const learnerById = new Map(students.map(learner => [learner.id, learner]));
  const records = await dbGetAllForSchool('sba_follow_ups', schoolId);
  return records
    .map(record => {
      const learner = learnerById.get(record.studentId);
      return {
        ...record,
        learnerName: learner ? `${learner.firstName} ${learner.lastName}` : 'Learner no longer in Students',
        knecNumber: learner?.knecNumber || '',
        studentClass: learner?.class || ''
      };
    })
    .filter(record => !scope || scope.classes.has(normalize(record.studentClass)))
    .sort((a, b) => (a.status === 'done') - (b.status === 'done') || a.learnerName.localeCompare(b.learnerName));
}

export async function followUpOverview(user, { schoolId: requested } = {}) {
  const data = await loadAnalysis(user, { schoolId: requested });
  const followUps = await listFollowUps(user, { schoolId: data.schoolId });
  const openLearnerIds = new Set(followUps.filter(item => item.status !== 'done').map(item => item.studentId));
  const suggestions = followUpList(data.pairs).filter(item => !openLearnerIds.has(item.studentId));
  return { schoolId: data.schoolId, followUps, suggestions };
}

export async function openFollowUp(user, input, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'create');
  const schoolId = schoolIdFor(user, requested || input.schoolId);
  const learner = await dbGet('students', input.studentId);
  if (!learner) throw new Error('Learner not found.');
  await assertLearnerInScope(user, schoolId, learner);
  const openExisting = (await dbGetAllForSchool('sba_follow_ups', schoolId))
    .find(item => item.studentId === learner.id && item.status !== 'done');
  if (openExisting) throw new Error('This learner already has an open follow-up. Update that one instead.');
  const now = nowIso();
  const record = {
    id: generateId(),
    schoolId,
    studentId: learner.id,
    reasons: reasonsFor(input.reasons),
    nextStep: text(input.nextStep, 300, 'Next step'),
    dueDate: dueDateFor(input.dueDate),
    status: 'open',
    openedBy: user.id,
    openedAt: now,
    updatedBy: user.id,
    updatedAt: now,
    closedAt: null
  };
  await dbPut('sba_follow_ups', record);
  await writeAuditLog(user.id, 'sba_follow_up_opened', { schoolId, followUpId: record.id, studentId: learner.id });
  return record;
}

export async function updateFollowUp(user, id, input, { schoolId: requested } = {}) {
  await requirePermission(user, 'sba', 'edit');
  const schoolId = schoolIdFor(user, requested || input.schoolId);
  const existing = await dbGet('sba_follow_ups', id);
  if (!existing) throw new Error('Follow-up not found.');
  assertSameSchool(existing, { ...user, schoolId });
  const learner = await dbGet('students', existing.studentId);
  if (learner) {
    await assertLearnerInScope(user, schoolId, learner);
  } else if (await scopeFor(user, schoolId)) {
    throw new Error('Only an administrator can close a follow-up for a learner who has been removed.');
  }
  const status = choice(input.status ?? existing.status, FOLLOW_UP_STATUSES, 'Status');
  const now = nowIso();
  const record = {
    ...existing,
    status,
    nextStep: input.nextStep === undefined ? existing.nextStep : text(input.nextStep, 300, 'Next step'),
    dueDate: input.dueDate === undefined ? existing.dueDate : dueDateFor(input.dueDate),
    updatedBy: user.id,
    updatedAt: now,
    closedAt: status === 'done' ? (existing.closedAt || now) : null
  };
  await dbPut('sba_follow_ups', record);
  await writeAuditLog(user.id, 'sba_follow_up_updated', { schoolId, followUpId: id, status });
  return record;
}

export async function schoolProfileFor(user, schoolId) {
  const config = await schoolConfigFor(user, schoolId);
  return { name: config.schoolName || '', address: config.address || '' };
}

