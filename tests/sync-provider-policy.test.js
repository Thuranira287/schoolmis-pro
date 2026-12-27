import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSupportedSyncProvider } from '../www/sync/provider-policy.js';

test('only PostgreSQL is allowed to run foreground or background cloud sync', () => {
  assert.equal(isSupportedSyncProvider('postgres'), true);
  assert.equal(isSupportedSyncProvider('none'), false);
  assert.equal(isSupportedSyncProvider('firebase'), false);
  assert.equal(isSupportedSyncProvider('unknown'), false);
  assert.equal(isSupportedSyncProvider(undefined), false);
});
