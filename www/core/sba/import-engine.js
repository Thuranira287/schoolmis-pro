import { parseCsv, toCsv } from '../csv.js';
import { normalizeKnecNumber } from '../learner-id.js';
import { FIELDS, mappingProblems } from './mapping.js';
import { normalizeStatus, parseRawScore, parseMaxScore, interpretResult } from './interpretation.js';

export const DEFAULT_LIMITS = { maxBytes: 2 * 1024 * 1024, maxRows: 5000 };
const ALLOWED_TYPES = ['', 'text/csv', 'text/plain', 'application/vnd.ms-excel', 'application/csv'];
const ISSUE_CAP = 5000;

export function normalizeIdentifier(text) {
  return normalizeKnecNumber(text);
}

export function normalizeText(text) {
  return String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function resultIdFor(assessmentId, studentId, competencyKey) {
  return `${assessmentId}::${studentId}::${competencyKey}`;
}

export function competencyKeyFor(text) {
  const key = normalizeText(text);
  return key === '' ? '_overall' : key;
}

export function checkImportFile(file, limits = DEFAULT_LIMITS) {
  const errors = [];
  const name = String(file?.name || '').toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    errors.push('Excel files are not supported yet. In Excel choose File > Save As > CSV UTF-8, then import that file.');
  } else if (name.endsWith('.pdf')) {
    errors.push('PDF files cannot be imported. Ask for the export as a CSV file, or enter the results by hand.');
  } else if (!name.endsWith('.csv')) {
    errors.push('Choose a .csv file exported from the KNEC portal.');
  }
  if (file && file.type && !ALLOWED_TYPES.includes(file.type)) {
    errors.push(`The file type "${file.type}" is not a CSV file.`);
  }
  if (!file || file.size === 0) {
    errors.push('The file is empty.');
  } else if (file.size > limits.maxBytes) {
    errors.push(`The file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${(limits.maxBytes / 1024 / 1024).toFixed(1)} MB.`);
  }
  return errors;
}

export function parseImportText(text, limits = DEFAULT_LIMITS) {
  if (String(text ?? '').includes('\u0000')) {
    throw new Error('The file does not look like a text CSV file.');
  }
  const parsed = parseCsv(text);
  if (!parsed.headers.length) {
    throw new Error('The file has no header row and no data rows.');
  }
  if (!parsed.rows.length) {
    throw new Error('The file has a header row but no learner rows.');
  }
  if (parsed.rows.length > limits.maxRows) {
    throw new Error(`The file has ${parsed.rows.length} rows. The limit is ${limits.maxRows} rows per import; split the file and import each part.`);
  }
  return parsed;
}

function parseSourceDate(text) {
  const value = String(text ?? '').trim();
  let year;
  let month;
  let day;
  let match = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
    [, year, month, day] = match;
  } else {
    match = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (!match) return null;
    [, day, month, year] = match;
  }
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return null;
  return date.toISOString().slice(0, 10);
}

function issue(rowNumber, severity, code, message, field = null) {
  return { rowNumber, severity, code, message, field };
}

