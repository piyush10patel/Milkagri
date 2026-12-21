// Fuzzy matching of an OCR'd farmer name against the cached village roster.
// Pure functions — no IndexedDB or network access here, so this is trivial
// to unit test and to re-run against a different roster slice (e.g. only
// one village) from the UI.

import { soundSimilarity } from './phonetic';
import type { FarmerRosterEntry } from './types';

/** Collapses whitespace and strips punctuation that OCR sometimes injects between words. */
function normalizeName(input: string): string {
  return input
    .trim()
    .replace(/[.,;:!?'"()ـ\-]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Classic Levenshtein edit distance (insert/delete/substitute), computed
 * with a two-row rolling array so matching against a roster of a few
 * hundred farmers stays cheap.
 */
export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prevRow = Array.from({ length: b.length + 1 }, (_, j) => j);
  let currRow = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    currRow[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      currRow[j] = Math.min(
        prevRow[j] + 1, // deletion
        currRow[j - 1] + 1, // insertion
        prevRow[j - 1] + cost, // substitution
      );
    }
    [prevRow, currRow] = [currRow, prevRow];
  }

  return prevRow[b.length];
}

/** Normalized similarity in [0, 1], where 1 is an exact match, derived from edit distance. Expects already-normalized input. */
function levenshteinSimilarityNormalized(normA: string, normB: string): number {
  const maxLen = Math.max(normA.length, normB.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(normA, normB) / maxLen;
}

/** Normalized similarity in [0, 1], where 1 is an exact match, derived from edit distance. */
export function levenshteinSimilarity(a: string, b: string): number {
  return levenshteinSimilarityNormalized(normalizeName(a), normalizeName(b));
}

/**
 * Token-set similarity: treats each name as a bag of words and scores by
 * overlap. This catches cases Levenshtein alone misses — e.g. OCR dropping
 * or reordering a middle name/surname — as long as most words survive.
 * Expects already-normalized input.
 */
function tokenSimilarityNormalized(normA: string, normB: string): number {
  const tokensA = normA.split(' ').filter(Boolean);
  const tokensB = normB.split(' ').filter(Boolean);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setB = new Set(tokensB);
  let matched = 0;
  for (const token of tokensA) {
    if (setB.has(token)) matched += 1;
  }
  return (2 * matched) / (tokensA.length + tokensB.length);
}

/** Token-set similarity — see tokenSimilarityNormalized. Normalizes its inputs first. */
export function tokenSimilarity(a: string, b: string): number {
  return tokenSimilarityNormalized(normalizeName(a), normalizeName(b));
}

/**
 * Blended score: the better of spelling similarity (edit distance with a
 * token-overlap boost) and sound similarity. Sound similarity is what lets
 * a slip's "रामलाल" match a farmer saved as "Ramlal", and "Raamlaal" match
 * "Ram Lal". Normalizes each string once — this runs once per roster entry
 * per keystroke in the farmer combobox.
 */
function combinedScore(raw: string, candidate: string): number {
  const normRaw = normalizeName(raw);
  const normCandidate = normalizeName(candidate);
  const lev = levenshteinSimilarityNormalized(normRaw, normCandidate);
  const token = tokenSimilarityNormalized(normRaw, normCandidate);
  return Math.max(lev, 0.7 * lev + 0.3 * token, soundSimilarity(raw, candidate));
}

export interface FarmerMatch {
  farmer: FarmerRosterEntry;
  score: number;
  matchedOn: 'name_hi' | 'name_en' | 'hindi_name' | 'alias';
}

export interface MatchOptions {
  /** Restrict candidates to a single village (recommended — a slip belongs to one village). */
  villageId?: string;
  /** Minimum score to include in results at all. Default 0.4. */
  minScore?: number;
  /** Maximum number of ranked candidates to return. Default 5. */
  limit?: number;
}

/** One farmer's best-scoring match against a raw name, over every name it is known by. */
export function scoreFarmer(rawName: string, farmer: FarmerRosterEntry): FarmerMatch {
  const candidates: Array<{ value: string; matchedOn: FarmerMatch['matchedOn'] }> = [
    { value: farmer.name_hi, matchedOn: 'name_hi' },
    ...(farmer.name_en ? [{ value: farmer.name_en, matchedOn: 'name_en' as const }] : []),
    ...(farmer.hindiName ? [{ value: farmer.hindiName, matchedOn: 'hindi_name' as const }] : []),
    ...farmer.aliases.map((alias) => ({ value: alias, matchedOn: 'alias' as const })),
  ];

  let best: FarmerMatch = { farmer, score: 0, matchedOn: 'name_hi' };
  for (const candidate of candidates) {
    const score = combinedScore(rawName, candidate.value);
    if (score > best.score) best = { farmer, score, matchedOn: candidate.matchedOn };
  }
  return best;
}

/**
 * Ranks every roster entry (optionally scoped to one village) against the
 * raw OCR'd name, checking every name each farmer is known by and keeping
 * each farmer's single best-scoring match. Returns candidates sorted
 * highest score first.
 */
export function matchFarmer(
  rawName: string,
  roster: FarmerRosterEntry[],
  options: MatchOptions = {},
): FarmerMatch[] {
  const { villageId, minScore = 0.4, limit = 5 } = options;
  const pool = villageId ? roster.filter((f) => f.villageId === villageId) : roster;

  const results: FarmerMatch[] = [];

  for (const farmer of pool) {
    const best = scoreFarmer(rawName, farmer);
    if (best.score >= minScore) {
      results.push(best);
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}
