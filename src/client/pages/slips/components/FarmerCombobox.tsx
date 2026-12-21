import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, UserX, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { matchFarmer } from '@/lib/slips/farmerMatcher';
import { farmerLabel } from '@/components/FarmerName';
import type { FarmerRosterEntry } from '@/lib/slips/types';

interface FarmerComboboxProps {
  roster: FarmerRosterEntry[];
  villageId: string;
  rawOcrName: string;
  selectedFarmerId: string | null;
  onSelect: (farmerId: string | null) => void;
  disabled?: boolean;
}

/**
 * Searchable farmer picker, pre-ranked by fuzzy match against the OCR'd
 * name and re-ranked live as the user types. "Flag Unmatched Farmer"
 * clears the selection and lets the row be submitted for manual follow-up
 * instead of forcing a guess.
 */
export function FarmerCombobox({
  roster,
  villageId,
  rawOcrName,
  selectedFarmerId,
  onSelect,
  disabled,
}: FarmerComboboxProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedFarmer = useMemo(
    () => roster.find((f) => f.id === selectedFarmerId) ?? null,
    [roster, selectedFarmerId],
  );

  const suggestions = useMemo(() => {
    // Nothing is shown until the dropdown is actually open, so this never
    // runs on mount or on an unrelated parent re-render — only when the
    // user is actually looking at this row's suggestions.
    if (!open) return [];
    const term = query.trim() || rawOcrName;
    if (!term) return roster.filter((f) => f.villageId === villageId).slice(0, 8);
    return matchFarmer(term, roster, { villageId, minScore: 0.15, limit: 8 }).map((m) => m.farmer);
  }, [open, query, rawOcrName, roster, villageId]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-neutral-400" />
        <input
          type="text"
          disabled={disabled}
          value={open ? query : selectedFarmer ? farmerLabel(selectedFarmer.name_hi, selectedFarmer.hindiName) : query}
          placeholder={rawOcrName ? `Slip says: ${rawOcrName}` : 'Search farmer (English or Hindi)…'}
          onFocus={() => { setOpen(true); setQuery(''); }}
          onChange={(e) => setQuery(e.target.value)}
          className={cn(
            'w-full rounded-lg border px-3 py-2 pl-8 text-sm',
            'focus:outline-none focus:ring-2 focus:ring-primary-200 focus:border-primary-400',
            selectedFarmer ? 'border-success-300 bg-success-50' : 'border-warning-300 bg-warning-50',
            disabled && 'opacity-60 pointer-events-none',
          )}
        />
      </div>

      {open && (
        <div className="absolute z-20 mt-1 w-full max-h-64 overflow-y-auto rounded-lg border border-neutral-200 bg-white shadow-dropdown">
          <button
            type="button"
            onClick={() => { onSelect(null); setOpen(false); }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm text-danger-600 hover:bg-danger-50 border-b border-neutral-100"
          >
            <UserX className="h-4 w-4" />
            Flag unmatched farmer
          </button>
          {suggestions.length === 0 && (
            <p className="px-3 py-3 text-sm text-neutral-400">No farmers found in this village.</p>
          )}
          {suggestions.map((farmer) => (
            <button
              key={farmer.id}
              type="button"
              onClick={() => { onSelect(farmer.id); setOpen(false); }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-neutral-50"
            >
              <span className="min-w-0">
                <span className="block font-medium text-neutral-900 truncate">{farmerLabel(farmer.name_hi, farmer.hindiName)}</span>
                <span className="block text-xs text-neutral-400">{farmer.village}</span>
              </span>
              {farmer.id === selectedFarmerId && <Check className="h-4 w-4 text-primary-500 shrink-0" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
