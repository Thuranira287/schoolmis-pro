const { app, BrowserWindow, ipcMain, dialog, shell, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL, fileURLToPath } = require('url');
const { createTray } = require('./tray');
const { scheduleBackup, stopBackup } = require('./backup');

let mainWindow, tray;
const MAX_SAVE_BYTES = 50 * 1024 * 1024;
const MAX_OPEN_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['pdf', 'json', 'csv', 'xlsx', 'png', 'jpg', 'jpeg', 'webp', 'txt', 'doc', 'docx']);
const ALLOWED_IMPORT_EXTENSIONS = new Set(['json']);
const APP_ROOT = path.join(app.getAppPath(), 'www');
const APP_ENTRY = path.join(APP_ROOT, 'index.html');

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600,
    title: 'School MIS Pro',
    icon: path.join(APP_ROOT, 'icons', process.platform === 'win32' ? 'icon.ico' : 'icon-512.png'),
    backgroundColor: '#f5f7fb',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: path.join(app.isPackaged ? app.getAppPath() : __dirname, 'preload.js')
    }
  });

  mainWindow.loadFile(APP_ENTRY);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (['https:', 'http:'].includes(parsed.protocol)) shell.openExternal(parsed.href);
    } catch { /* deny malformed URLs */ }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const parsed = new URL(url);
      const target = path.resolve(fileURLToPath(parsed));
      const insideApp = parsed.protocol === 'file:' && (target === APP_ENTRY || target.startsWith(`${APP_ROOT}${path.sep}`));
      if (!insideApp) event.preventDefault();
    } catch { event.preventDefault(); }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.on('closed', () => { mainWindow = null; });
}

function assertTrustedSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error('Untrusted IPC sender.');
  }
  const senderUrl = new URL(event.senderFrame.url);
  if (senderUrl.href !== pathToFileURL(APP_ENTRY).href) throw new Error('IPC is only available to the packaged application.');
}

function cleanFilters(filters, allowed = ALLOWED_EXTENSIONS) {
  if (!Array.isArray(filters)) return [];
  return filters.slice(0, 5).map(filter => {
    const extensions = Array.isArray(filter?.extensions) ? filter.extensions.map(x => String(x).toLowerCase().replace(/^\./, '')).filter(x => allowed.has(x)) : [];
    return { name: String(filter?.name || 'Files').slice(0, 40), extensions };
  }).filter(filter => filter.extensions.length);
}

ipcMain.handle('save-file', async (event, payload = {}) => {
  assertTrustedSender(event);
  const { data, defaultName, filters } = payload;
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data || []);
  if (!bytes.length || bytes.length > MAX_SAVE_BYTES) throw new Error('Export is empty or exceeds the 50 MB limit.');
  const safeName = path.basename(String(defaultName || 'schoolmis-export').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')).slice(0, 120);
  const result = await dialog.showSaveDialog(mainWindow, { defaultPath: safeName, filters: cleanFilters(filters) });
  if (result.canceled || !result.filePath) return { success: false };
  const tempPath = `${result.filePath}.tmp-${process.pid}`;
  try { await fs.promises.writeFile(tempPath, bytes, { flag: 'wx' }); await fs.promises.rename(tempPath, result.filePath); }
  catch (error) { await fs.promises.rm(tempPath, { force: true }).catch(() => {}); throw error; }
  return { success: true, path: result.filePath };
});

ipcMain.handle('open-file', async (event, payload = {}) => {
  assertTrustedSender(event);
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: cleanFilters(payload.filters, ALLOWED_IMPORT_EXTENSIONS) });
  if (result.canceled || !result.filePaths[0]) return { success: false };
  const filePath = result.filePaths[0];
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile() || stat.size > MAX_OPEN_BYTES) throw new Error('Selected file is invalid or exceeds the 25 MB limit.');
  const extension = path.extname(filePath).slice(1).toLowerCase();
  if (!ALLOWED_IMPORT_EXTENSIONS.has(extension)) throw new Error('Only JSON backup files can be imported.');
  const content = await fs.promises.readFile(filePath, 'utf8');
  return { success: true, data: content };
});


// Optional OS notification (staff notices / subscription banners). Safe no-op if unsupported.
ipcMain.handle('show-notification', async (event, payload = {}) => {
  try { assertTrustedSender(event); } catch (e) { throw e; }
  if (!Notification.isSupported()) return { success: false, reason: 'unsupported' };
  const title = String(payload.title || 'School MIS Pro').slice(0, 120);
  const body = String(payload.body || '').slice(0, 500);
  const n = new Notification({ title, body, silent: !!payload.silent });
  n.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    if (payload.route) {
      mainWindow.webContents.executeJavaScript(
        `try { window.location.hash = ${JSON.stringify(String(payload.route))}; } catch (e) {}`
      ).catch(() => {});
    }
  });
  n.show();
  return { success: true };
});

app.whenReady().then(() => {
  createWindow();
  tray = createTray(mainWindow);
  scheduleBackup(mainWindow);
});

app.on('before-quit', () => stopBackup());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) { createWindow(); if (tray) tray.destroy(); tray = createTray(mainWindow); scheduleBackup(mainWindow); } });
