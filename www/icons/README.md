# School MIS Pro brand and application icons

The supplied School MIS Pro artwork is the source of the application icon family.

## Included assets

- `www/assets/logo.png` — square master launcher/logo artwork used by the web app and report generator.
- `www/assets/school-mis-pro-full-logo.jpg` — original full portrait logo artwork, preserved.
- `www/favicon.svg` — simplified vector browser favicon.
- `www/icons/icon.ico` — Windows desktop / Start Menu / installer icon with multiple resolutions.
- `www/icons/16x16.png` through `1024x1024.png` — Linux desktop icon sizes and general-purpose icon exports.
- `www/icons/icon-72.png`, `icon-96.png`, `icon-192.png` — PWA and launcher sizes.
- `www/icons/512x512.png` — standard PWA icon.
- `www/icons/icon-512.png` — padded Android/PWA maskable icon.
- `resources/icon.png` and `resources/splash.png` — source assets for generating native Capacitor Android launcher and splash resources.

## Electron

The Windows build uses `www/icons/icon.ico`. The Linux build uses `www/icons` with conventional `<size>x<size>.png` filenames. The installer and desktop shortcut inherit the Electron application icon from this configuration.

## Android

The repository includes Capacitor source assets in `resources/`. To generate native Android mipmap and splash resources, install the compatible `@capacitor/assets` package and run `npx capacitor-assets generate`. Then run `npx cap sync android`. Review the generated Android resources before publishing.

## Regeneration

The existing `npm run generate-icons` command regenerates the PWA standard sizes from `www/assets/logo.png`. The Windows `.ico`, Linux size set and Capacitor source images are also included as generated deliverables in this archive. If the source artwork changes, regenerate those platform assets together so they remain visually consistent.
