import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { rateLimit } from 'express-rate-limit';
import dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';

import authRoutes from './routes/auth.js';
import diagnosticsRoutes from './routes/diagnostics.js';
import schoolsRoutes from './routes/schools.js';
import schoolDeletionRoutes from './routes/schoolDeletion.js';
import usersRoutes from './routes/users.js';
import studentsRoutes from './routes/students.js';
import revisionRoutes from './routes/revision.js';
import staffNoticesRoutes from './routes/staffNotices.js';
import guardiansRoutes from './routes/guardians.js';
import teachersRoutes from './routes/teachers.js';
import marksRoutes from './routes/marks.js';
import attendanceRoutes from './routes/attendance.js';
import paymentsRoutes from './routes/payments.js';
import settingsRoutes from './routes/settings.js';
import auditLogsRoutes from './routes/auditLogs.js';
import syncRoutes from './routes/sync.js';
import onboardingRoutes from './routes/onboarding.js';
import subscriptionsRoutes, { callbackRouter as darajaCallbackRoutes } from './routes/subscriptions.js';
import { closePool } from './db.js';
import { processDueSchoolArchives } from './workers/schoolDeletionArchive.js';

dotenv.config();

const app = express();

app.set('trust proxy', 1);

app.use(helmet());
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGIN || '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
);

app.use(cors({
  origin(origin, callback) {
    if (!origin) {
      return callback(null, true);
    }

    if (allowedOrigins.has(origin)) {
      return callback(null, true);
    }

    return callback(null, false);
  },
  optionsSuccessStatus: 204
}));
app.use(express.json({ limit: '5mb' }));

export const shouldSkipRequestLog = req =>
  req.path === '/health' || req.path === '/health/details';

// Request logging
if (process.env.NODE_ENV !== 'test') {
  morgan.token('url-safe', req => String(req.path || req.url || '').split('?')[0]);
  app.use(morgan(':method :url-safe :status :response-time ms', {
    skip: shouldSkipRequestLog
  }));
}

// General API abuse protection
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false
}));

// Auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts from this address. Try again later.' }
});

// Sync
const syncLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Sync request limit reached. Wait briefly and retry.' }
});

// Public onboarding
const onboardingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many onboarding requests from this address. Try again later.' }
});

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'school-mis-pro-api', ts: new Date().toISOString() }));

app.get('/public-config', (req, res) => {
  res.set('Cache-Control', 'no-store');

  res.json({
    publicApiUrl: process.env.PUBLIC_API_URL
      ? process.env.PUBLIC_API_URL.trim().replace(/\/+$/, '')
      : null
  });
});

app.get('/health/details', async (req, res) => {
  let database = 'unknown';
  try {
    const pool = (await import('./db.js')).default;
    await pool.query('SELECT 1');
    database = 'up';
  } catch (e) {
    database = 'down';
  }
  res.status(database === 'up' ? 200 : 503).json({
    status: database === 'up' ? 'ok' : 'degraded',
    database,
    ts: new Date().toISOString()
  });
});

app.use('/auth', authLimiter, authRoutes);
app.use('/diagnostics', diagnosticsRoutes);
app.use('/onboarding', onboardingLimiter, onboardingRoutes);
app.use('/subscriptions', darajaCallbackRoutes);
app.use('/subscriptions', subscriptionsRoutes);
app.use('/schools', schoolsRoutes);
app.use('/school-deletion', schoolDeletionRoutes);
app.use('/users', usersRoutes);
app.use('/students', studentsRoutes);
app.use('/revision', revisionRoutes);
app.use('/staff-notices', staffNoticesRoutes);
app.use('/guardians', guardiansRoutes);
app.use('/teachers', teachersRoutes);
app.use('/marks', marksRoutes);
app.use('/attendance', attendanceRoutes);
app.use('/payments', paymentsRoutes);
app.use('/settings', settingsRoutes);
app.use('/audit-logs', auditLogsRoutes);
app.use('/sync', syncLimiter, syncRoutes);

// Fallback error handler
app.use((err, req, res, next) => {
  if (err.code === '23505') {
    const isKnec = String(err.constraint || '').includes('knec');
    return res.status(409).json({ error: isKnec ? 'This KNEC assessment number is already registered to a learner in another school or this school.' : 'A record with this unique value already exists.', code: isKnec ? 'KNEC_NUMBER_EXISTS' : 'DUPLICATE_RECORD' });
  } 
  console.error('API request failed', {
    method: req.method,
    path: req.path,
    statusCode: err.statusCode || 500,
    code: err.code || err.name || 'ERROR'
  });
  res.status(err.statusCode || 500).json({ error: err.message || 'Internal server error.' });
});

const PORT = process.env.PORT || 4000;
const isMainModule =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const server = app.listen(PORT, () => console.log(`School MIS Pro API listening on port ${PORT}`));

  // Process elapsed school-deletion notices and create encrypted recovery archives.
  // PostgreSQL advisory locking prevents duplicate processing across API instances.
  const runArchiveWorker = () => processDueSchoolArchives().catch(error => {
    console.error('School deletion archive worker failed:', error);
  });
  void runArchiveWorker();
  const archiveWorkerTimer = setInterval(runArchiveWorker, 60_000);
  archiveWorkerTimer.unref();

  // Graceful shutdown
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down gracefully...`);
    clearInterval(archiveWorkerTimer);
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

export default app;
