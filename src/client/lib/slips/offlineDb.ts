// IndexedDB persistence for the offline slip-ingestion feature.
//
// Four stores, matching the audit-trail requirements:
//  - farmers_roster: cached village roster, synced from the server when online
//  - slip_batches:   one record per captured slip image + its workflow status
//  - slip_entries:   one record per farmer row extracted from a batch, with
//                     raw_ocr preserved alongside the verified_* fields so
//                     edits can be audited later
//  - sync_queue:      ordered, idempotent upload queue with retry bookkeeping

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { measureAsync } from '@/lib/perfMonitor';
import type { FarmerRosterEntry, RosterMeta, SlipBatch, SlipEntry, SyncQueueItem } from './types';

const DB_NAME = 'milkagri-slips';
const DB_VERSION = 1;

interface SlipsDBSchema extends DBSchema {
  farmers_roster: {
    key: string;
    value: FarmerRosterEntry;
    indexes: { 'by-village': string };
  };
  roster_meta: {
    key: string;
    value: RosterMeta;
  };
  slip_batches: {
    key: string;
    value: SlipBatch;
    indexes: { 'by-status': string };
  };
  slip_entries: {
    key: string;
    value: SlipEntry;
    indexes: { 'by-batch': string };
  };
  sync_queue: {
    key: string;
    value: SyncQueueItem;
  };
}

let dbPromise: Promise<IDBPDatabase<SlipsDBSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<SlipsDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<SlipsDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const roster = db.createObjectStore('farmers_roster', { keyPath: 'id' });
        roster.createIndex('by-village', 'villageId');

        db.createObjectStore('roster_meta', { keyPath: 'id' });

        const batches = db.createObjectStore('slip_batches', { keyPath: 'id' });
        batches.createIndex('by-status', 'status');

        const entries = db.createObjectStore('slip_entries', { keyPath: 'id' });
        entries.createIndex('by-batch', 'batchId');

        db.createObjectStore('sync_queue', { keyPath: 'id' });
      },
    });
  }
  return dbPromise;
}

// ---------------------------------------------------------------------------
// Farmer roster
// ---------------------------------------------------------------------------

export async function replaceFarmerRoster(farmers: FarmerRosterEntry[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['farmers_roster', 'roster_meta'], 'readwrite');
  const rosterStore = tx.objectStore('farmers_roster');
  // Fire every request immediately and await once at the end — IndexedDB
  // processes requests within a transaction in the order they were made,
  // so this clear-then-puts ordering is preserved without needing to
  // await between them. Awaiting each one individually in a loop (the
  // previous shape here) serializes what should be one batched write, and
  // risks the transaction auto-committing early on stricter engines.
  await Promise.all([
    rosterStore.clear(),
    ...farmers.map((farmer) => rosterStore.put(farmer)),
    tx.objectStore('roster_meta').put({
      id: 'meta',
      syncedAt: Date.now(),
      farmerCount: farmers.length,
    }),
    tx.done,
  ]);
}

export async function getAllFarmers(): Promise<FarmerRosterEntry[]> {
  return measureAsync('idb_query', async () => {
    const db = await getDb();
    return db.getAll('farmers_roster');
  });
}

export async function getFarmersByVillage(villageId: string): Promise<FarmerRosterEntry[]> {
  const db = await getDb();
  return db.getAllFromIndex('farmers_roster', 'by-village', villageId);
}

export async function addFarmerAlias(farmerId: string, alias: string): Promise<void> {
  const db = await getDb();
  const farmer = await db.get('farmers_roster', farmerId);
  if (!farmer) return;
  const trimmed = alias.trim();
  if (!trimmed || farmer.aliases.includes(trimmed)) return;
  farmer.aliases = [...farmer.aliases, trimmed];
  await db.put('farmers_roster', farmer);
}

export async function getRosterMeta(): Promise<RosterMeta | undefined> {
  const db = await getDb();
  return db.get('roster_meta', 'meta');
}

