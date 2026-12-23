const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BACKUPS = 14;
let timer = null;
let initialTimer = null;
let running = false;

async function writeBackup(mainWindow) {
  if (running || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  running = true;
  try {
    const data = await mainWindow.webContents.executeJavaScript('typeof window.exportDataForElectron === "function" ? window.exportDataForElectron() : null', true);
    if (typeof data !== 'string' || !data.length || Buffer.byteLength(data, 'utf8') > 100 * 1024 * 1024) return;
    const backupDir = path.join(app.getPath('userData'), 'backups');
    await fs.promises.mkdir(backupDir, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const destination = path.join(backupDir, `schoolmis-backup-${stamp}.json`);
    const temp = `${destination}.tmp`;
    await fs.promises.writeFile(temp, data, { flag: 'wx', mode: 0o600 });
    await fs.promises.rename(temp, destination);
    const files = (await fs.promises.readdir(backupDir)).filter(name => /^schoolmis-backup-.*\.json$/.test(name)).sort().reverse();
    await Promise.all(files.slice(MAX_BACKUPS).map(name => fs.promises.rm(path.join(backupDir, name), { force: true })));
  } catch (error) {
    console.error('Automatic backup failed:', error.message);
  } finally { running = false; }
}

function scheduleBackup(mainWindow) {
  if (timer) clearInterval(timer);
  if (initialTimer) clearTimeout(initialTimer);
  // First backup after a short startup grace period, then every 24 hours.
  initialTimer = setTimeout(() => writeBackup(mainWindow), 5 * 60 * 1000);
  timer = setInterval(() => writeBackup(mainWindow), DAY_MS);
  timer.unref?.();
  return () => { if (initialTimer) clearTimeout(initialTimer); initialTimer = null; };
}
function stopBackup() { if (timer) clearInterval(timer); if (initialTimer) clearTimeout(initialTimer); timer = null; initialTimer = null; }
module.exports = { scheduleBackup, stopBackup };
