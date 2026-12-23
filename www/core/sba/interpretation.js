export const RESULT_STATES = ['assessed', 'missing', 'absent', 'exempt', 'not_assessed'];
export const SCORING_METHODS = ['numeric', 'levels', 'mixed'];
export const PROVENANCE = { IMPORTED: 'imported', CONFIGURED: 'configured', DERIVED: 'derived', OFFICIAL: 'official' };

const STATE_LABELS = {
  assessed: 'Assessed',
  missing: 'Missing (no result recorded)',
  absent: 'Absent',
  exempt: 'Exempt',
  not_assessed: 'Not assessed'
};

const STATUS_ALIASES = {
  absent: ['absent', 'ab'],
  exempt: ['exempt', 'ex'],
  not_assessed: ['not assessed', 'not_assessed', 'na', 'n/a'],
  missing: ['missing', 'not recorded']
};

const NUMBER_PATTERN = /^-?\d+(\.\d+)?$/;

export function stateLabel(state) {
  return STATE_LABELS[state] || 'Invalid';
}

export function normalizeStatus(text) {
  const cleaned = String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (cleaned === '') return { state: null };
  for (const [state, aliases] of Object.entries(STATUS_ALIASES)) {
    if (aliases.includes(cleaned)) return { state };
  }
  return { invalid: true };
}

export function parseRawScore(text) {
  const cleaned = String(text ?? '').trim();
  if (cleaned === '') return { value: null, ok: true };
  if (!NUMBER_PATTERN.test(cleaned)) return { value: null, ok: false };
  return { value: Number(cleaned), ok: true };
}

export function parseMaxScore(text) {
  const parsed = parseRawScore(text);
  if (!parsed.ok) return { value: null, ok: false };
  if (parsed.value === null) return { value: null, ok: true };
  return { value: parsed.value, ok: true };
}

export function percentageFor(rawScore, maxScore) {
  if (rawScore === null || rawScore === undefined) return { value: null, reason: 'no_score' };
  if (!Number.isFinite(maxScore) || !(maxScore > 0)) return { value: null, reason: 'invalid_max' };
  if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > maxScore) return { value: null, reason: 'out_of_range' };
  return { value: (rawScore * 100) / maxScore, reason: null };
}

export function displayPercentage(value) {
  return value === null || value === undefined ? null : Math.round(value * 10) / 10;
}

export function validateLevels(levels) {
  const errors = [];
  if (!Array.isArray(levels) || levels.length === 0) return errors;
  const codes = new Set();
  levels.forEach((level, index) => {
    if (!level.code || !String(level.code).trim()) errors.push(`Band ${index + 1} needs a code.`);
    if (!level.label || !String(level.label).trim()) errors.push(`Band ${index + 1} needs a label.`);
    if (codes.has(level.code)) errors.push(`Band code "${level.code}" is used more than once.`);
    codes.add(level.code);
    if (!Number.isFinite(level.minPercent) || level.minPercent < 0 || level.minPercent > 100) {
      errors.push(`Band "${level.code}" needs a lower bound between 0 and 100.`);
    }
    if (index > 0 && Number.isFinite(level.minPercent) && level.minPercent <= levels[index - 1].minPercent) {
      errors.push(`Band "${level.code}" must start above the band before it.`);
    }
  });
  if (levels[0] && levels[0].minPercent !== 0) errors.push('The first band must start at 0.');
  return errors;
}

export function parseLevelsText(text) {
  return String(text ?? '')
    .split(/\r\n|\n|\r/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const parts = line.split('|').map(part => part.trim());
      return { code: parts[0] || '', label: parts[1] || '', minPercent: parts[2] === undefined || parts[2] === '' ? NaN : Number(parts[2]) };
    });
}

export function formatLevelsText(levels) {
  return (levels || []).map(level => `${level.code} | ${level.label} | ${level.minPercent}`).join('\n');
}

export function bandForPercentage(percentage, levels) {
  if (percentage === null || percentage === undefined || !levels || !levels.length) return null;
  let found = null;
  for (const level of levels) {
    if (percentage >= level.minPercent) found = level;
  }
  return found;
}

export function matchConfiguredLevel(sourceLevel, levels) {
  const wanted = String(sourceLevel ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!wanted || !levels || !levels.length) return null;
  return levels.find(level =>
    String(level.code).trim().toLowerCase() === wanted ||
    String(level.label).trim().toLowerCase() === wanted
  ) || null;
}

export function interpretResult(input) {
  const state = input.state || 'missing';
  const method = input.method || 'numeric';
  const rawScore = state === 'assessed' ? (input.rawScore ?? null) : null;
  const maxScore = input.maxScore ?? null;
  const usesPercentage = method !== 'levels';

  let percentage = null;
  let percentageReason = null;
  if (state !== 'assessed') {
    percentageReason = 'not_assessed';
  } else if (!usesPercentage) {
    percentageReason = 'levels_only_scale';
  } else {
    const computed = percentageFor(rawScore, maxScore);
    percentage = computed.value;
    percentageReason = computed.reason;
  }

  const importedLevel = String(input.rawLevel ?? '').trim();
  let level = null;
  let consistency = 'not_checked';
  const configuredBand = usesPercentage ? bandForPercentage(percentage, input.levels) : null;
  if (state === 'assessed' && importedLevel) {
    const matched = matchConfiguredLevel(importedLevel, input.levels);
    level = { code: matched ? matched.code : importedLevel, label: matched ? matched.label : importedLevel, provenance: PROVENANCE.IMPORTED };
    if (configuredBand && matched) consistency = matched.code === configuredBand.code ? 'ok' : 'mismatch';
  } else if (state === 'assessed' && configuredBand) {
    level = { code: configuredBand.code, label: configuredBand.label, provenance: PROVENANCE.CONFIGURED };
  }

  return {
    state,
    stateLabel: stateLabel(state),
    countsAsAssessed: state === 'assessed',
    rawScore,
    maxScore,
    percentage,
    displayPercentage: displayPercentage(percentage),
    percentageProvenance: percentage === null ? null : PROVENANCE.DERIVED,
    percentageReason,
    level,
    levelConsistency: consistency,
    competency: input.competency || ''
  };
}
