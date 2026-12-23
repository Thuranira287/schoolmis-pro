#!/usr/bin/env node
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import sharp from 'sharp';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const iconsDir = join(root, 'www', 'icons');
const STANDARD_SIZES = [72, 96, 192];
const MASKABLE_SIZE = 512;
const MASKABLE_SAFE_ZONE_RATIO = 0.8;

async function generateIcons(sourcePath) {
  if (!existsSync(sourcePath)) {
    console.error(`No source logo found at ${sourcePath}.`);
    console.error('Add a square PNG (ideally 512×512 or larger) at www/assets/logo.png, or pass a path: node scripts/generate-icons.js path/to/logo.png');
    process.exitCode = 1;
    return;
  }

  mkdirSync(iconsDir, { recursive: true });

  for (const size of STANDARD_SIZES) {
    const outPath = join(iconsDir, `icon-${size}.png`);
    await sharp(sourcePath)
      .resize(size, size, { fit: 'cover' })
      .png()
      .toFile(outPath);
    console.log(`Wrote ${outPath}`);
  }

  const safeZoneSize = Math.round(MASKABLE_SIZE * MASKABLE_SAFE_ZONE_RATIO);
  const padding = Math.round((MASKABLE_SIZE - safeZoneSize) / 2);
  const maskablePath = join(iconsDir, 'icon-512.png');

  await sharp(sourcePath)
    .resize(safeZoneSize, safeZoneSize, { fit: 'contain', background: { r: 15, g: 52, b: 96, alpha: 1 } }) // matches --primary / theme_color
    .extend({ top: padding, bottom: padding, left: padding, right: padding, background: { r: 15, g: 52, b: 96, alpha: 1 } })
    .png()
    .toFile(maskablePath);
  console.log(`Wrote ${maskablePath} (maskable — logo padded to the 80% safe zone)`);

  console.log(`\nDone. Generated ${STANDARD_SIZES.length + 1} icon(s) in ${iconsDir}`);
}

const sourceArg = process.argv[2];
const sourcePath = sourceArg ? resolve(sourceArg) : join(root, 'www', 'assets', 'logo.png');
await generateIcons(sourcePath);
