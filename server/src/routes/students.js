
import { Router } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { levelForGrade } from '../../../www/core/curriculum.js';
import { assertWithinLimit } from '../utils/plan-features.js';

const router = Router();

router.use(requireAuth, applyTenant);

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

/**
 * Resolve a student's current database-linked identity.
 *
 * Do not trust studentId supplied by the client or rely exclusively
 * on the JWT claim. The database relationship is authoritative.
 */
async function getLinkedStudent(client, user) {
  if (user.role !== 'student' || !user.schoolId) {
    throw httpError('Student account access required.', 403);
  }

  const { rows } = await client.query(
    `SELECT s.*
       FROM users u
       JOIN students s
         ON s.id = u.student_id
        AND s.school_id = u.school_id
      WHERE u.id = $1
        AND u.school_id = $2
        AND u.role = 'student'
        AND u.active = true
        AND NOT EXISTS (
          SELECT 1 FROM archived_students a
           WHERE a.id = s.id AND a.school_id = s.school_id
        )
      LIMIT 1`,
    [user.id, user.schoolId]
  );

  if (!rows.length) {
    throw httpError(
      'Your student account is not linked to an active student record. Contact your school administrator.',
      403
    );
  }

  return rows[0];
}

// Issue a single-use student activation code. The plaintext is returned only once.
router.post('/:id/activation-code', requirePermission('students', 'edit'), asyncHandler(async (req, res) => {
  const expiresInHours = Math.min(72, Math.max(1, Number(req.body?.expiresInHours) || 24));
  const targetSchoolId = req.tenant.isSuperAdmin ? String(req.body?.schoolId || '') : req.tenant.schoolId;
  if (!targetSchoolId) throw httpError('A school must be selected.', 400);
  const issued = await withTenantContext(req.tenant, async client => {
    const { rows } = await client.query(
      `SELECT id, school_id FROM students
        WHERE id = $1 AND school_id = $2
          AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = students.id AND a.school_id = students.school_id)`,
      [req.params.id, targetSchoolId]
    );
    if (!rows.length) throw httpError('Student record not found.', 404);
    const student = rows[0];
    const code = randomBytes(24).toString('hex').toUpperCase();
    const codeHash = createHash('sha256').update(code).digest('hex');
    const { rows: saved } = await client.query(
      `INSERT INTO student_activation_codes (school_id, student_id, code_hash, expires_at, issued_by_user_id)
       VALUES ($1, $2, $3, now() + ($4::int * interval '1 hour'), $5)
       RETURNING id, expires_at`,
      [student.school_id, student.id, codeHash, expiresInHours, req.user.id]
    );
    await client.query(
      'INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [student.school_id, req.user.id, 'student_activation_code_issued',
       JSON.stringify({ studentId: student.id, activationCodeId: saved[0].id, expiresAt: saved[0].expires_at })]
    );
    return { code, expiresAt: saved[0].expires_at };
  });
  res.set('Cache-Control', 'no-store');
  res.status(201).json(issued);
}));

function isStudent(user) {
  return user.role === 'student';
}

function schoolScope(tenant, params) {
  if (tenant.isSuperAdmin) return '';

  params.push(tenant.schoolId);
  return `school_id = $${params.length}`;
}

