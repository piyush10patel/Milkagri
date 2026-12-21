// Client for AI (Together AI) slip scanning. The model call and its API key live
// server-side only (see src/server/modules/slips) — this module never sees
// a credential.

import { v4 as uuidv4 } from 'uuid';
import { api } from '@/lib/api';
import { parseSlipRow } from './numeralParser';
import { matchFarmer, scoreFarmer } from './farmerMatcher';
import type { AnomalyFlag, CloudOcrStatus, CloudSlipResult, FarmerRosterEntry, QuarterTally, SlipEntry, SlipNumerals } from './types';

// Minimum fuzzy-match score for a farmer to be pre-selected on a row.
export const AUTO_MATCH_THRESHOLD = 0.6;
// A read this strong overrides a different farmer picked by the AI.
const STRONG_READ = 0.9;
// The AI's pick must resolve to a roster farmer at least this closely.
const AI_PICK_RESOLVE = 0.85;

/** The line each farmer gets in the AI's hint list: "Ramlal (रामलाल)" or "Ramlal". */
export function farmerHint(farmer: FarmerRosterEntry): string {
  return farmer.hindiName && farmer.hindiName !== farmer.name_hi
    ? `${farmer.name_hi} (${farmer.hindiName})`
    : farmer.name_hi;
}

