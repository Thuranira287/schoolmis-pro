import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import pool from '../db.js';

const router = Router();

router.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many diagnostic attempts. Try again later.' }
}));

// TEMPORARY DEPLOYMENT DIAGNOSTIC — remove after the Render database target is verified.
// Uses the one-time bootstrap secret because no Super Admin exists yet. Never returns credentials.
router.get('/database', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const configuredSecret = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
  const suppliedSecret = req.get('x-bootstrap-secret') || '';
  if (typeof configuredSecret !== 'string' || configuredSecret.length < 32) {
    return res.status(503).json({ error: 'Database diagnostics are not enabled.' });
  }

  const expected = Buffer.from(configuredSecret, 'utf8');
  const supplied = Buffer.from(suppliedSecret, 'utf8');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(403).json({ error: 'Diagnostic authorization failed.' });
  }

  try {
    const url = new URL(process.env.DATABASE_URL);
    const { rows } = await pool.query(`
      SELECT
        current_database() AS database_name,
        current_user AS database_role,
        current_schema() AS current_schema,
        current_setting('search_path') AS search_path,
        to_regclass('public.school_deletion_requests') IS NOT NULL AS public_deletion_requests_exists,
        to_regclass('public.school_deletion_archives') IS NOT NULL AS public_deletion_archives_exists,
        to_regclass('school_deletion_requests') IS NOT NULL AS visible_deletion_requests_exists,
        to_regclass('school_deletion_archives') IS NOT NULL AS visible_deletion_archives_exists,
        to_regclass('public.schema_migrations') IS NOT NULL AS migration_ledger_exists
    `);

    return res.json({
      databaseHost: url.hostname,
      configuredDatabase: decodeURIComponent(url.pathname.slice(1)),
      ...rows[0]
    });
  } catch (error) {
    console.error('Database diagnostic query failed:', error?.code || error?.name || 'ERROR');
    return res.status(503).json({
      error: 'Database diagnostic query failed.',
      databaseErrorCode: error?.code || null
    });
  }
});

export default router;