export function analyseImport({ parsed, mapping, assessment, students, manualMatches = {} }) {
  const problems = mappingProblems(mapping);
  if (problems.length) {
    throw new Error(problems.join(' '));
  }

  const byKey = new Map();
  for (const student of students) {
    const key = normalizeIdentifier(student.knecNumber);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(student);
  }

  const method = assessment.scoringMethod || 'numeric';
  const levels = assessment.sourceKind === 'knec_import' ? [] : (assessment.performanceLevels || []);
  const cellOf = (row, field) => {
    const column = mapping[field];
    if (column === null || column === undefined) return '';
    return String(row.values[column] ?? '').trim();
  };

  const rows = parsed.rows.map(raw => {
    const issues = [];
    const rowNumber = raw.rowNumber;
    if (raw.malformed) issues.push(issue(rowNumber, 'blocking', 'malformed_row', `This row is malformed: ${raw.malformed}.`));

    const identifierText = cellOf(raw, 'identifier');
    const key = normalizeIdentifier(identifierText);
    if (!key) issues.push(issue(rowNumber, 'blocking', 'missing_identifier', 'The KNEC assessment number is blank.', 'identifier'));

    const manual = key ? manualMatches[key] : undefined;
    const candidates = key ? (byKey.get(key) || []) : [];
    let student = null;
    let matchStatus = 'unmatched';
    if (candidates.length === 1) {
      student = candidates[0];
      matchStatus = 'matched';
    } else if (candidates.length > 1) {
      student = candidates.find(candidate => candidate.id === manual) || null;
      matchStatus = student ? 'manual' : 'ambiguous';
      if (!student) issues.push(issue(rowNumber, 'blocking', 'ambiguous_match', `KNEC assessment number ${identifierText} matches ${candidates.length} learners. Choose the correct learner.`, 'identifier'));
    } else if (key) {
      student = students.find(candidate => candidate.id === manual) || null;
      matchStatus = student ? 'manual' : 'unmatched';
      if (!student) issues.push(issue(rowNumber, 'blocking', 'unmatched_identifier', `No learner in this school has KNEC assessment number ${identifierText}. Add it on the learner's record in Students, or correct the number in the file.`, 'identifier'));
    }

    if (student && assessment.classLabel && normalizeText(student.class) !== normalizeText(assessment.classLabel)) {
      issues.push(issue(rowNumber, 'blocking', 'outside_class', `${student.knecNumber} is in ${student.class}, not ${assessment.classLabel} for this assessment.`, 'identifier'));
    }

    const learnerName = cellOf(raw, 'learnerName');
    if (student && learnerName) {
      const registered = normalizeText(`${student.firstName} ${student.lastName}`);
      const reversed = normalizeText(`${student.lastName} ${student.firstName}`);
      if (normalizeText(learnerName) !== registered && normalizeText(learnerName) !== reversed) {
        issues.push(issue(rowNumber, 'warning', 'name_mismatch', `The name in the file differs from the register for ${student.knecNumber}. Check the KNEC assessment number.`, 'learnerName'));
      }
    }

    const subjectText = cellOf(raw, 'subject');
    if (subjectText && assessment.subject && normalizeText(subjectText) !== normalizeText(assessment.subject)) {
      issues.push(issue(rowNumber, 'blocking', 'metadata_mismatch', `The subject "${subjectText}" does not match this assessment (${assessment.subject}).`, 'subject'));
    }
    const assessmentText = cellOf(raw, 'assessmentCode');
    if (assessmentText && normalizeText(assessmentText) !== normalizeText(assessment.code) && normalizeText(assessmentText) !== normalizeText(assessment.title)) {
      issues.push(issue(rowNumber, 'blocking', 'metadata_mismatch', `The assessment "${assessmentText}" does not match this assessment (${assessment.code}).`, 'assessmentCode'));
    }

    const maxText = cellOf(raw, 'maxScore');
    const parsedMax = parseMaxScore(maxText);
    let effectiveMax = assessment.maxScore ?? null;
    if (!parsedMax.ok) {
      issues.push(issue(rowNumber, 'blocking', 'invalid_max', `The maximum score "${maxText}" is not a number.`, 'maxScore'));
    } else if (parsedMax.value !== null) {
      if (parsedMax.value <= 0) {
        issues.push(issue(rowNumber, 'blocking', 'invalid_max', 'The maximum score must be greater than zero.', 'maxScore'));
      } else if (effectiveMax !== null && parsedMax.value !== effectiveMax) {
        issues.push(issue(rowNumber, 'blocking', 'metadata_mismatch', `The maximum score ${parsedMax.value} does not match this assessment (${effectiveMax}).`, 'maxScore'));
      } else if (effectiveMax === null) {
        effectiveMax = parsedMax.value;
      }
    }

    const dateText = cellOf(raw, 'assessmentDate');
    if (dateText && !parseSourceDate(dateText)) {
      issues.push(issue(rowNumber, 'warning', 'unparsed_date', `The date "${dateText}" is not recognised and was not checked.`, 'assessmentDate'));
    }

    const scoreText = cellOf(raw, 'rawScore');
    const statusText = cellOf(raw, 'status');
    const levelText = cellOf(raw, 'performanceLevel');
    const competencyText = cellOf(raw, 'competency');

    let scoreStatus = null;
    let rawScore = null;
    if (scoreText) {
      const numeric = parseRawScore(scoreText);
      if (numeric.ok) {
        rawScore = numeric.value;
      } else {
        const fromScoreCell = normalizeStatus(scoreText);
        if (fromScoreCell.state) scoreStatus = fromScoreCell.state;
        else issues.push(issue(rowNumber, 'blocking', 'invalid_number', `The score "${scoreText}" is not a number.`, 'rawScore'));
      }
    }

    let statusState = null;
    const statusCell = normalizeStatus(statusText);
    if (statusCell.invalid) {
      issues.push(issue(rowNumber, 'blocking', 'unsupported_status', `The status "${statusText}" is not recognised. Use absent, exempt, not assessed or missing.`, 'status'));
    } else {
      statusState = statusCell.state;
    }
    if (statusState && scoreStatus && statusState !== scoreStatus) {
      issues.push(issue(rowNumber, 'blocking', 'conflicting_status', `The score column says "${scoreText}" and the status column says "${statusText}".`, 'status'));
    }
    const explicitStatus = statusState || scoreStatus;

    if (explicitStatus && rawScore !== null) {
      issues.push(issue(rowNumber, 'blocking', 'conflicting_status', `A score of ${rawScore} was given together with the status "${explicitStatus}".`, 'status'));
    }

    let state;
    if (explicitStatus) {
      state = explicitStatus;
    } else if (rawScore !== null) {
      state = 'assessed';
    } else if (method !== 'numeric' && levelText) {
      state = 'assessed';
    } else {
      state = 'missing';
      issues.push(issue(rowNumber, 'warning', method === 'levels' ? 'missing_level' : 'missing_score', 'No score or level was given. The result is recorded as missing, not zero.', method === 'levels' ? 'performanceLevel' : 'rawScore'));
    }

    if (state === 'assessed') {
      if (rawScore !== null && rawScore < 0) {
        issues.push(issue(rowNumber, 'blocking', 'out_of_range', `The score ${rawScore} is below zero.`, 'rawScore'));
      } else if (rawScore !== null && method !== 'levels') {
        if (effectiveMax === null || !(effectiveMax > 0)) {
          issues.push(issue(rowNumber, 'blocking', 'invalid_max', 'This assessment has no valid maximum score, so a percentage cannot be calculated.', 'maxScore'));
        } else if (rawScore > effectiveMax) {
          issues.push(issue(rowNumber, 'blocking', 'out_of_range', `The score ${rawScore} is above the maximum of ${effectiveMax}.`, 'rawScore'));
        }
      }
      if (levelText && levels.length && !levels.some(band => normalizeText(band.code) === normalizeText(levelText) || normalizeText(band.label) === normalizeText(levelText))) {
        issues.push(issue(rowNumber, 'blocking', 'unsupported_level', `The performance level "${levelText}" is not in this assessment's level scale.`, 'performanceLevel'));
      }
      if (method === 'levels' && !levelText) {
        issues.push(issue(rowNumber, 'warning', 'missing_level', 'No performance level was given. The result is recorded without a level.', 'performanceLevel'));
      }
    }

    const interpreted = interpretResult({
      state,
      rawScore,
      rawLevel: levelText,
      maxScore: effectiveMax,
      method,
      levels,
      competency: competencyText
    });
    if (interpreted.levelConsistency === 'mismatch') {
      issues.push(issue(rowNumber, 'warning', 'level_mismatch', 'The performance level in the file does not match the score band set for this assessment. The level from the file is kept.', 'performanceLevel'));
    }

    const competencyKey = competencyKeyFor(competencyText);
    return {
      rowNumber,
      identifier: identifierText,
      key,
      learnerName,
      studentId: student ? student.id : null,
      knecNumber: student ? student.knecNumber : identifierText,
      studentClass: student ? student.class : '',
      matchStatus,
      candidateIds: candidates.map(candidate => candidate.id),
      competency: competencyText,
      competencyKey,
      state,
      rawScoreText: scoreText,
      rawStatusText: statusText,
      rawLevelText: levelText,
      remarks: cellOf(raw, 'remarks'),
      rawScore: interpreted.rawScore,
      maxScore: interpreted.maxScore,
      percentage: interpreted.percentage,
      displayPercentage: interpreted.displayPercentage,
      percentageReason: interpreted.percentageReason,
      level: interpreted.level,
      levelConsistency: interpreted.levelConsistency,
      issues,
      duplicate: false,
      valid: false,
      resultKey: student ? resultIdFor(assessment.id, student.id, competencyKey) : null
    };
  });

  const seen = new Map();
  for (const row of rows) {
    if (!row.key) continue;
    const dupKey = `${row.key}|${row.competencyKey}`;
    seen.set(dupKey, (seen.get(dupKey) || 0) + 1);
  }
  for (const row of rows) {
    if (row.key && seen.get(`${row.key}|${row.competencyKey}`) > 1) {
      row.duplicate = true;
      row.issues.push(issue(row.rowNumber, 'blocking', 'duplicate_row', `KNEC assessment number ${row.identifier} appears more than once for this assessment and competency. Keep one row.`, 'identifier'));
    }
  }

  for (const row of rows) {
    row.valid = !row.issues.some(item => item.severity === 'blocking');
  }

  const allIssues = rows.flatMap(row => row.issues).slice(0, ISSUE_CAP);
  const count = predicate => rows.filter(predicate).length;
  const hasCode = (row, code) => row.issues.some(item => item.code === code);
  const summary = {
    totalRows: rows.length,
    blankRows: parsed.blankRows || 0,
    validRows: count(row => row.valid),
    invalidRows: count(row => !row.valid),
    matchedRows: count(row => row.matchStatus === 'matched' || row.matchStatus === 'manual'),
    unmatchedRows: count(row => row.matchStatus === 'unmatched'),
    ambiguousRows: count(row => row.matchStatus === 'ambiguous'),
    duplicateRows: count(row => row.duplicate),
    missingResults: count(row => row.state === 'missing'),
    invalidNumbers: count(row => hasCode(row, 'invalid_number')),
    outOfRange: count(row => hasCode(row, 'out_of_range')),
    missingIdentifiers: count(row => hasCode(row, 'missing_identifier') || hasCode(row, 'malformed_row')),
    metadataMismatches: count(row => hasCode(row, 'metadata_mismatch')),
    unsupportedStatus: count(row => hasCode(row, 'unsupported_status') || hasCode(row, 'conflicting_status')),
    unsupportedLevels: count(row => hasCode(row, 'unsupported_level')),
    outsideClass: count(row => hasCode(row, 'outside_class')),
    levelMismatches: count(row => row.levelConsistency === 'mismatch'),
    nameMismatches: count(row => hasCode(row, 'name_mismatch')),
    warningRows: count(row => row.issues.some(item => item.severity === 'warning')),
    duplicateHeaders: parsed.duplicateHeaders || []
  };

  return { rows, issues: allIssues, summary };
}