function normalizeHint(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Resolves the AI's "match" (copied from the hint list) back to a roster farmer. */
function resolveAiPick(match: string, villageRoster: FarmerRosterEntry[], villageId: string): FarmerRosterEntry | null {
  const wanted = normalizeHint(match);
  if (!wanted) return null;
  const exact = villageRoster.find((farmer) =>
    [farmerHint(farmer), farmer.name_hi, farmer.hindiName ?? ''].some((name) => name && normalizeHint(name) === wanted),
  );
  if (exact) return exact;
  const close = matchFarmer(match, villageRoster, { villageId, limit: 1 })[0];
  return close && close.score >= AI_PICK_RESOLVE ? close.farmer : null;
}

/**
 * Picks the farmer for one slip row from two independent signals: the AI's
 * own pick from the village list, and a sound-based match of the name as
 * written (so "रामलाल" finds "Ramlal" even when the AI didn't pick). The
 * AI's pick wins unless the written name very clearly reads as someone else.
 */
export function chooseFarmer(
  row: { name: string; match: string },
  villageRoster: FarmerRosterEntry[],
  villageId: string,
): { farmer: FarmerRosterEntry | null; score: number | null } {
  const read = row.name ? matchFarmer(row.name, villageRoster, { villageId, limit: 1 })[0] ?? null : null;
  const aiPick = resolveAiPick(row.match ?? '', villageRoster, villageId);

  if (aiPick && !(read && read.farmer.id !== aiPick.id && read.score >= STRONG_READ)) {
    return { farmer: aiPick, score: row.name ? scoreFarmer(row.name, aiPick).score : null };
  }
  if (read && read.score >= AUTO_MATCH_THRESHOLD) return { farmer: read.farmer, score: read.score };
  return { farmer: null, score: read?.score ?? null };
}

export function getCloudOcrStatus(): Promise<CloudOcrStatus> {
  return api.get<CloudOcrStatus>('/api/slips/cloud-status');
}

/**
 * Sends the prepared slip (one image, or a tall slip's strips top to bottom)
 * to the server for AI transcription. The village's farmer names go along as
 * hints for hard-to-read handwriting. Online only.
 */
export function analyzeSlipWithCloud(
  strips: Blob[],
  farmerNames: string[] = [],
  numerals: SlipNumerals = 'hindi',
  villageId?: string,
): Promise<CloudSlipResult> {
  const formData = new FormData();
  // Lets the server remind the AI of digits corrected on this village's earlier slips.
  if (villageId) formData.append('villageId', villageId);
  strips.forEach((strip, i) => formData.append('images', strip, `slip-${i + 1}.jpg`));
  if (farmerNames.length > 0) formData.append('farmerNames', JSON.stringify(farmerNames));
  formData.append('numerals', numerals);
  return api.postForm<CloudSlipResult>('/api/slips/analyze', formData);
}

// English digits whose hand-written shape is a Hindi digit's twin: a "9"
// on a Hindi slip is almost always १ (one) and an "8" is ४ (four).
const LOOKALIKE_DIGITS: Record<string, string> = { '9': '१', '8': '४' };

/**
 * On a slip written in Hindi digits, English digits in the AI's answer mean
 * it misread a shape. Maps the two well-known lookalikes back and flags the
 * row so a person checks it.
 */
export function fixLookalikeDigits(whole: string, numerals: SlipNumerals): { whole: string; flags: AnomalyFlag[] } {
  if (numerals !== 'hindi' || !/[0-9]/.test(whole)) return { whole, flags: [] };
  return {
    whole: whole.replace(/[98]/g, (digit) => LOOKALIKE_DIGITS[digit]),
    flags: ['english_digits_on_hindi_slip'],
  };
}

/** True for a row that clearly records no milk: total 0 and nothing ambiguous about it. */
export function isNoMilkRow(total: number | null, flagCount: number): boolean {
  return total === 0 && flagCount === 0;
}

/**
 * Scans a slip with the AI model and turns each row into a review entry:
 * quantities parsed deterministically, farmer pre-matched against the
 * village roster. Nothing here is approved — the user still reviews every row.
 */
export async function scanSlipToEntries(
  strips: Blob[],
  batchId: string,
  roster: FarmerRosterEntry[],
  villageId: string,
  numerals: SlipNumerals = 'hindi',
): Promise<SlipEntry[]> {
  const villageRoster = roster.filter((f) => f.villageId === villageId && f.isActive);
  const result = await analyzeSlipWithCloud(strips, villageRoster.map(farmerHint), numerals, villageId);

  return result.rows.map((row, index) => {
    const digits = fixLookalikeDigits(row.whole, numerals);
    const parsed = parseSlipRow(digits.whole, row.tally);
    const choice = chooseFarmer(row, villageRoster, villageId);
    const matchedFarmerId = choice.farmer?.id ?? null;
    const tallyCount = parsed.tallyCount;
    const safeTallyCount: QuarterTally | null =
      tallyCount === 0 || tallyCount === 1 || tallyCount === 2 || tallyCount === 3 ? tallyCount : null;

    return {
      id: uuidv4(),
      batchId,
      rowIndex: index,
      raw_ocr: {
        rawText: [row.name, row.whole, row.tally].filter(Boolean).join(' '),
        rawName: row.name,
        rawWhole: row.whole,
        rawTally: row.tally,
        source: 'cloud',
        confidence: null,
        ...(row.checkWhole !== undefined ? { checkWhole: row.checkWhole, checkTally: row.checkTally ?? '' } : {}),
      },
      ocr_whole: parsed.whole,
      ocr_tally_raw: row.tally,
      ocr_tally_count: tallyCount,
      ocr_total: parsed.total,
      ocr_matched_farmer_id: matchedFarmerId,
      ocr_match_score: choice.score,
      verified_farmer_id: matchedFarmerId,
      verified_whole: parsed.whole,
      verified_tally_count: safeTallyCount,
      verified_total: parsed.total,
      flags: [...parsed.flags, ...digits.flags, ...(row.checkWhole !== undefined ? (['second_reading_differs'] as const) : [])],
      // A row with no milk (blank or 0, no tally) has nothing to record —
      // start it as skipped rather than leaving it to block the slip.
      reviewState: isNoMilkRow(parsed.total, parsed.flags.length + digits.flags.length + (row.checkWhole !== undefined ? 1 : 0))
        ? 'rejected'
        : 'pending',
      was_edited: false,
      verifiedAt: null,
      verifiedBy: null,
      syncStatus: 'pending',
      syncedCollectionId: null,
    } satisfies SlipEntry;
  });
}
