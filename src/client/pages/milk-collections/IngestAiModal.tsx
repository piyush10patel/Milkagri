import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { v4 as uuidv4 } from 'uuid';
import { Camera, ImagePlus, Send, CheckCheck, AlertTriangle, Check } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { useToast } from '@/components/ui/toast';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { CropRotateCanvas } from '@/pages/slips/components/CropRotateCanvas';
import { SlipEntryRow } from '@/pages/slips/components/SlipEntryRow';
import { putSlipBatch, updateSlipBatch, putSlipEntries, enqueueSync } from '@/lib/slips/offlineDb';
import { recognizeSlipImage } from '@/lib/slips/ocrService';
import { matchFarmer } from '@/lib/slips/farmerMatcher';
import { syncBatch } from '@/lib/slips/syncEngine';
import type { FarmerRosterEntry, QuarterTally, SlipBatch, SlipEntry } from '@/lib/slips/types';

type DeliverySession = 'morning' | 'evening';

interface VillageFarmer {
  id: string;
  name: string;
  isActive: boolean;
}

interface IngestAiModalProps {
  villageId: string;
  villageName: string;
  farmers: VillageFarmer[];
  date: string;
  onClose: () => void;
  onRecorded: () => void;
}

type Step = 'capture' | 'crop' | 'processing' | 'review';

function defaultSession(): DeliverySession {
  return new Date().getHours() < 14 ? 'morning' : 'evening';
}

/**
 * The "Ingest AI" flow for one village: capture a slip photo, OCR + match
 * it against this village's farmers, let the user fix anything wrong, then
 * record. Recording writes through the same offline-first pipeline as the
 * dedicated /slips/ingest page (IndexedDB batch + entries, queued for sync),
 * so it works offline and syncs automatically once connectivity returns —
 * the sync listener runs globally (see Layout.tsx), not tied to this modal.
 */
