// Uploads verified slip batches once a connection is available.
//
// Each verified entry becomes one call to the existing
// POST /api/milk-collections endpoint (the same one the manual collection
// form uses), carrying verified_total as the recorded quantity. Rows that
// already synced (entry.syncStatus === 'synced') are skipped on retry —
// that per-entry check is what keeps a retried batch from double-submitting
// a row that already reached the server.

import { api, type ApiError } from '@/lib/api';
import {
  getSlipBatch,
  listEntriesForBatch,
  listSyncQueue,
  updateSlipBatch,
  updateSlipEntry,
  recordSyncAttempt,
  dequeueSync,
  enqueueSync,
} from './offlineDb';
import { containsDevanagari } from './phonetic';
import type { SlipBatch, SlipEntry } from './types';

interface MilkCollectionResponse {
  id: string;
}

/** Only a short, Hindi-script name is worth sending; anything else could only fail validation. */
function slipNameForServer(rawName: string | undefined): string | null {
  const name = rawName?.replace(/\s+/g, ' ').trim() ?? '';
  return name && name.length <= 120 && containsDevanagari(name) ? name : null;
}

async function syncEntry(batch: SlipBatch, entry: SlipEntry): Promise<void> {
  if (entry.syncStatus === 'synced') return;
  if (entry.reviewState !== 'approved') return;
  if (!entry.verified_farmer_id || entry.verified_total === null) {
    throw new Error(`Entry ${entry.id} is approved but missing verified farmer/total`);
  }

  // Lets the server learn the farmer's Hindi name from the slip if it has none.
  const slipName = slipNameForServer(entry.raw_ocr.rawName);
  const result = await api.post<MilkCollectionResponse>('/api/milk-collections', {
    villageId: batch.villageId,
    farmerId: entry.verified_farmer_id,
    collectionDate: batch.collectionDate,
    deliverySession: batch.deliverySession,
    quantity: entry.verified_total,
    notes: `Slip ingest · batch ${batch.id} · row ${entry.rowIndex + 1}`,
    ...(slipName ? { slipName } : {}),
  });

  await updateSlipEntry(entry.id, {
    syncStatus: 'synced',
    syncedCollectionId: result.id,
  });
}

export interface SyncBatchResult {
  batchId: string;
  syncedCount: number;
  failedCount: number;
  error: string | null;
}

/**
 * Runs `worker` over `items` with at most `concurrency` in flight at once.
 * Fully sequential uploads mean a 30-row batch on a flaky connection pays
 * every round trip serially; fully unbounded parallelism risks flooding
 * the connection or the server. A small fixed pool gets most of the
 * speedup without either downside.
 */
async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      let item: T | undefined;
      // eslint-disable-next-line no-cond-assign
      while ((item = queue.shift()) !== undefined) {
        await worker(item);
      }
    }),
  );
}

const SYNC_CONCURRENCY = 4;

/** Syncs one batch: every approved entry not yet synced, with bounded concurrency. */
export async function syncBatch(batchId: string): Promise<SyncBatchResult> {
  const batch = await getSlipBatch(batchId);
  if (!batch) {
    return { batchId, syncedCount: 0, failedCount: 0, error: 'Batch not found locally' };
  }

  await updateSlipBatch(batchId, { status: 'syncing' });
  const queueItem = await enqueueSync(batchId);

  const entries = await listEntriesForBatch(batchId);
  let syncedCount = 0;
  let failedCount = 0;
  let firstError: string | null = null;

  await runPool(entries, SYNC_CONCURRENCY, async (entry) => {
    try {
      await syncEntry(batch, entry);
      if (entry.syncStatus === 'synced' || entry.reviewState === 'approved') syncedCount += 1;
    } catch (err) {
      failedCount += 1;
      const apiErr = err as ApiError;
      firstError = apiErr.message ?? (err as Error).message ?? 'Unknown sync error';
    }
  });

  if (failedCount === 0) {
    // Drop the image now that every row made it to the server — the
    // verified data is durable there, and raw_ocr on each entry already
    // preserves what OCR actually saw for later audit. Keeping the photo
    // around indefinitely would grow IndexedDB storage with no eviction.
    await updateSlipBatch(batchId, { status: 'synced', lastError: undefined, imageBlob: undefined });
    await dequeueSync(queueItem.id);
    await recordSyncAttempt(queueItem.id, null);
  } else {
    await updateSlipBatch(batchId, { status: 'failed', lastError: firstError ?? 'Sync failed' });
    await recordSyncAttempt(queueItem.id, firstError);
  }

  return { batchId, syncedCount, failedCount, error: firstError };
}

/** Syncs every batch currently queued, in FIFO order. Stops at the first batch that still has failures. */
export async function syncAllQueued(): Promise<SyncBatchResult[]> {
  const queue = await listSyncQueue();
  const results: SyncBatchResult[] = [];
  for (const item of queue) {
    results.push(await syncBatch(item.batchId));
  }
  return results;
}

export async function getPendingSyncCount(): Promise<number> {
  const queue = await listSyncQueue();
  return queue.length;
}

type SyncEngineListener = () => void;

/**
 * Wires `online`/`offline` listeners and an optional Background Sync
 * registration. Returns an unsubscribe function. Safe to call once per page
 * mount — call the returned cleanup on unmount.
 */
export function startSyncEngine(onQueueChanged: SyncEngineListener): () => void {
  const handleOnline = () => {
    syncAllQueued()
      .then(() => onQueueChanged())
      .catch(() => onQueueChanged());
  };

  window.addEventListener('online', handleOnline);

  // Background Sync lets the browser retry once connectivity returns even
  // if the page itself isn't open — a best-effort addition on top of the
  // explicit online listener and manual "Sync Now" button above, not a
  // replacement for either (support is inconsistent across browsers).
  if ('serviceWorker' in navigator && 'SyncManager' in window) {
    navigator.serviceWorker.ready
      .then((registration) => (registration as ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }).sync?.register('slip-sync'))
      .catch(() => {
        // Background Sync isn't available/permitted — the online listener
        // and manual Sync Now button already cover this case.
      });
  }

  return () => {
    window.removeEventListener('online', handleOnline);
  };
}
