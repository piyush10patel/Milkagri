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

/** Uploads one approved row; returns false when there was nothing to upload. */
async function syncEntry(batch: SlipBatch, entry: SlipEntry): Promise<boolean> {
  if (entry.syncStatus === 'synced') return false;
  if (entry.reviewState !== 'approved') return false;
  if (!entry.verified_farmer_id || entry.verified_total === null) {
    throw new Error(`Entry ${entry.id} is approved but missing verified farmer/total`);
  }

  // Lets the server learn the farmer's Hindi name from the slip if it has none.
  const slipName = slipNameForServer(entry.raw_ocr.rawName);
  // What the AI read, so the server can remember a digit the person corrected.
  const aiWhole = entry.raw_ocr.source === 'cloud' ? entry.raw_ocr.rawWhole.trim().slice(0, 20) : '';
  const result = await api.post<MilkCollectionResponse>('/api/milk-collections', {
    villageId: batch.villageId,
    farmerId: entry.verified_farmer_id,
    collectionDate: batch.collectionDate,
    deliverySession: batch.deliverySession,
    quantity: entry.verified_total,
    notes: `Slip ingest · batch ${batch.id} · row ${entry.rowIndex + 1}`,
    ...(slipName ? { slipName } : {}),
    ...(aiWhole ? { aiWhole } : {}),
  });

  await updateSlipEntry(entry.id, {
    syncStatus: 'synced',
    syncedCollectionId: result.id,
    syncError: null,
  });
  return true;
}

export interface SyncBatchResult {
  batchId: string;
  syncedCount: number;
  failedCount: number;
  error: string | null;
  /** Each failed row's id and the server's reason. */
  failures: Array<{ entryId: string; error: string }>;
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

// One row at a time: a slip is a handful of rows, and parallel uploads let
// two rows for the same farmer race on the same upsert and fail each other.
const SYNC_CONCURRENCY = 1;

/** Syncs one batch: every approved entry not yet synced, with bounded concurrency. */
export async function syncBatch(batchId: string): Promise<SyncBatchResult> {
  const batch = await getSlipBatch(batchId);
  if (!batch) {
    return { batchId, syncedCount: 0, failedCount: 0, error: 'Batch not found locally', failures: [] };
  }

  await updateSlipBatch(batchId, { status: 'syncing' });
  const queueItem = await enqueueSync(batchId);

  const entries = await listEntriesForBatch(batchId);
  let syncedCount = 0;
  let failedCount = 0;
  let firstError: string | null = null;
  const failures: SyncBatchResult['failures'] = [];

  await runPool(entries, SYNC_CONCURRENCY, async (entry) => {
    try {
      if (await syncEntry(batch, entry)) syncedCount += 1;
    } catch (err) {
      failedCount += 1;
      const apiErr = err as ApiError;
      const message = apiErr.message ?? (err as Error).message ?? 'Unknown sync error';
      firstError ??= message;
      failures.push({ entryId: entry.id, error: message });
      await updateSlipEntry(entry.id, { syncStatus: 'failed', syncError: message }).catch(() => {});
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

  return { batchId, syncedCount, failedCount, error: firstError, failures };
}

let syncAllInFlight: Promise<SyncBatchResult[]> | null = null;

// A row the server keeps rejecting (e.g. a farmer since deactivated) needs a
// person to fix it in Ingest AI; retrying it forever in the background only
// repeats the same error.
export const MAX_AUTO_RETRIES = 10;

/** Syncs every batch currently queued, in FIFO order. Concurrent calls share one run. */
export function syncAllQueued(): Promise<SyncBatchResult[]> {
  syncAllInFlight ??= (async () => {
    try {
      const queue = await listSyncQueue();
      const results: SyncBatchResult[] = [];
      for (const item of queue) {
        if (item.retryCount >= MAX_AUTO_RETRIES) continue;
        results.push(await syncBatch(item.batchId));
      }
      return results;
    } finally {
      syncAllInFlight = null;
    }
  })();
  return syncAllInFlight;
}

/** Queued slips for one village that still have rows not on the server. */
export async function listUnsavedBatches(villageId: string): Promise<Array<{ batch: SlipBatch; entries: SlipEntry[]; unsaved: number }>> {
  const queue = await listSyncQueue();
  const found: Array<{ batch: SlipBatch; entries: SlipEntry[]; unsaved: number }> = [];
  for (const item of queue) {
    const batch = await getSlipBatch(item.batchId);
    if (!batch || batch.villageId !== villageId) continue;
    const entries = await listEntriesForBatch(batch.id);
    const unsaved = entries.filter((e) => e.reviewState === 'approved' && e.syncStatus !== 'synced').length;
    if (unsaved > 0) found.push({ batch, entries: entries.sort((a, b) => a.rowIndex - b.rowIndex), unsaved });
  }
  return found;
}

export async function getPendingSyncCount(): Promise<number> {
  const queue = await listSyncQueue();
  return queue.length;
}

type SyncEngineListener = () => void;

const RETRY_INTERVAL_MS = 3 * 60 * 1000;

/**
 * Retries queued slip uploads: once at start, whenever the device comes
 * back online or the app comes back to the foreground, and every few
 * minutes while the app is open. Rows left over from a partial failure
 * while online would otherwise only retry after an offline→online switch,
 * which may never come. Returns a cleanup function.
 */
export function startSyncEngine(onQueueChanged: SyncEngineListener): () => void {
  const retry = () => {
    if (!navigator.onLine) return;
    syncAllQueued()
      .then(() => onQueueChanged())
      .catch(() => onQueueChanged());
  };
  const handleOnline = retry;
  const handleVisible = () => {
    if (document.visibilityState === 'visible') retry();
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisible);
  const interval = window.setInterval(retry, RETRY_INTERVAL_MS);
  retry();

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
    document.removeEventListener('visibilitychange', handleVisible);
    window.clearInterval(interval);
  };
}