export function IngestAiModal({ villageId, villageName, farmers, date, onClose, onRecorded }: IngestAiModalProps) {
  const { toast } = useToast();
  const isOnline = useOnlineStatus();

  const [session, setSession] = useState<DeliverySession>(defaultSession());
  const [step, setStep] = useState<Step>('capture');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [batch, setBatch] = useState<SlipBatch | null>(null);
  const [entries, setEntries] = useState<SlipEntry[]>([]);
  const [recording, setRecording] = useState(false);
  const [ocrPackMissing, setOcrPackMissing] = useState(false);
  const [recordedCount, setRecordedCount] = useState(0);

  // Stable reference across renders — without this, every row's
  // FarmerCombobox treats "roster" as new on every keystroke anywhere in
  // the batch (its own memoization is keyed on this array) and re-runs
  // fuzzy matching against the whole village needlessly.
  const roster: FarmerRosterEntry[] = useMemo(
    () =>
      farmers
        .filter((f) => f.isActive)
        .map((f) => ({
          id: f.id,
          name_hi: f.name,
          village: villageName,
          villageId,
          aliases: [],
          isActive: f.isActive,
          updatedAt: new Date().toISOString(),
        })),
    [farmers, villageName, villageId],
  );

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPendingFile(file);
    setStep('crop');
  }

  async function handleCropConfirm(croppedBlob: Blob) {
    setStep('processing');
    setOcrPackMissing(false);

    const batchId = uuidv4();
    const newBatch: SlipBatch = {
      id: batchId,
      villageId,
      villageName,
      collectionDate: date,
      deliverySession: session,
      imageBlob: croppedBlob,
      status: 'ocr_pending',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await putSlipBatch(newBatch);
    setBatch(newBatch);

    try {
      const ocrRows = await recognizeSlipImage(croppedBlob);
      const newEntries: SlipEntry[] = ocrRows.map((row, index) => {
        const matches = matchFarmer(row.rawName, roster, { villageId, limit: 1 });
        const best = matches[0] ?? null;
        const matchedFarmerId = best && best.score >= 0.6 ? best.farmer.id : null;

        const flags = [...row.parsed.flags];
        if (row.confidence < 60) flags.push('low_confidence' as const);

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
      await updateSlipBatch(batchId, { status: 'needs_review' });
      setEntries(newEntries);
      setStep('review');
    } catch (err) {
      await updateSlipBatch(batchId, { status: 'failed', lastError: (err as Error).message });
      // OCR itself fetches its own worker/core/lang assets directly — this
      // only fails when those assets genuinely aren't reachable, which in
      // practice means either a real network error, or the device is
      // offline and the "Download Offline OCR Pack" step was never run.
      if (!isOnline) {
        setOcrPackMissing(true);
      } else {
        toast('error', 'OCR failed', (err as Error).message);
      }
      setStep('capture');
    }
  }

  // Stable across renders so SlipEntryRow's React.memo can actually skip
  // re-rendering rows that aren't the one being edited.
  const handleEntryChange = useCallback((entryId: string, patch: Partial<SlipEntry>) => {
    setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, ...patch } : e)));
  }, []);

  function handleBulkApproveHighConfidence() {
    setEntries((prev) =>
      prev.map((e) =>
        e.reviewState === 'pending' && e.flags.length === 0 && e.ocr_matched_farmer_id !== null
          ? { ...e, reviewState: 'approved', verifiedAt: Date.now() }
          : e,
      ),
    );
  }

  const farmerIdCounts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.verified_farmer_id) {
      farmerIdCounts.set(entry.verified_farmer_id, (farmerIdCounts.get(entry.verified_farmer_id) ?? 0) + 1);
    }
  }

  async function handleRecord() {
    if (!batch) return;
    setRecording(true);
    try {
      await putSlipEntries(entries);
      await updateSlipBatch(batch.id, { status: 'verified' });
      await enqueueSync(batch.id);

      const approvedCount = entries.filter((e) => e.reviewState === 'approved').length;

      if (isOnline) {
        const result = await syncBatch(batch.id);
        if (result.failedCount === 0) {
          toast('success', 'Recorded and synced', `${result.syncedCount} farmer entries saved. Ready for the next slip.`);
        } else {
          toast('warning', 'Recorded, sync incomplete', `${result.syncedCount} saved, ${result.failedCount} will retry automatically.`);
        }
      } else {
        toast('info', 'Recorded offline', `${approvedCount} entries queued — will sync automatically once you're back online.`);
      }

      onRecorded();
      // Stay open instead of closing — a village visit is usually more than
      // one printed slip, and the previous behavior forced a full reopen
      // (re-pick shift, re-capture) for every single slip. Keep `session`
      // as-is so consecutive slips default to the same shift; reset
      // everything else so the capture step is ready for the next one.
      setRecordedCount((n) => n + 1);
      setBatch(null);
      setEntries([]);
      setPendingFile(null);
      setStep('capture');
    } finally {
      setRecording(false);
    }
  }

  const approvedCount = entries.filter((e) => e.reviewState === 'approved').length;
  const highConfidenceCount = entries.filter(
    (e) => e.flags.length === 0 && e.ocr_matched_farmer_id !== null && (e.raw_ocr.confidence ?? 100) >= 70,
  ).length;
  const allResolved = entries.length > 0 && entries.every((e) => e.reviewState !== 'pending');

  return (
    <Modal open onClose={onClose} title={`Ingest AI — ${villageName}`} description={date} size="xl">
      {step === 'capture' && (
        <div className="space-y-4">
          {recordedCount > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-success-200 bg-success-50 p-3 text-sm text-success-800">
              <Check className="h-4 w-4 shrink-0" />
              <p>
                {recordedCount} slip{recordedCount === 1 ? '' : 's'} recorded this visit. Scan another, or close this
                when you're done with {villageName}.
              </p>
            </div>
          )}

          <Select
            label="Shift"
            value={session}
            onChange={(e) => setSession(e.target.value as DeliverySession)}
            options={[
              { value: 'morning', label: 'Morning' },
              { value: 'evening', label: 'Evening' },
            ]}
          />

          {ocrPackMissing && (
            <div className="flex items-start gap-2 rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <p>
                OCR couldn't run while offline because the recognition files aren't cached on this
                device yet. Next time you're online, open{' '}
                <a href="/slips/ingest" className="underline font-medium">Slip Ingestion</a> and tap
                "Download Offline OCR Pack" once — after that, Ingest AI works offline too.
              </p>
            </div>
          )}

          {!isOnline && (
            <p className="text-xs text-neutral-500">
              You're offline — capture still works; this batch will be recorded locally and synced automatically once you reconnect.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <label className="inline-flex">
              <Button type="button" onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement)?.click()}>
                <Camera className="h-4 w-4" />
                Capture slip photo
              </Button>
              <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFileChange} />
            </label>
            <label className="inline-flex">
              <Button type="button" variant="secondary" onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement)?.click()}>
                <ImagePlus className="h-4 w-4" />
                Upload from gallery
              </Button>
              <input type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
            </label>
            {recordedCount > 0 && (
              <Button type="button" variant="secondary" onClick={onClose}>
                Done
              </Button>
            )}
          </div>

          <p className="text-xs text-neutral-500">
            Slips reading badly?{' '}
            <Link to="/slips/ocr-preview" className="font-medium text-primary-700 underline">
              Compare OCR engines in OCR Preview
            </Link>
          </p>
        </div>
      )}

      {step === 'crop' && pendingFile && (
        <CropRotateCanvas
          imageBlob={pendingFile}
          onConfirm={handleCropConfirm}
          onCancel={() => { setPendingFile(null); setStep('capture'); }}
        />
      )}

      {step === 'processing' && (
        <div className="flex items-center gap-3 py-10 justify-center">
          <Spinner size="sm" />
          <p className="text-sm text-neutral-600">Running OCR and matching farmers…</p>
        </div>
      )}

      {step === 'review' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-neutral-600">
              {entries.length} rows extracted · {approvedCount} approved
            </p>
            <Button type="button" variant="secondary" size="sm" onClick={handleBulkApproveHighConfidence} disabled={highConfidenceCount === 0}>
              <CheckCheck className="h-3.5 w-3.5" />
              Confirm all high-confidence ({highConfidenceCount})
            </Button>
          </div>

          <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
            {entries.map((entry) => (
              <SlipEntryRow
                key={entry.id}
                entry={entry}
                rowImageUrl={null}
                roster={roster}
                villageId={villageId}
                isDuplicateFarmer={!!entry.verified_farmer_id && (farmerIdCounts.get(entry.verified_farmer_id) ?? 0) > 1}
                onChange={handleEntryChange}
              />
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-neutral-100">
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="button" onClick={handleRecord} disabled={!allResolved || recording} loading={recording}>
              <Send className="h-4 w-4" />
              Record ({approvedCount} of {entries.length})
            </Button>
          </div>
          {!isOnline && (
            <Badge variant="warning" size="sm">Offline — will queue and auto-sync on reconnect</Badge>
          )}
        </div>
      )}
    </Modal>
  );
}