function equivalent(existing, row) {
  return existing.state === row.state
    && (existing.rawScore ?? null) === (row.rawScore ?? null)
    && (existing.maxScore ?? null) === (row.maxScore ?? null)
    && (existing.rawLevelText || '') === (row.rawLevelText || '')
    && (existing.levelCode || '') === (row.level ? row.level.code : '')
    && (existing.remarks || '') === (row.remarks || '')
    && (existing.competency || '') === (row.competency || '');
}

export function classifyAgainstExisting(analysis, existingResults, assessment) {
  const existingById = new Map(existingResults.map(result => [result.id, result]));
  const assessmentFinal = assessment.status === 'finalized';
  for (const row of analysis.rows) {
    if (!row.valid) {
      row.action = 'skip';
      continue;
    }
    const existing = existingById.get(row.resultKey);
    if (!existing) row.action = 'create';
    else if (equivalent(existing, row)) row.action = 'unchanged';
    else if (assessmentFinal || existing.reviewState === 'reviewed' || existing.reviewState === 'finalized') row.action = 'protected';
    else row.action = 'conflict';
    row.existingSnapshot = existing || null;
  }
  const count = action => analysis.rows.filter(row => row.action === action).length;
  analysis.plan = {
    willCreate: count('create'),
    unchanged: count('unchanged'),
    conflicts: count('conflict'),
    protected: count('protected'),
    skipped: count('skip')
  };
  return analysis;
}

