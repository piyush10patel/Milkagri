// Client for AI (Together AI) slip scanning. The model call and its API key live
// server-side only (see src/server/modules/slips) — this module never sees
// a credential.

import { v4 as uuidv4 } from 'uuid';
import { api } from '@/lib/api';
import { parseSlipRow } from './numeralParser';
import { matchFarmer } from './farmerMatcher';
import type { CloudOcrStatus, CloudSlipResult, FarmerRosterEntry, QuarterTally, SlipEntry } from './types';

// Minimum fuzzy-match score for a farmer to be pre-selected on a row.
export const AUTO_MATCH_THRESHOLD = 0.6;

export function getCloudOcrStatus(): Promise<CloudOcrStatus> {
  return api.get<CloudOcrStatus>('/api/slips/cloud-status');
}

/**
 * Sends the whole cropped slip photo to the server for AI transcription.
 * The village's farmer names go along as hints for hard-to-read handwriting.
 * Online only.
 */
export function analyzeSlipWithCloud(image: Blob, farmerNames: string[] = []): Promise<CloudSlipResult> {
  const formData = new FormData();
  formData.append('image', image, image.type === 'image/png' ? 'slip.png' : 'slip.jpg');
  if (farmerNames.length > 0) formData.append('farmerNames', JSON.stringify(farmerNames));
  return api.postForm<CloudSlipResult>('/api/slips/analyze', formData);
}

/**
 * Scans a slip with the AI model and turns each row into a review entry:
 * quantities parsed deterministically, farmer pre-matched against the
 * village roster. Nothing here is approved — the user still reviews every row.
 */
export async function scanSlipToEntries(
  image: Blob,
  batchId: string,
  roster: FarmerRosterEntry[],
  villageId: string,
): Promise<SlipEntry[]> {
  const villageRoster = roster.filter((f) => f.villageId === villageId && f.isActive);
  const result = await analyzeSlipWithCloud(
    image,
    villageRoster.map((f) => f.name_hi),
  );

  return result.rows.map((row, index) => {
    const parsed = parseSlipRow(row.whole, row.tally);
    const best = matchFarmer(row.name, villageRoster, { villageId, limit: 1 })[0] ?? null;
    const matchedFarmerId = best && best.score >= AUTO_MATCH_THRESHOLD ? best.farmer.id : null;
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
      },
      ocr_whole: parsed.whole,
      ocr_tally_raw: row.tally,
      ocr_tally_count: tallyCount,
      ocr_total: parsed.total,
      ocr_matched_farmer_id: matchedFarmerId,
      ocr_match_score: best?.score ?? null,
      verified_farmer_id: matchedFarmerId,
      verified_whole: parsed.whole,
      verified_tally_count: safeTallyCount,
      verified_total: parsed.total,
      flags: [...parsed.flags],
      reviewState: 'pending',
      was_edited: false,
      verifiedAt: null,
      verifiedBy: null,
      syncStatus: 'pending',
      syncedCollectionId: null,
    } satisfies SlipEntry;
  });
}
