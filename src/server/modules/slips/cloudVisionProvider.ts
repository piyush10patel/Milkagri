/**
 * Cloud OCR for slip photos via Together AI's OpenAI-compatible chat API.
 * TOGETHER_API_KEY is read only here, server-side — it never reaches the
 * client or a response body.
 */

import { AppError } from '../../lib/errors.js';
import type { CloudOcrStatus, CloudSlipResult, CloudSlipRow } from './slips.types.js';

const TOGETHER_URL = 'https://api.together.xyz/v1/chat/completions';
// Together's recommended serverless vision model; cheap and reads Devanagari.
const DEFAULT_MODEL = 'Qwen/Qwen3.5-9B';
const REQUEST_TIMEOUT_MS = 60_000;
// A full slip is ~200 short rows at most; leave room so the JSON never truncates.
const MAX_OUTPUT_TOKENS = 8_000;
const MAX_ROWS = 200;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const MAX_FARMER_HINTS = 400;
const MAX_NAME_LENGTH = 80;

export type SlipNumerals = 'hindi' | 'english';

/** Which horizontal strip of a tall slip an image is (see the client's slipImage.ts). */
export interface SlipPart {
  index: number; // 1-based
  count: number;
}

export const MAX_SLIP_PARTS = 6;

const HINDI_DIGITS_GUIDE = `The quantities on this slip are written in Hindi (Devanagari) digits. Copy each digit exactly as written, as a Devanagari digit. Decide every digit from its SHAPE using this table — never from what the shape means in English digits:
  ० (0): a small circle.
  १ (1): looks like an English "9" or a "?" without the dot. That shape is ALWAYS १ — never nine.
  २ (2): looks like an English "2" — a curve on top and a stroke along the bottom, often with a small curl at the bottom-left.
  ३ (3): like an English "3" with an extra tail at the bottom.
  ४ (4): looks like an English "8" (two loops, often open at the top). That shape is ALWAYS ४ (four). Never write ८ for it.
  ५ (5), ६ (6): write them as you see them.
  ७ (7): a "v" or tick shape whose left arm ends in a small curl or hook at the top.
  ८ (8): one open, angled stroke like "<" or a "c" — no loop, no curl, no flat bottom stroke. It looks NOTHING like an English "8".
  ९ (9): a loop with a tail that curls back to the left — not the plain "9" shape, which is १.

The digits most often confused on these slips — check each one before writing it:
  - The English-8 shape is ४ (4). Write ४, not ८.
  - ७ (7) has a curl or hook; ८ (8) is a bare open angle. If you see a curl, it is ७.
  - २ (2) has a flat or curling bottom stroke; ८ (8) has none. If there is a bottom stroke, it is २.
  - The English-9 shape is १ (1); ९ (9) has its tail curling back to the left.
- Never output English digits for this slip. Write the Devanagari digit you see.
- If you truly cannot tell which digit it is, write "?" in its place instead of guessing. A person will check that row.`;

const ENGLISH_DIGITS_GUIDE = `The quantities on this slip are written in English digits (0-9). Copy them exactly as written.`;

function systemPrompt(numerals: SlipNumerals): string {
  return `You transcribe photos of hand-written milk-collection slips from Indian village dairies into JSON. Accuracy matters more than speed: these numbers decide how much each farmer is paid.

The slip layout: each row is one farmer. Left: the farmer's name. Then the whole number of litres. Then 0-3 short vertical tally strokes, each stroke = a quarter litre.

For every farmer row, top to bottom, output:
- "name": the name exactly as written, in its original script. Devanagari stays Devanagari, English stays English. Never translate, transliterate or "correct" it.
- "match": described below.
- "whole": the whole-number column, as written. Empty string if blank.
- "tally": one "|" per tally stroke, e.g. "||" for two. Empty string if none. Do not count digits or underlines as strokes.

Rules:
- Return every row that has a name or a quantity, even if it is faint or hard to read. Never drop a row; give your best reading.
- Never invent a row. Skip column headings, totals, dates, page numbers and signatures.
- Do NOT add, compute or total anything.
- Follow each row straight across from its name to its numbers, so a quantity is never paired with the row above or below. Ruled lines separate the rows.

${numerals === 'hindi' ? HINDI_DIGITS_GUIDE : ENGLISH_DIGITS_GUIDE}

Reading hand-written Devanagari names:
- Read each letter and its vowel sign (matra) before writing it.
- Easily confused letters — check which one is written: ब / व (ब has a stroke inside its loop), भ / म, घ / ध, ख / रव, थ / य, प / ष, ड / ड़, द / ढ, श / स, न / त, ग / ज, क / फ, छ / ह.
- Vowel signs: ि (short i, hook to the left of the letter) / ी (long ee, hook on the right), ु / ू (below the letter), े / ै (above), ो / ौ, ं (dot above, an "n" sound). Half letters join the next letter (श्य in श्याम, न्द्र in धर्मेन्द्र).
- Common parts of names: राम, लाल, सिंह, कुमार, देवी, प्रसाद, चंद, नाथ, बाई, दास.`;
}

