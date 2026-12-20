import { Wifi, WifiOff, RefreshCw, Download, CheckCircle2, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

interface StatusBarProps {
  isOnline: boolean;
  pendingSyncCount: number;
  onSyncNow: () => void;
  syncing: boolean;

  ocrPackReady: boolean;
  ocrDownloading: boolean;
  ocrDownloadProgress: number | null; // 0-1, or null when not downloading
  onDownloadOcrPack: () => void;

  rosterFarmerCount: number;
  rosterSyncedAt: number | null;
  rosterSyncing: boolean;
  onSyncRoster: () => void;

  persistentStorageDenied: boolean;
}

function formatSyncedAt(timestamp: number | null): string {
  if (!timestamp) return 'never synced';
  const minutesAgo = Math.round((Date.now() - timestamp) / 60000);
  if (minutesAgo < 1) return 'just now';
  if (minutesAgo < 60) return `${minutesAgo}m ago`;
  const hoursAgo = Math.round(minutesAgo / 60);
  if (hoursAgo < 24) return `${hoursAgo}h ago`;
  return new Date(timestamp).toLocaleDateString();
}

export function StatusBar({
  isOnline,
  pendingSyncCount,
  onSyncNow,
  syncing,
  ocrPackReady,
  ocrDownloading,
  ocrDownloadProgress,
  onDownloadOcrPack,
  rosterFarmerCount,
  rosterSyncedAt,
  rosterSyncing,
  onSyncRoster,
  persistentStorageDenied,
}: StatusBarProps) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant={isOnline ? 'success' : 'neutral'}
          dot={false}
          className={cn(!isOnline && 'bg-neutral-800 text-white border-neutral-800')}
        >
          {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          {isOnline ? 'Online' : 'Offline'}
        </Badge>

        <Badge variant={pendingSyncCount > 0 ? 'warning' : 'neutral'}>
          {pendingSyncCount} pending sync{pendingSyncCount === 1 ? '' : 's'}
        </Badge>

        <Badge variant={ocrPackReady ? 'success' : 'warning'}>
          {ocrPackReady ? <CheckCircle2 className="h-3.5 w-3.5" /> : null}
          OCR pack {ocrPackReady ? 'ready' : 'not downloaded'}
        </Badge>

        <Badge variant="info">
          <Users className="h-3.5 w-3.5" />
          {rosterFarmerCount} farmers cached · {formatSyncedAt(rosterSyncedAt)}
        </Badge>

        <div className="w-full sm:w-auto sm:ml-auto flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={onSyncRoster}
            disabled={!isOnline || rosterSyncing}
            loading={rosterSyncing}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync roster
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={onDownloadOcrPack}
            disabled={!isOnline || ocrDownloading || ocrPackReady}
            loading={ocrDownloading}
          >
            <Download className="h-3.5 w-3.5" />
            {ocrPackReady
              ? 'OCR pack ready'
              : ocrDownloading
                ? `Downloading… ${ocrDownloadProgress !== null ? Math.round(ocrDownloadProgress * 100) : 0}%`
                : 'Download offline OCR pack'}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={onSyncNow}
            disabled={!isOnline || pendingSyncCount === 0 || syncing}
            loading={syncing}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync now
          </Button>
        </div>
      </div>

      {persistentStorageDenied && (
        <p className="text-xs text-warning-700 bg-warning-50 border border-warning-200 rounded-lg px-3 py-2">
          The browser declined persistent storage for this app. Unsynced slips may be cleared
          under low storage — sync batches as soon as you're back online.
        </p>
      )}
    </div>
  );
}