// ---------------------------------------------------------------------------
// Slip batches
// ---------------------------------------------------------------------------

export async function putSlipBatch(batch: SlipBatch): Promise<void> {
  const db = await getDb();
  await db.put('slip_batches', batch);
}

export async function getSlipBatch(id: string): Promise<SlipBatch | undefined> {
  const db = await getDb();
  return db.get('slip_batches', id);
}

export async function listSlipBatches(): Promise<SlipBatch[]> {
  const db = await getDb();
  const all = await db.getAll('slip_batches');
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function listSlipBatchesByStatus(status: SlipBatch['status']): Promise<SlipBatch[]> {
  const db = await getDb();
  return db.getAllFromIndex('slip_batches', 'by-status', status);
}

export async function updateSlipBatch(
  id: string,
  patch: Partial<Omit<SlipBatch, 'id'>>,
): Promise<SlipBatch | undefined> {
  const db = await getDb();
  const existing = await db.get('slip_batches', id);
  if (!existing) return undefined;
  const updated: SlipBatch = { ...existing, ...patch, updatedAt: Date.now() };
  await db.put('slip_batches', updated);
  return updated;
}

export async function deleteSlipBatch(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['slip_batches', 'slip_entries', 'sync_queue'], 'readwrite');
  // The key lookup has to resolve before we know which entries to delete —
  // that's a genuine data dependency, not the thing to avoid. Once we have
  // the keys, every delete fires together and we await once at the end.
  const entries = await tx.objectStore('slip_entries').index('by-batch').getAllKeys(id);
  await Promise.all([
    tx.objectStore('slip_batches').delete(id),
    ...entries.map((entryId) => tx.objectStore('slip_entries').delete(entryId)),
    tx.done,
  ]);
}

// ---------------------------------------------------------------------------
// Slip entries
// ---------------------------------------------------------------------------

export async function putSlipEntries(entries: SlipEntry[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('slip_entries', 'readwrite');
  await Promise.all([...entries.map((entry) => tx.store.put(entry)), tx.done]);
}

export async function listEntriesForBatch(batchId: string): Promise<SlipEntry[]> {
  const db = await getDb();
  const entries = await db.getAllFromIndex('slip_entries', 'by-batch', batchId);
  return entries.sort((a, b) => a.rowIndex - b.rowIndex);
}

export async function updateSlipEntry(
  id: string,
  patch: Partial<Omit<SlipEntry, 'id' | 'batchId' | 'raw_ocr'>>,
): Promise<SlipEntry | undefined> {
  const db = await getDb();
  const existing = await db.get('slip_entries', id);
  if (!existing) return undefined;
  const updated: SlipEntry = { ...existing, ...patch };
  await db.put('slip_entries', updated);
  return updated;
}

// ---------------------------------------------------------------------------
// Sync queue
// ---------------------------------------------------------------------------

export async function enqueueSync(batchId: string): Promise<SyncQueueItem> {
  const db = await getDb();
  // Idempotency key: one queue entry per batch. Re-enqueuing an already
  // queued batch is a no-op rather than a duplicate upload.
  const id = `sync-${batchId}`;
  const existing = await db.get('sync_queue', id);
  if (existing) return existing;

  const item: SyncQueueItem = {
    id,
    batchId,
    createdAt: Date.now(),
    retryCount: 0,
    lastError: null,
    lastAttemptAt: null,
  };
  await db.put('sync_queue', item);
  return item;
}

export async function listSyncQueue(): Promise<SyncQueueItem[]> {
  const db = await getDb();
  const all = await db.getAll('sync_queue');
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function recordSyncAttempt(id: string, error: string | null): Promise<void> {
  const db = await getDb();
  const item = await db.get('sync_queue', id);
  if (!item) return;
  item.lastAttemptAt = Date.now();
  item.lastError = error;
  if (error) item.retryCount += 1;
  await db.put('sync_queue', item);
}

export async function dequeueSync(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('sync_queue', id);
}
