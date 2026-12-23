import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { scoreToGrade, scoreToAchievementLevel, achievementPoints, overallGrade, GRADE_BANDS } from '../www/core/grading.js';

describe('core/grading.js — corrected KNEC bands', () => {
  test('GRADE_BANDS boundaries match the corrected KNEC figures exactly', () => {
    const byCode = Object.fromEntries(GRADE_BANDS.map(b => [b.code, b]));
    assert.deepEqual([byCode.EE.min, byCode.EE.max], [75, 100]);
    assert.deepEqual([byCode.ME.min, byCode.ME.max], [41, 74]);
    assert.deepEqual([byCode.AE.min, byCode.AE.max], [21, 40]);
    assert.deepEqual([byCode.BE.min, byCode.BE.max], [0, 20]);
  });

  test('scoreToGrade — every band boundary, both edges', () => {
    assert.equal(scoreToGrade(0), 'BE');
    assert.equal(scoreToGrade(20), 'BE');
    assert.equal(scoreToGrade(21), 'AE');
    assert.equal(scoreToGrade(40), 'AE');
    assert.equal(scoreToGrade(41), 'ME');
    assert.equal(scoreToGrade(74), 'ME');
    assert.equal(scoreToGrade(75), 'EE');
    assert.equal(scoreToGrade(100), 'EE');
  });

  test('scoreToGrade rejects out-of-range scores', () => {
    assert.throws(() => scoreToGrade(-1));
    assert.throws(() => scoreToGrade(101));
  });

  test('scoreToAchievementLevel — 8-level scale boundaries', () => {
    assert.equal(scoreToAchievementLevel(0), 'BE2');
    assert.equal(scoreToAchievementLevel(10), 'BE2');
    assert.equal(scoreToAchievementLevel(11), 'BE1');
    assert.equal(scoreToAchievementLevel(20), 'BE1');
    assert.equal(scoreToAchievementLevel(21), 'AE2');
    assert.equal(scoreToAchievementLevel(30), 'AE2');
    assert.equal(scoreToAchievementLevel(31), 'AE1');
    assert.equal(scoreToAchievementLevel(40), 'AE1');
    assert.equal(scoreToAchievementLevel(41), 'ME2');
    assert.equal(scoreToAchievementLevel(57), 'ME2');
    assert.equal(scoreToAchievementLevel(58), 'ME1');
    assert.equal(scoreToAchievementLevel(74), 'ME1');
    assert.equal(scoreToAchievementLevel(75), 'EE2');
    assert.equal(scoreToAchievementLevel(89), 'EE2');
    assert.equal(scoreToAchievementLevel(90), 'EE1');
    assert.equal(scoreToAchievementLevel(100), 'EE1');
  });

  test('achievementPoints — max 8 points, min 1 point', () => {
    assert.equal(achievementPoints(95), 8);
    assert.equal(achievementPoints(5), 1);
  });

  test('overallGrade — averages and grades a set of scores', () => {
    const result = overallGrade([80, 60, 40, 20]); // avg = 50
    assert.equal(result.average, 50);
    assert.equal(result.grade, 'ME');
  });

  test('overallGrade — empty input defaults to BE without throwing', () => {
    const result = overallGrade([]);
    assert.equal(result.average, 0);
    assert.equal(result.grade, 'BE');
  });
});
