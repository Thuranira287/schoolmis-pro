import { RESULT_STATES } from './interpretation.js';
import { originalKnecForResult } from './provenance.js';

export const MIN_SAMPLE_FOR_RANKING = 5;
const OVERALL = '_overall';

const normalize = text => String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export function scaleKeyOf(assessment) {
  return assessment.scoringMethod === 'levels' ? 'levels' : `${assessment.scoringMethod}|${assessment.maxScore}`;
}

export function scaleLabelOf(assessment) {
  if (assessment.scoringMethod === 'levels') return 'Performance levels only';
  return `${assessment.scoringMethod === 'mixed' ? 'Score and level' : 'Score'} out of ${assessment.maxScore}`;
}

export function joinResults({ assessments, students, results }) {
  const assessmentById = new Map(assessments.map(item => [item.id, item]));
  const studentById = new Map(students.map(item => [item.id, item]));
  const rows = [];
  for (const result of results) {
    const assessment = assessmentById.get(result.assessmentId);
    const student = studentById.get(result.studentId);
    if (!assessment || !student) continue;
    const sourceKind = result.sourceKind || assessment.sourceKind || 'knec_import';
    rows.push({
      resultId: result.id,
      assessmentId: assessment.id,
      assessmentTitle: assessment.title,
      assessmentCode: assessment.code,
      assessmentStatus: assessment.status,
      assessmentDate: assessment.assessmentDate || '',
      academicYear: assessment.academicYear,
      term: assessment.term,
      subject: assessment.subject,
      classLabel: assessment.classLabel,
      scaleKey: scaleKeyOf(assessment),
      scaleLabel: scaleLabelOf(assessment),
      performanceLevels: assessment.performanceLevels || [],
      studentId: student.id,
      knecNumber: student.knecNumber || '',
      learnerName: `${student.firstName} ${student.lastName}`,
      studentClass: student.class,
      state: result.state,
      rawScore: result.rawScore ?? null,
      maxScore: result.maxScore ?? null,
      percentage: result.percentage ?? null,
      levelCode: result.levelCode ?? null,
      levelLabel: result.levelLabel ?? null,
      levelProvenance: result.levelProvenance ?? null,
      competency: result.competency || '',
      competencyKey: result.competencyKey || OVERALL,
      remarks: result.remarks || '',
      reviewState: result.reviewState || 'imported',
      sourceRow: result.sourceRow ?? null,
      batchId: result.batchId ?? null,
      sourceKind,
      originalKnec: originalKnecForResult(result, sourceKind),
      localCorrection: result.localCorrection || null,
      revision: result.revision ?? 1
    });
  }
  return rows;
}

export function filterAssessments(assessments, filters = {}) {
  return assessments.filter(item =>
    (!filters.academicYear || normalize(item.academicYear) === normalize(filters.academicYear)) &&
    (!filters.term || normalize(item.term) === normalize(filters.term)) &&
    (!filters.classLabel || normalize(item.classLabel) === normalize(filters.classLabel)) &&
    (!filters.subject || normalize(item.subject) === normalize(filters.subject)) &&
    (!filters.sourceKind || normalize(item.sourceKind || 'knec_import') === normalize(filters.sourceKind)) &&
    (!filters.assessmentId || item.id === filters.assessmentId) &&
    (!filters.status || item.status === filters.status)
  );
}

export function filterStudents(students, filters = {}) {
  return students.filter(item =>
    (!filters.classLabel || normalize(item.class) === normalize(filters.classLabel)) &&
    (!filters.studentId || item.id === filters.studentId)
  );
}

export function expectedLearners(assessment, students) {
  if (!assessment.classLabel) return students;
  return students.filter(student => normalize(student.class) === normalize(assessment.classLabel));
}

export function outcomeFor(rowsForPair) {
  if (!rowsForPair || !rowsForPair.length) return null;
  const overall = rowsForPair.find(row => row.competencyKey === OVERALL);
  if (overall) return overall;
  const assessed = rowsForPair.find(row => row.state === 'assessed');
  return assessed || rowsForPair[0];
}