const OUTPUT_FORMAT = `Respond with only JSON in this shape: {"rows":[{"name":"...","match":"...","whole":"...","tally":"..."}]}`;

/** Farmer names arrive from the client — keep them short, single-line and bounded. */
export function sanitizeFarmerNames(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const names = new Set<string>();
  for (const value of input) {
    if (typeof value !== 'string') continue;
    const name = value.replace(/[\r\n\t"`]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
    if (name) names.add(name);
    if (names.size >= MAX_FARMER_HINTS) break;
  }
  return [...names];
}

export function buildPrompt(farmerNames: string[], numerals: SlipNumerals = 'hindi'): string {
  if (farmerNames.length === 0) return `${systemPrompt(numerals)}\n\n"match": always "".\n\n${OUTPUT_FORMAT}`;
  return `${systemPrompt(numerals)}

"match": which registered farmer (list below) the row is, copied character-for-character from the list. The list is usually in English while the slip is in Hindi: "रामलाल" on the slip is "Ramlal" in the list. Compare how the names sound, not their script or spelling. Use "" when the row is not clearly one of them — never guess. The list may also help you decipher a hard-to-read name, but "name" must still be what is written. Do not add a row for a listed farmer who is not on the slip.

Farmers registered in this village:
${farmerNames.map((name) => `- ${name}`).join('\n')}

${OUTPUT_FORMAT}`;
}

/** The user-turn text that goes with the image. */
export function buildImageNote(part?: SlipPart): string {
  if (!part || part.count <= 1) return 'Transcribe every farmer row on this slip.';
  return `This image is part ${part.index} of ${part.count} of one tall slip, cut horizontally between rows (part 1 is the top). The columns are the same in every part even if the headings are only visible in part 1. Transcribe every farmer row in this part only.`;
}

function getModel(): string {
  return process.env.TOGETHER_VISION_MODEL?.trim() || DEFAULT_MODEL;
}

/**
 * Together's hybrid models (Qwen3.5, Kimi, GLM) think by default. Plain
 * transcription gains little from it and it costs seconds and tokens per
 * slip, so it is off unless TOGETHER_REASONING=default, which sends nothing
 * and leaves it to the model (for models that reject the switch).
 */
function reasoningParams(): Record<string, unknown> {
  return process.env.TOGETHER_REASONING?.trim() === 'default' ? {} : { reasoning: { enabled: false } };
}

/** Constrains the model's output to the row shape normalizeModelRows expects. */
const SLIP_SCHEMA = {
  type: 'object',
  properties: {
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          match: { type: 'string' },
          whole: { type: 'string' },
          tally: { type: 'string' },
        },
        required: ['name', 'match', 'whole', 'tally'],
      },
    },
  },
  required: ['rows'],
};

export interface SlipRequestOptions {
  farmerNames?: string[];
  numerals?: SlipNumerals;
  part?: SlipPart;
}

export function buildRequestBody(
  model: string,
  mimeType: string,
  imageBase64: string,
  options: SlipRequestOptions = {},
): Record<string, unknown> {
  return {
    model,
    temperature: 0,
    max_tokens: MAX_OUTPUT_TOKENS,
    response_format: { type: 'json_schema', json_schema: { name: 'slip_rows', schema: SLIP_SCHEMA } },
    ...reasoningParams(),
    messages: [
      { role: 'system', content: buildPrompt(options.farmerNames ?? [], options.numerals ?? 'hindi') },
      {
        role: 'user',
        content: [
          { type: 'text', text: buildImageNote(options.part) },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
        ],
      },
    ],
  };
}

export function isCloudVisionConfigured(): boolean {
  return Boolean(process.env.TOGETHER_API_KEY?.trim());
}

export function getCloudOcrStatus(): CloudOcrStatus {
  return { configured: isCloudVisionConfigured(), provider: 'together', model: getModel() };
}

