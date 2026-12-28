# Electron desktop packaging

The desktop application wraps the canonical `www/` frontend. Keep Electron-specific work in the root `electron/` directory and do not fork or duplicate application business logic from `www/`.

## Supported first-release targets

- Windows x64: NSIS installer (`.exe`).
- Linux x64: AppImage (portable) and Debian package (`.deb`).

## Local builds

Use Node.js 22 and npm:

```bash
npm ci
npm run electron:build:win
npm run electron:build:linux
```

Installers are written to `dist-electron/`. Windows builds should be run on Windows; Linux builds should be run on Linux. The GitHub Actions workflow builds each target on its native runner.

## Publishing

Push a version tag such as `v1.1.0`. The Electron workflow builds both operating systems and publishes the installers to a GitHub Release. The public overview page uses stable asset names through GitHub's `releases/latest/download/` endpoint.

- `School-MIS-Pro-Windows-Setup.exe`
- `School-MIS-Pro-Linux-x64.AppImage`
- `School-MIS-Pro-Linux-x64.deb`

Do not publish a release until both platform jobs succeed. Workflow-dispatch builds are CI artifacts only; they do not create a public release.

## Desktop release gates

Before a stable release, verify on real Windows and Linux machines:

- install, launch, close, restart, and uninstall behaviour;
- app data and backup paths, permissions, and recovery;
- import/export dialogs and notifications;
- offline startup and offline data integrity;
- window/tray lifecycle and safe external-link handling;
- package signing and publisher identity where configured.

The existing backup implementation is a starting point, not a substitute for tested restore/recovery. Auto-update remains disabled until a signed release channel and rollback strategy are configured.