export function planWrites(analysis, { decision = null, batchId, actorId, now, assessment }) {
  if (analysis.plan.conflicts > 0 && decision !== 'retain' && decision !== 'replace') {
    throw new Error(`${analysis.plan.conflicts} result(s) already exist with different values. Choose whether to keep the stored results or replace them before importing.`);
  }
  const writes = [];
  const revisions = [];
  const outcomes = [];
  for (const row of analysis.rows) {
    let outcome = row.action;
    if (row.action === 'create') {
      writes.push(buildResult(row, assessment, { batchId, now, revision: 1 }));
      outcome = 'created';
    } else if (row.action === 'conflict' && decision === 'replace') {
      const previous = row.existingSnapshot;
      const next = {
        ...buildResult(row, assessment, { batchId, now, revision: (previous.revision || 1) + 1 }),
        // Preserve the first KNEC-issued values as an immutable reference even
        // when a later official import replaces the current imported values.
        originalKnec: previous.originalKnec || {
          state: previous.state,
          rawScore: previous.rawScore ?? null,
          rawScoreText: previous.rawScoreText ?? '',
          maxScore: previous.maxScore ?? null,
          percentage: previous.percentage ?? null,
          levelCode: previous.levelCode ?? null,
          levelLabel: previous.levelLabel ?? null,
          levelProvenance: previous.levelProvenance ?? null,
          rawLevelText: previous.rawLevelText ?? '',
          sourceRow: previous.sourceRow ?? null,
          batchId: previous.batchId ?? null,
          importedAt: previous.importedAt || previous.updatedAt || null
        },
        // A replacement by a new official KNEC import is no longer an active
        // school correction. The prior correction remains in revision history.
        localCorrection: null
      };
      writes.push(next);
      revisions.push(buildRevision(previous, next, { actorId, now, batchId, reason: 'Replaced by import' }));
      outcome = 'replaced';
    } else if (row.action === 'conflict') {
      outcome = 'retained';
    } else if (row.action === 'skip') {
      outcome = 'skipped';
    } else if (row.action === 'protected') {
      outcome = 'protected';
    }
    outcomes.push({ rowNumber: row.rowNumber, outcome });
  }
  const tally = name => outcomes.filter(item => item.outcome === name).length;
  return {
    writes,
    revisions,
    outcomes,
    counts: {
      created: tally('created'),
      unchanged: tally('unchanged'),
      replaced: tally('replaced'),
      retained: tally('retained'),
      protected: tally('protected'),
      skipped: tally('skipped')
    }
  };
}

