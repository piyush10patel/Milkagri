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

const BASE_PROMPT = `You are transcribing a photo of a milk-collection slip from an Indian village dairy.
Each row records one farmer: their name, then a whole number of litres, then 0-3 short vertical tally strokes (each stroke = a quarter litre).
The slip may be printed or handwritten. Names are often handwritten, in Hindi (Devanagari) or English.

Transcribe every farmer row from top to bottom. Rules:
- Every row that has a quantity must be returned, even when its name is handwritten, faint or hard to read. Never drop a row and never leave "name" empty when anything is written there.
- "name": the farmer's name exactly as written, in its original script. Devanagari stays Devanagari, English stays English. Never translate or transliterate it.
- "whole": the whole-number column. These slips use traditional Hindi (Devanagari) numerals, so copy them as Devanagari digits exactly as written: ० १ २ ३ ४ ५ ६ ७ ८ ९ (= 0 1 2 3 4 5 6 7 8 9). Never convert them to English digits. Watch out: the Hindi one (१) looks like an English 9 — on these slips that shape is ONE (१), not nine. Use English digits only if that row is clearly written in English numerals. Empty string if blank.
- "tally": one "|" character per tally stroke in the quarter column, e.g. "||" for two strokes. Empty string if there are none.
- Do NOT add, compute or total anything. Skip header rows, total rows, dates and signatures.
- Never invent a row that is not on the slip.

How to read the handwriting accurately:
- Work row by row. Follow each line across from the name to its number so a row's quantity is never paired with the row above or below.
- Read each name letter by letter, including its vowel signs (matras), before writing it. Hand-written Devanagari letters that are easily confused — look closely at which one is written:
  ब / व (ब has a small diagonal stroke inside its loop, व does not), भ / म, घ / ध, ख / रव, थ / य, प / ष, ड / ड़, द / ढ, श / स, न / त, ग / ज, क / फ, छ / ह.
  Vowel signs: ि (short i, hook to the left) / ी (long ee, hook to the right), ु / ू, े / ै, ो / ौ, and a dot above (ं) for n.
  Half letters join the next letter (e.g. श्य in श्याम, न्द्र in धर्मेन्द्र) — keep them joined.
- Common village names and surnames help: राम, लाल, सिंह, कुमार, देवी, प्रसाद, चंद, नाथ, बाई. A word that almost matches one of these usually is that word.
- Hindi digits that look alike: १ (one, like an English 9) vs ९ (nine, with a curl at the bottom), ७ (seven) vs ९, ६ (six) vs ३ (three), ४ (four, like an English 8), ५ (five), ० (zero, a small circle). Copy exactly what is written.
- If a letter or digit is genuinely unreadable, give your best reading — never skip the row.`;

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

export function buildPrompt(farmerNames: string[]): string {
  if (farmerNames.length === 0) return `${BASE_PROMPT}\n- "match": always "".\n\n${OUTPUT_FORMAT}`;
  return `${BASE_PROMPT}
- "match": which registered farmer (list below) this row is, copied character-for-character from the list. The list is often in English while the slip is in Hindi: "रामलाल" on the slip is "Ramlal" in the list. Compare how the names sound, not their script or spelling. Use "" when the row is not clearly one of them — never guess.

These are the farmers registered in this village. They also help decipher hard-to-read handwriting, but "name" must still be what is written. Do not add a row for a listed farmer who is not on the slip.
${farmerNames.map((name) => `- ${name}`).join('\n')}

${OUTPUT_FORMAT}`;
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

export function buildRequestBody(
  model: string,
  mimeType: string,
  imageBase64: string,
  farmerNames: string[] = [],
): Record<string, unknown> {
  return {
    model,
    temperature: 0,
    max_tokens: MAX_OUTPUT_TOKENS,
    response_format: { type: 'json_schema', json_schema: { name: 'slip_rows', schema: SLIP_SCHEMA } },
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

export async function analyzeSlipImage(
  image: Buffer,
  mimeType: string,
  farmerNames: string[] = [],
): Promise<CloudSlipResult> {
  const apiKey = process.env.TOGETHER_API_KEY?.trim();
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
    response = await fetch(TOGETHER_URL, {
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
  const content = body.choices?.[0]?.message?.content ?? '';

  return { rows: normalizeModelRows(content), model, latencyMs: Date.now() - startedAt };
}
