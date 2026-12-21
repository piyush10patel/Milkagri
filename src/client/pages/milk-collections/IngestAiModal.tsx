import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Camera, ImagePlus, Send, CheckCheck, WifiOff, Check, AlertTriangle } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { useToast } from '@/components/ui/toast';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { CropRotateCanvas } from '@/pages/slips/components/CropRotateCanvas';
import { SlipEntryRow } from '@/pages/slips/components/SlipEntryRow';
import {
  putSlipBatch,
  updateSlipBatch,
  putSlipEntries,
  enqueueSync,
  listEntriesForBatch,
  listSlipBatchesByStatus,
  deleteSlipBatch,
} from '@/lib/slips/offlineDb';
import { scanSlipToEntries } from '@/lib/slips/cloudOcr';
import { photoProblem, prepareSlipImage, type PreparedSlip } from '@/lib/slips/slipImage';
import { syncBatch, listUnsavedBatches } from '@/lib/slips/syncEngine';
import { pickResumableBatch } from '@/lib/slips/drafts';
import { flagUnusualQuantities, usualFor, type UsualQuantity } from '@/lib/slips/plausibility';
import { api } from '@/lib/api';
import type { FarmerRosterEntry, SlipBatch, SlipEntry, SlipNumerals } from '@/lib/slips/types';

type DeliverySession = 'morning' | 'evening';

