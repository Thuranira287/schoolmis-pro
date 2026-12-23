import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  percentageFor, displayPercentage, normalizeStatus, parseRawScore, parseMaxScore,
  validateLevels, parseLevelsText, formatLevelsText, bandForPercentage, matchConfiguredLevel,
  interpretResult, PROVENANCE
} from '../www/core/sba/interpretation.js';

const BANDS = [
  { code: 'BE', label: 'Below Expectation', minPercent: 0 },
  { code: 'AE', label: 'Approaching Expectation', minPercent: 21 },
  { code: 'ME', label: 'Meeting Expectation', minPercent: 41 },
  { code: 'EE', label: 'Exceeding Expectation', minPercent: 75 }
];

describe('core/sba/interpretation.js — percentages', () => {
  test('a score of zero is an assessed 0%, not a missing result', () => {
    const result = percentageFor(0, 40);
    assert.equal(result.value, 0);
    assert.equal(result.reason, null);
  });

  test('a full score is exactly 100%', () => {
    assert.equal(percentageFor(40, 40).value, 100);
  });

  test('16 of 40 is exactly 40%, not 40.00000000000001', () => {
    assert.equal(percentageFor(16, 40).value, 40);
  });

  test('a score above the maximum has no percentage and says why', () => {
    assert.deepEqual(percentageFor(41, 40), { value: null, reason: 'out_of_range' });
  });

  test('a negative score has no percentage', () => {
    assert.deepEqual(percentageFor(-1, 40), { value: null, reason: 'out_of_range' });
  });

  test('a zero maximum is an invalid denominator, never a division by zero', () => {
    assert.deepEqual(percentageFor(5, 0), { value: null, reason: 'invalid_max' });
  });

  test('a missing or non-finite maximum is an invalid denominator', () => {
    assert.equal(percentageFor(5, null).reason, 'invalid_max');
    assert.equal(percentageFor(5, Number.NaN).reason, 'invalid_max');
    assert.equal(percentageFor(5, Infinity).reason, 'invalid_max');
  });

  test('a blank score has no percentage and is reported as no score', () => {
    assert.deepEqual(percentageFor(null, 40), { value: null, reason: 'no_score' });
  });

  test('display rounds to one decimal place without changing the stored value', () => {
    assert.equal(displayPercentage(66.666), 66.7);
    assert.equal(displayPercentage(null), null);
  });
});

describe('core/sba/interpretation.js — status and score cells', () => {
  test('recognises absence, exemption, not assessed and missing spellings', () => {
    assert.equal(normalizeStatus('Absent').state, 'absent');
    assert.equal(normalizeStatus('  AB ').state, 'absent');
    assert.equal(normalizeStatus('Exempt').state, 'exempt');
    assert.equal(normalizeStatus('N/A').state, 'not_assessed');
    assert.equal(normalizeStatus('not assessed').state, 'not_assessed');
    assert.equal(normalizeStatus('Missing').state, 'missing');
  });

  test('a blank status means no status was given', () => {
    assert.deepEqual(normalizeStatus('   '), { state: null });
  });

  test('an unknown status is invalid, not guessed', () => {
    assert.deepEqual(normalizeStatus('Maybe'), { invalid: true });
  });

  test('parses plain decimal scores and rejects anything else', () => {
    assert.deepEqual(parseRawScore('72'), { value: 72, ok: true });
    assert.deepEqual(parseRawScore('0'), { value: 0, ok: true });
    assert.deepEqual(parseRawScore('0.5'), { value: 0.5, ok: true });
    assert.deepEqual(parseRawScore(''), { value: null, ok: true });
    assert.equal(parseRawScore('abc').ok, false);
    assert.equal(parseRawScore('1,5').ok, false);
    assert.equal(parseRawScore('45%').ok, false);
  });

  test('parses a maximum score the same way', () => {
    assert.deepEqual(parseMaxScore('50'), { value: 50, ok: true });
    assert.deepEqual(parseMaxScore(''), { value: null, ok: true });
    assert.equal(parseMaxScore('fifty').ok, false);
  });
});

describe('core/sba/interpretation.js — school-configured bands', () => {
  test('a band table must start at 0 and rise strictly', () => {
    assert.deepEqual(validateLevels(BANDS), []);
    assert.match(validateLevels([{ code: 'A', label: 'A', minPercent: 5 }])[0], /start at 0/);
    assert.match(validateLevels([
      { code: 'A', label: 'A', minPercent: 0 },
      { code: 'B', label: 'B', minPercent: 0 }
    ]).join(' '), /must start above/);
  });

  test('a band code can be used only once', () => {
    const errors = validateLevels([
      { code: 'A', label: 'A', minPercent: 0 },
      { code: 'A', label: 'Again', minPercent: 50 }
    ]);
    assert.match(errors.join(' '), /used more than once/);
  });

  test('a lower bound outside 0-100 is rejected', () => {
    assert.match(validateLevels([{ code: 'A', label: 'A', minPercent: 0 }, { code: 'B', label: 'B', minPercent: 120 }]).join(' '), /between 0 and 100/);
  });

  test('bands are read from typed text and written back the same way', () => {
    const parsed = parseLevelsText('BE | Below | 0\nAE | Approaching | 21\n\nME | Meeting | 41');
    assert.equal(parsed.length, 3);
    assert.deepEqual(parsed[1], { code: 'AE', label: 'Approaching', minPercent: 21 });
    assert.equal(formatLevelsText(parsed), 'BE | Below | 0\nAE | Approaching | 21\nME | Meeting | 41');
  });

  test('boundary values land in the band whose lower bound they reach', () => {
    assert.equal(bandForPercentage(0, BANDS).code, 'BE');
    assert.equal(bandForPercentage(20.99, BANDS).code, 'BE');
    assert.equal(bandForPercentage(21, BANDS).code, 'AE');
    assert.equal(bandForPercentage(40.99, BANDS).code, 'AE');
    assert.equal(bandForPercentage(41, BANDS).code, 'ME');
    assert.equal(bandForPercentage(74.99, BANDS).code, 'ME');
    assert.equal(bandForPercentage(75, BANDS).code, 'EE');
    assert.equal(bandForPercentage(100, BANDS).code, 'EE');
  });

  test('no band is returned when there is no percentage or no band table', () => {
    assert.equal(bandForPercentage(null, BANDS), null);
    assert.equal(bandForPercentage(50, []), null);
  });

  test('matches a configured level by code or label, ignoring case and extra spaces', () => {
    assert.equal(matchConfiguredLevel(' me ', BANDS).code, 'ME');
    assert.equal(matchConfiguredLevel('meeting   expectation', BANDS).code, 'ME');
    assert.equal(matchConfiguredLevel('Meeting Expectation', BANDS).code, 'ME');
    assert.equal(matchConfiguredLevel('Unknown', BANDS), null);
  });
});

