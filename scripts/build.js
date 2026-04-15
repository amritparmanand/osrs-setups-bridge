#!/usr/bin/env node
/**
 * scripts/build.js
 *
 * Copies src/ → dist/.
 * Pass --zip to also produce extension.zip for Chrome Web Store submission.
 *
 *   node scripts/build.js        # build only
 *   node scripts/build.js --zip  # build + zip
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC  = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');

const shouldZip = process.argv.includes('--zip');

// 1. Clean and copy src → dist
fs.rmSync(DIST, { recursive: true, force: true });
fs.cpSync(SRC, DIST, { recursive: true });

// 2. Validate
const manifestPath = path.join(DIST, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  console.error('ERROR: manifest.json not found in src/');
  process.exit(1);
}
if (!fs.existsSync(path.join(SRC, 'icons'))) {
  console.error('ERROR: src/icons/ not found. Run "npm run icons" first.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
console.log(`Built ${manifest.name} v${manifest.version} → dist/`);

// 3. Optional zip (for Chrome Web Store)
if (shouldZip) {
  const zipPath = path.join(ROOT, 'extension.zip');
  if (fs.existsSync(zipPath)) fs.rmSync(zipPath);
  execSync(`zip -r "${zipPath}" .`, { cwd: DIST, stdio: 'inherit' });
  const kb = (fs.statSync(zipPath).size / 1024).toFixed(1);
  console.log(`Packaged → extension.zip (${kb} KB)`);
}
