export const GRADE_BANDS = [
  { code: 'EE', label: 'Exceeding Expectation', min: 75, max: 100 },
  { code: 'ME', label: 'Meeting Expectation', min: 41, max: 74 },
  { code: 'AE', label: 'Approaching Expectation', min: 21, max: 40 },
  { code: 'BE', label: 'Below Expectation', min: 0, max: 20 }
];

// KNEC's 8-level achievement scale 
export const ACHIEVEMENT_LEVELS = [
  { code: 'EE1', label: 'Exceeding Expectation 1 — Exceptional', min: 90, max: 100, points: 8 },
  { code: 'EE2', label: 'Exceeding Expectation 2 — Very Good', min: 75, max: 89, points: 7 },
  { code: 'ME1', label: 'Meeting Expectation 1 — Good', min: 58, max: 74, points: 6 },
  { code: 'ME2', label: 'Meeting Expectation 2 — Fair', min: 41, max: 57, points: 5 },
  { code: 'AE1', label: 'Approaching Expectation 1 — Needs Improvement', min: 31, max: 40, points: 4 },
  { code: 'AE2', label: 'Approaching Expectation 2 — Below Average', min: 21, max: 30, points: 3 },
  { code: 'BE1', label: 'Below Expectation 1 — Well Below Average', min: 11, max: 20, points: 2 },
  { code: 'BE2', label: 'Below Expectation 2 — Minimal', min: 0, max: 10, points: 1 }
];

export function scoreToGrade(score) {
  const band = GRADE_BANDS.find(b => score >= b.min && score <= b.max);
  if (!band) throw new Error(`Score ${score} is out of the 0-100 range.`);
  return band.code;
}

export function scoreToAchievementLevel(score) {
  const level = ACHIEVEMENT_LEVELS.find(l => score >= l.min && score <= l.max);
  if (!level) throw new Error(`Score ${score} is out of the 0-100 range.`);
  return level.code;
}

export function achievementPoints(score) {
  return ACHIEVEMENT_LEVELS.find(l => score >= l.min && score <= l.max)?.points ?? 0;
}

export function gradeLabel(code) {
  return GRADE_BANDS.find(b => b.code === code)?.label
      ?? ACHIEVEMENT_LEVELS.find(l => l.code === code)?.label
      ?? code;
}

// Overall average
export function overallGrade(scores) {
  if (!scores.length) return { average: 0, grade: 'BE' };
  const average = Math.round(scores.reduce((s, n) => s + n, 0) / scores.length);
  return { average, grade: scoreToGrade(average) };
}

// Overall average 
export function overallAchievement(scores) {
  if (!scores.length) return { average: 0, grade: 'BE2', points: 1, band: 'BE' };
  const average = Math.round(scores.reduce((s, n) => s + n, 0) / scores.length);
  return {
    average,
    grade: scoreToAchievementLevel(average),
    points: achievementPoints(average),
    band: scoreToGrade(average)
  };
}