// Create a student.
router.post(
  '/',
  requirePermission('students', 'create'),
  asyncHandler(async (req, res) => {
    const {
      admNo,
      knecNumber,
      firstName,
      lastName,
      gender,
      grade,
      class: cls,
      pathway,
      electives,
      guardianContact,
      guardianName,
      guardianPhone,
      guardianRelation,
      guardianEmail,
      guardianId
    } = req.body;

    const schoolId = req.tenant.isSuperAdmin
      ? req.body.schoolId
      : req.tenant.schoolId;

    if (!schoolId) {
      throw httpError('A valid school must be selected.', 400);
    }

    if (
      !admNo ||
      !String(admNo).trim() ||
      !firstName ||
      !String(firstName).trim() ||
      !lastName ||
      !String(lastName).trim()
    ) {
      throw httpError(
        'Admission number, first name and last name are required.',
        400
      );
    }

    const numericGrade = Number(grade);

    if (
      !Number.isInteger(numericGrade) ||
      numericGrade < 1 ||
      numericGrade > 12
    ) {
      throw httpError('Grade must be between 1 and 12.', 400);
    }

    const level = levelForGrade(numericGrade);
    const normalizedKnec = knecNumber
      ? String(knecNumber).trim().toUpperCase()
      : null;

    if (
      normalizedKnec &&
      (
        normalizedKnec.length > 30 ||
        !/^[A-Z0-9][A-Z0-9/-]*$/.test(normalizedKnec)
      )
    ) {
      throw httpError('Invalid KNEC assessment number.', 400);
    }

    const created = await withTenantContext(
      req.tenant,
      async (client) => {
        const { rows: schoolRows } = await client.query(
          `SELECT plan, status, trial_ends_at, subscription_expires_at
             FROM schools
            WHERE admin_key = $1`,
          [schoolId]
        );

        if (!schoolRows.length) {
          throw httpError('School not found.', 404);
        }

        const school = schoolRows[0];

        const plan =
          school.plan === 'trial' &&
          school.trial_ends_at &&
          new Date(school.trial_ends_at) > new Date()
            ? 'trial'
            : school.plan;

        const { rows: countRows } = await client.query(
          `SELECT COUNT(*)::int AS count FROM students s
            WHERE s.school_id = $1
              AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = s.id AND a.school_id = s.school_id)`,
          [schoolId]
        );

        assertWithinLimit(plan, 'maxStudents', countRows[0].count);

        const normalizedAdmNo = String(admNo).trim().replace(/\s+/g, '').toUpperCase();
        const { rows: archivedMatches } = await client.query(
          `SELECT id, adm_no
             FROM archived_students
            WHERE school_id = $1
              AND upper(regexp_replace(btrim(adm_no), '\\s+', '', 'g')) = $2
            LIMIT 1`,
          [schoolId, normalizedAdmNo]
        );
        if (archivedMatches.length) {
          throw httpError(
            'This admission number belongs to an archived learner and cannot be registered again. Restore the original learner if they are returning.',
            409
          );
        }

        const { rows: activeMatches } = await client.query(
          `SELECT id FROM students
            WHERE school_id = $1
              AND upper(regexp_replace(btrim(adm_no), '\\s+', '', 'g')) = $2
            LIMIT 1`,
          [schoolId, normalizedAdmNo]
        );
        if (activeMatches.length) {
          throw httpError('This admission number is already used in your school.', 409);
        }

        const { rows } = await client.query(
          `INSERT INTO students (
             school_id, adm_no, knec_number, first_name, last_name,
             gender, grade, level, class, pathway, electives,
             guardian_contact, guardian_id, guardian_name,
             guardian_phone, guardian_relation, guardian_email
           )
           VALUES (
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
           )
           RETURNING *`,
          [
            schoolId,
            String(admNo).trim(),
            normalizedKnec,
            String(firstName).trim(),
            String(lastName).trim(),
            gender || null,
            numericGrade,
            level,
            cls || '',
            level === 'senior' ? pathway || null : null,
            level === 'senior' ? electives || null : null,
            guardianPhone || guardianContact || null,
            guardianId || null,
            guardianName || null,
            guardianPhone || guardianContact || null,
            guardianRelation || null,
            guardianEmail || null
          ]
        );

        await client.query(
          `INSERT INTO audit_logs (school_id, user_id, action, meta)
           VALUES ($1,$2,$3,$4)`,
          [
            schoolId,
            req.user.id,
            'student_created',
            JSON.stringify({
              studentId: rows[0].id,
              admNo: rows[0].adm_no,
              knecNumber: rows[0].knec_number
            })
          ]
        );

        return rows[0];
      }
    );

    res.status(201).json(created);
  })
);