export function buildPairs({ assessments, students, rows }) {
  const rowsByPair = new Map();
  for (const row of rows) {
    const key = `${row.assessmentId}::${row.studentId}`;
    if (!rowsByPair.has(key)) rowsByPair.set(key, []);
    rowsByPair.get(key).push(row);
  }
  const pairs = [];
  for (const assessment of assessments) {
    for (const student of expectedLearners(assessment, students)) {
      const outcome = outcomeFor(rowsByPair.get(`${assessment.id}::${student.id}`));
      pairs.push({
        assessmentId: assessment.id,
        assessmentTitle: assessment.title,
        sourceKind: assessment.sourceKind || 'knec_import',
        assessmentDate: assessment.assessmentDate || '',
        assessmentStatus: assessment.status,
        scaleKey: scaleKeyOf(assessment),
        performanceLevels: assessment.performanceLevels || [],
        academicYear: assessment.academicYear,
        term: assessment.term,
        subject: assessment.subject,
        classLabel: assessment.classLabel,
        studentId: student.id,
        knecNumber: student.knecNumber || '',
        learnerName: `${student.firstName} ${student.lastName}`,
        state: outcome ? outcome.state : 'missing',
        hasRecord: Boolean(outcome),
        percentage: outcome ? outcome.percentage : null,
        levelCode: outcome ? outcome.levelCode : null,
        levelLabel: outcome ? outcome.levelLabel : null,
        row: outcome
      });
    }
  }
  return pairs;
}

export function statsOf(values) {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return { n: 0, mean: null, median: null, min: null, max: null };
  const sum = sorted.reduce((total, value) => total + value, 0);
  const middle = Math.floor(n / 2);
  const median = n % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { n, mean: sum / n, median, min: sorted[0], max: sorted[n - 1] };
}

export const DISTRIBUTION_BANDS = Array.from({ length: 10 }, (_, index) => ({
  label: index === 9 ? '90-100' : `${index * 10}-${index * 10 + 9}`,
  min: index * 10,
  max: index === 9 ? 100 : index * 10 + 9.999999
}));

export function distributionOf(percentages) {
  return DISTRIBUTION_BANDS.map(band => ({
    label: band.label,
    count: percentages.filter(value => value >= band.min && value <= band.max).length
  }));
}

export function summarizePairs(pairs) {
  const counts = Object.fromEntries(RESULT_STATES.map(state => [state, 0]));
  for (const pair of pairs) counts[pair.state] = (counts[pair.state] || 0) + 1;
  const expected = pairs.length;
  const assessed = counts.assessed;
  const percentages = pairs
    .filter(pair => pair.state === 'assessed' && pair.percentage !== null)
    .map(pair => pair.percentage);
  const levelCounts = {};
  for (const pair of pairs) {
    if (pair.state !== 'assessed') continue;
    const label = pair.levelLabel || 'No level recorded';
    levelCounts[label] = (levelCounts[label] || 0) + 1;
  }
  const learnerIds = new Set(pairs.map(pair => pair.studentId));
  const assessedLearnerIds = new Set(pairs.filter(pair => pair.state === 'assessed').map(pair => pair.studentId));
  return {
    expected,
    assessed,
    missing: counts.missing,
    absent: counts.absent,
    exempt: counts.exempt,
    notAssessed: counts.not_assessed,
    incomplete: expected - assessed,
    completionRate: expected ? assessed / expected : null,
    learnersExpected: learnerIds.size,
    learnersAssessed: assessedLearnerIds.size,
    percentStats: statsOf(percentages),
    distribution: distributionOf(percentages),
    levelCounts,
  };
}

export function groupPairs(pairs, keyOf) {
  const groups = new Map();
  for (const pair of pairs) {
    const key = keyOf(pair);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pair);
  }
  return [...groups.entries()]
    .map(([key, items]) => ({ key, ...summarizePairs(items) }))
    .sort((a, b) => String(a.key).localeCompare(String(b.key)));
}

export function subjectComparison(pairs) {
  return groupPairs(pairs, pair => pair.subject);
}

export function classComparison(pairs) {
  return groupPairs(pairs, pair => pair.classLabel);
}

