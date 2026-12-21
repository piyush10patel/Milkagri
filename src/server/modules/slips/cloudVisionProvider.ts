/**
 * Cloud OCR for slip photos via Groq's OpenAI-compatible vision API.
 * GROQ_API_KEY is read only here, server-side — it never reaches the client
 * or a response body.
 */

import { AppError } from '../../lib/errors.js';
import type { CloudOcrStatus, CloudSlipResult, CloudSlipRow } from './slips.types.js';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
// Qwen's vision models read handwriting and Devanagari markedly better than Llama 4 Scout.
const DEFAULT_MODEL = 'qwen/qwen3.8-27b';
const REASONING_EFFORTS = new Set(['none', 'default', 'low', 'medium', 'high']);
const REQUEST_TIMEOUT_MS = 45_000;
const MAX_ROWS = 200;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const PROMPT = `You are transcribing a photo of a milk-collection slip from an Indian village dairy.
Each row records one farmer: their name, then a whole number of litres, then 0-3 short vertical tally strokes (each stroke = a quarter litre).

Transcribe every farmer row from top to bottom. Rules:
- "name": exactly as written, in its original script. Devanagari stays Devanagari, English stays English. Never translate or transliterate.
- "whole": the whole-number column exactly as written (Devanagari digits ०-९ or 0-9). Empty string if blank.
- "tally": one "|" character per tally stroke in the quarter column, e.g. "||" for two strokes. Empty string if there are none.
- Do NOT add, compute or total anything. Skip header rows, total rows, dates and signatures.
- Never invent a row. If a cell is hard to read, give your best reading of the characters you actually see.

Respond with only JSON in this shape: {"rows":[{"name":"...","whole":"...","tally":"..."}]}`;

function getModel(): string {
  return process.env.GROQ_VISION_MODEL?.trim() || DEFAULT_MODEL;
}

/**
 * Qwen models on Groq reason before answering. With JSON mode Groq rejects
 * the default "raw" reasoning format (it would put <think> text in the
 * content), so the reasoning is hidden. Effort defaults to "none": plain
 * transcription gains little from it and it costs seconds per slip.
 */
function reasoningParams(model: string): Record<string, string> {
  if (!model.startsWith('qwen/')) return {};
  const effort = process.env.GROQ_REASONING_EFFORT?.trim() ?? '';
  return { reasoning_format: 'hidden', reasoning_effort: REASONING_EFFORTS.has(effort) ? effort : 'none' };
}

export function buildGroqRequestBody(model: string, mimeType: string, imageBase64: string): Record<string, unknown> {
  return {
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    ...reasoningParams(model),
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: PROMPT },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
        ],
      },
    ],
  };
}

export function isCloudVisionConfigured(): boolean {
  return Boolean(process.env.GROQ_API_KEY?.trim());
}

export function getCloudOcrStatus(): CloudOcrStatus {
  return { configured: isCloudVisionConfigured(), provider: 'groq', model: getModel() };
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

export async function analyzeSlipImage(image: Buffer, mimeType: string): Promise<CloudSlipResult> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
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
    response = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify(buildGroqRequestBody(model, mimeType, image.toString('base64'))),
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
    console.error(`[slips] Groq OCR failed: ${response.status} ${detail.slice(0, 500)}`);
    const message =
      response.status === 401
        ? 'AI OCR rejected the server API key — check GROQ_API_KEY.'
        : response.status === 429
          ? 'AI OCR rate limit reached — try again in a minute.'
          : `AI OCR request failed (${response.status}).`;
    throw new AppError(message, 502, 'CLOUD_OCR_FAILED');
  }

  const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = body.choices?.[0]?.message?.content ?? '';

  return { rows: normalizeModelRows(content), model, latencyMs: Date.now() - startedAt };
}
