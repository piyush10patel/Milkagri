# Offline OCR pack

Slip OCR runs `tesseract.js` against the files in this folder (`/ocr/...`)
instead of a CDN, so recognition works with zero network calls once the
pack is cached on the device.

The folder needs five files, none of them committed (see `.gitignore`):

```
worker.min.js
tesseract-core-simd-lstm.wasm.js
tesseract-core-simd-lstm.wasm
hin.traineddata
eng.traineddata
```

`npm run build:client` (and so `npm run build`, Render and the Dockerfile)
assembles them automatically via `scripts/setup-ocr-assets.js`. That script
copies the worker and WASM core from `node_modules`, then downloads the
Hindi and English **fast** models from the pinned `tessdata_fast` 4.1.0
release and checks their SHA-256. A failed download or checksum fails the
build instead of shipping a broken pack. For local dev without a build, run:

```sh
npm run setup:ocr-assets
```

Both models are loaded together (`ocrService.ts`'s `LANGS`), since slips mix
Devanagari with farmer names written in English. They stay uncompressed:
`ocrService.ts` uses `gzip: false`.

## On the device

Start the app with `ENABLE_PWA=true`, open `/slips/ingest` while online, and
tap **Download Offline OCR Pack**. That fetches all five files once so the
service worker's `CacheFirst` rule (`src/client/vite.config.ts`) serves them
offline afterwards. The badge shows "OCR pack ready" once all five are cached.