export function competencySummary(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.competencyKey === OVERALL) continue;
    const key = row.competency || row.competencyKey;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const summaries = [...groups.entries()].map(([competency, items]) => {
    const assessed = items.filter(item => item.state === 'assessed');
    const percentages = assessed.map(item => item.percentage).filter(value => value !== null);
    const levelCounts = {};
    for (const item of assessed) {
      const label = item.levelLabel || 'No level recorded';
      levelCounts[label] = (levelCounts[label] || 0) + 1;
    }
    const stats = statsOf(percentages);
    return {
      competency,
      observations: items.length,
      assessed: assessed.length,
      notAssessed: items.length - assessed.length,
      mean: stats.mean,
      levelCounts,
      rankable: assessed.length >= MIN_SAMPLE_FOR_RANKING && stats.mean !== null
    };
  });
  const ranked = summaries.filter(item => item.rankable).sort((a, b) => b.mean - a.mean);
  return {
    competencies: summaries.sort((a, b) => a.competency.localeCompare(b.competency)),
    strengths: ranked.slice(0, 3),
    gaps: ranked.length >= 2 ? [...ranked].reverse().slice(0, 3) : [],
    insufficientData: summaries.filter(item => !item.rankable).map(item => item.competency)
  };
}

export function trendAnalysis(assessments, pairs) {
  const byScale = new Map();
  for (const assessment of assessments) {
    const scaleKey = scaleKeyOf(assessment);
    if (!byScale.has(scaleKey)) byScale.set(scaleKey, { label: scaleLabelOf(assessment), items: [] });
    byScale.get(scaleKey).items.push(assessment);
  }
  const comparable = [];
  const notComparable = [];
  for (const [scaleKey, scale] of byScale.entries()) {
    const items = scale.items.slice().sort((a, b) => String(a.assessmentDate).localeCompare(String(b.assessmentDate)));
    const points = items.map(assessment => {
      const summary = summarizePairs(pairs.filter(pair => pair.assessmentId === assessment.id));
      return {
        assessmentId: assessment.id,
        title: assessment.title,
        date: assessment.assessmentDate || '',
        expected: summary.expected,
        assessed: summary.assessed,
        completionRate: summary.completionRate,
        mean: summary.percentStats.mean
      };
    });
    const series = { scaleKey, scaleLabel: scale.label, points };
    if (items.length >= 2) comparable.push(series);
    else notComparable.push(series);
  }
  return { comparable, notComparable };
}

export function followUpList(pairs) {
  const byLearner = new Map();
  for (const pair of pairs) {
    if (!byLearner.has(pair.studentId)) {
      byLearner.set(pair.studentId, { studentId: pair.studentId, knecNumber: pair.knecNumber, learnerName: pair.learnerName, incomplete: 0, lowestBand: 0 });
    }
    const entry = byLearner.get(pair.studentId);
    if (pair.state !== 'assessed') entry.incomplete += 1;
    const lowest = pair.performanceLevels[0];
    if (pair.state === 'assessed' && lowest && pair.levelCode !== null && pair.levelCode === lowest.code) entry.lowestBand += 1;
  }
  return [...byLearner.values()]
    .filter(entry => entry.incomplete > 0 || entry.lowestBand > 0)
    .map(entry => ({
      ...entry,
      reasons: [
        ...(entry.incomplete ? [`${entry.incomplete} incomplete result(s)`] : []),
        ...(entry.lowestBand ? [`${entry.lowestBand} result(s) in the lowest configured band`] : [])
      ]
    }))
    .sort((a, b) => a.learnerName.localeCompare(b.learnerName));
}

export function learnerHistory(rows, studentId) {
  const own = rows
    .filter(row => row.studentId === studentId)
    .sort((a, b) => String(a.assessmentDate).localeCompare(String(b.assessmentDate)) || a.assessmentTitle.localeCompare(b.assessmentTitle));
  const subjects = new Map();
  for (const row of own) {
    if (row.state !== 'assessed' || row.percentage === null || row.competencyKey !== OVERALL) continue;
    if (!subjects.has(row.subject)) subjects.set(row.subject, []);
    subjects.get(row.subject).push(row);
  }
  const progress = [];
  for (const [subject, items] of subjects.entries()) {
    const sameScale = items.filter(item => item.scaleKey === items[0].scaleKey);
    if (sameScale.length >= 2) {
      const first = sameScale[0].percentage;
      const last = sameScale[sameScale.length - 1].percentage;
      progress.push({ subject, from: first, to: last, change: last - first, comparedCount: sameScale.length });
    }
  }
  return {
    results: own,
    incomplete: own.filter(row => row.state !== 'assessed'),
    progress
  };
}
