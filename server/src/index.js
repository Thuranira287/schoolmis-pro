import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { rateLimit } from 'express-rate-limit';
import dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';

import authRoutes from './routes/auth.js';
import schoolsRoutes from './routes/schools.js';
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

dotenv.config();

const app = express();

// Render terminates TLS and forwards requests through one trusted proxy hop.
// Trust exactly that hop so req.ip is derived from the forwarded client IP,
// without trusting arbitrary client-supplied X-Forwarded-* values.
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

// Health probes remain active but are omitted from access logs to avoid noisy,
// repetitive entries from Render's uptime checks.
export const shouldSkipRequestLog = req =>
  req.path === '/health' || req.path === '/health/details';

// Request logging
if (process.env.NODE_ENV !== 'test') {
  // Log only the path: never log query strings or request bodies, which may
  // contain credentials, session tokens, payment references or personal data.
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

// Sync is authenticated but can be automated by background clients. Keep a
// tighter per-IP ceiling than ordinary API traffic to protect database capacity.
const syncLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Sync request limit reached. Wait briefly and retry.' }
});

// Public onboarding is a higher-cost entry point and should not be a bot target.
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
app.use('/onboarding', onboardingLimiter, onboardingRoutes);
app.use('/subscriptions', darajaCallbackRoutes);
app.use('/subscriptions', subscriptionsRoutes);
app.use('/schools', schoolsRoutes);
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
  // Never print the raw error object: body-parser and downstream errors can
  // carry request payloads. Keep operational diagnostics metadata-only.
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

  // Graceful shutdown
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down gracefully...`);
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
