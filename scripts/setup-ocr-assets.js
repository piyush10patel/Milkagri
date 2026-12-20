// Copies the tesseract.js worker + WASM core (already present in
// node_modules once `npm install` has run) into src/client/public/ocr/.
// These two files are deterministic build artifacts of an existing
// dependency, so copying them needs no manual judgment — unlike
// hin.traineddata, which must be fetched separately (see ocr/README.md).
// Usage: node scripts/setup-ocr-assets.js

import { copyFileSync, mkdirSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const outDir = resolve(root, 'src/client/public/ocr');

mkdirSync(outDir, { recursive: true });

const files = [
  {
    from: resolve(root, 'node_modules/tesseract.js/dist/worker.min.js'),
    to: resolve(outDir, 'worker.min.js'),
  },
  {
    from: resolve(root, 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js'),
    to: resolve(outDir, 'tesseract-core-simd-lstm.wasm.js'),
  },
  {
    from: resolve(root, 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm'),
    to: resolve(outDir, 'tesseract-core-simd-lstm.wasm'),
  },
];

for (const { from, to } of files) {
  if (!existsSync(from)) {
    console.error(`Missing ${from} — run "npm install" first.`);
    process.exit(1);
  }
  copyFileSync(from, to);
  console.log(`Copied ${to}`);
}

const traineddataPath = resolve(outDir, 'hin.traineddata');
if (!existsSync(traineddataPath)) {
  console.log('\nStill needed: hin.traineddata — see src/client/public/ocr/README.md for the download command.');
} else {
  console.log('\nhin.traineddata already present — OCR pack is complete.');
}
