import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import app, { shouldSkipRequestLog } from '../src/index.js';
import pool, { closePool } from '../src/db.js';

after(async () => {
  await closePool();
});

test('routine health probes are excluded from access logs', () => {
  assert.equal(shouldSkipRequestLog({ path: '/health' }), true);
  assert.equal(shouldSkipRequestLog({ path: '/health/details' }), true);
  assert.equal(shouldSkipRequestLog({ path: '/auth/login' }), false);
});

test('Render proxy trust is limited to one proxy hop', () => {
  assert.equal(app.get('trust proxy'), 1);
});

test('rate limiting keys requests by forwarded client IP', async () => {
  const firstIp = '203.0.113.10';
  const secondIp = '203.0.113.11';

  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await request(app)
      .get('/auth/__rate-limit-probe')
      .set('X-Forwarded-For', firstIp);

    assert.equal(response.status, 404, `request ${attempt + 1} should remain below the auth limit`);
  }

  const limited = await request(app)
    .get('/auth/__rate-limit-probe')
    .set('X-Forwarded-For', firstIp);

  assert.equal(limited.status, 429);
  assert.match(limited.body.error, /too many authentication attempts/i);

  const independentClient = await request(app)
    .get('/auth/__rate-limit-probe')
    .set('X-Forwarded-For', secondIp);

  assert.equal(independentClient.status, 404);
});

test('PostgreSQL pool can execute a query and database health endpoint reports up', async () => {
  const query = await pool.query('SELECT 1 AS connectivity_probe');
  assert.equal(Number(query.rows[0].connectivity_probe), 1);

  const response = await request(app).get('/health/details');
  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'ok');
  assert.equal(response.body.database, 'up');
});
