import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();
router.use(requireAuth, applyTenant);

const STAFF = new Set(['super_admin', 'admin', 'principal', 'deputy_principal', 'teacher']);

function assertStaff(user) {
  if (!STAFF.has(user?.role)) {
    const err = new Error('Only teachers and school admins can manage revision content.');
    err.statusCode = 403;
    throw err;
  }
}

// Materials
router.get('/materials', asyncHandler(async (req, res) => {
  const { grade, type, subject } = req.query;
  const rows = await withTenantContext(req.tenant, async (client) => {
    const params = [];
    const cond = [];
    if (grade) { params.push(Number(grade)); cond.push(`grade = $${params.length}`); }
    if (type) { params.push(type); cond.push(`type = $${params.length}`); }
    if (subject) { params.push(subject); cond.push(`LOWER(subject) = LOWER($${params.length})`); }
    const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
    const { rows } = await client.query(
      `SELECT id, school_id, title, type, subject, grade, description, external_url, file_name, mime_type,
              uploaded_by, uploaded_by_name, created_at
       FROM revision_materials ${where}
       ORDER BY created_at DESC LIMIT 500`,
      params
    );
    // Omit large file_data from list for bandwidth
    return rows;
  });
  res.json(rows);
}));

router.get('/materials/:id', asyncHandler(async (req, res) => {
  const row = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query('SELECT * FROM revision_materials WHERE id = $1', [req.params.id]);
    return rows[0] || null;
  });
  if (!row) { const err = new Error('Not found'); err.statusCode = 404; throw err; }
  res.json(row);
}));

router.post('/materials', asyncHandler(async (req, res) => {
  assertStaff(req.user);
  const {
    title, type = 'revision', subject, grade, description,
    externalUrl, fileName, fileData, mimeType
  } = req.body || {};
  if (!title || !String(title).trim()) {
    const err = new Error('Title is required.'); err.statusCode = 400; throw err;
  }
  if (!['past_paper', 'assignment', 'revision'].includes(type)) {
    const err = new Error('Invalid type.'); err.statusCode = 400; throw err;
  }
  if (!externalUrl && !fileData) {
    const err = new Error('Provide a file or external URL.'); err.statusCode = 400; throw err;
  }
  const schoolId = req.tenant.isSuperAdmin ? (req.body.schoolId || req.tenant.schoolId) : req.tenant.schoolId;
  const name = req.user.name || req.user.email || req.user.role;
  const created = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO revision_materials
        (school_id, title, type, subject, grade, description, external_url, file_name, file_data, mime_type, uploaded_by, uploaded_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [
        schoolId, String(title).trim(), type,
        subject || null, grade != null && grade !== '' ? Number(grade) : null,
        description || null, externalUrl || null, fileName || null,
        fileData || null, mimeType || null, req.user.id, name
      ]
    );
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [schoolId, req.user.id, 'revision_material_uploaded', JSON.stringify({ id: rows[0].id, type, title })]
    );
    return rows[0];
  });
  res.status(201).json(created);
}));

router.delete('/materials/:id', asyncHandler(async (req, res) => {
  assertStaff(req.user);
  await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query('SELECT * FROM revision_materials WHERE id = $1', [req.params.id]);
    if (!rows[0]) { const err = new Error('Not found'); err.statusCode = 404; throw err; }
    if (req.user.role === 'teacher' && rows[0].uploaded_by && rows[0].uploaded_by !== req.user.id) {
      const err = new Error('You can only delete materials you uploaded.'); err.statusCode = 403; throw err;
    }
    await client.query('DELETE FROM revision_materials WHERE id = $1', [req.params.id]);
  });
  res.status(204).end();
}));

// Quizzes
router.get('/quizzes', asyncHandler(async (req, res) => {
  const { grade, subject } = req.query;
  const staff = STAFF.has(req.user.role);
  const rows = await withTenantContext(req.tenant, async (client) => {
    const params = [];
    const cond = [];
    if (!staff) cond.push('published = true');
    if (grade) { params.push(Number(grade)); cond.push(`grade = $${params.length}`); }
    if (subject) { params.push(subject); cond.push(`LOWER(subject) = LOWER($${params.length})`); }
    const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
    const { rows } = await client.query(
      `SELECT id, school_id, title, subject, grade, instructions, questions, published,
              created_by, created_by_name, created_at
       FROM quizzes ${where} ORDER BY created_at DESC LIMIT 200`,
      params
    );
    return rows;
  });
  res.json(rows);
}));

