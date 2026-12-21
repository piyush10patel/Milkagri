import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Camera, ImagePlus, RefreshCw, ScanSearch, AlertTriangle } from 'lucide-react';
import { api, type ApiError } from '@/lib/api';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { cn } from '@/lib/cn';
import { CropRotateCanvas } from './components/CropRotateCanvas';
import { AUTO_MATCH_THRESHOLD, analyzeSlipWithCloud, getCloudOcrStatus } from '@/lib/slips/cloudOcr';
import { parseSlipRow } from '@/lib/slips/numeralParser';
import { matchFarmer } from '@/lib/slips/farmerMatcher';
import type { CloudSlipResult, FarmerRosterEntry } from '@/lib/slips/types';

interface Village {
  id: string;
  name: string;
  isActive: boolean;
}

interface FarmerRow {
  farmerId: string;
  farmerName: string;
  villageId: string;
  isActive: boolean;
}

interface MilkCollectionSummary {
  villages: Village[];
  farmerRows: FarmerRow[];
}

type ScanState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; result: CloudSlipResult; durationMs: number }
  | { status: 'error'; message: string };

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Diagnostic view for AI slip scanning: shows the exact image sent, what the
 * model read row by row, how each quantity parsed and which farmer it
 * matched — the same request Ingest AI makes, but nothing is saved.
 */
