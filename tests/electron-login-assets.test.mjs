import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSource = readFileSync(path.join(root, 'www/ui/app.js'), 'utf8');
const entryUrl = pathToFileURL(path.join(root, 'www/index.html'));
const logoUrl = new URL('assets/logo.png', entryUrl);

test('login and public auth screens use the packaged relative logo asset', () => {
  assert.equal(existsSync(path.join(root, 'www/assets/logo.png')), true);
  assert.match(appSource, /src="assets\/logo\.png"/);
  assert.doesNotMatch(appSource, /src="\/assets\/logo\.png"/);
  assert.equal(logoUrl.protocol, 'file:');
  assert.equal(path.resolve(fileURLToPath(logoUrl)), path.join(root, 'www/assets/logo.png'));
});

test('all seven public authentication logo references resolve consistently', () => {
  const references = appSource.match(/src="assets\/logo\.png"/g) || [];
  assert.equal(references.length, 7);
});
