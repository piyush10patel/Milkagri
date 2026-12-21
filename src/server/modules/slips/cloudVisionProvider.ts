/**
 * Cloud OCR for slip photos via OpenRouter's OpenAI-compatible chat API.
 * OPENROUTER_API_KEY is read only here, server-side — it never reaches the
 * client or a response body.
 */

import { AppError } from '../../lib/errors.js';
import type { CloudOcrStatus, CloudSlipResult, CloudSlipRow } from './slips.types.js';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
// Qwen's vision models read handwriting and Devanagari well and are cheap.
const DEFAULT_MODEL = 'qwen/qwen3.8-27b';
const REASONING_EFFORTS = new Set(['none', 'default', 'low', 'medium', 'high']);
const REQUEST_TIMEOUT_MS = 45_000;
const MAX_ROWS = 200;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const MAX_FARMER_HINTS = 400;
const MAX_NAME_LENGTH = 80;

const BASE_PROMPT = `You are transcribing a photo of a milk-collection slip from an Indian village dairy.
Each row records one farmer: their name, then a whole number of litres, then 0-3 short vertical tally strokes (each stroke = a quarter litre).
The slip may be printed or handwritten. Names are often handwritten, in Hindi (Devanagari) or English.

Transcribe every farmer row from top to bottom. Rules:
- Every row that has a quantity must be returned, even when its name is handwritten, faint or hard to read. Never drop a row and never leave "name" empty when anything is written there.
- "name": the farmer's name in its original script. Devanagari stays Devanagari, English stays English. Never translate or transliterate.
- "whole": the whole-number column. These slips use traditional Hindi (Devanagari) numerals, so copy them as Devanagari digits exactly as written: ० १ २ ३ ४ ५ ६ ७ ८ ९ (= 0 1 2 3 4 5 6 7 8 9). Never convert them to English digits. Watch out: the Hindi one (१) looks like an English 9 — on these slips that shape is ONE (१), not nine. Use English digits only if that row is clearly written in English numerals. Empty string if blank.
- "tally": one "|" character per tally stroke in the quarter column, e.g. "||" for two strokes. Empty string if there are none.
- Do NOT add, compute or total anything. Skip header rows, total rows, dates and signatures.
- Never invent a row that is not on the slip.`;

const OUTPUT_FORMAT = `Respond with only JSON in this shape: {"rows":[{"name":"...","whole":"...","tally":"..."}]}`;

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

export function buildPrompt(farmerNames: string[]): string {
  if (farmerNames.length === 0) return `${BASE_PROMPT}\n\n${OUTPUT_FORMAT}`;
  return `${BASE_PROMPT}

These are the farmers registered in this village. Use them to decipher hard-to-read handwriting: when a written name is recognisably one of them (even if spelled differently or in the other script), output the name exactly as it appears in this list. When it is not one of them, transcribe what is written. Do not add a row for a listed farmer who is not on the slip.
${farmerNames.map((name) => `- ${name}`).join('\n')}

${OUTPUT_FORMAT}`;
}

function getModel(): string {
  return process.env.OPENROUTER_VISION_MODEL?.trim() || DEFAULT_MODEL;
}

/**
 * OpenRouter's unified reasoning switch. Effort defaults to "none": plain
 * transcription gains little from thinking and it costs seconds per slip.
 * "default" sends nothing and leaves it to the model — needed for models
 * that always reason and reject reasoning being turned off.
 */
function reasoningParams(): Record<string, unknown> {
  const raw = process.env.OPENROUTER_REASONING_EFFORT?.trim() ?? '';
  const effort = REASONING_EFFORTS.has(raw) ? raw : 'none';
  if (effort === 'default') return {};
  if (effort === 'none') return { reasoning: { enabled: false } };
  return { reasoning: { effort, exclude: true } };
}

export function buildRequestBody(
  model: string,
  mimeType: string,
  imageBase64: string,
  farmerNames: string[] = [],
): Record<string, unknown> {
  return {
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    // Only route to hosts of this model that honour JSON mode.
    provider: { require_parameters: true },
    ...reasoningParams(),
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: buildPrompt(farmerNames) },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
        ],
      },
    ],
  };
}

export function isCloudVisionConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim());
}

export function getCloudOcrStatus(): CloudOcrStatus {
  return { configured: isCloudVisionConfigured(), provider: 'openrouter', model: getModel() };
}

function asCell(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** Model output is untrusted — keep only well-formed rows, coerced to strings. */
export function normalizeModelRows(content: string): CloudSlipRow[] {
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
      return { name: asCell(row.name), whole: asCell(row.whole), tally };
    })
    .filter((row) => row.name !== '' || row.whole !== '' || row.tally !== '');
}

export function failureMessage(status: number): string {
  switch (status) {
    case 401:
      return 'AI OCR rejected the server API key — check OPENROUTER_API_KEY.';
    case 402:
      return 'OpenRouter account is out of credits — top it up to keep scanning.';
    case 429:
      return 'AI OCR rate limit reached — try again in a minute.';
    default:
      return Number.isFinite(status) && status > 0
        ? `AI OCR request failed (${status}).`
        : 'AI OCR request failed.';
  }
}

export async function analyzeSlipImage(
  image: Buffer,
  mimeType: string,
  farmerNames: string[] = [],
): Promise<CloudSlipResult> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new AppError('Cloud OCR is not configured on this server.', 503, 'CLOUD_OCR_UNAVAILABLE');
  }
  if (!ALLOWED_MIME.has(mimeType)) {
    throw new AppError('Only JPEG, PNG or WebP images are supported.', 400, 'VALIDATION_ERROR');
  }

  const model = getModel();
  const startedAt = Date.now();

  let response: Response;
  try {
    response = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify(buildRequestBody(model, mimeType, image.toString('base64'), farmerNames)),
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
    console.error(`[slips] OpenRouter OCR failed: ${response.status} ${detail.slice(0, 500)}`);
    throw new AppError(failureMessage(response.status), 502, 'CLOUD_OCR_FAILED');
  }

  const body = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { code?: number; message?: string };
  };
  // OpenRouter can report an upstream failure inside a 200 response.
  if (body.error) {
    console.error(`[slips] OpenRouter OCR failed: ${body.error.code ?? '?'} ${String(body.error.message).slice(0, 500)}`);
    throw new AppError(failureMessage(Number(body.error.code)), 502, 'CLOUD_OCR_FAILED');
  }
  const content = body.choices?.[0]?.message?.content ?? '';

  return { rows: normalizeModelRows(content), model, latencyMs: Date.now() - startedAt };
}