// List students.
// Student accounts receive only their own linked record.
router.get(
  '/',
  requirePermission('students', 'view'),
  asyncHandler(async (req, res) => {
    const { search, grade, class: cls } = req.query;

    const page = Number(req.query.page ?? 1);
    const pageSize = Number(req.query.pageSize ?? 25);

    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    ) {
      throw httpError('Invalid pagination parameters.', 400);
    }

    const result = await withTenantContext(
      req.tenant,
      async (client) => {
        if (isStudent(req.user)) {
          const student = await getLinkedStudent(client, req.user);

          return {
            total: 1,
            results: [student]
          };
        }

        const conditions = [
          'NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = students.id AND a.school_id = students.school_id)'
        ];
        const params = [];

        const tenantCondition = schoolScope(req.tenant, params);

        if (tenantCondition) {
          conditions.push(tenantCondition);
        }

        if (grade !== undefined && grade !== '') {
          const numericGrade = Number(grade);

          if (
            !Number.isInteger(numericGrade) ||
            numericGrade < 1 ||
            numericGrade > 12
          ) {
            throw httpError('Invalid grade filter.', 400);
          }

          params.push(numericGrade);
          conditions.push(`grade = $${params.length}`);
        }

        if (cls) {
          params.push(String(cls));
          conditions.push(`class = $${params.length}`);
        }

        if (search) {
          const term = String(search).trim().slice(0, 100);

          if (term) {
            params.push(`%${term.toLowerCase()}%`);
            conditions.push(
              `(LOWER(adm_no) LIKE $${params.length}
                OR LOWER(first_name || ' ' || last_name) LIKE $${params.length})`
            );
          }
        }

        const where = conditions.length
          ? `WHERE ${conditions.join(' AND ')}`
          : '';

        const { rows: countRows } = await client.query(
          `SELECT COUNT(*)::int AS total
             FROM students
             ${where}`,
          params
        );

        const total = countRows[0].total;
        const offset = (page - 1) * pageSize;

        const queryParams = [...params, pageSize, offset];

        const { rows } = await client.query(
          `SELECT *
             FROM students
             ${where}
            ORDER BY last_name, first_name
            LIMIT $${queryParams.length - 1}
           OFFSET $${queryParams.length}`,
          queryParams
        );

        return {
          total,
          results: rows
        };
      }
    );

    res.json({
      total: result.total,
      page,
      pageSize,
      results: result.results
    });
  })
);

// Retrieve one student.
// A student can retrieve only the database-linked student record.
router.get(
  '/:id',
  requirePermission('students', 'view'),
  asyncHandler(async (req, res) => {
    const student = await withTenantContext(
      req.tenant,
      async (client) => {
        if (isStudent(req.user)) {
          const ownStudent = await getLinkedStudent(client, req.user);

          if (String(ownStudent.id) !== String(req.params.id)) {
            return null;
          }

          return ownStudent;
        }

        const params = [req.params.id];
        const tenantCondition = schoolScope(req.tenant, params);

        const where = tenantCondition
          ? `AND ${tenantCondition}`
          : '';

        const { rows } = await client.query(
          `SELECT *
             FROM students
            WHERE id = $1
              AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = students.id AND a.school_id = students.school_id)
            ${where}
            LIMIT 1`,
          params
        );

        return rows[0] || null;
      }
    );

    if (!student) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    res.json(student);
  })
);

