import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const settings = await readFile(new URL('../www/ui/pages/settings-common.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../www/ui/app.js', import.meta.url), 'utf8');

test('Firebase cloud provider remains unavailable until tenant security is configured', () => {
  assert.match(settings, /value="firebase" disabled/);
  assert.match(settings, /server-enforced school-tenant security rules/);
  assert.match(settings, /cloudProvider === 'firebase'/);
});

test('manual sync refuses Firebase and unknown providers before importing a sync engine', () => {
  const firebaseGuard = app.indexOf("if (provider === 'firebase')");
  const unsupportedGuard = app.indexOf("if (provider !== 'postgres')");
  const postgresImport = app.indexOf("import('../sync/postgres-sync.js')");
  assert.ok(firebaseGuard >= 0);
  assert.ok(unsupportedGuard > firebaseGuard);
  assert.ok(postgresImport > unsupportedGuard);
  assert.match(app.slice(firebaseGuard, postgresImport), /Firebase sync is disabled/);
});