export function buildResult(row, assessment, { batchId, now, revision }) {
  return {
    id: row.resultKey,
    schoolId: assessment.schoolId,
    sourceKind: assessment.sourceKind || 'knec_import',
    assessmentId: assessment.id,
    studentId: row.studentId,
    knecNumber: row.knecNumber,
    competencyKey: row.competencyKey,
    competency: row.competency,
    state: row.state,
    rawScore: row.rawScore,
    rawScoreText: row.rawScoreText,
    rawStatusText: row.rawStatusText,
    maxScore: row.maxScore,
    percentage: row.percentage,
    percentageReason: row.percentageReason,
    levelCode: row.level ? row.level.code : null,
    levelLabel: row.level ? row.level.label : null,
    levelProvenance: row.level ? row.level.provenance : null,
    rawLevelText: row.rawLevelText,
    remarks: row.remarks,
    reviewState: 'imported',
    batchId,
    sourceRow: row.rowNumber,
    revision,
    updatedAt: now
  };
}

export function buildRevision(previous, next, { actorId, now, batchId, reason }) {
  return {
    resultId: next.id,
    schoolId: next.schoolId,
    assessmentId: next.assessmentId,
    studentId: next.studentId,
    action: 'replaced',
    reason,
    batchId,
    actorId,
    timestamp: now,
    previous: snapshotOf(previous),
    next: snapshotOf(next)
  };
}

function snapshotOf(result) {
  return {
    state: result.state,
    rawScore: result.rawScore ?? null,
    rawScoreText: result.rawScoreText ?? '',
    maxScore: result.maxScore ?? null,
    levelLabel: result.levelLabel ?? null,
    rawLevelText: result.rawLevelText ?? '',
    competency: result.competency ?? '',
    remarks: result.remarks ?? '',
    sourceKind: result.sourceKind ?? null,
    originalKnec: result.originalKnec ?? null,
    localCorrection: result.localCorrection ?? null,
    revision: result.revision ?? 1
  };
}

export function validationReportCsv(issues) {
  const header = ['Source row', 'Severity', 'Problem', 'Column', 'How to fix it'];
  const rows = issues.map(item => [item.rowNumber, item.severity, item.code, item.field || '', item.message]);
  return toCsv([header, ...rows]);
}

export function fieldLabel(key) {
  return FIELDS.find(field => field.key === key)?.label || key;
}
