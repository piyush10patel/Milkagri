// Deterministic parsing of Devanagari numerals and quarter-tally marks.
//
// This module does ALL arithmetic in plain code. OCR (local or cloud) only
// ever supplies raw text; it is never trusted to compute totals. Every
// function here is pure and side-effect free so it's trivial to unit test
// and to re-run identically during a later audit of a verified entry.

import type { AnomalyFlag, QuarterTally } from './types';

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** Converts Devanagari digits (०-९) to ASCII digits (0-9). Leaves other characters untouched. */
export function devanagariToArabic(input: string): string {
  let out = '';
  for (const ch of input) {
    const idx = DEVANAGARI_DIGITS.indexOf(ch);
    out += idx === -1 ? ch : String(idx);
  }
  return out;
}

export interface WholeNumberResult {
  value: number | null;
  flags: AnomalyFlag[];
}

/**
 * Parses the "whole number" column of a slip. Accepts Devanagari or ASCII
 * digits (and a mix of both, since OCR sometimes misreads one digit of a
 * run). Anything left over after digit conversion and whitespace trimming
 * is non-numeric and the row is flagged for mandatory review rather than
 * guessed at.
 */
export function parseWholeNumber(raw: string): WholeNumberResult {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { value: 0, flags: [] };
  }

  const converted = devanagariToArabic(trimmed).replace(/\s+/g, '');
  if (!/^\d+$/.test(converted)) {
    return { value: null, flags: ['non_numeric_whole'] };
  }

  return { value: Number(converted), flags: [] };
}

export interface TallyResult {
  count: number;
  normalized: string;
  flags: AnomalyFlag[];
}

/**
 * Counts quarter-tally strokes in the OCR'd tally column.
 *
 * Handles two well-known OCR false positives in this column specifically:
 *  - `।` (U+0964 DEVANAGARI DANDA) is visually near-identical to `|` and is
 *    frequently substituted for it by OCR engines reading tally strokes.
 *  - `॥` (U+0965 DOUBLE DANDA) is what OCR reads for two adjacent strokes,
 *    so it counts as two.
 *  - `१` (Devanagari digit 1) is sometimes misread for a single stroke when
 *    the mark is written close to vertical. Because this column never
 *    contains a numeral (the whole number lives in its own column), any
 *    `१` seen here is treated as a stroke, not a digit.
 *
 * Any other character present after normalization — anything that isn't a
 * stroke or whitespace — makes the row ambiguous and it is flagged for
 * mandatory review instead of silently guessed.
 */
export function parseTallyMarks(raw: string): TallyResult {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { count: 0, normalized: '', flags: [] };
  }

  const withoutWhitespace = trimmed.replace(/\s+/g, '');
  const normalized = withoutWhitespace.replace(/॥/g, '||').replace(/[।१]/g, '|');

  const flags: AnomalyFlag[] = [];
  const strokeMatches = normalized.match(/\|/g) ?? [];
  const nonStrokeChars = normalized.replace(/\|/g, '');

  if (nonStrokeChars.length > 0) {
    flags.push('ambiguous_tally_chars');
  }

  const count = strokeMatches.length;
  if (count > 3) {
    flags.push('tally_overflow');
  }

  return { count, normalized, flags };
}

/** The only four valid quarter-tally values, per the fixed lookup table. */
export const TALLY_VALUES: Record<QuarterTally, number> = {
  0: 0,
  1: 0.25,
  2: 0.5,
  3: 0.75,
};

/**
 * Computes `wholeNumber + tallyCount * 0.25` using integer-cent arithmetic
 * so results never drift due to binary floating-point rounding
 * (e.g. 0.1 + 0.2 !== 0.3). A tallyCount beyond the valid 0-3 range is
 * still computed (never silently clamped) so the caller can show the real
 * value next to the mandatory-review flag.
 */
export function computeTotal(whole: number, tallyCount: number): number {
  const wholeCents = Math.round(whole * 100);
  const tallyCents = Math.round(tallyCount * 25);
  return (wholeCents + tallyCents) / 100;
}

export interface ParsedSlipRow {
  whole: number | null;
  tallyCount: number | null;
  tallyNormalized: string;
  total: number | null;
  flags: AnomalyFlag[];
  needsReview: boolean;
}

/** Combines whole-number and tally parsing into one row result. */
export function parseSlipRow(rawWhole: string, rawTally: string): ParsedSlipRow {
  const wholeResult = parseWholeNumber(rawWhole);
  const tallyResult = parseTallyMarks(rawTally);

  const flags = [...wholeResult.flags, ...tallyResult.flags];
  const total =
    wholeResult.value !== null ? computeTotal(wholeResult.value, tallyResult.count) : null;

  return {
    whole: wholeResult.value,
    tallyCount: tallyResult.count,
    tallyNormalized: tallyResult.normalized,
    total,
    flags,
    needsReview: flags.length > 0,
  };
}
