import { Router } from 'express';
import { withTenantContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isWithinRadius } from '../../../www/core/geolocation.js';

const router = Router();
router.use(requireAuth, applyTenant);

function todayISO() {
  return new Date().toISOString().split('T')[0];
}

async function assertWithinSchoolGeofence(client, schoolId, coords) {
  const { rows } = await client.query('SELECT config FROM school_settings WHERE school_id = $1', [schoolId]);
  const location = rows[0]?.config?.location;
  if (!location || location.latitude == null || location.longitude == null || !location.radiusMeters) {
    return;
  }
  if (!coords || coords.latitude == null || coords.longitude == null) {
    const err = new Error('Location is required to clock in/out at this school.');
    err.statusCode = 400;
    throw err;
  }
  if (!isWithinRadius(location, coords, location.radiusMeters)) {
    const err = new Error(`You must be within ${location.radiusMeters}m of the school to clock in/out.`);
    err.statusCode = 403;
    throw err;
  }
}

// STUDENT REGISTER
router.post('/students', requirePermission('attendance', 'create'), asyncHandler(async (req, res) => {
  const { studentId, date, status, note } = req.body;
  const record = await withTenantContext(req.tenant, async (client) => {
    const { rows: studentRows } = await client.query(`SELECT s.school_id FROM students s WHERE s.id = $1 AND NOT EXISTS (SELECT 1 FROM archived_students a WHERE a.id = s.id AND a.school_id = s.school_id)`, [studentId]);
    if (!studentRows.length) { const err = new Error('Student not found.'); err.statusCode = 404; throw err; }
    const { rows } = await client.query(
      `INSERT INTO attendance (school_id, student_id, date, status, note, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (student_id, date) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note
       RETURNING *`,
      [studentRows[0].school_id, studentId, date, status, note || null, req.user.id]
    );
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [studentRows[0].school_id, req.user.id, 'attendance_marked', JSON.stringify({ studentId, date, status })]);
    return rows[0];
  });
  res.status(201).json(record);
}));

router.get('/students/date/:date', requirePermission('attendance', 'view'), asyncHandler(async (req, res) => {
  const rows = await withTenantContext(req.tenant, (client) =>
    client.query('SELECT * FROM attendance WHERE date = $1', [req.params.date]).then(r => r.rows));
  res.json(rows);
}));

router.get('/students/:studentId', requirePermission('attendance', 'view'), asyncHandler(async (req, res) => {
  const rows = await withTenantContext(req.tenant, (client) =>
    client.query('SELECT * FROM attendance WHERE student_id = $1 ORDER BY date DESC', [req.params.studentId]).then(r => r.rows));
  res.json(rows);
}));

// TEACHER CLOCK IN/OUT
router.post('/clock-in', requirePermission('attendance', 'create'), asyncHandler(async (req, res) => {
  const teacherId = req.body.teacherId || req.user.id;
  const { latitude, longitude } = req.body;
  const date = todayISO();

  const record = await withTenantContext(req.tenant, async (client) => {
    await assertWithinSchoolGeofence(client, req.tenant.schoolId, { latitude, longitude });

    const { rows: existing } = await client.query('SELECT * FROM teacher_attendance WHERE teacher_id = $1 AND date = $2', [teacherId, date]);
    if (existing.length) return existing[0];

    const { rows } = await client.query(
      `INSERT INTO teacher_attendance (school_id, teacher_id, date, time_in, clock_in_latitude, clock_in_longitude)
       VALUES ($1,$2,$3, now(), $4, $5) RETURNING *`,
      [req.tenant.schoolId, teacherId, date, latitude ?? null, longitude ?? null]
    );
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [req.tenant.schoolId, req.user.id, 'teacher_clock_in', JSON.stringify({ teacherId, date })]);
    return rows[0];
  });
  res.status(201).json(record);
}));

router.post('/clock-out', requirePermission('attendance', 'create'), asyncHandler(async (req, res) => {
  const teacherId = req.body.teacherId || req.user.id;
  const { latitude, longitude } = req.body;
  const date = todayISO();

  const record = await withTenantContext(req.tenant, async (client) => {
    await assertWithinSchoolGeofence(client, req.tenant.schoolId, { latitude, longitude });

    const { rows: existing } = await client.query('SELECT * FROM teacher_attendance WHERE teacher_id = $1 AND date = $2', [teacherId, date]);
    if (!existing.length) { const err = new Error('No clock-in record found for today.'); err.statusCode = 400; throw err; }
    if (existing[0].time_out) return existing[0];

    const { rows } = await client.query(
      `UPDATE teacher_attendance SET time_out = now(), hours_worked = ROUND(EXTRACT(EPOCH FROM (now() - time_in)) / 3600.0, 2),
         clock_out_latitude = $3, clock_out_longitude = $4
       WHERE teacher_id = $1 AND date = $2 RETURNING *`,
      [teacherId, date, latitude ?? null, longitude ?? null]
    );
    await client.query('INSERT INTO audit_logs (school_id, user_id, action, meta) VALUES ($1,$2,$3,$4)',
      [req.tenant.schoolId, req.user.id, 'teacher_clock_out', JSON.stringify({ teacherId, date, hoursWorked: rows[0].hours_worked })]);
    return rows[0];
  });
  res.json(record);
}));

router.get('/teacher-report', requirePermission('attendance', 'view'), asyncHandler(async (req, res) => {
  const { from, to, teacherId } = req.query;
  const rows = await withTenantContext(req.tenant, async (client) => {
    const conditions = [];
    const params = [];
    if (teacherId) { params.push(teacherId); conditions.push(`teacher_id = $${params.length}`); }
    if (from) { params.push(from); conditions.push(`date >= $${params.length}`); }
    if (to) { params.push(to); conditions.push(`date <= $${params.length}`); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await client.query(`SELECT * FROM teacher_attendance ${where} ORDER BY date DESC`, params);
    return rows;
  });
  res.json(rows);
}));

export default router;
