import { cn } from '@/lib/cn';
import type { QuarterTally } from '@/lib/slips/types';

const OPTIONS: { value: QuarterTally; label: string }[] = [
  { value: 0, label: '0' },
  { value: 1, label: '|' },
  { value: 2, label: '||' },
  { value: 3, label: '|||' },
];

interface TallySegmentedControlProps {
  value: QuarterTally | null;
  onChange: (value: QuarterTally) => void;
  disabled?: boolean;
}

/** Tap-only quarter-tally input — never free-text, so a stray decimal typo can't happen. */
export function TallySegmentedControl({ value, onChange, disabled }: TallySegmentedControlProps) {
  return (
    <div className="inline-flex rounded-lg border border-neutral-300 overflow-hidden" role="radiogroup" aria-label="Quarter tally">
      {OPTIONS.map((opt, i) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          disabled={disabled}
          onClick={() => onChange(opt.value)}
          className={cn(
            'px-3.5 py-2 text-sm font-mono font-medium transition-colors min-w-[2.5rem]',
            i > 0 && 'border-l border-neutral-300',
            value === opt.value
              ? 'bg-primary-500 text-white'
              : 'bg-white text-neutral-700 hover:bg-neutral-50',
            disabled && 'opacity-50 pointer-events-none',
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
