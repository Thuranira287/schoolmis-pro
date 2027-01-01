import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCloudLoginHttpError } from '../www/core/cloud-login-errors.js';

test('preserves server rate-limit status and message for the login screen', () => {
  const error = createCloudLoginHttpError(429, {
    error: 'Too many failed attempts. Try again in 9 minutes.',
    code: 'LOGIN_RATE_LIMITED'
  });
  assert.equal(error.message, 'Too many failed attempts. Try again in 9 minutes.');
  assert.equal(error.status, 429);
  assert.equal(error.code, 'LOGIN_RATE_LIMITED');
});

test('preserves credential, account restriction, and server errors as HTTP failures', () => {
  for (const status of [401, 403, 423, 429, 500, 502]) {
    const error = createCloudLoginHttpError(status, { error: 'Cloud authentication rejected.' });
    assert.equal(error.status, status);
    assert.equal(error.message, 'Cloud authentication rejected.');
  }
});

test('provides a safe fallback message when an HTTP error has no JSON body', () => {
  const error = createCloudLoginHttpError(503, {});
  assert.equal(error.status, 503);
  assert.equal(error.message, 'Cloud login failed (503).');
});

test('cloud HTTP authentication failures are propagated rather than retried as local logins', () => {
  const source = readFileSync(new URL('../www/core/cloud-auth.js', import.meta.url), 'utf8');
  assert.match(source, /if \(!res\.ok\) throw createCloudLoginHttpError\(res\.status, body\)/);
  assert.match(source, /Local authentication remains available only when the cloud API cannot be reached/);
  assert.doesNotMatch(source, /Invalid email\|deactivated\|suspended\|Cloud login failed/);
});