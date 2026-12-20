import { useCallback, useEffect, useMemo, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { FileWarning } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { Spinner } from '@/components/ui/spinner';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { cn } from '@/lib/cn';

import { StatusBar } from './components/StatusBar';
import { SlipCaptureStep } from './components/SlipCaptureStep';
import { CropRotateCanvas } from './components/CropRotateCanvas';
import { SlipReviewQueue } from './components/SlipReviewQueue';

import {
  getAllFarmers,
  getRosterMeta,
  listSlipBatches,
  putSlipBatch,
  updateSlipBatch,
  listEntriesForBatch,
  putSlipEntries,
  updateSlipEntry,
  enqueueSync,
  listSyncQueue,
} from '@/lib/slips/offlineDb';
import { syncFarmerRoster } from '@/lib/slips/rosterSync';
import { isOcrPackReady, downloadOcrPack, recognizeSlipImage } from '@/lib/slips/ocrService';
import { matchFarmer } from '@/lib/slips/farmerMatcher';
import { syncBatch, getPendingSyncCount } from '@/lib/slips/syncEngine';
import type { FarmerRosterEntry, QuarterTally, SlipBatch, SlipEntry } from '@/lib/slips/types';

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function SlipIngestPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isOnline = useOnlineStatus();

  const [roster, setRoster] = useState<FarmerRosterEntry[]>([]);
  const [rosterSyncedAt, setRosterSyncedAt] = useState<number | null>(null);
  const [rosterSyncing, setRosterSyncing] = useState(false);

  const [ocrPackReady, setOcrPackReady] = useState(false);
  const [ocrDownloading, setOcrDownloading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<number | null>(null);

  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncingNow, setSyncingNow] = useState(false);
  const [persistentStorageDenied, setPersistentStorageDenied] = useState(false);

  const [villageId, setVillageId] = useState('');
  const [collectionDate, setCollectionDate] = useState(todayStr());
  const [deliverySession, setDeliverySession] = useState<'morning' | 'evening'>('morning');

  const [pendingCaptureFile, setPendingCaptureFile] = useState<File | null>(null);
  const [processingCapture, setProcessingCapture] = useState(false);

  const [batches, setBatches] = useState<SlipBatch[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [entries, setEntries] = useState<SlipEntry[]>([]);
  const [rowImageUrls, setRowImageUrls] = useState<Record<string, string>>({});
  const [submittingBatch, setSubmittingBatch] = useState(false);

  const selectedBatch = useMemo(
    () => batches.find((b) => b.id === selectedBatchId) ?? null,
    [batches, selectedBatchId],
  );

  const refreshRoster = useCallback(async () => {
    const [farmers, meta] = await Promise.all([getAllFarmers(), getRosterMeta()]);
    setRoster(farmers);
    setRosterSyncedAt(meta?.syncedAt ?? null);
  }, []);

  const refreshBatches = useCallback(async () => {
    setBatches(await listSlipBatches());
  }, []);

  const refreshPendingSyncCount = useCallback(async () => {
    setPendingSyncCount(await getPendingSyncCount());
  }, []);

  const refreshOcrPackReady = useCallback(async () => {
    setOcrPackReady(await isOcrPackReady());
  }, []);

  // Initial load + persistent storage request + sync engine wiring.
  useEffect(() => {
    refreshRoster();
    refreshBatches();
    refreshPendingSyncCount();
    refreshOcrPackReady();

    if (navigator.storage?.persist) {
      navigator.storage.persist().then((granted) => setPersistentStorageDenied(!granted));
    }

    // The actual sync-on-reconnect engine runs globally (see Layout.tsx) so
    // it keeps working even when this page isn't open. Here we only need to
    // refresh this page's own view after the global engine does its thing.
    const handleOnline = () => {
      refreshPendingSyncCount();
      refreshBatches();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [refreshRoster, refreshBatches, refreshPendingSyncCount, refreshOcrPackReady]);

  // Load entries + row image object URLs whenever the selected batch changes.
  useEffect(() => {
    if (!selectedBatchId) {
      setEntries([]);
      return;
    }
    let cancelled = false;
    listEntriesForBatch(selectedBatchId).then((loaded) => {
      if (cancelled) return;
      setEntries(loaded);
      const urls: Record<string, string> = {};
      for (const entry of loaded) {
        if (entry.rowImageBlob) urls[entry.id] = URL.createObjectURL(entry.rowImageBlob);
      }
      setRowImageUrls(urls);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedBatchId]);

  // Revoke row image object URLs on unmount / batch change to avoid leaking memory.
  useEffect(() => {
    return () => {
      Object.values(rowImageUrls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [rowImageUrls]);

  async function handleSyncRoster() {
    setRosterSyncing(true);
    try {
      const result = await syncFarmerRoster();
      await refreshRoster();
      toast('success', 'Roster synced', `${result.farmerCount} farmers across ${result.villageCount} villages.`);
    } catch (err) {
      toast('error', 'Roster sync failed', (err as Error).message);
    } finally {
      setRosterSyncing(false);
    }
  }

  async function handleDownloadOcrPack() {
    setOcrDownloading(true);
    setOcrProgress(0);
    try {
      let totalLoaded = 0;
      let totalExpected = 1;
      await downloadOcrPack(({ loaded, total }) => {
        totalLoaded = loaded;
        if (total > 0) totalExpected = total;
        setOcrProgress(Math.min(1, totalLoaded / totalExpected));
      });
      await refreshOcrPackReady();
      toast('success', 'OCR pack downloaded', 'Offline recognition is ready on this device.');
    } catch (err) {
      toast(
        'error',
        'OCR pack download failed',
        `${(err as Error).message} — see public/ocr/README.md for setup steps.`,
      );
    } finally {
      setOcrDownloading(false);
      setOcrProgress(null);
    }
  }

  async function handleSyncNow() {
    setSyncingNow(true);
    try {
      const queue = await listSyncQueue();
      let synced = 0;
      let failed = 0;
      for (const item of queue) {
        const result = await syncBatch(item.batchId);
        synced += result.syncedCount;
        failed += result.failedCount;
      }
      await Promise.all([refreshPendingSyncCount(), refreshBatches()]);
      if (failed > 0) {
        toast('warning', 'Sync finished with errors', `${synced} rows synced, ${failed} failed. Check the batch for details.`);
      } else {
        toast('success', 'Sync complete', `${synced} rows synced.`);
      }
    } finally {
      setSyncingNow(false);
    }
  }

  async function handleImageSelected(file: File) {
    setPendingCaptureFile(file);
  }

  async function handleCropConfirm(croppedBlob: Blob) {
    setPendingCaptureFile(null);
    setProcessingCapture(true);

    const village = roster.find((f) => f.villageId === villageId);
    const batchId = uuidv4();
    const batch: SlipBatch = {
      id: batchId,
      villageId,
      villageName: village?.village ?? 'Unknown village',
      collectionDate,
      deliverySession,
      imageBlob: croppedBlob,
      status: 'ocr_pending',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await putSlipBatch(batch);
    await refreshBatches();
    setSelectedBatchId(batchId);

    try {
      const ocrRows = await recognizeSlipImage(croppedBlob);
      const newEntries: SlipEntry[] = ocrRows.map((row, index) => {
        const matches = matchFarmer(row.rawName, roster, { villageId, limit: 1 });
        const best = matches[0] ?? null;
        const matchedFarmerId = best && best.score >= 0.6 ? best.farmer.id : null;

        const flags = [...row.parsed.flags];
        if (row.confidence < 60) flags.push('low_confidence');

        const tallyCount = row.parsed.tallyCount;
        const safeTallyCount: QuarterTally | null =
          tallyCount === 0 || tallyCount === 1 || tallyCount === 2 || tallyCount === 3 ? tallyCount : null;

        return {
          id: uuidv4(),
          batchId,
          rowIndex: index,
          raw_ocr: {
            rawText: row.rawText,
            rawName: row.rawName,
            rawWhole: row.rawWhole,
            rawTally: row.rawTally,
            source: 'offline',
            confidence: row.confidence,
          },
          ocr_whole: row.parsed.whole,
          ocr_tally_raw: row.rawTally,
          ocr_tally_count: tallyCount,
          ocr_total: row.parsed.total,
          ocr_matched_farmer_id: matchedFarmerId,
          ocr_match_score: best?.score ?? null,
          verified_farmer_id: matchedFarmerId,
          verified_whole: row.parsed.whole,
          verified_tally_count: safeTallyCount,
          verified_total: row.parsed.total,
          flags,
          reviewState: 'pending',
          was_edited: false,
          verifiedAt: null,
          verifiedBy: null,
          syncStatus: 'pending',
          syncedCollectionId: null,
        } satisfies SlipEntry;
      });

      await putSlipEntries(newEntries);
      await updateSlipBatch(batchId, { status: newEntries.some((e) => e.flags.length > 0) ? 'needs_review' : 'ocr_done' });
      setEntries(newEntries);
      toast('success', 'OCR complete', `${newEntries.length} rows extracted — review before submitting.`);
    } catch (err) {
      await updateSlipBatch(batchId, { status: 'failed', lastError: (err as Error).message });
      toast('error', 'OCR failed', (err as Error).message);
    } finally {
      await refreshBatches();
      setProcessingCapture(false);
    }
  }

  // Stable across renders so SlipEntryRow's React.memo can skip rows that
  // aren't the one being edited (see SlipEntryRow.tsx).
  const handleEntryChange = useCallback(async (entryId: string, patch: Partial<SlipEntry>) => {
    const updated = await updateSlipEntry(entryId, {
      ...patch,
      verifiedBy: patch.reviewState ? user?.id ?? null : undefined,
    });
    if (!updated) return;
    setEntries((prev) => prev.map((e) => (e.id === entryId ? updated : e)));
  }, [user?.id]);

  async function handleBulkApproveHighConfidence() {
    const updates = entries.filter(
      (e) => e.reviewState === 'pending' && e.flags.length === 0 && e.ocr_matched_farmer_id !== null,
    );
    for (const entry of updates) {
      await handleEntryChange(entry.id, { reviewState: 'approved', verifiedAt: Date.now() });
    }
    toast('success', 'Rows confirmed', `${updates.length} high-confidence rows marked approved. Submit the batch to sync.`);
  }

  async function handleSubmitBatch() {
    if (!selectedBatchId) return;
    setSubmittingBatch(true);
    try {
      await updateSlipBatch(selectedBatchId, { status: 'verified' });
      await enqueueSync(selectedBatchId);
      await refreshPendingSyncCount();
      await refreshBatches();

      if (isOnline) {
        const result = await syncBatch(selectedBatchId);
        await refreshBatches();
        await refreshPendingSyncCount();
        if (result.failedCount === 0) {
          toast('success', 'Batch submitted and synced', `${result.syncedCount} rows recorded.`);
        } else {
          toast('warning', 'Batch submitted, sync incomplete', `${result.failedCount} rows failed — will retry.`);
        }
      } else {
        toast('info', 'Batch queued', 'You are offline — this batch will sync automatically once you reconnect.');
      }
    } finally {
      setSubmittingBatch(false);
    }
  }

  const rosterFarmerCount = roster.length;

  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeader
        title="Slip Ingestion & Verification"
        description="Capture printed collection slips, OCR them offline, and verify before syncing."
        breadcrumbs={[{ label: 'Milk Collection', to: '/milk-collections' }, { label: 'Slip Ingestion' }]}
      />

      <StatusBar
        isOnline={isOnline}
        pendingSyncCount={pendingSyncCount}
        onSyncNow={handleSyncNow}
        syncing={syncingNow}
        ocrPackReady={ocrPackReady}
        ocrDownloading={ocrDownloading}
        ocrDownloadProgress={ocrProgress}
        onDownloadOcrPack={handleDownloadOcrPack}
        rosterFarmerCount={rosterFarmerCount}
        rosterSyncedAt={rosterSyncedAt}
        rosterSyncing={rosterSyncing}
        onSyncRoster={handleSyncRoster}
        persistentStorageDenied={persistentStorageDenied}
      />

      {rosterFarmerCount === 0 && (
        <div className="rounded-xl border border-warning-200 bg-warning-50 p-4 flex items-center gap-3">
          <FileWarning className="h-5 w-5 text-warning-600 shrink-0" />
          <p className="text-sm text-warning-800">
            No farmer roster cached yet. Connect once and tap <strong>Sync roster</strong> above before
            going out to capture slips offline.
          </p>
        </div>
      )}

      <SlipCaptureStep
        roster={roster}
        villageId={villageId}
        onVillageChange={setVillageId}
        collectionDate={collectionDate}
        onDateChange={setCollectionDate}
        deliverySession={deliverySession}
        onSessionChange={setDeliverySession}
        onImageSelected={handleImageSelected}
      />

      {!ocrPackReady && (
        <p className="text-xs text-neutral-500 px-1">
          The offline OCR pack isn't downloaded yet — recognition will fail until you download it
          (while online) or add the assets per <code>public/ocr/README.md</code>.
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[18rem_1fr] gap-4">
        <div className="rounded-xl border border-neutral-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-100">
            <p className="text-sm font-semibold text-neutral-900">Batches</p>
          </div>
          {batches.length === 0 ? (
            <EmptyState title="No slips yet" description="Capture a slip above to get started." className="py-10" />
          ) : (
            <ul className="divide-y divide-neutral-100 max-h-[32rem] overflow-y-auto">
              {batches.map((batch) => (
                <li key={batch.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedBatchId(batch.id)}
                    className={cn(
                      'w-full text-left px-4 py-3 hover:bg-neutral-50 transition-colors',
                      selectedBatchId === batch.id && 'bg-primary-50',
                    )}
                  >
                    <p className="text-sm font-medium text-neutral-900 truncate">{batch.villageName}</p>
                    <p className="text-xs text-neutral-500">{batch.collectionDate} · {batch.deliverySession}</p>
                    <Badge
                      size="sm"
                      className="mt-1"
                      variant={
                        batch.status === 'synced'
                          ? 'success'
                          : batch.status === 'failed'
                            ? 'danger'
                            : batch.status === 'needs_review'
                              ? 'warning'
                              : 'neutral'
                      }
                    >
                      {batch.status.replace(/_/g, ' ')}
                    </Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          {processingCapture && (
            <div className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white p-6">
              <Spinner size="sm" />
              <p className="text-sm text-neutral-600">Running OCR on the captured slip…</p>
            </div>
          )}

          {!processingCapture && selectedBatch && entries.length > 0 && (
            <SlipReviewQueue
              batch={selectedBatch}
              entries={entries}
              rowImageUrls={rowImageUrls}
              roster={roster}
              onEntryChange={handleEntryChange}
              onBulkApproveHighConfidence={handleBulkApproveHighConfidence}
              onSubmitBatch={handleSubmitBatch}
              submitting={submittingBatch}
            />
          )}

          {!processingCapture && selectedBatch && entries.length === 0 && (
            <EmptyState
              title="No rows extracted"
              description={selectedBatch.lastError ?? 'OCR did not find any rows in this slip.'}
            />
          )}

          {!processingCapture && !selectedBatch && (
            <EmptyState
              title="Select a batch to review"
              description="Capture a slip, or pick an existing batch from the list to verify its rows."
            />
          )}
        </div>
      </div>

      {pendingCaptureFile && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl p-5 w-full max-w-2xl">
            <h2 className="text-base font-semibold text-neutral-900 mb-3">Crop &amp; rotate</h2>
            <CropRotateCanvas
              imageBlob={pendingCaptureFile}
              onConfirm={handleCropConfirm}
              onCancel={() => setPendingCaptureFile(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
