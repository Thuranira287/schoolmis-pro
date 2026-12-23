import { getMarksForStudent } from './marks.js';
import { getStudent } from './students.js';
import { requirePermission } from '../core/rbac.js';
import { overallGrade } from '../core/grading.js';

const ELIGIBILITY_TIERS = [
  { min: 75, tier: 'Degree (Direct University Entry)', note: 'Competitive for most degree programmes, pending final KUCCPS cluster points.' },
  { min: 50, tier: 'Diploma', note: 'Strong candidate for diploma programmes; degree entry possible in less competitive clusters.' },
  { min: 25, tier: 'Certificate / TVET', note: 'Certificate and artisan-level TVET programmes are the realistic near-term path.' },
  { min: 0, tier: 'Bridging / Foundation', note: 'A bridging or foundation year is recommended before tertiary entry.' }
];

const PATHWAY_CLUSTERS = {
  STEM: ['Engineering', 'Medicine & Health Sciences', 'Computer Science & IT', 'Applied Sciences', 'Architecture & Built Environment'],
  SOCIAL_SCIENCES: ['Law', 'Business & Economics', 'Education', 'Social Work', 'Journalism & Media'],
  ARTS_SPORTS_SCIENCE: ['Creative Arts & Design', 'Sports Science & Coaching', 'Performing Arts', 'Film & Media Production']
};

export async function predictPlacement(user, studentId) {
  await requirePermission(user, 'reports', 'view');

  const student = await getStudent(user, studentId);
  if (!student) throw new Error('Student not found.');

  const marks = await getMarksForStudent(user, studentId);
  if (!marks.length) {
    return { studentId, eligibility: null, message: 'No recorded marks yet — cannot predict placement.' };
  }

  const { average, grade } = overallGrade(marks.map(m => m.score));
  const tier = ELIGIBILITY_TIERS.find(t => average >= t.min);
  const clusters = student.level === 'senior' && student.pathway
    ? PATHWAY_CLUSTERS[student.pathway] || []
    : [];

  return {
    studentId,
    average,
    grade,
    eligibility: tier.tier,
    note: tier.note,
    suggestedClusters: clusters,
    disclaimer: 'Indicative only — not an official KUCCPS placement. Actual placement depends on cluster subject weighting and that year\'s KUCCPS cut-off points.'
  };
}
