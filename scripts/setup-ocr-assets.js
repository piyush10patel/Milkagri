// Assembles the offline OCR pack in src/client/public/ocr/ (gitignored):
//  - copies the tesseract.js worker + WASM core from node_modules
//  - downloads the Hindi and English trained models if missing, pinned to a
//    tessdata_fast release and checked against known SHA-256 hashes
// Runs automatically before every client build, so deploys always ship a
// complete pack. Fails the build rather than ship a broken OCR pack.
// Usage: node scripts/setup-ocr-assets.js

import { copyFileSync, mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'fs';
import { createHash } from 'crypto';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const outDir = resolve(root, 'src/client/public/ocr');

const TESSDATA_RELEASE = 'https://github.com/tesseract-ocr/tessdata_fast/raw/4.1.0';
const MODELS = {
  hin: '4c73ffc59d497c186b19d1e90f5d721d678ea6b2e277b719bee4e2af12271825',
  eng: '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
};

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

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

for (const [lang, expectedHash] of Object.entries(MODELS)) {
  const target = resolve(outDir, `${lang}.traineddata`);
  if (existsSync(target) && sha256(readFileSync(target)) === expectedHash) {
    console.log(`${lang}.traineddata already present`);
    continue;
  }

  const url = `${TESSDATA_RELEASE}/${lang}.traineddata`;
  console.log(`Downloading ${url}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) {
    console.error(`Failed to download ${url} (${response.status})`);
    process.exit(1);
  }
  const data = Buffer.from(await response.arrayBuffer());
  const actualHash = sha256(data);
  if (actualHash !== expectedHash) {
    console.error(`Checksum mismatch for ${lang}.traineddata: expected ${expectedHash}, got ${actualHash}`);
    process.exit(1);
  }
  writeFileSync(`${target}.tmp`, data);
  renameSync(`${target}.tmp`, target);
  console.log(`Saved ${target}`);
}

console.log('\nOCR pack is complete.');