router.get('/quizzes/:id', asyncHandler(async (req, res) => {
  const row = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query('SELECT * FROM quizzes WHERE id = $1', [req.params.id]);
    return rows[0] || null;
  });
  if (!row) { const err = new Error('Not found'); err.statusCode = 404; throw err; }
  if (!row.published && !STAFF.has(req.user.role)) {
    const err = new Error('Quiz not published.'); err.statusCode = 403; throw err;
  }
  res.json(row);
}));

router.post('/quizzes', asyncHandler(async (req, res) => {
  assertStaff(req.user);
  const { title, subject, grade, instructions, questions, published = true } = req.body || {};
  if (!title || !String(title).trim()) {
    const err = new Error('Title is required.'); err.statusCode = 400; throw err;
  }
  if (!Array.isArray(questions) || questions.length < 1) {
    const err = new Error('Add at least one question.'); err.statusCode = 400; throw err;
  }
  const schoolId = req.tenant.isSuperAdmin ? (req.body.schoolId || req.tenant.schoolId) : req.tenant.schoolId;
  const name = req.user.name || req.user.email || req.user.role;
  const created = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO quizzes
        (school_id, title, subject, grade, instructions, questions, published, created_by, created_by_name)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9) RETURNING *`,
      [
        schoolId, String(title).trim(), subject || null,
        grade != null && grade !== '' ? Number(grade) : null,
        instructions || null, JSON.stringify(questions), !!published,
        req.user.id, name
      ]
    );
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [schoolId, req.user.id, 'quiz_created', JSON.stringify({ id: rows[0].id, title })]
    );
    return rows[0];
  });
  res.status(201).json(created);
}));

router.delete('/quizzes/:id', asyncHandler(async (req, res) => {
  assertStaff(req.user);
  await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query('SELECT * FROM quizzes WHERE id = $1', [req.params.id]);
    if (!rows[0]) { const err = new Error('Not found'); err.statusCode = 404; throw err; }
    if (req.user.role === 'teacher' && rows[0].created_by && rows[0].created_by !== req.user.id) {
      const err = new Error('You can only delete quizzes you created.'); err.statusCode = 403; throw err;
    }
    await client.query('DELETE FROM quizzes WHERE id = $1', [req.params.id]);
  });
  res.status(204).end();
}));

router.post('/quizzes/:id/attempts', asyncHandler(async (req, res) => {
  const answers = req.body?.answers || {};
  const attempt = await withTenantContext(req.tenant, async (client) => {
    const { rows: quizzes } = await client.query('SELECT * FROM quizzes WHERE id = $1', [req.params.id]);
    const quiz = quizzes[0];
    if (!quiz) { const err = new Error('Quiz not found'); err.statusCode = 404; throw err; }
    if (!quiz.published && !STAFF.has(req.user.role)) {
      const err = new Error('Quiz not published.'); err.statusCode = 403; throw err;
    }
    const questions = quiz.questions || [];
    const results = questions.map((q, i) => {
      const chosen = answers[i] != null ? Number(answers[i]) : -1;
      return { index: i, chosen, correctIndex: q.correctIndex, correct: chosen === q.correctIndex };
    });
    const score = results.filter(r => r.correct).length;
    const total = results.length;
    const percent = total ? Math.round((score / total) * 100) : 0;
    const schoolId = quiz.school_id;
    const { rows } = await client.query(
      `INSERT INTO quiz_attempts
        (school_id, quiz_id, quiz_title, student_id, user_id, student_name, answers, results, score, total, percent)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11) RETURNING *`,
      [
        schoolId, quiz.id, quiz.title,
        req.user.student_id || req.user.studentId || null,
        req.user.id,
        req.user.name || req.user.email || req.user.role,
        JSON.stringify(answers), JSON.stringify(results), score, total, percent
      ]
    );
    return rows[0];
  });
  res.status(201).json(attempt);
}));

router.get('/quizzes/:id/attempts', asyncHandler(async (req, res) => {
  assertStaff(req.user);
  const rows = await withTenantContext(req.tenant, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM quiz_attempts WHERE quiz_id = $1 ORDER BY submitted_at DESC LIMIT 200`,
      [req.params.id]
    );
    return rows;
  });
  res.json(rows);
}));

export default router;
