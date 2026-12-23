export const FIELDS = [
  { key: 'identifier', label: 'KNEC assessment number', required: true, aliases: ['knec assessment number', 'knec assessment no', 'knec assessment', 'knec number', 'knec no', 'assessment number', 'assessment no'] },
  { key: 'learnerName', label: 'Learner name', required: false, aliases: ['learner name', 'student name', 'name', 'full name', 'names'] },
  { key: 'classGrade', label: 'Grade or class', required: false, aliases: ['class', 'grade or class', 'stream', 'form', 'class name'] },
  { key: 'subject', label: 'Subject or learning area', required: false, aliases: ['subject', 'learning area', 'learning area name', 'subject name'] },
  { key: 'assessmentCode', label: 'Assessment name or code', required: false, aliases: ['assessment code', 'assessment name', 'assessment', 'assessment id', 'test', 'test name', 'test code'] },
  { key: 'rawScore', label: 'Raw score', required: false, aliases: ['score', 'raw score', 'marks', 'mark', 'points', 'total score'] },
  { key: 'maxScore', label: 'Maximum score', required: false, aliases: ['max score', 'maximum score', 'max', 'out of', 'total marks', 'maximum marks'] },
  { key: 'performanceLevel', label: 'Performance level', required: false, aliases: ['performance level', 'level', 'rating', 'achievement level', 'grade'] },
  { key: 'competency', label: 'Competency or strand', required: false, aliases: ['competency', 'strand', 'sub strand', 'learning outcome', 'competency code', 'indicator'] },
  { key: 'assessmentDate', label: 'Assessment date', required: false, aliases: ['date', 'assessment date', 'date assessed'] },
  { key: 'status', label: 'Missing or absence status', required: false, aliases: ['status', 'result status', 'absence', 'absent', 'missing'] },
  { key: 'remarks', label: 'Remarks or teacher comment', required: false, aliases: ['remarks', 'remark', 'comment', 'comments', 'teacher comment', 'teacher remarks'] }
];

const RESULT_FIELDS = ['rawScore', 'performanceLevel', 'status'];

export function normalizeHeader(header) {
  return String(header ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function suggestMapping(headers) {
  const used = new Set();
  const mapping = {};
  for (const field of FIELDS) {
    mapping[field.key] = null;
    const normalizedAliases = field.aliases.map(normalizeHeader);
    const index = headers.findIndex((header, position) =>
      !used.has(position) && normalizedAliases.includes(normalizeHeader(header))
    );
    if (index !== -1) {
      mapping[field.key] = index;
      used.add(index);
    }
  }
  return { mapping };
}

export function mappingProblems(mapping) {
  const problems = [];
  if (mapping.identifier === null || mapping.identifier === undefined) {
    problems.push('Map the KNEC assessment number. It is required to match every row to a learner.');
  }
  if (!RESULT_FIELDS.some(key => mapping[key] !== null && mapping[key] !== undefined)) {
    problems.push('Map at least one of raw score, performance level, or status so each row has a result.');
  }
  const used = new Map();
  for (const field of FIELDS) {
    const column = mapping[field.key];
    if (column === null || column === undefined) continue;
    if (used.has(column)) {
      problems.push(`The same column is mapped to both ${used.get(column)} and ${field.label}.`);
    } else {
      used.set(column, field.label);
    }
  }
  return problems;
}

export function profileFromMapping(mapping, headers) {
  const byField = {};
  for (const field of FIELDS) {
    const column = mapping[field.key];
    byField[field.key] = column === null || column === undefined ? null : headers[column];
  }
  return { headers: byField };
}

export function mappingFromProfile(profile, headers) {
  const mapping = {};
  const missingHeaders = [];
  for (const field of FIELDS) {
    const name = profile?.headers?.[field.key];
    if (!name) {
      mapping[field.key] = null;
      continue;
    }
    const index = headers.findIndex(header => normalizeHeader(header) === normalizeHeader(name));
    if (index === -1) {
      mapping[field.key] = null;
      missingHeaders.push(name);
    } else {
      mapping[field.key] = index;
    }
  }
  return { mapping, missingHeaders };
}
