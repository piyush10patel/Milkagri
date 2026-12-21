import { memo, useCallback, useMemo, useState } from 'react';
import { ZoomIn, Check, Pencil, Ban, AlertTriangle, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { FarmerCombobox } from './FarmerCombobox';
import { TallySegmentedControl } from './TallySegmentedControl';
import { ImageZoomModal } from './ImageZoomModal';
import { parseWholeNumber, computeTotal } from '@/lib/slips/numeralParser';
import { isUnusualQuantity } from '@/lib/slips/plausibility';
import type { AnomalyFlag, FarmerRosterEntry, QuarterTally, SlipEntry } from '@/lib/slips/types';

const FLAG_LABELS: Record<AnomalyFlag, string> = {
  tally_overflow: 'More than 3 tally marks',
  ambiguous_tally_chars: 'Unclear tally marks',
  non_numeric_whole: 'AI was unsure of a digit — check the slip',
  low_confidence: 'Low OCR confidence',
  unmatched_farmer: 'No farmer matched',
  duplicate_farmer_in_batch: 'Duplicate farmer on this slip',
  slip_total_mismatch: "Doesn't match slip total",
  english_digits_on_hindi_slip: 'Check the number — AI read English digits',
  second_reading_differs: 'Two readings disagree — check the slip',
  unusual_quantity: "Far from this farmer's usual milk — check the slip",
};

/** Tally strokes in a reading ("|", the Hindi danda "।", or "॥" for two). */
function strokeCount(tally: string): number {
  let count = 0;
  for (const ch of tally) count += ch === '॥' ? 2 : ch === '|' || ch === '।' ? 1 : 0;
  return count;
}

interface SlipEntryRowProps {
  entry: SlipEntry;
  rowImageUrl: string | null;
  roster: FarmerRosterEntry[];
  villageId: string;
  isDuplicateFarmer: boolean;
  /** The chosen farmer's usual milk for this shift, if known. */
  usualQuantity?: number | null;
  // Takes the entry id explicitly so the parent can pass one stable,
  // top-level callback (e.g. a useCallback'd handleEntryChange) directly —
  // no new closure per row per render, which is what React.memo below
  // actually needs to be able to skip unrelated rows.
  onChange: (entryId: string, patch: Partial<SlipEntry>) => void;
}

export const SlipEntryRow = memo(function SlipEntryRow({ entry, rowImageUrl, roster, villageId, isDuplicateFarmer, usualQuantity = null, onChange }: SlipEntryRowProps) {
  const [zoomOpen, setZoomOpen] = useState(false);
  const [wholeText, setWholeText] = useState(
    entry.verified_whole !== null ? String(entry.verified_whole) : entry.raw_ocr.rawWhole,
  );

  const emit = useCallback((patch: Partial<SlipEntry>) => onChange(entry.id, patch), [entry.id, onChange]);

  const parsedWhole = useMemo(() => parseWholeNumber(wholeText), [wholeText]);
  const tallyCount = entry.verified_tally_count ?? (entry.ocr_tally_count as QuarterTally | null) ?? 0;
  const total = parsedWhole.value !== null ? computeTotal(parsedWhole.value, tallyCount) : null;

  const allFlags = useMemo(() => {
    const flags = new Set<AnomalyFlag>(entry.flags);
    if (parsedWhole.flags.length > 0) flags.add('non_numeric_whole');
    if (!entry.verified_farmer_id) flags.add('unmatched_farmer');
    if (isDuplicateFarmer) flags.add('duplicate_farmer_in_batch');
    // Re-checked live, so it clears once the number (or farmer) is fixed.
    flags.delete('unusual_quantity');
    if (isUnusualQuantity(total, usualQuantity)) flags.add('unusual_quantity');
    return Array.from(flags);
  }, [entry.flags, parsedWhole.flags, entry.verified_farmer_id, isDuplicateFarmer, total, usualQuantity]);

  function commitWhole(text: string) {
    setWholeText(text);
    const result = parseWholeNumber(text);
    const nextTotal = result.value !== null ? computeTotal(result.value, tallyCount) : null;
    emit({
      verified_whole: result.value,
      verified_total: nextTotal,
      was_edited: result.value !== entry.ocr_whole,
    });
  }

  function commitTally(value: QuarterTally) {
    const nextTotal = parsedWhole.value !== null ? computeTotal(parsedWhole.value, value) : null;
    emit({
      verified_tally_count: value,
      verified_total: nextTotal,
      was_edited: value !== entry.ocr_tally_count,
    });
  }

  const lowConfidence = entry.raw_ocr.confidence !== null && entry.raw_ocr.confidence < 60;

  return (
    <div
      className={cn(
        'rounded-xl border p-4 space-y-3',
        entry.reviewState === 'approved' && 'border-success-200 bg-success-50/40',
        entry.reviewState === 'rejected' && 'border-danger-200 bg-danger-50/40 opacity-60',
        entry.reviewState === 'pending' && allFlags.length > 0 && 'border-warning-300',
        entry.reviewState === 'pending' && allFlags.length === 0 && 'border-neutral-200',
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {lowConfidence && <Badge variant="warning" size="sm"><AlertTriangle className="h-3 w-3" />{FLAG_LABELS.low_confidence}</Badge>}
        {allFlags.map((flag) => (
          <Badge key={flag} variant="danger" size="sm">
            <AlertTriangle className="h-3 w-3" />
            {FLAG_LABELS[flag]}
          </Badge>
        ))}
        {entry.was_edited && <Badge variant="info" size="sm">Edited from OCR</Badge>}
      </div>

      {entry.reviewState === 'rejected' && total === 0 && (
        <p className="rounded-md bg-neutral-100 px-2.5 py-1.5 text-xs text-neutral-600">
          No milk on this row (0 L) — skipped. Fix the number if that's wrong.
        </p>
      )}

      {entry.syncStatus === 'failed' && entry.syncError && (
        <p className="rounded-md bg-danger-50 px-2.5 py-1.5 text-xs text-danger-700">
          <AlertTriangle className="h-3 w-3 inline mr-1" />
          Not saved: {entry.syncError}
        </p>
      )}

      <div className="flex flex-col sm:flex-row gap-4">
        {rowImageUrl && (
          <button
            type="button"
            onClick={() => setZoomOpen(true)}
            className="relative shrink-0 w-full sm:w-40 h-20 rounded-lg overflow-hidden border border-neutral-200 group"
          >
            <img src={rowImageUrl} alt="Slip row" className="h-full w-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/30 transition-colors">
              <ZoomIn className="h-5 w-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
            </span>
          </button>
        )}

        <div className="flex-1 space-y-3 min-w-0">
          <div>
            <label className="block text-xs font-medium text-neutral-500 mb-1">
              Farmer
              {entry.raw_ocr.rawName && (
                <span className="font-normal text-neutral-400"> · slip says <span lang="hi" className="text-neutral-600">{entry.raw_ocr.rawName}</span></span>
              )}
            </label>
            <FarmerCombobox
              roster={roster}
              villageId={villageId}
              rawOcrName={entry.raw_ocr.rawName}
              selectedFarmerId={entry.verified_farmer_id}
              onSelect={(farmerId) => emit({ verified_farmer_id: farmerId, was_edited: farmerId !== entry.ocr_matched_farmer_id })}
            />
          </div>

          {/* Flex-wrap rather than a fixed grid — on a narrow screen "Total"
              drops to its own line instead of squeezing every column. */}
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1">Whole number</label>
              <input
                type="text"
                inputMode="numeric"
                value={wholeText}
                onChange={(e) => commitWhole(e.target.value)}
                className={cn(
                  'w-20 rounded-lg border px-2 py-2 text-sm font-mono text-center',
                  'focus:outline-none focus:ring-2 focus:ring-primary-200 focus:border-primary-400',
                  parsedWhole.value === null ? 'border-danger-300 bg-danger-50' : 'border-neutral-300',
                )}
                placeholder="०-९"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1">Quarter tally</label>
              <TallySegmentedControl
                value={(entry.verified_tally_count ?? (entry.ocr_tally_count as QuarterTally | null)) ?? 0}
                onChange={commitTally}
              />
            </div>

            <div className="ml-auto text-right">
              <label className="block text-xs font-medium text-neutral-500 mb-1">Total</label>
              <p className="font-mono text-lg font-semibold text-neutral-900 tabular-nums">
                {total !== null ? total.toFixed(2) : '—'}
              </p>
              {usualQuantity !== null && (
                <p className={cn('text-xs', isUnusualQuantity(total, usualQuantity) ? 'font-medium text-warning-700' : 'text-neutral-400')}>
                  usually {usualQuantity} L
                </p>
              )}
            </div>
          </div>

          {entry.raw_ocr.checkWhole !== undefined && (
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-warning-50 px-2 py-1.5 text-xs text-warning-800">
              <span>
                First reading <span lang="hi" className="font-mono font-semibold">{entry.raw_ocr.rawWhole || '—'} {entry.raw_ocr.rawTally}</span>
                {' · '}second reading <span lang="hi" className="font-mono font-semibold">{entry.raw_ocr.checkWhole || '—'} {entry.raw_ocr.checkTally}</span>
                . Look at the slip and keep the right one.
              </span>
              <button
                type="button"
                className="font-medium text-primary-700 underline"
                onClick={() => {
                  commitWhole(entry.raw_ocr.checkWhole ?? '');
                  commitTally(Math.min(3, strokeCount(entry.raw_ocr.checkTally ?? '')) as QuarterTally);
                }}
              >
                Use second reading
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between pt-1 border-t border-neutral-100">
        <p className="text-xs text-neutral-400 truncate max-w-[50%]" title={entry.raw_ocr.rawText}>
          <Copy className="h-3 w-3 inline mr-1" />
          OCR: {entry.raw_ocr.rawText || '(empty)'}
        </p>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={entry.reviewState === 'approved' ? 'success' : 'secondary'}
            disabled={!entry.verified_farmer_id || total === null || total <= 0}
            title={total !== null && total <= 0 ? 'A row with 0 litres cannot be recorded — reject it instead.' : undefined}
            onClick={() => emit({ reviewState: 'approved', verifiedAt: Date.now() })}
          >
            <Check className="h-3.5 w-3.5" />
            Approve
          </Button>
          <Button
            type="button"
            size="sm"
            variant={entry.reviewState === 'needs_edit' ? 'primary' : 'secondary'}
            onClick={() => emit({ reviewState: 'needs_edit' })}
          >
            <Pencil className="h-3.5 w-3.5" />
            Needs edit
          </Button>
          <Button
            type="button"
            size="sm"
            variant={entry.reviewState === 'rejected' ? 'danger' : 'secondary'}
            onClick={() => emit({ reviewState: 'rejected' })}
          >
            <Ban className="h-3.5 w-3.5" />
            Reject
          </Button>
        </div>
      </div>

      {rowImageUrl && <ImageZoomModal open={zoomOpen} onClose={() => setZoomOpen(false)} src={rowImageUrl} />}
    </div>
  );
});
