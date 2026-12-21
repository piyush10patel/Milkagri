import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SlipBatch, SlipEntry, SyncQueueItem } from './types';

const post = vi.fn();
vi.mock('@/lib/api', () => ({ api: { post: (...args: unknown[]) => post(...args) } }));

const db = {
  batch: null as SlipBatch | null,
  entries: [] as SlipEntry[],
  queue: [] as SyncQueueItem[],
};
const updateSlipEntry = vi.fn(async (id: string, patch: Partial<SlipEntry>) => {
  db.entries = db.entries.map((e) => (e.id === id ? { ...e, ...patch } : e));
});

vi.mock('./offlineDb', () => ({
  getSlipBatch: async () => db.batch,
  listEntriesForBatch: async () => db.entries,
  listSyncQueue: async () => db.queue,
  updateSlipBatch: async () => {},
  updateSlipEntry: (id: string, patch: Partial<SlipEntry>) => updateSlipEntry(id, patch),
  recordSyncAttempt: async () => {},
  dequeueSync: async () => {},
  enqueueSync: async (batchId: string) => ({ id: `sync-${batchId}`, batchId, createdAt: 0, retryCount: 0, lastError: null }),
}));

import { syncBatch, syncAllQueued, MAX_AUTO_RETRIES } from './syncEngine';

function entry(id: string, overrides: Partial<SlipEntry> = {}): SlipEntry {
  return {
    id,
    batchId: 'b1',
    rowIndex: 0,
    raw_ocr: { rawText: '', rawName: 'रामलाल', rawWhole: '२', rawTally: '', source: 'cloud', confidence: null },
    ocr_whole: 2,
    ocr_tally_raw: '',
    ocr_tally_count: 0,
    ocr_total: 2,
    ocr_matched_farmer_id: 'f1',
    ocr_match_score: 1,
    verified_farmer_id: 'f1',
    verified_whole: 2,
    verified_tally_count: 0,
    verified_total: 2,
    flags: [],
    reviewState: 'approved',
    was_edited: false,
    verifiedAt: 1,
    verifiedBy: null,
    syncStatus: 'pending',
    syncedCollectionId: null,
    ...overrides,
  };
}

beforeEach(() => {
  post.mockReset();
  updateSlipEntry.mockClear();
  db.batch = {
    id: 'b1',
    villageId: 'v1',
    villageName: 'Anandpur',
    collectionDate: '2026-12-21',
    deliverySession: 'morning',
    status: 'verified',
    createdAt: 0,
    updatedAt: 0,
  };
  db.entries = [];
  db.queue = [];
});

describe('syncBatch', () => {
  it('records the server reason on each failed row and counts only new uploads', async () => {
    db.entries = [entry('ok'), entry('bad', { verified_farmer_id: 'f2' }), entry('done', { syncStatus: 'synced' })];
    post.mockImplementation(async (_url: string, body: { farmerId: string }) => {
      if (body.farmerId === 'f2') throw { status: 400, message: 'Cannot record collection for an inactive farmer' };
      return { id: 'c1' };
    });

    const result = await syncBatch('b1');

    expect(result.syncedCount).toBe(1);
    expect(result.failedCount).toBe(1);
    expect(result.failures).toEqual([{ entryId: 'bad', error: 'Cannot record collection for an inactive farmer' }]);
    expect(db.entries.find((e) => e.id === 'bad')).toMatchObject({
      syncStatus: 'failed',
      syncError: 'Cannot record collection for an inactive farmer',
    });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('sends the Hindi slip name so the server can learn it', async () => {
    db.entries = [entry('ok')];
    post.mockResolvedValue({ id: 'c1' });
    await syncBatch('b1');
    expect(post.mock.calls[0][1]).toMatchObject({ slipName: 'रामलाल', quantity: 2 });
  });
});

describe('syncAllQueued', () => {
  it('stops retrying a slip automatically after too many failures', async () => {
    db.entries = [entry('ok')];
    db.queue = [{ id: 'sync-b1', batchId: 'b1', createdAt: 0, retryCount: MAX_AUTO_RETRIES, lastError: 'x', lastAttemptAt: 0 }];
    post.mockResolvedValue({ id: 'c1' });

    expect(await syncAllQueued()).toEqual([]);
    expect(post).not.toHaveBeenCalled();
  });
});
