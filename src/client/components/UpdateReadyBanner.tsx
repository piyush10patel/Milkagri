import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { isUpdateReady, onUpdateReady } from '@/lib/appUpdate';

/**
 * A quiet prompt when a new version has been installed. The app never
 * reloads itself for an update; the user picks the moment (or the new
 * version simply runs the next time the app is opened).
 */
export function UpdateReadyBanner() {
  const [ready, setReady] = useState(isUpdateReady);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => onUpdateReady(() => setReady(true)), []);

  if (!ready || dismissed) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-md items-center gap-3 rounded-lg border border-blue-200 bg-white px-4 py-3 text-sm text-gray-800 shadow-lg"
    >
      <span className="flex-1">A new version of the app is ready.</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700"
      >
        <RefreshCw className="h-4 w-4" />
        Update
      </button>
      <button type="button" onClick={() => setDismissed(true)} aria-label="Later" className="text-gray-400 hover:text-gray-600">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
