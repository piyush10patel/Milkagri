/**
 * Numbers a collection agent has typed but not saved yet. Kept per date,
 * farmer and shift, so switching shift or village, or the phone closing the
 * app, never loses them.
 */

export type Shift = 'morning' | 'evening';

/** Typed text, keyed by draftKey(). */
export type Drafts = Record<string, string>;

export function draftKey(date: string, farmerId: string, shift: Shift): string {
  return `${date}|${farmerId}|${shift}`;
}

/**
 * Litres from what was typed: '' means no milk (0). Returns null when the
 * text isn't a usable quantity (letters, negative, more than 3 decimals,
 * absurdly large).
 */
export function parseQuantity(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return 0;
  if (!/^\d+(\.\d{1,3})?$|^\.\d{1,3}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value <= 10_000 ? value : null;
}

export interface SavedRow {
  farmerId: string;
  morningQuantity: number;
  eveningQuantity: number;
}

export interface PendingChange {
  farmerId: string;
  shift: Shift;
  quantity: number;
}

/**
 * The typed numbers for these farmers on this date that differ from what is
 * saved — what the Save button will send. A cleared box (0) for a saved
 * entry is a change too: it removes that entry.
 */
export function pendingChanges(drafts: Drafts, date: string, rows: SavedRow[]): { changes: PendingChange[]; invalid: string[] } {
  const changes: PendingChange[] = [];
  const invalid: string[] = [];
  for (const row of rows) {
    for (const shift of ['morning', 'evening'] as const) {
      const key = draftKey(date, row.farmerId, shift);
      if (!(key in drafts)) continue;
      const quantity = parseQuantity(drafts[key]);
      if (quantity === null) {
        invalid.push(key);
        continue;
      }
      const saved = shift === 'morning' ? row.morningQuantity : row.eveningQuantity;
      if (Math.abs(quantity - saved) > 0.0005) changes.push({ farmerId: row.farmerId, shift, quantity });
    }
  }
  return { changes, invalid };
}

/** Drops drafts for this date that now match what's saved. */
export function pruneDrafts(drafts: Drafts, date: string, rows: SavedRow[]): Drafts {
  const savedByKey = new Map<string, number>();
  for (const row of rows) {
    savedByKey.set(draftKey(date, row.farmerId, 'morning'), row.morningQuantity);
    savedByKey.set(draftKey(date, row.farmerId, 'evening'), row.eveningQuantity);
  }
  const next: Drafts = {};
  let changed = false;
  for (const [key, text] of Object.entries(drafts)) {
    const saved = savedByKey.get(key);
    const quantity = parseQuantity(text);
    if (saved !== undefined && quantity !== null && Math.abs(quantity - saved) <= 0.0005) {
      changed = true;
      continue;
    }
    next[key] = text;
  }
  return changed ? next : drafts;
}
