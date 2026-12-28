import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { subjectsForStudent } from '../../../www/core/curriculum.js';
import { scoreToGrade } from '../../../www/core/grading.js';

const router = Router();
router.use(requireAuth, applyTenant);

function toClientShapeStudent(row) {
  return { grade: row.grade, level: row.level, pathway: row.pathway, electives: row.electives || [], firstName: row.first_name };
}

router.post('/', requirePermission('marks', 'create'), asyncHandler(async (req, res) => {
  const { studentId, subject, score, term, remarks } = req.body;
  if (score < 0 || score > 100) { const err = new Error('Score must be between 0 and 100.'); err.statusCode = 400; throw err; }

  const created = await withTenantContext(req.tenant, async (client) => {
    const { rows: studentRows } = await client.query(`SELECT * FROM students s WHERE s.id = $1 AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = s.id AND a.school_id = s.school_id)`, [studentId]);
    if (!studentRows.length) { const err = new Error('Student not found.'); err.statusCode = 404; throw err; }
    const student = studentRows[0];

    if (!subjectsForStudent(toClientShapeStudent(student)).includes(subject)) {
      const err = new Error(`"${subject}" is not on ${student.first_name}'s enrolled subject list.`);
      err.statusCode = 400;
      throw err;
    }

    const grade = scoreToGrade(score);
    const { rows } = await client.query(
      `INSERT INTO marks (school_id, student_id, subject, score, grade, term, remarks, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [student.school_id, studentId, subject, score, grade, term, remarks || null, req.user.id]
    );
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [student.school_id, req.user.id, 'mark_recorded', JSON.stringify({ studentId, subject, score })]);
    return rows[0];
  });

  res.status(201).json(created);
}));

router.get('/student/:studentId', requirePermission('marks', 'view'), asyncHandler(async (req, res) => {
  const rows = await withTenantContext(req.tenant, (client) =>
    client.query('SELECT * FROM marks WHERE student_id = $1 ORDER BY recorded_at DESC', [req.params.studentId]).then(r => r.rows));
  res.json(rows);
}));

router.get('/', requirePermission('marks', 'view'), asyncHandler(async (req, res) => {
  const rows = await withTenantContext(req.tenant, (client) =>
    client.query('SELECT * FROM marks ORDER BY recorded_at DESC LIMIT 5000').then(r => r.rows));
  res.json(rows);
}));

router.patch('/:id', requirePermission('marks', 'edit'), asyncHandler(async (req, res) => {
  const { score, remarks } = req.body;
  if (score !== undefined && (score < 0 || score > 100)) { const err = new Error('Score must be between 0 and 100.'); err.statusCode = 400; throw err; }

  const updated = await withTenantContext(req.tenant, async (client) => {
    const grade = score !== undefined ? scoreToGrade(score) : undefined;
    const { rows } = await client.query(
      `UPDATE marks SET score = COALESCE($1, score), grade = COALESCE($2, grade), remarks = COALESCE($3, remarks)
       WHERE id = $4 RETURNING *`,
      [score, grade, remarks, req.params.id]
    );
    if (!rows.length) { const err = new Error('Mark not found.'); err.statusCode = 404; throw err; }
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [rows[0].school_id, req.user.id, 'mark_updated', JSON.stringify({ markId: req.params.id })]);
    return rows[0];
  });
  res.json(updated);
}));

router.delete('/:id', requirePermission('marks', 'delete'), asyncHandler(async (req, res) => {
  await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query('DELETE FROM marks WHERE id = $1 RETURNING school_id', [req.params.id]);
    if (!rows.length) { const err = new Error('Mark not found.'); err.statusCode = 404; throw err; }
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [rows[0].school_id, req.user.id, 'mark_deleted', JSON.stringify({ markId: req.params.id })]);
  });
  res.json({ success: true });
}));

export default router;
