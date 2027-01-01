const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

function main() {
  const archive = process.argv[2];
  if (!archive) throw new Error('Usage: node scripts/verify-electron-package.cjs <app.asar>');
  const archivePath = path.resolve(archive);
  if (!fs.existsSync(archivePath)) throw new Error(\`Electron archive not found: \${archivePath}\`);

  const files = new Set(asar.listPackage(archivePath).map(file => file.replace(/\\/g, '/').replace(/^\/+/, '')));
  for (const file of ['www/index.html', 'www/ui/app.js', 'www/assets/logo.png']) {
    if (!files.has(file)) throw new Error(\`Packaged application is missing \${file}\`);
  }

  // @electron/asar expects platform-native path separators for extractFile.
  const appSource = asar.extractFile(archivePath, path.join('www', 'ui', 'app.js')).toString('utf8');
  const htmlSource = asar.extractFile(archivePath, path.join('www', 'index.html')).toString('utf8');
  const logo = asar.extractFile(archivePath, path.join('www', 'assets', 'logo.png'));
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
  process.stdout.write(\`Verified packaged Electron assets in \${archivePath}\n\`);
}

try { main(); } catch (error) {
  process.stderr.write(\`\${error.stack || error.message}\n\`);
  process.exitCode = 1;
}