export default function OcrPreviewPage() {
  const isOnline = useOnlineStatus();
  const [villageId, setVillageId] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [image, setImage] = useState<Blob | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [scan, setScan] = useState<ScanState>({ status: 'idle' });
  // A slow response for an earlier photo must not overwrite the current one's.
  const runIdRef = useRef(0);

  const { data: summary, isLoading: summaryLoading } = useQuery({
    queryKey: ['milk-collections-summary', todayStr()],
    queryFn: () => api.get<MilkCollectionSummary>(`/api/v1/milk-collections?date=${todayStr()}`),
  });

  const { data: cloudStatus } = useQuery({
    queryKey: ['slips-cloud-status'],
    queryFn: getCloudOcrStatus,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const cloudConfigured = !!cloudStatus?.configured;
  const canScan = cloudConfigured && isOnline;

  const villages = useMemo(() => (summary?.villages ?? []).filter((v) => v.isActive), [summary]);

  useEffect(() => {
    if (!villageId && villages.length > 0) setVillageId(villages[0].id);
  }, [villages, villageId]);

  const roster: FarmerRosterEntry[] = useMemo(() => {
    const villageName = villages.find((v) => v.id === villageId)?.name ?? '';
    return (summary?.farmerRows ?? [])
      .filter((row) => row.villageId === villageId && row.isActive)
      .map((row) => ({
        id: row.farmerId,
        name_hi: row.farmerName,
        village: villageName,
        villageId: row.villageId,
        aliases: [],
        isActive: row.isActive,
        updatedAt: '',
      }));
  }, [summary, villageId, villages]);

  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(image);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  function runScan(blob: Blob) {
    const runId = ++runIdRef.current;
    const startedAt = performance.now();
    setScan({ status: 'running' });
    analyzeSlipWithCloud(blob, roster.map((f) => f.name_hi))
      .then((result) => {
        if (runIdRef.current !== runId) return;
        setScan({ status: 'done', result, durationMs: performance.now() - startedAt });
      })
      .catch((err) => {
        if (runIdRef.current !== runId) return;
        setScan({ status: 'error', message: (err as ApiError)?.message || 'Unknown error' });
      });
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) setPendingFile(file);
  }

  function handleCropConfirm(blob: Blob) {
    setPendingFile(null);
    setImage(blob);
    runScan(blob);
  }

  const rows = useMemo(() => {
    if (scan.status !== 'done') return [];
    return scan.result.rows.map((row) => ({
      ...row,
      parsed: parseSlipRow(row.whole, row.tally),
      match: matchFarmer(row.name, roster, { villageId, limit: 1 })[0] ?? null,
    }));
  }, [scan, roster, villageId]);

  const matchedCount = rows.filter((r) => r.match && r.match.score >= AUTO_MATCH_THRESHOLD).length;
  const parsedCount = rows.filter((r) => r.parsed.flags.length === 0 && r.parsed.total !== null).length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-neutral-900 flex items-center gap-2">
          <ScanSearch className="h-5 w-5 text-primary-600" />
          OCR Preview
        </h1>
        <p className="text-sm text-neutral-500 mt-1">
          Scan one slip and see exactly what the AI reads, row by row, and which farmer each row matches. Nothing
          here is saved.
        </p>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-end">
          <Select
            label="Village"
            value={villageId}
            onChange={(e) => setVillageId(e.target.value)}
            disabled={summaryLoading || villages.length === 0}
            options={
              villages.length > 0
                ? villages.map((v) => ({ value: v.id, label: v.name }))
                : [{ value: '', label: summaryLoading ? 'Loading…' : 'No villages available' }]
            }
          />
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex">
              <Button
                type="button"
                disabled={!canScan}
                onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement)?.click()}
              >
                <Camera className="h-4 w-4" />
                Capture slip
              </Button>
              <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFileChange} />
            </label>
            <label className="inline-flex">
              <Button
                type="button"
                variant="secondary"
                disabled={!canScan}
                onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement)?.click()}
              >
                <ImagePlus className="h-4 w-4" />
                Upload photo
              </Button>
              <input type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
            </label>
          </div>
        </div>
        <p className="text-xs text-neutral-500">
          {roster.length} active farmers sent as name hints · AI model:{' '}
          {cloudConfigured ? (
            <span className="text-success-700">{cloudStatus?.model}</span>
          ) : (
            <span className="text-warning-700">not configured (set GROQ_API_KEY on the server)</span>
          )}
          {!isOnline && <span className="text-warning-700"> · offline, scanning unavailable</span>}
        </p>
      </div>

      {image && imageUrl && (
        <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
          <div className="rounded-xl border border-neutral-200 bg-white p-3 self-start space-y-2">
            <p className="text-xs font-medium text-neutral-500">
              Image sent to the AI · {Math.round(image.size / 1024)} KB
            </p>
            <img src={imageUrl} alt="Cropped slip" className="w-full rounded-lg border border-neutral-100" />
          </div>

          <div className="rounded-xl border border-neutral-200 bg-white min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-4 py-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-neutral-900">AI result</h2>
                {scan.status === 'done' && <p className="text-[11px] text-neutral-500 truncate">{scan.result.model}</p>}
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => runScan(image)}
                disabled={!canScan || scan.status === 'running'}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Re-scan
              </Button>
            </div>

            <div className="p-4 space-y-3">
              {scan.status === 'running' && (
                <div className="flex items-center gap-2 py-6 justify-center text-sm text-neutral-600">
                  <Spinner size="sm" />
                  Reading slip…
                </div>
              )}

              {scan.status === 'error' && (
                <div className="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <p className="font-medium break-words">{scan.message}</p>
                </div>
              )}

              {scan.status === 'done' && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="neutral" size="sm">{(scan.durationMs / 1000).toFixed(1)}s</Badge>
                    <Badge variant="neutral" size="sm">{rows.length} rows</Badge>
                    <Badge variant={rows.length > 0 && matchedCount === rows.length ? 'success' : 'warning'} size="sm">
                      {matchedCount}/{rows.length} farmers matched
                    </Badge>
                    <Badge variant={rows.length > 0 && parsedCount === rows.length ? 'success' : 'warning'} size="sm">
                      {parsedCount}/{rows.length} quantities parsed
                    </Badge>
                  </div>

                  {rows.length === 0 ? (
                    <p className="text-sm text-neutral-500">No farmer rows were read from this image.</p>
                  ) : (
                    <div className="overflow-x-auto -mx-4 px-4">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-xs text-neutral-500 border-b border-neutral-100">
                            <th className="py-1.5 pr-2 font-medium">#</th>
                            <th className="py-1.5 pr-2 font-medium">Name read → farmer</th>
                            <th className="py-1.5 pr-2 font-medium text-right">Whole</th>
                            <th className="py-1.5 pr-2 font-medium text-right">Tally</th>
                            <th className="py-1.5 font-medium text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row, i) => {
                            const matched = !!row.match && row.match.score >= AUTO_MATCH_THRESHOLD;
                            return (
                              <tr key={i} className="border-b border-neutral-50 align-top">
                                <td className="py-1.5 pr-2 text-neutral-400">{i + 1}</td>
                                <td className="py-1.5 pr-2 min-w-[10rem]">
                                  <div className="font-medium text-neutral-900 break-words">
                                    {row.name || <em className="text-neutral-400">blank</em>}
                                  </div>
                                  <div className={cn('text-xs', matched ? 'text-success-700' : 'text-warning-700')}>
                                    {row.match
                                      ? `→ ${row.match.farmer.name_hi} (${Math.round(row.match.score * 100)}%${matched ? '' : ', too low'})`
                                      : '→ no match'}
                                  </div>
                                  {row.parsed.flags.length > 0 && (
                                    <div className="text-xs text-danger-600">{row.parsed.flags.join(', ')}</div>
                                  )}
                                </td>
                                <td className="py-1.5 pr-2 text-right font-mono">{row.whole || '–'}</td>
                                <td className="py-1.5 pr-2 text-right font-mono">{row.tally || '–'}</td>
                                <td className="py-1.5 text-right font-semibold">
                                  {row.parsed.total !== null ? `${row.parsed.total} L` : '?'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <details className="text-xs">
                    <summary className="cursor-pointer text-neutral-500 hover:text-neutral-700">Raw AI output</summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-neutral-50 p-3 font-mono text-[11px] text-neutral-700">
                      {JSON.stringify(scan.result.rows, null, 2)}
                    </pre>
                  </details>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <Modal open={!!pendingFile} onClose={() => setPendingFile(null)} title="Crop & rotate" size="lg">
        {pendingFile && (
          <CropRotateCanvas imageBlob={pendingFile} onConfirm={handleCropConfirm} onCancel={() => setPendingFile(null)} />
        )}
      </Modal>
    </div>
  );
}
