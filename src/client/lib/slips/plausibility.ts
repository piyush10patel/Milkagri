import type { SlipEntry } from './types';

/** A farmer's usual milk per shift (median of recent weeks); null when there's too little history. */
export interface UsualQuantity {
  farmerId: string;
  morning: number | null;
  evening: number | null;
}

/**
 * True when a scanned total is far from what the farmer usually gives —
 * the signature of a misread digit (४ read as 8 doubles it, ८ read as २
 * quarters it). Small absolute differences are ignored: a farmer with
 * 1 L usually can plausibly bring 2 L.
 */
export function isUnusualQuantity(total: number | null, usual: number | null | undefined): boolean {
  if (total === null || total <= 0 || usual === null || usual === undefined || usual < 0.5) return false;
  const ratio = total / usual;
  if (Math.abs(total - usual) < 1.5) return false;
  return ratio >= 1.8 || ratio <= 0.55;
}

export function usualFor(usual: UsualQuantity[], farmerId: string | null, shift: 'morning' | 'evening'): number | null {
  if (!farmerId) return null;
  return usual.find((u) => u.farmerId === farmerId)?.[shift] ?? null;
}

/** Flags scanned rows whose total is far from the matched farmer's usual milk for that shift. */
export function flagUnusualQuantities(entries: SlipEntry[], usual: UsualQuantity[], shift: 'morning' | 'evening'): SlipEntry[] {
  if (usual.length === 0) return entries;
  return entries.map((entry) => {
    const typical = usualFor(usual, entry.verified_farmer_id, shift);
    if (!isUnusualQuantity(entry.verified_total, typical) || entry.flags.includes('unusual_quantity')) return entry;
    return { ...entry, flags: [...entry.flags, 'unusual_quantity'] };
  });
}