interface VillageFarmer {
  id: string;
  name: string;
  nameHi?: string | null;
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

type Step = 'capture' | 'crop' | 'processing' | 'quality' | 'review';

function defaultSession(): DeliverySession {
  return new Date().getHours() < 14 ? 'morning' : 'evening';
}

const NUMERALS_KEY = 'slip-numerals';

function savedNumerals(): SlipNumerals {
  try {
    return localStorage.getItem(NUMERALS_KEY) === 'english' ? 'english' : 'hindi';
  } catch {
    return 'hindi';
  }
}

/**
 * The "Ingest AI" flow for one village: photograph a slip, let the AI read
 * it and match rows to this village's farmers, let the user fix anything
 * wrong, then record. Scanning needs a connection; recording writes to
 * IndexedDB and the sync queue, so it still saves offline and syncs
 * automatically once connectivity returns —
 * the sync listener runs globally (see Layout.tsx), not tied to this modal.
 */
export function IngestAiModal({ villageId, villageName, farmers, date, onClose, onRecorded }: IngestAiModalProps) {
  const { toast } = useToast();
  const isOnline = useOnlineStatus();

  const [session, setSession] = useState<DeliverySession>(defaultSession());
  const [numerals, setNumerals] = useState<SlipNumerals>(savedNumerals);
  const [stripCount, setStripCount] = useState(0);

  function changeNumerals(value: SlipNumerals) {
    setNumerals(value);
    try {
      localStorage.setItem(NUMERALS_KEY, value);
    } catch {
      // Private mode etc. — the choice still applies for this visit.
    }
  }
  const [step, setStep] = useState<Step>('capture');
  const [pendingFile, setPendingFile] = useState<Blob | null>(null);
  const [batch, setBatch] = useState<SlipBatch | null>(null);
  const [entries, setEntries] = useState<SlipEntry[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordedCount, setRecordedCount] = useState(0);
  // Rows of the current slip already saved on the server — hidden from the
  // review list while the remaining failed rows are fixed and retried.
  const [savedInBatch, setSavedInBatch] = useState(0);
  const [scanImageUrl, setScanImageUrl] = useState<string | null>(null);
  const [qualityCheck, setQualityCheck] = useState<{
    problem: 'blurry' | 'dark';
    prepared: { cleaned: Blob; strips: Blob[] };
    previewUrl: string;
  } | null>(null);

  // Each farmer's usual milk, to flag a scanned number far from normal.
  // Fetched once per village and day; a scan waits for it if still loading.
  const [usual, setUsual] = useState<UsualQuantity[]>([]);
  const usualRequest = useRef<Promise<UsualQuantity[]>>(Promise.resolve([]));
  useEffect(() => {
    let cancelled = false;
    const request = api
      .get<{ items: UsualQuantity[] }>(`/api/v1/milk-collections/usual-quantities?villageId=${villageId}&date=${date}`)
      .then((r) => r.items)
      .catch(() => [] as UsualQuantity[]);
    usualRequest.current = request;
    request.then((items) => {
      if (!cancelled) setUsual(items);
    });
    return () => {
      cancelled = true;
    };
  }, [villageId, date]);

  // The slip kept on the device while it is unfinished: the photo being
  // cropped ('capturing') or the rows being reviewed ('needs_review').
  // Cleared once recorded; deleted if the user cancels or closes.
  const draftIdRef = useRef<string | null>(null);
  const stepRef = useRef(step);
  stepRef.current = step;

  // Pick up an unfinished slip for this village and day.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [reviewing, capturing] = await Promise.all([
        listSlipBatchesByStatus('needs_review'),
        listSlipBatchesByStatus('capturing'),
      ]);
      const draft = pickResumableBatch([...reviewing, ...capturing], villageId, date);
      if (cancelled || !draft || stepRef.current !== 'capture') return;

      if (draft.status === 'capturing') {
        draftIdRef.current = draft.id;
        setSession(draft.deliverySession);
        setPendingFile(draft.imageBlob ?? null);
        setStep('crop');
        return;
      }
      const saved = await listEntriesForBatch(draft.id);
      if (cancelled || saved.length === 0 || stepRef.current !== 'capture') return;
      draftIdRef.current = draft.id;
      setSession(draft.deliverySession);
      setBatch(draft);
      setEntries(saved.sort((a, b) => a.rowIndex - b.rowIndex));
      setSavedInBatch(0);
      setStep('review');
    })().catch(() => {
      // IndexedDB unavailable: start fresh.
    });
    return () => {
      cancelled = true;
    };
  }, [villageId, date]);

  // Save review edits as they happen, so approvals and fixes survive the app
  // being closed in the background. Paused while recording, when the sync
  // itself writes each row's saved/failed state.
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  useEffect(() => {
    if (step !== 'review' || !batch || recording || entries.length === 0) return;
    const timer = window.setTimeout(() => {
      putSlipEntries(entries).then(() => updateSlipBatch(batch.id, {})).catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer);
  }, [entries, step, batch, recording]);

  useEffect(() => {
    if (step !== 'review' || !batch || recording) return;
    const flush = () => {
      if (document.visibilityState === 'hidden' && entriesRef.current.length > 0) {
        putSlipEntries(entriesRef.current).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', flush);
    return () => document.removeEventListener('visibilitychange', flush);
  }, [step, batch, recording]);

  function discardDraft() {
    const id = draftIdRef.current;
    draftIdRef.current = null;
    if (id) deleteSlipBatch(id).catch(() => {});
  }

  function handleClose() {
    discardDraft();
    onClose();
  }

  // Slips recorded earlier in this village whose rows didn't all save.
  const [unsaved, setUnsaved] = useState<Awaited<ReturnType<typeof listUnsavedBatches>>>([]);
  useEffect(() => {
    if (step !== 'capture') return;
    let cancelled = false;
    listUnsavedBatches(villageId)
      .then((found) => { if (!cancelled) setUnsaved(found); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [villageId, step]);

  function reviewUnsaved(item: (typeof unsaved)[number]) {
    draftIdRef.current = null;
    setSession(item.batch.deliverySession);
    setBatch(item.batch);
    setEntries(item.entries);
    setSavedInBatch(item.entries.filter((e) => e.syncStatus === 'synced').length);
    setStep('review');
  }

  useEffect(() => {
    if (!batch?.imageBlob) {
      setScanImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(batch.imageBlob);
    setScanImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [batch]);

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
          hindiName: f.nameHi ?? null,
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

    const id = uuidv4();
    draftIdRef.current = id;
    putSlipBatch({
      id,
      villageId,
      villageName,
      collectionDate: date,
      deliverySession: session,
      imageBlob: file,
      status: 'capturing',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }).catch(() => {});
  }

  async function handleCropConfirm(croppedBlob: Blob) {
    setStep('processing');

    // Clean the photo up and cut a tall slip into strips before upload —
    // see lib/slips/slipImage.ts. Falls back to the plain crop if this
    // device's canvas can't do it.
    let prepared: Pick<PreparedSlip, 'cleaned' | 'strips'> & { quality?: PreparedSlip['quality'] };
    try {
      prepared = await prepareSlipImage(croppedBlob);
    } catch {
      prepared = { cleaned: croppedBlob, strips: [croppedBlob] };
    }

    // A blurry or dark photo wastes credit and comes back full of misread
    // digits — offer a retake before sending it.
    const problem = prepared.quality ? photoProblem(prepared.quality) : null;
    if (problem) {
      setQualityCheck({ problem, prepared, previewUrl: URL.createObjectURL(prepared.cleaned) });
      setStep('quality');
      return;
    }
    await scanPrepared(prepared);
  }

  function retakePhoto() {
    if (qualityCheck) URL.revokeObjectURL(qualityCheck.previewUrl);
    setQualityCheck(null);
    discardDraft();
    setPendingFile(null);
    setStep('capture');
  }

  async function readAnyway() {
    if (!qualityCheck) return;
    const { prepared, previewUrl } = qualityCheck;
    URL.revokeObjectURL(previewUrl);
    setQualityCheck(null);
    setStep('processing');
    await scanPrepared(prepared);
  }

  async function scanPrepared(prepared: { cleaned: Blob; strips: Blob[] }) {
    setStripCount(prepared.strips.length);

    // Reuses the kept photo's record, which this scan replaces.
    const batchId = draftIdRef.current ?? uuidv4();
    draftIdRef.current = batchId;
    const newBatch: SlipBatch = {
      id: batchId,
      villageId,
      villageName,
      collectionDate: date,
      deliverySession: session,
      imageBlob: prepared.cleaned,
      status: 'ocr_pending',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await putSlipBatch(newBatch);
    setBatch(newBatch);
    setSavedInBatch(0);

    try {
      const [scanned, usualNow] = await Promise.all([
        scanSlipToEntries(prepared.strips, batchId, roster, villageId, numerals),
        usualRequest.current,
      ]);
      const newEntries = flagUnusualQuantities(scanned, usualNow, session);
      await putSlipEntries(newEntries);
      await updateSlipBatch(batchId, { status: 'needs_review' });
      setEntries(newEntries);
      setStep(newEntries.length > 0 ? 'review' : 'capture');
      if (newEntries.length === 0) {
        toast('warning', 'No rows found', 'The AI could not find any farmer rows. Try a sharper, closer photo.');
      }
    } catch (err) {
      await updateSlipBatch(batchId, { status: 'failed', lastError: (err as Error).message });
      draftIdRef.current = null;
      toast('error', 'Scan failed', (err as Error).message);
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
        e.reviewState === 'pending' &&
        e.syncStatus !== 'synced' &&
        e.flags.length === 0 &&
        e.ocr_matched_farmer_id !== null &&
        (e.verified_total ?? 0) > 0
          ? { ...e, reviewState: 'approved', verifiedAt: Date.now() }
          : e,
      ),
    );
  }

  // Rows still to record — anything already saved on the server is done.
  const openEntries = entries.filter((e) => e.syncStatus !== 'synced');

  const farmerIdCounts = new Map<string, number>();
  for (const entry of openEntries) {
    if (entry.verified_farmer_id && entry.reviewState !== 'rejected') {
      farmerIdCounts.set(entry.verified_farmer_id, (farmerIdCounts.get(entry.verified_farmer_id) ?? 0) + 1);
    }
  }
  // Two approved rows for one farmer would overwrite each other on the
  // server (one entry per farmer per shift), silently losing milk.
  const duplicateApproved = openEntries.some(
    (e) => e.reviewState === 'approved' && !!e.verified_farmer_id && (farmerIdCounts.get(e.verified_farmer_id) ?? 0) > 1,
  );

  async function handleRecord() {
    if (!batch) return;
    setRecording(true);
    try {
      await putSlipEntries(entries);
      await updateSlipBatch(batch.id, { status: 'verified' });
      await enqueueSync(batch.id);
      // Recorded: from here the sync queue owns it, not the unfinished-slip draft.
      draftIdRef.current = null;

      const approvedCount = entries.filter((e) => e.reviewState === 'approved').length;

      if (isOnline) {
        const result = await syncBatch(batch.id);
        if (result.failedCount > 0) {
          // Stay on this slip: show only the rows that didn't save, each
          // with the server's reason, so they can be fixed and retried now
          // rather than silently waiting in a background queue.
          const refreshed = await listEntriesForBatch(batch.id);
          setEntries(refreshed.sort((a, b) => a.rowIndex - b.rowIndex));
          setSavedInBatch(refreshed.filter((e) => e.syncStatus === 'synced').length);
          onRecorded();
          toast(
            'warning',
            `${result.failedCount} row${result.failedCount === 1 ? '' : 's'} not saved`,
            `${result.syncedCount} saved. ${result.error ?? 'See the reason on each remaining row.'}`,
          );
          return;
        }
        toast('success', 'Recorded and synced', `${result.syncedCount} farmer entries saved. Ready for the next slip.`);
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
      setSavedInBatch(0);
      setPendingFile(null);
      setStep('capture');
    } finally {
      setRecording(false);
    }
  }

  const approvedCount = openEntries.filter((e) => e.reviewState === 'approved').length;
  const highConfidenceCount = openEntries.filter(
    (e) => e.flags.length === 0 && e.ocr_matched_farmer_id !== null && (e.raw_ocr.confidence ?? 100) >= 70,
  ).length;
  // Recording only needs one approved row; rows left pending or marked for
  // edit are simply not recorded (they can be typed into the table instead).
  const notRecordedCount = openEntries.filter((e) => e.reviewState === 'pending' || e.reviewState === 'needs_edit').length;
  const canRecord = approvedCount > 0 && !duplicateApproved;
  const failedCount = openEntries.filter((e) => e.syncStatus === 'failed').length;

  return (
    <Modal open onClose={handleClose} title={`Ingest AI — ${villageName}`} description={date} size="xl">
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

          {unsaved.map((item) => (
            <div key={item.batch.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">
              <p className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  {item.unsaved} row{item.unsaved === 1 ? '' : 's'} from the {item.batch.collectionDate} {item.batch.deliverySession} slip
                  {item.unsaved === 1 ? " wasn't" : " weren't"} saved.
                </span>
              </p>
              <Button type="button" size="sm" variant="secondary" onClick={() => reviewUnsaved(item)}>
                Review &amp; retry
              </Button>
            </div>
          ))}

          <Select
            label="Numbers on the slip"
            value={numerals}
            onChange={(e) => changeNumerals(e.target.value as SlipNumerals)}
            options={[
              { value: 'hindi', label: 'Hindi digits (१ २ ३ …)' },
              { value: 'english', label: 'English digits (1 2 3 …)' },
            ]}
          />

          <Select
            label="Shift"
            value={session}
            onChange={(e) => setSession(e.target.value as DeliverySession)}
            options={[
              { value: 'morning', label: 'Morning' },
              { value: 'evening', label: 'Evening' },
            ]}
          />

          {!isOnline && (
            <div className="flex items-start gap-2 rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">
              <WifiOff className="h-4 w-4 shrink-0 mt-0.5" />
              <p>
                Scanning a slip needs an internet connection. You can still type quantities directly into
                the collection table, or scan once you're back online.
              </p>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <label className="inline-flex">
              <Button type="button" disabled={!isOnline} onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement)?.click()}>
                <Camera className="h-4 w-4" />
                Capture slip photo
              </Button>
              <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFileChange} />
            </label>
            <label className="inline-flex">
              <Button type="button" variant="secondary" disabled={!isOnline} onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement)?.click()}>
                <ImagePlus className="h-4 w-4" />
                Upload from gallery
              </Button>
              <input type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
            </label>
            {recordedCount > 0 && (
              <Button type="button" variant="secondary" onClick={handleClose}>
                Done
              </Button>
            )}
          </div>
        </div>
      )}

      {step === 'crop' && pendingFile && (
        <CropRotateCanvas
          imageBlob={pendingFile}
          onConfirm={handleCropConfirm}
          onCancel={() => { discardDraft(); setPendingFile(null); setStep('capture'); }}
        />
      )}

      {step === 'quality' && qualityCheck && (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <p>
              {qualityCheck.problem === 'dark'
                ? 'This photo is too dark to read the numbers reliably. Retake it in better light, or with the flash on.'
                : 'This photo looks blurry, so digits are likely to be misread. Hold the phone steady, tap the slip to focus, and retake it.'}
            </p>
          </div>
          <img src={qualityCheck.previewUrl} alt="The photo that was checked" className="max-h-[45vh] w-full rounded border border-neutral-200 object-contain bg-white" />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={readAnyway}>
              Read it anyway
            </Button>
            <Button type="button" onClick={retakePhoto}>
              <Camera className="h-4 w-4" />
              Retake photo
            </Button>
          </div>
        </div>
      )}

      {step === 'processing' && (
        <div className="flex items-center gap-3 py-10 justify-center">
          <Spinner size="sm" />
          <p className="text-sm text-neutral-600">Cleaning up the photo, reading the slip with AI and matching farmers…</p>
        </div>
      )}

      {step === 'review' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-neutral-600">
              {savedInBatch > 0
                ? `${savedInBatch} saved · ${openEntries.length} left to fix`
                : `${entries.length} rows extracted · ${approvedCount} approved`}
            </p>
            <Button type="button" variant="secondary" size="sm" onClick={handleBulkApproveHighConfidence} disabled={highConfidenceCount === 0}>
              <CheckCheck className="h-3.5 w-3.5" />
              Confirm all high-confidence ({highConfidenceCount})
            </Button>
          </div>

          <details className="rounded-lg border border-neutral-200 bg-neutral-50 text-xs">
            <summary className="cursor-pointer px-3 py-2 font-medium text-neutral-600">
              What the AI read
              {batch?.imageBlob ? ` · cleaned image ${Math.round(batch.imageBlob.size / 1024)} KB` : ''}
              {stripCount > 1 ? ` · read in ${stripCount} parts` : ''}
            </summary>
            <div className="grid gap-3 p-3 sm:grid-cols-[12rem_1fr]">
              {scanImageUrl && (
                <img src={scanImageUrl} alt="Slip sent to the AI" className="w-full rounded border border-neutral-200 bg-white" />
              )}
              <ol className="space-y-1 font-mono text-[11px] text-neutral-700 list-decimal pl-5">
                {entries.map((entry) => (
                  <li key={entry.id} className="break-words">
                    {entry.raw_ocr.rawName || '(no name)'} · {entry.raw_ocr.rawWhole || '–'} · {entry.raw_ocr.rawTally || '–'}
                  </li>
                ))}
              </ol>
            </div>
          </details>

          {failedCount > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <p>
                {failedCount} row{failedCount === 1 ? " wasn't" : "s weren't"} saved. The reason is shown on each row
                below — fix it and tap Retry, or Reject the row to skip it.
              </p>
            </div>
          )}

          {duplicateApproved && (
            <div className="flex items-start gap-2 rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <p>
                The same farmer is approved on more than one row. Only one entry per farmer per shift is kept, so
                pick the right farmer for each row or reject the extra one.
              </p>
            </div>
          )}

          <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
            {openEntries.map((entry) => (
              <SlipEntryRow
                key={entry.id}
                entry={entry}
                rowImageUrl={null}
                roster={roster}
                villageId={villageId}
                isDuplicateFarmer={!!entry.verified_farmer_id && (farmerIdCounts.get(entry.verified_farmer_id) ?? 0) > 1}
                usualQuantity={usualFor(usual, entry.verified_farmer_id, session)}
                onChange={handleEntryChange}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-neutral-100">
            {approvedCount > 0 && notRecordedCount > 0 && (
              <p className="mr-auto text-xs text-neutral-500">
                {notRecordedCount} row{notRecordedCount === 1 ? '' : 's'} not approved won't be recorded.
              </p>
            )}
            <Button type="button" variant="secondary" onClick={handleClose}>Cancel</Button>
            <Button type="button" onClick={handleRecord} disabled={!canRecord || recording} loading={recording}>
              <Send className="h-4 w-4" />
              {savedInBatch > 0 ? `Retry (${approvedCount})` : `Record (${approvedCount} of ${entries.length})`}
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
