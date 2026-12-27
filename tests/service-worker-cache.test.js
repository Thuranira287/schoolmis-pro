import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { shouldCacheRequest } = require('../www/core/service-worker-cache-policy.js');

function request(url, { method = 'GET', headers = {} } = {}) {
  const normalized = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
  );
  return {
    url,
    method,
    headers: {
      has: key => normalized.has(key.toLowerCase()),
      get: key => normalized.get(key.toLowerCase()) || null
    }
  };
}

describe('service worker cache policy', () => {
  const origin = 'https://school.example';

  test('allows same-origin static application assets', () => {
    assert.equal(shouldCacheRequest(request('/ui/app.js'), origin), true);
    assert.equal(shouldCacheRequest(request('/icons/icon-192.png'), origin), true);
    assert.equal(shouldCacheRequest(request('/legal/privacy-policy.html'), origin), true);
    assert.equal(shouldCacheRequest(request('/'), origin), true);
  });

  test('never caches authenticated requests, including static-looking URLs', () => {
    assert.equal(shouldCacheRequest(request('/sync/pull/students', {
      headers: { Authorization: 'Bearer secret' }
    }), origin), false);
    assert.equal(shouldCacheRequest(request('/ui/app.js', {
      headers: { Authorization: 'Bearer secret' }
    }), origin), false);
  });

  test('does not cache JSON/API responses or dynamic endpoints', () => {
    assert.equal(shouldCacheRequest(request('/students'), origin), false);
    assert.equal(shouldCacheRequest(request('/public-config', {
      headers: { Accept: 'application/json' }
    }), origin), false);
    assert.equal(shouldCacheRequest(request('/api/v1/students'), origin), false);
  });

  test('rejects cross-origin, non-GET and private/no-store requests', () => {
    assert.equal(shouldCacheRequest(request('https://api.example/students'), origin), false);
    assert.equal(shouldCacheRequest(request('/ui/app.js', { method: 'POST' }), origin), false);
    assert.equal(shouldCacheRequest(request('/ui/app.js', {
      headers: { 'Cache-Control': 'private, no-store' }
    }), origin), false);
  });
});
