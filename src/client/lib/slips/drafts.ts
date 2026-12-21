import { deleteSlipBatch, listSlipBatchesByStatus, listSyncQueue } from './offlineDb';
import type { SlipBatch } from './types';

// A slip photo being cropped or a slip being reviewed is kept on the device
// and picked up again for this long — the phone may close the app in the
// background (often while the camera is open) and all screen state with it.
const RESUME_WITHIN_MS = 12 * 60 * 60 * 1000;

/** The most recent unfinished slip for this village and day, if any. */
export function pickResumableBatch(batches: SlipBatch[], villageId: string, date: string, now: number = Date.now()): SlipBatch | null {
  const candidates = batches
    .filter((b) => b.villageId === villageId && b.collectionDate === date && now - b.updatedAt <= RESUME_WITHIN_MS)
    .filter((b) => b.status === 'needs_review' || (b.status === 'capturing' && !!b.imageBlob))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return candidates[0] ?? null;
}

const PRUNE_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

/** Slips that never got recorded and are old enough to drop with their photos. */
export function stalePhotoBatches(batches: SlipBatch[], queuedBatchIds: Set<string>, now: number = Date.now()): SlipBatch[] {
  return batches.filter(
    (b) =>
      ['capturing', 'ocr_pending', 'needs_review', 'failed'].includes(b.status) &&
      !queuedBatchIds.has(b.id) &&
      now - b.updatedAt > PRUNE_AFTER_MS,
  );
}

/**
 * Abandoned or failed scans keep their photo in IndexedDB forever otherwise,
 * and the store only grows. Recorded slips are left alone: the sync queue owns them.
 */
export async function pruneStaleDrafts(): Promise<number> {
  const statuses = ['capturing', 'ocr_pending', 'needs_review', 'failed'] as const;
  const [queue, ...lists] = await Promise.all([listSyncQueue(), ...statuses.map((s) => listSlipBatchesByStatus(s))]);
  const queued = new Set(queue.map((item) => item.batchId));
  const stale = stalePhotoBatches(lists.flat(), queued);
  for (const b of stale) await deleteSlipBatch(b.id);
  return stale.length;
}
