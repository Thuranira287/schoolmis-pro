const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

function main() {
  const archive = process.argv[2];
  if (!archive) throw new Error('Usage: node scripts/verify-electron-package.cjs <app.asar>');
  const archivePath = path.resolve(archive);
  if (!fs.existsSync(archivePath)) throw new Error(`Electron archive not found: ${archivePath}`);

  // ASAR's Windows listing prefixes entries with a root separator; extractFile expects it removed.
  const entries = asar.listPackage(archivePath);
  const entryByName = new Map(entries.map(entry => {
    const relativeEntry = entry.replace(/^[/\\]+/, '');
    const lookupName = relativeEntry.replace(/\\/g, '/');
    return [lookupName, relativeEntry];
  }));
  const required = ['www/index.html', 'www/ui/app.js', 'www/assets/logo.png'];
  for (const file of required) {
    if (!entryByName.has(file)) throw new Error(`Packaged application is missing ${file}`);
  }
  const extract = file => asar.extractFile(archivePath, entryByName.get(file));
  const appSource = extract('www/ui/app.js').toString('utf8');
  const htmlSource = extract('www/index.html').toString('utf8');
  const logo = extract('www/assets/logo.png');

  if (!appSource.includes('src="assets/logo.png"')) {
    throw new Error('Packaged authentication screens do not reference the relative logo asset.');
  }
  if (appSource.includes('src="/assets/logo.png"')) {
    throw new Error('Packaged authentication screens contain a root-relative logo path.');
  }
  if (!htmlSource.includes('ui/app.js')) {
    throw new Error('Packaged index document does not load the application entry point.');
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (logo.length < 8 || !logo.subarray(0, 8).equals(signature)) {
    throw new Error('Packaged logo is not a valid PNG asset.');
  }
  process.stdout.write(`Verified packaged Electron assets in ${archivePath}\n`);
}

try { main(); } catch (error) {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
}