// Shared types for the offline slip-ingestion feature.
// Kept dependency-free so they can be imported from pure logic, IndexedDB
// helpers, and UI components alike.

export type QuarterTally = 0 | 1 | 2 | 3;

export interface FarmerRosterEntry {
  id: string;
  /** The farmer's primary name as saved (despite the field name, often English). */
  name_hi: string;
  name_en?: string;
  /** The farmer's name in Hindi script, when known. */
  hindiName?: string | null;
  village: string;
  villageId: string;
  aliases: string[];
  isActive: boolean;
  updatedAt: string;
}

export interface RosterMeta {
  id: 'meta';
  syncedAt: number;
  farmerCount: number;
}

export type SlipBatchStatus =
  | 'capturing'
  | 'ocr_pending'
  | 'ocr_done'
  | 'needs_review'
  | 'verified'
  | 'syncing'
  | 'synced'
  | 'failed';

export interface SlipBatch {
  id: string;
  villageId: string;
  villageName: string;
  collectionDate: string; // YYYY-MM-DD
  deliverySession: 'morning' | 'evening';
  // Cleared once the batch finishes syncing (see syncEngine.ts) — the
  // verified farmer/quantity data on each entry is what matters after
  // that, and raw_ocr already preserves the audit trail. Keeping the image
  // around indefinitely would grow IndexedDB storage with no cleanup path.
  imageBlob?: Blob;
  thumbnailBlob?: Blob;
  status: SlipBatchStatus;
  createdAt: number;
  updatedAt: number;
  lastError?: string;
}

export type EntryReviewState = 'pending' | 'approved' | 'needs_edit' | 'rejected';

export interface SlipEntry {
  id: string;
  batchId: string;
  rowIndex: number;
  rowImageBlob?: Blob;

  // Raw OCR output — never mutated after capture, kept for audit.
  raw_ocr: {
    rawText: string;
    rawName: string;
    rawWhole: string;
    rawTally: string;
    source: 'offline' | 'cloud';
    confidence: number | null;
    /** What a second, independent reading of the numbers saw, when it disagreed. */
    checkWhole?: string;
    checkTally?: string;
  };

  // Deterministic parse of the raw OCR output (pure code, not AI).
  ocr_whole: number | null;
  ocr_tally_raw: string;
  ocr_tally_count: number | null;
  ocr_total: number | null;
  ocr_matched_farmer_id: string | null;
  ocr_match_score: number | null;

  // Human-verified values — what actually gets synced.
  verified_farmer_id: string | null;
  verified_whole: number | null;
  verified_tally_count: QuarterTally | null;
  verified_total: number | null;

  flags: AnomalyFlag[];
  reviewState: EntryReviewState;
  was_edited: boolean;
  verifiedAt: number | null;
  verifiedBy: string | null;

  // Per-entry sync bookkeeping. Tracked independently of the batch-level
  // sync_queue so that a retry after a partial failure never re-submits a
  // row that already made it to the server — the only idempotency
  // guarantee available without a server-side idempotency key.
  syncStatus: 'pending' | 'synced' | 'failed';
  syncedCollectionId: string | null;
  /** Why the last upload of this row failed, shown so the user can fix it. */
  syncError?: string | null;
}

export type AnomalyFlag =
  | 'tally_overflow'
  | 'ambiguous_tally_chars'
  | 'non_numeric_whole'
  | 'low_confidence'
  | 'unmatched_farmer'
  | 'duplicate_farmer_in_batch'
  | 'slip_total_mismatch'
  | 'english_digits_on_hindi_slip'
  | 'second_reading_differs'
  | 'unusual_quantity';

/** Which digits a slip's quantities are written in. */
export type SlipNumerals = 'hindi' | 'english';

export interface SyncQueueItem {
  id: string; // idempotency key
  batchId: string;
  createdAt: number;
  retryCount: number;
  lastError: string | null;
  lastAttemptAt: number | null;
}

/** Mirrors src/server/modules/slips/slips.types.ts. */
export interface CloudSlipRow {
  /** The name exactly as written on the slip. */
  name: string;
  /** The AI's pick from the village farmer list, copied from the list; "" if none. */
  match: string;
  whole: string;
  tally: string;
  /** Set when a second reading of the numbers disagreed: what it saw. */
  checkWhole?: string;
  checkTally?: string;
}

export interface CloudSlipResult {
  rows: CloudSlipRow[];
  model: string;
  latencyMs: number;
}

export interface CloudOcrStatus {
  configured: boolean;
  provider: 'together';
  model: string;
}
