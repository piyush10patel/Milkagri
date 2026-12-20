import { useMemo, useState } from 'react';
import { CheckCheck, Send, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { SlipEntryRow } from './SlipEntryRow';
import type { FarmerRosterEntry, SlipBatch, SlipEntry } from '@/lib/slips/types';

interface SlipReviewQueueProps {
  batch: SlipBatch;
  entries: SlipEntry[];
  rowImageUrls: Record<string, string>; // entryId -> object URL
  roster: FarmerRosterEntry[];
  onEntryChange: (entryId: string, patch: Partial<SlipEntry>) => void;
  onBulkApproveHighConfidence: () => void;
  onSubmitBatch: () => void;
  submitting: boolean;
}

/** A row counts as "high confidence" when OCR produced no anomaly flags and matched a farmer. */
function isHighConfidence(entry: SlipEntry): boolean {
  return entry.flags.length === 0 && entry.ocr_matched_farmer_id !== null && (entry.raw_ocr.confidence ?? 100) >= 70;
}

export function SlipReviewQueue({
  batch,
  entries,
  rowImageUrls,
  roster,
  onEntryChange,
  onBulkApproveHighConfidence,
  onSubmitBatch,
  submitting,
}: SlipReviewQueueProps) {
  const [slipTotalText, setSlipTotalText] = useState('');

  const farmerIdCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      if (!entry.verified_farmer_id) continue;
      counts.set(entry.verified_farmer_id, (counts.get(entry.verified_farmer_id) ?? 0) + 1);
    }
    return counts;
  }, [entries]);

  const sumOfTotals = useMemo(
    () => entries.reduce((sum, e) => sum + (e.verified_total ?? 0), 0),
    [entries],
  );

  const slipTotal = slipTotalText.trim() ? Number(slipTotalText) : null;
  const slipTotalMismatch = slipTotal !== null && Math.abs(slipTotal - sumOfTotals) > 0.01;

  const approvedCount = entries.filter((e) => e.reviewState === 'approved').length;
  const highConfidenceCount = entries.filter(isHighConfidence).length;
  const allResolved = entries.length > 0 && entries.every((e) => e.reviewState !== 'pending');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white p-4">
        <div>
          <p className="text-sm font-medium text-neutral-900">
            {batch.villageName} · {batch.collectionDate} · {batch.deliverySession}
          </p>
          <p className="text-xs text-neutral-500 mt-0.5">
            {entries.length} rows · {approvedCount} approved · sum of totals{' '}
            <span className="font-mono tabular-nums">{sumOfTotals.toFixed(2)}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs text-neutral-500">Slip total (optional)</label>
          <input
            type="text"
            inputMode="decimal"
            value={slipTotalText}
            onChange={(e) => setSlipTotalText(e.target.value)}
            placeholder="e.g. 142.50"
            className="w-28 rounded-lg border border-neutral-300 px-2 py-1.5 text-sm font-mono"
          />
          {slipTotalMismatch && (
            <Badge variant="danger" size="sm">
              <AlertTriangle className="h-3 w-3" />
              Mismatch
            </Badge>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Button type="button" variant="secondary" onClick={onBulkApproveHighConfidence} disabled={highConfidenceCount === 0}>
          <CheckCheck className="h-4 w-4" />
          Confirm all high-confidence rows ({highConfidenceCount})
        </Button>
      </div>

      <div className="space-y-3">
        {entries.map((entry) => (
          <SlipEntryRow
            key={entry.id}
            entry={entry}
            rowImageUrl={rowImageUrls[entry.id] ?? null}
            roster={roster}
            villageId={batch.villageId}
            isDuplicateFarmer={!!entry.verified_farmer_id && (farmerIdCounts.get(entry.verified_farmer_id) ?? 0) > 1}
            onChange={(patch) => onEntryChange(entry.id, patch)}
          />
        ))}
      </div>

      <div className="flex justify-end pt-2 border-t border-neutral-100">
        <Button type="button" onClick={onSubmitBatch} disabled={!allResolved || submitting} loading={submitting}>
          <Send className="h-4 w-4" />
          Submit batch ({approvedCount} of {entries.length} approved)
        </Button>
      </div>
    </div>
  );
}
