import test from 'node:test';
import assert from 'node:assert/strict';
import { assertSecureApiUrl } from '../www/sync/postgres-client.js';

test('remote cloud API requires HTTPS before credentials or tokens are sent', () => {
  assert.equal(assertSecureApiUrl('https://api.school.example').protocol, 'https:');
  assert.equal(assertSecureApiUrl('http://localhost:4000').hostname, 'localhost');
  assert.equal(assertSecureApiUrl('http://127.0.0.1:4000').hostname, '127.0.0.1');
  assert.throws(
    () => assertSecureApiUrl('http://api.school.example'),
    /requires HTTPS/
  );
  assert.throws(
    () => assertSecureApiUrl('not-a-url'),
    /URL is invalid/
  );
});
