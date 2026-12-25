#!/usr/bin/env node
/**
 * Draws every icon in public/ from scripts/assets/icon.svg, and the ones of 32 px and less from icon-small.svg,
 * which has fewer and thicker pieces. Run: node scripts/generate-icons.cjs
 */

'use strict';
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

const ASSETS = path.join(__dirname, 'assets');
const OUT = path.join(__dirname, '..', 'public');

// The drawing keeps to the middle and its ground runs to the edges, so it can be cut to any shape (maskable) as it is.
const FILES = {
  'icon-192x192.png': 192,
  'icon-512x512.png': 512,
  'icon-maskable-512x512.png': 512,
  'apple-touch-icon.png': 180,
  'favicon-32x32.png': 32,
  'favicon-16x16.png': 16,
};
const ICO_SIZES = [16, 32, 48];

function draw(size) {
  const source = path.join(ASSETS, size <= 32 ? 'icon-small.svg' : 'icon.svg');
  return sharp(source).resize(size, size).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
}

/** A header, an entry of 16 bytes for each picture, then the PNGs themselves. */
function toIco(pictures) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // an icon
  header.writeUInt16LE(pictures.length, 4);
  let offset = 6 + pictures.length * 16;
  const entries = pictures.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size, 0);
    entry.writeUInt8(size, 1);
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...pictures.map(({ png }) => png)]);
}

async function generate() {
  for (const [file, size] of Object.entries(FILES)) fs.writeFileSync(path.join(OUT, file), await draw(size));
  const pictures = await Promise.all(ICO_SIZES.map(async (size) => ({ size, png: await draw(size) })));
  fs.writeFileSync(path.join(OUT, 'favicon.ico'), toIco(pictures));
}

generate().catch((error) => {
  console.error(error);
  process.exit(1);
});