// Update a student.
router.patch(
  '/:id',
  requirePermission('students', 'edit'),
  asyncHandler(async (req, res) => {
    const fields = req.body;

    const updated = await withTenantContext(
      req.tenant,
      async (client) => {
        const params = [req.params.id];
        const tenantCondition = schoolScope(req.tenant, params);

        const where = tenantCondition
          ? `AND ${tenantCondition}`
          : '';

        const { rows: existingRows } = await client.query(
          `SELECT *
             FROM students
            WHERE id = $1
              AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = students.id AND a.school_id = students.school_id)
            ${where}
            LIMIT 1`,
          params
        );

        if (!existingRows.length) {
          throw httpError('Student not found.', 404);
        }

        const existing = existingRows[0];

        if (
          fields.knecNumber !== undefined &&
          fields.knecNumber !== null &&
          String(fields.knecNumber).trim() &&
          (
            String(fields.knecNumber).trim().length > 30 ||
            !/^[A-Z0-9][A-Z0-9/-]*$/i.test(
              String(fields.knecNumber).trim()
            )
          )
        ) {
          throw httpError('Invalid KNEC assessment number.', 400);
        }

        const numericGrade =
          fields.grade !== undefined
            ? Number(fields.grade)
            : existing.grade;

        if (
          !Number.isInteger(numericGrade) ||
          numericGrade < 1 ||
          numericGrade > 12
        ) {
          throw httpError('Grade must be between 1 and 12.', 400);
        }

        const level =
          fields.grade !== undefined
            ? levelForGrade(numericGrade)
            : existing.level;

        const { rows } = await client.query(
          `UPDATE students SET
             first_name = COALESCE($1, first_name),
             last_name = COALESCE($2, last_name),
             gender = COALESCE($3, gender),
             grade = COALESCE($4, grade),
             level = $5,
             class = COALESCE($6, class),
             pathway = $7,
             electives = $8,
             guardian_contact = COALESCE($9, guardian_contact),
             guardian_id = COALESCE($10, guardian_id),
             guardian_name = COALESCE($11, guardian_name),
             guardian_phone = COALESCE($12, guardian_phone),
             guardian_relation = COALESCE($13, guardian_relation),
             guardian_email = COALESCE($14, guardian_email),
             knec_number = CASE WHEN $15 THEN $16 ELSE knec_number END,
             updated_at = now()
           WHERE id = $17
             AND school_id = $18
           RETURNING *`,
          [
            fields.firstName,
            fields.lastName,
            fields.gender,
            fields.grade === undefined ? null : numericGrade,
            level,
            fields.class,
            level === 'senior'
              ? fields.pathway ?? existing.pathway
              : null,
            level === 'senior'
              ? fields.electives ?? existing.electives
              : null,
            fields.guardianPhone || fields.guardianContact,
            fields.guardianId,
            fields.guardianName,
            fields.guardianPhone || fields.guardianContact,
            fields.guardianRelation,
            fields.guardianEmail,
            fields.knecNumber !== undefined,
            fields.knecNumber === undefined
              ? null
              : String(fields.knecNumber).trim().toUpperCase() || null,
            req.params.id,
            existing.school_id
          ]
        );

        if (!rows.length) {
          throw httpError('Student not found.', 404);
        }

        await client.query(
          `INSERT INTO audit_logs (school_id, user_id, action, meta)
           VALUES ($1,$2,$3,$4)`,
          [
            existing.school_id,
            req.user.id,
            'student_updated',
            JSON.stringify({
              studentId: req.params.id,
              changes: Object.keys(fields)
            })
          ]
        );

        return rows[0];
      }
    );

    res.json(updated);
  })
);

// Delete a student.
router.delete(
  '/:id',
  requirePermission('students', 'delete'),
  asyncHandler(async (req, res) => {
    await withTenantContext(req.tenant, async (client) => {
      const params = [req.params.id];
      const tenantCondition = schoolScope(req.tenant, params);

      const where = tenantCondition
        ? `AND ${tenantCondition}`
        : '';

      const { rows } = await client.query(
        `DELETE FROM students
          WHERE id = $1
            AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = students.id AND a.school_id = students.school_id)
          ${where}
          RETURNING school_id, adm_no`,
        params
      );

      if (!rows.length) {
        throw httpError('Student not found.', 404);
      }

      await client.query(
        `INSERT INTO audit_logs (school_id, user_id, action, meta)
         VALUES ($1,$2,$3,$4)`,
        [
          rows[0].school_id,
          req.user.id,
          'student_deleted',
          JSON.stringify({
            studentId: req.params.id,
            admNo: rows[0].adm_no
          })
        ]
      );
    });

    res.json({ success: true });
  })
);

export default router;
