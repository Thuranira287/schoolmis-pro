const { app, Menu, Tray } = require('electron');
const path = require('path');
const fs = require('fs');

// System tray for always-on access.
//
// HARDENED: Tray() throws if the icon file doesn't exist (confirmed by
// actually launching the app under Xvfb during development — it surfaced
// as an unhandled promise rejection, a real crash risk, not a hypothetical
// one). A missing/corrupt icon should degrade to "no tray icon" rather
// than take the whole app down, especially since this runs during
// app.whenReady() before the user has any window open to see an error in.
function createTray(mainWindow) {
  const iconPath = path.join(app.getAppPath(), 'www', 'icons', 'icon-192.png');
  if (!fs.existsSync(iconPath)) {
    console.error(`Tray icon not found at ${iconPath} — skipping tray creation. Run 'npm run generate-icons' after adding www/assets/logo.png.`);
    return null;
  }

  let tray;
  try {
    tray = new Tray(iconPath);
  } catch (err) {
    console.error('Failed to create system tray icon:', err.message);
    return null;
  }

  const menu = Menu.buildFromTemplate([
    { label: 'Open MIS Pro', click: () => mainWindow.show() },
    { label: 'Dashboard', click: () => { mainWindow.show(); mainWindow.webContents.executeJavaScript("showPage('dashboard')"); } },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip('School MIS Pro');
  return tray;
}

module.exports = { createTray };
