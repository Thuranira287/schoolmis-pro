#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'www', 'assets', 'logo.png');
const out = join(root, 'www', 'icons');

const sizes = [16, 24, 32, 48, 64, 72, 96, 128, 180, 192, 256, 512, 1024];
const aliases = {
  'icon-24.png': 24,
  'icon-72.png': 72,
  'icon-96.png': 96,
  'icon-192.png': 192,
  'icon-512.png': 512,
  '512x512.png': 512,
  'android-chrome-512x512.png': 512,
  'apple-touch-icon.png': 180,
  'desktop-icon.png': 512,
  'favicon-16x16.png': 16,
  'favicon-32x32.png': 32
};

await mkdir(out, { recursive: true });

const pngs = new Map();
for (const size of sizes) {
  const png = await sharp(source)
    .resize(size, size, { fit: 'contain', background: '#ffffff' })
    .png()
    .toBuffer();
  pngs.set(size, png);
  await writeFile(join(out, `${size}x${size}.png`), png);
}

for (const [filename, size] of Object.entries(aliases)) {
  const png = pngs.get(size);
  await writeFile(join(out, filename), png);
}

// ICO supports embedded PNG payloads; include common Windows shell sizes.
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const entries = icoSizes.map(size => pngs.get(size));
const header = Buffer.alloc(6 + entries.length * 16);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // ICO resource type
header.writeUInt16LE(entries.length, 4);

let offset = header.length;
entries.forEach((png, index) => {
  const p = 6 + index * 16;
  const size = icoSizes[index];
  header.writeUInt8(size === 256 ? 0 : size, p);
  header.writeUInt8(size === 256 ? 0 : size, p + 1);
  header.writeUInt8(0, p + 2);
  header.writeUInt8(0, p + 3);
  header.writeUInt16LE(1, p + 4);
  header.writeUInt16LE(32, p + 6);
  header.writeUInt32LE(png.length, p + 8);
  header.writeUInt32LE(offset, p + 12);
  offset += png.length;
});

const ico = Buffer.concat([header, ...entries]);
await writeFile(join(out, 'icon.ico'), ico);
await writeFile(join(out, 'school-mis-pro-desktop.ico'), ico);

console.log(`Generated ${sizes.length + Object.keys(aliases).length + 2} icon assets from ${source}`);
