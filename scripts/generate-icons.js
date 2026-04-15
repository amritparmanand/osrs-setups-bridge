#!/usr/bin/env node
/**
 * generate-icons.js
 *
 * Generates the three PNG icon files required by manifest.json.
 * Run once before loading the extension:
 *
 *   node scripts/generate-icons.js
 *
 * No external dependencies — uses a tiny hand-rolled PNG encoder.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, '..', 'icons');

// ── Minimal PNG encoder ────────────────────────────────────────────────────
// Produces a valid, losslessly-compressed RGBA PNG from raw pixel data.

function crc32(buf) {
  let c = 0xffffffff;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let v = i;
      for (let j = 0; j < 8; j++) v = (v & 1) ? 0xedb88320 ^ (v >>> 1) : v >>> 1;
      t[i] = v;
    }
    return t;
  })());
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function uint32BE(n) {
  return Buffer.from([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBytes, data]);
  const crc = uint32BE(crc32(body));
  return Buffer.concat([uint32BE(data.length), body, crc]);
}

/**
 * Encodes a PNG.
 * @param {number} width
 * @param {number} height
 * @param {Buffer} rgba  – raw RGBA bytes, row-major, top-to-bottom
 */
function encodePNG(width, height, rgba) {
  // IHDR
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;   // bit depth
  ihdrData[9] = 2;   // colour type: RGB (no alpha needed but simpler as RGB)
  ihdrData[10] = 0;  // compression: deflate
  ihdrData[11] = 0;  // filter: adaptive
  ihdrData[12] = 0;  // interlace: none

  // Raw image data with filter byte (0 = None) prepended to each row
  const rowSize = width * 3; // RGB
  const rawRows = Buffer.alloc((rowSize + 1) * height);
  for (let y = 0; y < height; y++) {
    rawRows[y * (rowSize + 1)] = 0; // filter byte
    for (let x = 0; x < width; x++) {
      const srcOff = (y * width + x) * 4; // RGBA source
      const dstOff = y * (rowSize + 1) + 1 + x * 3;
      rawRows[dstOff]     = rgba[srcOff];     // R
      rawRows[dstOff + 1] = rgba[srcOff + 1]; // G
      rawRows[dstOff + 2] = rgba[srcOff + 2]; // B
      // alpha discarded (PNG colour type 2 = RGB)
    }
  }

  const compressed = zlib.deflateSync(rawRows, { level: 9 });

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdrData),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── Icon drawing ────────────────────────────────────────────────────────────

/**
 * Draws a simple shield/chest icon for the extension.
 * Returns an RGBA buffer of size (size × size × 4).
 *
 * Design:
 *   - Dark blue background
 *   - Gold (#c8aa6e) rounded-rect border (the chest/shield)
 *   - White letter "I" in the centre (Inventory)
 */
function drawIcon(size) {
  const data = Buffer.alloc(size * size * 4);

  // Background: #1a1a2e (dark navy)
  const BG = [0x1a, 0x1a, 0x2e, 0xff];
  // Accent: #c8aa6e (OSRS gold)
  const GOLD = [0xc8, 0xaa, 0x6e, 0xff];
  // White
  const WHITE = [0xff, 0xff, 0xff, 0xff];

  function setPixel(x, y, rgba) {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    const off = (y * size + x) * 4;
    data[off]     = rgba[0];
    data[off + 1] = rgba[1];
    data[off + 2] = rgba[2];
    data[off + 3] = rgba[3];
  }

  // Fill background
  for (let i = 0; i < size * size; i++) {
    const off = i * 4;
    data[off]     = BG[0];
    data[off + 1] = BG[1];
    data[off + 2] = BG[2];
    data[off + 3] = BG[3];
  }

  const pad = Math.max(1, Math.floor(size * 0.1));
  const borderThick = Math.max(1, Math.floor(size * 0.1));

  // Draw gold border rectangle
  for (let x = pad; x < size - pad; x++) {
    for (let t = 0; t < borderThick; t++) {
      setPixel(x, pad + t, GOLD);
      setPixel(x, size - pad - 1 - t, GOLD);
    }
  }
  for (let y = pad; y < size - pad; y++) {
    for (let t = 0; t < borderThick; t++) {
      setPixel(pad + t, y, GOLD);
      setPixel(size - pad - 1 - t, y, GOLD);
    }
  }

  // Draw a simple "I" shape in white at the centre
  const cx = Math.floor(size / 2);
  const cy = Math.floor(size / 2);
  const stemW = Math.max(1, Math.floor(size * 0.1));
  const stemH = Math.floor(size * 0.45);
  const capW = Math.max(1, Math.floor(size * 0.28));

  // Vertical stem
  for (let dy = -Math.floor(stemH / 2); dy <= Math.floor(stemH / 2); dy++) {
    for (let dx = -Math.floor(stemW / 2); dx <= Math.floor(stemW / 2); dx++) {
      setPixel(cx + dx, cy + dy, WHITE);
    }
  }

  // Top cap
  for (let dx = -Math.floor(capW / 2); dx <= Math.floor(capW / 2); dx++) {
    for (let dy = -Math.floor(stemH / 2); dy <= -Math.floor(stemH / 2) + Math.max(1, Math.floor(size * 0.08)); dy++) {
      setPixel(cx + dx, cy + dy, WHITE);
    }
  }

  // Bottom cap
  for (let dx = -Math.floor(capW / 2); dx <= Math.floor(capW / 2); dx++) {
    for (let dy = Math.floor(stemH / 2) - Math.max(0, Math.floor(size * 0.08)); dy <= Math.floor(stemH / 2); dy++) {
      setPixel(cx + dx, cy + dy, WHITE);
    }
  }

  return data;
}

// ── Main ───────────────────────────────────────────────────────────────────

fs.mkdirSync(OUT_DIR, { recursive: true });

const sizes = [16, 48, 128];
for (const size of sizes) {
  const rgba = drawIcon(size);
  const png = encodePNG(size, size, rgba);
  const outPath = path.join(OUT_DIR, `icon${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${size}×${size})`);
}

console.log('\nDone. Icons written to icons/');
