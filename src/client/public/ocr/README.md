# Offline OCR pack

The slip-ingestion page (`/slips/ingest`) runs OCR with `tesseract.js`
configured to load every asset from this folder (`/ocr/...`) instead of a
CDN, so recognition works with zero network calls once the pack is cached.

This folder needs four files. Two are safe to copy automatically from
packages already installed by `npm install` — run:

```sh
npm run setup:ocr-assets
```

This copies `worker.min.js` and the SIMD+LSTM WASM core
(`tesseract-core-simd-lstm.wasm[.js]`) from `node_modules/tesseract.js` and
`node_modules/tesseract.js-core` into this folder.

## The one file you need to fetch yourself: `hin.traineddata`

This is Tesseract's trained model for Hindi/Devanagari — it isn't bundled
in any npm package. Download the **fast** variant (a few MB, tuned for
speed — a better fit for field devices than the much larger "best"
variant):

```sh
curl -L -o src/client/public/ocr/hin.traineddata \
  https://github.com/tesseract-ocr/tessdata_fast/raw/main/hin.traineddata
```

Don't gzip it — `ocrService.ts` is configured with `gzip: false` and
expects the plain file.

## Verifying the pack

After both steps, this folder should contain:

```
worker.min.js
tesseract-core-simd-lstm.wasm.js
tesseract-core-simd-lstm.wasm
hin.traineddata
```

Start the app with `ENABLE_PWA=true`, open `/slips/ingest` while online,
and tap **Download Offline OCR Pack** in the status bar — that fetches all
four URLs once so the service worker's `CacheFirst` rule
(`src/client/vite.config.ts`) can serve them offline afterwards. The
status badge flips to "OCR pack ready" once Cache Storage has all four.

These four files are intentionally **not** committed to this repo (hence
the `.gitignore` entry below) — they're a multi-megabyte build-time asset,
not source code.
