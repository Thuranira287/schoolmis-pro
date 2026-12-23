import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, detectDelimiter, csvSafeValue, toCsv, toCsvCell } from '../www/core/csv.js';

describe('core/csv.js — reading', () => {
  test('parses a simple file with a header row', () => {
    const parsed = parseCsv('Adm No,Name,Score\n001,Amina,72\n002,Brian,55\n');
    assert.deepEqual(parsed.headers, ['Adm No', 'Name', 'Score']);
    assert.equal(parsed.rows.length, 2);
    assert.deepEqual(parsed.rows[0].values, ['001', 'Amina', '72']);
    assert.equal(parsed.rows[0].rowNumber, 2);
  });

  test('strips a UTF-8 byte-order mark so the first header is not corrupted', () => {
    const parsed = parseCsv('\uFEFFAdm No,Score\n001,50\n');
    assert.equal(parsed.headers[0], 'Adm No');
  });

  test('keeps commas inside quoted fields', () => {
    const parsed = parseCsv('Adm No,Name\n001,"Mwangi, Jane"\n');
    assert.deepEqual(parsed.rows[0].values, ['001', 'Mwangi, Jane']);
  });

  test('turns doubled quotes into a single quote character', () => {
    const parsed = parseCsv('Adm No,Remarks\n001,"She said ""well done"""\n');
    assert.equal(parsed.rows[0].values[1], 'She said "well done"');
  });

  test('keeps line breaks that sit inside a quoted field and reports the record start line', () => {
    const parsed = parseCsv('Adm No,Remarks\n001,"Line one\nLine two"\n002,ok\n');
    assert.equal(parsed.rows[0].values[1], 'Line one\nLine two');
    assert.equal(parsed.rows[1].rowNumber, 4);
  });

  test('accepts CRLF, LF and CR line endings', () => {
    assert.equal(parseCsv('A,B\r\n1,2\r\n3,4\r\n').rows.length, 2);
    assert.equal(parseCsv('A,B\n1,2\n3,4\n').rows.length, 2);
    assert.equal(parseCsv('A,B\r1,2\r3,4\r').rows.length, 2);
  });

  test('detects a semicolon delimiter used by some spreadsheet exports', () => {
    const parsed = parseCsv('Adm No;Score\n001;50\n');
    assert.equal(parsed.delimiter, ';');
    assert.deepEqual(parsed.rows[0].values, ['001', '50']);
  });

  test('detects a tab delimiter', () => {
    assert.equal(detectDelimiter('a\tb\tc\n1\t2\t3'), '\t');
  });

  test('counts blank lines and does not treat them as learner rows', () => {
    const parsed = parseCsv('Adm No,Score\n001,50\n\n,\n002,60\n');
    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.blankRows, 2);
  });

  test('flags a row with too few columns instead of dropping it', () => {
    const parsed = parseCsv('Adm No,Name,Score\n001,Amina\n');
    assert.equal(parsed.rows.length, 1);
    assert.match(parsed.rows[0].malformed, /expected 3 columns but found 2/);
  });

  test('flags a row with too many columns', () => {
    const parsed = parseCsv('Adm No,Score\n001,50,extra\n');
    assert.match(parsed.rows[0].malformed, /expected 2 columns but found 3/);
  });

  test('flags text after a closing quote as malformed', () => {
    const parsed = parseCsv('Adm No,Name\n001,"Amina"x\n');
    assert.match(parsed.rows[0].malformed, /after a closing quote/);
  });

  test('throws a plain error when a quoted value is never closed', () => {
    assert.throws(() => parseCsv('Adm No,Name\n001,"Amina\n002,Brian\n'), /never closed/);
  });

  test('an empty file gives no headers and no rows', () => {
    const parsed = parseCsv('');
    assert.deepEqual(parsed.headers, []);
    assert.deepEqual(parsed.rows, []);
  });

  test('reports duplicate header names without dropping columns', () => {
    const parsed = parseCsv('Score,Score,Adm No\n1,2,001\n');
    assert.deepEqual(parsed.duplicateHeaders, ['Score']);
    assert.equal(parsed.headers.length, 3);
  });

  test('fills blank header names with a column number', () => {
    const parsed = parseCsv('Adm No,,Score\n001,x,50\n');
    assert.equal(parsed.headers[1], 'Column 2');
  });
});

describe('core/csv.js — formula-injection mitigation on writing', () => {
  test('prefixes values that begin with a formula character', () => {
    assert.equal(csvSafeValue('=HYPERLINK("http://x")'), '\'=HYPERLINK("http://x")');
    assert.equal(csvSafeValue('+1+1'), '\'+1+1');
    assert.equal(csvSafeValue('-2+3'), '\'-2+3');
    assert.equal(csvSafeValue('@SUM(A1)'), '\'@SUM(A1)');
  });

  test('leaves ordinary text and numbers alone', () => {
    assert.equal(csvSafeValue('Amina Wanjiku'), 'Amina Wanjiku');
    assert.equal(csvSafeValue(-5), -5);
    assert.equal(csvSafeValue(72), 72);
    assert.equal(csvSafeValue(null), '');
  });

  test('quotes cells containing a comma, quote or line break and doubles inner quotes', () => {
    assert.equal(toCsvCell('a,b'), '"a,b"');
    assert.equal(toCsvCell('say "hi"'), '"say ""hi"""');
    assert.equal(toCsvCell('x\ny'), '"x\ny"');
  });

  test('writes a whole table with CRLF line endings and protects every cell', () => {
    const text = toCsv([['Name', 'Remark'], ['Amina', '=cmd|" /C calc"!A0'], ['Brian', 'ok']]);
    assert.equal(text, 'Name,Remark\r\nAmina,"\'=cmd|"" /C calc""!A0"\r\nBrian,ok');
  });

  test('round-trips a value through write then read without changing it', () => {
    const original = 'Mwangi, "J." — Form 2';
    const parsed = parseCsv(`Name\r\n${toCsvCell(original)}\r\n`);
    assert.equal(parsed.rows[0].values[0], original);
  });
});