function asCell(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** Model output is untrusted — keep only well-formed rows, coerced to strings. */
export function normalizeModelRows(rawContent: string): CloudSlipRow[] {
  // Some reasoning models inline their thinking as <think>…</think> before the JSON.
  const content = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) throw new AppError('AI model returned an unreadable response.', 502, 'CLOUD_OCR_BAD_RESPONSE');
    try {
      parsed = JSON.parse(match[0]);
    } catch {
      throw new AppError('AI model returned an unreadable response.', 502, 'CLOUD_OCR_BAD_RESPONSE');
    }
  }

  const rows = (parsed as { rows?: unknown })?.rows;
  if (!Array.isArray(rows)) return [];

  return rows
    .slice(0, MAX_ROWS)
    .filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
    .map((row) => {
      const tallyRaw = row.tally;
      // Some models answer with a stroke count instead of the stroke string.
      const tally =
        typeof tallyRaw === 'number' && Number.isInteger(tallyRaw) && tallyRaw >= 0 && tallyRaw <= 10
          ? '|'.repeat(tallyRaw)
          : asCell(tallyRaw);
      return { name: asCell(row.name), match: asCell(row.match), whole: asCell(row.whole), tally };
    })
    .filter((row) => row.name !== '' || row.whole !== '' || row.tally !== '');
}

export function failureMessage(status: number): string {
  switch (status) {
    case 401:
      return 'AI OCR rejected the server API key — check TOGETHER_API_KEY.';
    case 402:
      return 'Together AI account is out of credits — top it up to keep scanning.';
    case 429:
      return 'AI OCR rate limit reached — try again in a minute.';
    case 503:
      return 'AI OCR service is busy — try again in a minute.';
    default:
      return Number.isFinite(status) && status > 0
        ? `AI OCR request failed (${status}).`
        : 'AI OCR request failed.';
  }
}

export interface SlipImage {
  buffer: Buffer;
  mimeType: string;
}

/** Reads one image (a whole slip, or one strip of a tall slip) with the model. */
async function readSlipImage(
  apiKey: string,
  model: string,
  image: SlipImage,
  options: SlipRequestOptions,
): Promise<CloudSlipRow[]> {
  let response: Response;
  try {
    response = await fetch(TOGETHER_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify(buildRequestBody(model, image.mimeType, image.buffer.toString('base64'), options)),
    });
  } catch (err) {
    const timedOut = (err as Error).name === 'TimeoutError';
    throw new AppError(
      timedOut ? 'AI model took too long to respond.' : 'Could not reach the AI OCR service.',
      504,
      'CLOUD_OCR_UNREACHABLE',
    );
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error(`[slips] Together AI OCR failed: ${response.status} ${detail.slice(0, 500)}`);
    throw new AppError(failureMessage(response.status), 502, 'CLOUD_OCR_FAILED');
  }

  const body = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { code?: number; message?: string };
  };
  // Some failures arrive inside a 200 response.
  if (body.error) {
    console.error(`[slips] Together AI OCR failed: ${body.error.code ?? '?'} ${String(body.error.message).slice(0, 500)}`);
    throw new AppError(failureMessage(Number(body.error.code)), 502, 'CLOUD_OCR_FAILED');
  }
  return normalizeModelRows(body.choices?.[0]?.message?.content ?? '');
}

/**
 * Reads a slip sent as one image or as several horizontal strips (top to
 * bottom). Strips are read in parallel and their rows joined in order —
 * each strip reaches the model at full detail instead of the whole tall
 * slip being shrunk to fit the model's image size.
 */
export async function analyzeSlipImages(
  images: SlipImage[],
  options: { farmerNames?: string[]; numerals?: SlipNumerals } = {},
): Promise<CloudSlipResult> {
  const apiKey = process.env.TOGETHER_API_KEY?.trim();
  if (!apiKey) {
    throw new AppError('Cloud OCR is not configured on this server.', 503, 'CLOUD_OCR_UNAVAILABLE');
  }
  if (images.length === 0 || images.length > MAX_SLIP_PARTS) {
    throw new AppError(`Send between 1 and ${MAX_SLIP_PARTS} images.`, 400, 'VALIDATION_ERROR');
  }
  if (images.some((image) => !ALLOWED_MIME.has(image.mimeType))) {
    throw new AppError('Only JPEG, PNG or WebP images are supported.', 400, 'VALIDATION_ERROR');
  }

  const model = getModel();
  const startedAt = Date.now();
  const parts = await Promise.all(
    images.map((image, i) =>
      readSlipImage(apiKey, model, image, {
        ...options,
        part: { index: i + 1, count: images.length },
      }),
    ),
  );

  return { rows: parts.flat().slice(0, MAX_ROWS), model, latencyMs: Date.now() - startedAt };
}
