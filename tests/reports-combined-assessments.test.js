import '../tests/setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreToGrade, achievementPoints } from '../www/core/grading.js';

test('ordinary examination report-card grading remains on the existing 8-point scale', () => {
  const grades = [0, 20, 30, 40, 50, 60, 70, 80, 90, 100].map(score => scoreToGrade(score));
  assert.deepEqual(grades, ['E', 'E', 'D', 'D', 'C', 'C', 'B', 'A', 'A', 'A']);
  assert.ok([0, 20, 30, 40, 50, 60, 70, 80, 90, 100].every(score =>
    Number.isFinite(achievementPoints(score))
  ));
});
