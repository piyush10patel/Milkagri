// Offline-first OCR for slip rows, built on tesseract.js running entirely
// against locally-hosted assets (see public/ocr/README.md) — no network
// call is made during recognition once the pack has been downloaded once.
//
// OCR only ever produces `rawText`. All arithmetic lives in numeralParser.ts;
// this file's job ends at splitting a line of OCR text into a name segment,
// a whole-number segment, and a tally-marks segment.

import { createWorker, type Worker } from 'tesseract.js';
import { parseSlipRow, type ParsedSlipRow } from './numeralParser';
import { measureAsync } from '@/lib/perfMonitor';

const OCR_BASE_PATH = '/ocr';
// Slips are printed/handwritten in a mix of Devanagari and Latin script (farmer
// names are sometimes written in English) — loading both trained models lets
// Tesseract recognize either per line without the agent picking a mode.
const LANGS = ['hin', 'eng'];
const LANG = LANGS.join('+');

/** Public asset paths the service worker's runtime-caching rule targets. See vite.config.ts. */
export const OCR_PACK_URLS = [
  `${OCR_BASE_PATH}/worker.min.js`,
  `${OCR_BASE_PATH}/tesseract-core-simd-lstm.wasm.js`,
  `${OCR_BASE_PATH}/tesseract-core-simd-lstm.wasm`,
  ...LANGS.map((lang) => `${OCR_BASE_PATH}/${lang}.traineddata`),
];

let workerPromise: Promise<Worker> | null = null;

function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = createWorker(LANG, undefined, {
      workerPath: `${OCR_BASE_PATH}/worker.min.js`,
      corePath: `${OCR_BASE_PATH}/tesseract-core-simd-lstm.wasm.js`,
      langPath: OCR_BASE_PATH,
      gzip: false,
      // tesseract.js's own IndexedDB blob cache would duplicate what the
      // service worker already caches — skip it and let the SW own this.
      cacheMethod: 'none',
    }).catch((err) => {
      workerPromise = null; // allow retry on next call
      throw err;
    });
  }
  return workerPromise;
}

/**
 * Checks whether every OCR pack asset is already present in the browser's
 * Cache Storage (populated by the "Download Offline OCR Pack" action and
 * kept by the SW's CacheFirst rule — see vite.config.ts). Does not touch
 * the network.
 */
export async function isOcrPackReady(): Promise<boolean> {
  if (!('caches' in window)) return false;
  for (const url of OCR_PACK_URLS) {
    const match = await caches.match(url);
    if (!match) return false;
  }
  return true;
}

export interface DownloadProgress {
  loaded: number;
  total: number;
  url: string;
}

/**
 * Fetches every OCR pack asset so the SW's runtime-caching rule stores it
 * for offline use. Intended to run once, on a working connection, from the
 * "Download Offline OCR Pack" button.
 */
export async function downloadOcrPack(
  onProgress?: (progress: DownloadProgress) => void,
): Promise<void> {
  for (const url of OCR_PACK_URLS) {
    const response = await fetch(url);
    if (!response.ok || !response.body) {
      throw new Error(`Failed to download OCR asset: ${url} (${response.status})`);
    }

    const total = Number(response.headers.get('content-length') ?? 0);
    const reader = response.body.getReader();
    let loaded = 0;
    // Draining the stream (rather than response.blob()) lets the SW's fetch
    // handler see the full response and cache it, while still reporting
    // progress to the caller.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      loaded += value.length;
      onProgress?.({ loaded, total, url });
    }
  }
}

export interface OcrRowResult {
  rawText: string;
  rawName: string;
  rawWhole: string;
  rawTally: string;
  confidence: number;
  parsed: ParsedSlipRow;
}

const TALLY_RUN_RE = /[|।॥१]{1,}\s*$/;
const WHOLE_NUMBER_RE = /[०-९0-9]+\s*$/;

/**
 * Splits one OCR'd slip line into name / whole-number / tally segments.
 *
 * Assumes the printed layout is "<name> <whole number> <tally marks>" read
 * left to right, which matches the slip format this page is built for. The
 * split works from the end of the line backward: first peel off a trailing
 * run of tally-stroke-like characters, then (from what remains) peel off a
 * trailing run of digits for the whole number, and whatever's left is the
 * name. Either trailing segment can be empty (e.g. no tally marks at all).
 */
export function splitSlipLine(rawText: string): { name: string; whole: string; tally: string } {
  let remainder = rawText.trim();

  const tallyMatch = remainder.match(TALLY_RUN_RE);
  const tally = tallyMatch ? tallyMatch[0].trim() : '';
  if (tallyMatch) {
    remainder = remainder.slice(0, tallyMatch.index).trim();
  }

  const wholeMatch = remainder.match(WHOLE_NUMBER_RE);
  const whole = wholeMatch ? wholeMatch[0].trim() : '';
  if (wholeMatch) {
    remainder = remainder.slice(0, wholeMatch.index).trim();
  }

  return { name: remainder, whole, tally };
}

function toRowResult(line: string, confidence: number): OcrRowResult {
  const { name, whole, tally } = splitSlipLine(line);
  return {
    rawText: line,
    rawName: name,
    rawWhole: whole,
    rawTally: tally,
    confidence,
    parsed: parseSlipRow(whole, tally),
  };
}

/** Runs OCR on one cropped row image and deterministically parses the result. */
export async function recognizeSlipRow(image: Blob): Promise<OcrRowResult> {
  const worker = await getWorker();
  const { data } = await worker.recognize(image);
  return toRowResult(data.text.trim(), data.confidence);
}

export interface OcrPageResult {
  rows: OcrRowResult[];
  fullText: string;
  pageConfidence: number;
}

/**
 * OCRs a full slip into one result per non-blank line. Each row carries its
 * own line confidence (not the page average), so one smudged row gets
 * flagged without dragging every other row down with it.
 */
export async function recognizeSlipPage(image: Blob): Promise<OcrPageResult> {
  return measureAsync('ocr_duration', async () => {
    const worker = await getWorker();
    const { data } = await worker.recognize(image, {}, { text: true, blocks: true });

    const lines = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((p) => p.lines));
    const rawLines =
      lines.length > 0
        ? lines.map((line) => ({ text: line.text.trim(), confidence: line.confidence }))
        : data.text.split('\n').map((text) => ({ text: text.trim(), confidence: data.confidence }));

    return {
      rows: rawLines.filter((line) => line.text).map((line) => toRowResult(line.text, line.confidence)),
      fullText: data.text,
      pageConfidence: data.confidence,
    };
  });
}

export async function recognizeSlipImage(image: Blob): Promise<OcrRowResult[]> {
  return (await recognizeSlipPage(image)).rows;
}

export async function terminateOcrWorker(): Promise<void> {
  if (!workerPromise) return;
  const worker = await workerPromise;
  await worker.terminate();
  workerPromise = null;
}
