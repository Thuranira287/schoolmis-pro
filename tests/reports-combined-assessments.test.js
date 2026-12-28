import '../tests/setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreToAchievementLevel, achievementPoints } from '../www/core/grading.js';

test('standalone school examination report-card grading retains all eight achievement levels and points', () => {
  const cases = [
    [0, 'BE2', 1], [20, 'BE1', 2], [30, 'AE2', 3], [40, 'AE1', 4],
    [50, 'ME2', 5], [60, 'ME1', 6], [80, 'EE2', 7], [90, 'EE1', 8]
  ];
  for (const [score, grade, points] of cases) {
    assert.equal(scoreToAchievementLevel(score), grade);
    assert.equal(achievementPoints(score), points);
  }
});
