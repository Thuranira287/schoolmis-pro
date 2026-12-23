const DELIMITER_CANDIDATES = [',', ';', '\t'];
const FORMULA_START = /^[=+\-@\t\r]/;

export function detectDelimiter(text) {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).find(line => line.trim() !== '') || '';
  let best = ',';
  let bestCount = 0;
  for (const candidate of DELIMITER_CANDIDATES) {
    const count = firstLine.split(candidate).length - 1;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

export function parseCsv(text, { delimiter } = {}) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const sep = delimiter || detectDelimiter(source);
  const records = [];
  let fields = [];
  let field = '';
  let inQuotes = false;
  let quoteStartLine = 0;
  let fieldWasQuoted = false;
  let afterClosingQuote = false;
  let line = 1;
  let recordLine = 1;
  let recordMalformed = null;

  const endField = () => {
    fields.push(field);
    field = '';
    fieldWasQuoted = false;
    afterClosingQuote = false;
  };
  const endRecord = () => {
    endField();
    records.push({ rowNumber: recordLine, values: fields, malformed: recordMalformed });
    fields = [];
    recordMalformed = null;
  };

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterClosingQuote = true;
        }
      } else {
        if (ch === '\n') line++;
        if (ch === '\r' && source[i + 1] !== '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '' && !fieldWasQuoted) {
      inQuotes = true;
      fieldWasQuoted = true;
      quoteStartLine = line;
      continue;
    }
    if (afterClosingQuote && ch !== sep && ch !== '\n' && ch !== '\r') {
      recordMalformed = recordMalformed || `unexpected text after a closing quote on line ${line}`;
      field += ch;
      continue;
    }
    if (ch === sep) {
      endField();
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      endRecord();
      if (ch === '\r' && source[i + 1] === '\n') i++;
      line++;
      recordLine = line;
      continue;
    }
    field += ch;
  }

  if (inQuotes) {
    throw new Error(`The file is malformed: a quoted value that starts on line ${quoteStartLine} is never closed.`);
  }
  if (field !== '' || fields.length > 0 || fieldWasQuoted) endRecord();

  let blankRows = 0;
  const meaningful = [];
  for (const record of records) {
    const isBlank = record.values.every(value => value.trim() === '') && !record.malformed;
    if (isBlank) blankRows++;
    else meaningful.push(record);
  }
  if (!meaningful.length) {
    return { delimiter: sep, headers: [], rows: [], blankRows, duplicateHeaders: [] };
  }

  const headers = meaningful[0].values.map((value, index) => value.trim() || `Column ${index + 1}`);
  const seen = new Map();
  const duplicateHeaders = [];
  for (const header of headers) {
    const key = header.toLowerCase();
    if (seen.has(key)) duplicateHeaders.push(header);
    seen.set(key, true);
  }

  const rows = meaningful.slice(1).map(record => {
    let malformed = record.malformed;
    if (!malformed && record.values.length !== headers.length) {
      malformed = `expected ${headers.length} columns but found ${record.values.length}`;
    }
    return { rowNumber: record.rowNumber, values: record.values, malformed };
  });

  return { delimiter: sep, headers, rows, blankRows, duplicateHeaders };
}

export function csvSafeValue(value) {
  if (typeof value === 'number') return value;
  const text = value == null ? '' : String(value);
  return FORMULA_START.test(text) ? `'${text}` : text;
}

export function toCsvCell(value) {
  const safe = csvSafeValue(value);
  if (typeof safe === 'number') return String(safe);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows) {
  return rows.map(row => row.map(toCsvCell).join(',')).join('\r\n');
}
