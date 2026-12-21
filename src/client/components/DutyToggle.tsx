import { MapPin, MapPinOff } from 'lucide-react';
import { setOnDuty, useAgentTracking } from '@/lib/tracking/agentTracker';
import { cn } from '@/lib/cn';

function sentAgo(lastSentAt: number | null) {
  if (!lastSentAt) return '';
  const sec = Math.max(0, Math.round((Date.now() - lastSentAt) / 1000));
  return sec < 60 ? `${sec}s ago` : `${Math.round(sec / 60)}m ago`;
}

/** Top-bar switch a field agent uses to go on / off duty (share live location). */
export default function DutyToggle() {
  const tracking = useAgentTracking();
  const live = tracking.onDuty && tracking.status === 'live';
  const problem = tracking.onDuty && (tracking.status === 'denied' || tracking.status === 'unsupported' || tracking.status === 'error');

  const title = !tracking.onDuty
    ? 'Off duty — the office cannot see your location. Tap to go on duty.'
    : problem
      ? tracking.message
      : [
          live ? 'Sharing your live location with the office.' : tracking.message || 'Finding your location…',
          tracking.lastSentAt ? `Last sent ${sentAgo(tracking.lastSentAt)}.` : '',
          tracking.pending > 1 ? `${tracking.pending} positions waiting for signal.` : '',
          'Tap to go off duty.',
        ].filter(Boolean).join(' ');

  return (
    <button
      type="button"
      onClick={() => setOnDuty(!tracking.onDuty)}
      title={title}
      aria-label={title}
      className={cn(
        'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors min-h-[32px]',
        !tracking.onDuty && 'border-neutral-300 bg-neutral-100 text-neutral-600',
        tracking.onDuty && problem && 'border-danger-200 bg-danger-50 text-danger-700',
        tracking.onDuty && !problem && live && 'border-emerald-200 bg-emerald-50 text-emerald-700',
        tracking.onDuty && !problem && !live && 'border-amber-200 bg-amber-50 text-amber-700',
      )}
    >
      {tracking.onDuty ? <MapPin className="h-3.5 w-3.5" /> : <MapPinOff className="h-3.5 w-3.5" />}
      {tracking.onDuty && !problem && live && (
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
        </span>
      )}
      <span>
        {!tracking.onDuty ? 'Off duty' : problem ? 'Location off' : live ? 'On duty' : 'Locating…'}
      </span>
    </button>
  );
}