describe('core/sba/interpretation.js — interpreting one result', () => {
  test('a blank score is a missing result: no percentage, no level, never zero', () => {
    const result = interpretResult({ state: 'missing', rawScore: null, maxScore: 50, method: 'numeric', levels: BANDS });
    assert.equal(result.state, 'missing');
    assert.equal(result.percentage, null);
    assert.equal(result.level, null);
    assert.equal(result.countsAsAssessed, false);
  });

  test('absent, exempt and not-assessed results carry no score', () => {
    for (const state of ['absent', 'exempt', 'not_assessed']) {
      const result = interpretResult({ state, rawScore: null, maxScore: 50, method: 'numeric', levels: BANDS });
      assert.equal(result.percentage, null);
      assert.equal(result.countsAsAssessed, false);
    }
  });

  test('a zero score is assessed and gives 0% with the band for 0', () => {
    const result = interpretResult({ state: 'assessed', rawScore: 0, maxScore: 50, method: 'numeric', levels: BANDS });
    assert.equal(result.countsAsAssessed, true);
    assert.equal(result.percentage, 0);
    assert.equal(result.level.code, 'BE');
    assert.equal(result.level.provenance, PROVENANCE.CONFIGURED);
  });

  test('a percentage is marked as derived mathematically, and the band as configured', () => {
    const result = interpretResult({ state: 'assessed', rawScore: 40, maxScore: 50, method: 'numeric', levels: BANDS });
    assert.equal(result.percentage, 80);
    assert.equal(result.percentageProvenance, PROVENANCE.DERIVED);
    assert.equal(result.level.code, 'EE');
  });

  test('with no band table, a numeric result has a percentage but no level', () => {
    const result = interpretResult({ state: 'assessed', rawScore: 40, maxScore: 50, method: 'numeric', levels: [] });
    assert.equal(result.percentage, 80);
    assert.equal(result.level, null);
  });

  test('a levels-only assessment never gets a percentage and keeps the imported level', () => {
    const result = interpretResult({ state: 'assessed', rawLevel: 'Meeting Expectation', method: 'levels', levels: BANDS });
    assert.equal(result.percentage, null);
    assert.equal(result.percentageReason, 'levels_only_scale');
    assert.equal(result.level.provenance, PROVENANCE.IMPORTED);
    assert.equal(result.level.code, 'ME');
  });

  test('a mixed assessment that disagrees with its own band table is flagged, and the imported level is kept', () => {
    const result = interpretResult({ state: 'assessed', rawScore: 30, maxScore: 40, rawLevel: 'EE', method: 'mixed', levels: BANDS });
    assert.equal(result.percentage, 75);
    assert.equal(result.level.provenance, PROVENANCE.IMPORTED);
    assert.equal(result.level.code, 'EE');
    assert.equal(result.levelConsistency, 'ok');
    const disagree = interpretResult({ state: 'assessed', rawScore: 30, maxScore: 40, rawLevel: 'BE', method: 'mixed', levels: BANDS });
    assert.equal(disagree.levelConsistency, 'mismatch');
    assert.equal(disagree.level.code, 'BE');
  });

  test('an imported level that is not in the school table is kept as written', () => {
    const result = interpretResult({ state: 'assessed', rawScore: 10, maxScore: 50, rawLevel: 'Outstanding', method: 'mixed', levels: BANDS });
    assert.equal(result.level.code, 'Outstanding');
    assert.equal(result.level.provenance, PROVENANCE.IMPORTED);
    assert.equal(result.levelConsistency, 'not_checked');
  });

  test('an invalid maximum gives no percentage even when a score exists', () => {
    const result = interpretResult({ state: 'assessed', rawScore: 10, maxScore: 0, method: 'numeric', levels: BANDS });
    assert.equal(result.percentage, null);
    assert.equal(result.percentageReason, 'invalid_max');
  });

  test('the official provenance is never assigned by this code', () => {
    const results = [
      interpretResult({ state: 'assessed', rawScore: 10, maxScore: 50, method: 'numeric', levels: BANDS }),
      interpretResult({ state: 'assessed', rawLevel: 'ME', method: 'levels', levels: BANDS })
    ];
    for (const result of results) {
      if (result.level) assert.notEqual(result.level.provenance, PROVENANCE.OFFICIAL);
    }
  });

  test('a competency is carried through unchanged', () => {
    const result = interpretResult({ state: 'assessed', rawScore: 5, maxScore: 10, method: 'numeric', levels: [], competency: 'Number sense' });
    assert.equal(result.competency, 'Number sense');
  });
});
