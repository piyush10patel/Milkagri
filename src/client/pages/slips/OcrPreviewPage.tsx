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
import { recognizeSlipPage } from '@/lib/slips/ocrService';
import { analyzeSlipWithCloud, getCloudOcrStatus } from '@/lib/slips/cloudOcr';
import { parseSlipRow, type ParsedSlipRow } from '@/lib/slips/numeralParser';
import { matchFarmer, type FarmerMatch } from '@/lib/slips/farmerMatcher';
import type { FarmerRosterEntry } from '@/lib/slips/types';

// Same threshold IngestAiModal uses to auto-select a farmer.
const MATCH_THRESHOLD = 0.6;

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

/** An engine's reading of one row, before farmer matching. */
interface EngineRow {
  raw: string;
  name: string;
  whole: string;
  tally: string;
  confidence: number | null;
  parsed: ParsedSlipRow;
}

interface EngineOutput {
  rows: EngineRow[];
  rawOutput: string;
  durationMs: number;
  label: string;
}

type EngineState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; output: EngineOutput }
  | { status: 'error'; message: string };

type EngineKey = 'offline' | 'cloud';

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

async function runOffline(image: Blob): Promise<EngineOutput> {
  const startedAt = performance.now();
  const page = await recognizeSlipPage(image);
  return {
    label: `Tesseract hin+eng · page confidence ${Math.round(page.pageConfidence)}%`,
    durationMs: performance.now() - startedAt,
    rawOutput: page.fullText,
    rows: page.rows.map((row) => ({
      raw: row.rawText,
      name: row.rawName,
      whole: row.rawWhole,
      tally: row.rawTally,
      confidence: row.confidence,
      parsed: row.parsed,
    })),
  };
}

async function runCloud(image: Blob): Promise<EngineOutput> {
  const startedAt = performance.now();
  const result = await analyzeSlipWithCloud(image);
  return {
    label: result.model,
    durationMs: performance.now() - startedAt,
    rawOutput: JSON.stringify(result.rows, null, 2),
    rows: result.rows.map((row) => ({
      raw: [row.name, row.whole, row.tally].filter(Boolean).join(' '),
      name: row.name,
      whole: row.whole,
      tally: row.tally,
      confidence: null,
      parsed: parseSlipRow(row.whole, row.tally),
    })),
  };
}

function errorMessage(err: unknown): string {
  const apiErr = err as ApiError;
  return apiErr?.message || 'Unknown error';
}

/**
 * Diagnostic bench for slip OCR: runs one cropped photo through the offline
 * engine and the AI (Groq) engine side by side, showing exactly what each
 * read, how it parsed, and which farmer it matched — so OCR quality can be
 * judged on real slips before relying on it in Ingest AI.
 */
export default function OcrPreviewPage() {
  const isOnline = useOnlineStatus();
  const [villageId, setVillageId] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [image, setImage] = useState<Blob | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [engines, setEngines] = useState<Record<EngineKey, EngineState>>({
    offline: { status: 'idle' },
    cloud: { status: 'idle' },
  });
  // Results from a previous photo must not overwrite the current one's.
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

  function runEngine(key: EngineKey, blob: Blob) {
    const runId = runIdRef.current;
    setEngines((prev) => ({ ...prev, [key]: { status: 'running' } }));
    const job = key === 'offline' ? runOffline(blob) : runCloud(blob);
    job
      .then((output) => {
        if (runIdRef.current !== runId) return;
        setEngines((prev) => ({ ...prev, [key]: { status: 'done', output } }));
      })
      .catch((err) => {
        if (runIdRef.current !== runId) return;
        setEngines((prev) => ({ ...prev, [key]: { status: 'error', message: errorMessage(err) } }));
      });
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) setPendingFile(file);
  }

  function handleCropConfirm(blob: Blob) {
    setPendingFile(null);
    runIdRef.current += 1;
    setImage(blob);
    runEngine('offline', blob);
    if (cloudConfigured && isOnline) {
      runEngine('cloud', blob);
    } else {
      setEngines((prev) => ({ ...prev, cloud: { status: 'idle' } }));
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-neutral-900 flex items-center gap-2">
          <ScanSearch className="h-5 w-5 text-primary-600" />
          OCR Preview
        </h1>
        <p className="text-sm text-neutral-500 mt-1">
          Scan one slip and compare what the offline engine and the AI engine read, row by row, before trusting
          either in Ingest AI. Nothing here is saved.
        </p>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-end">
          <Select
            label="Match names against village"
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
              <Button type="button" onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement)?.click()}>
                <Camera className="h-4 w-4" />
                Capture slip
              </Button>
              <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFileChange} />
            </label>
            <label className="inline-flex">
              <Button
                type="button"
                variant="secondary"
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
          {roster.length} active farmers in this village · AI engine:{' '}
          {cloudConfigured ? (
            <span className="text-success-700">{cloudStatus?.model}</span>
          ) : (
            <span className="text-warning-700">not configured (set GROQ_API_KEY on the server)</span>
          )}
          {!isOnline && <span className="text-warning-700"> · offline, AI engine unavailable</span>}
        </p>
      </div>

      {image && imageUrl && (
        <div className="grid gap-4 xl:grid-cols-[18rem_1fr]">
          <div className="rounded-xl border border-neutral-200 bg-white p-3 self-start">
            <p className="text-xs font-medium text-neutral-500 mb-2">Cropped image sent to both engines</p>
            <img src={imageUrl} alt="Cropped slip" className="w-full rounded-lg border border-neutral-100" />
          </div>

          <div className="grid gap-4 lg:grid-cols-2 min-w-0">
            <EngineCard
              title="Offline OCR"
              state={engines.offline}
              roster={roster}
              villageId={villageId}
              onRun={() => runEngine('offline', image)}
              errorHint="If this says a file failed to load, the OCR pack is incomplete — /ocr needs hin.traineddata and eng.traineddata (see src/client/public/ocr/README.md)."
            />
            <EngineCard
              title="AI (Groq)"
              state={engines.cloud}
              roster={roster}
              villageId={villageId}
              onRun={cloudConfigured && isOnline ? () => runEngine('cloud', image) : undefined}
              idleMessage={
                !cloudConfigured
                  ? 'Add GROQ_API_KEY to the server .env and restart to enable this engine.'
                  : !isOnline
                    ? 'Connect to the internet to run the AI engine.'
                    : 'Not run yet.'
              }
            />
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

interface EngineCardProps {
  title: string;
  state: EngineState;
  roster: FarmerRosterEntry[];
  villageId: string;
  onRun?: () => void;
  idleMessage?: string;
  errorHint?: string;
}

function EngineCard({ title, state, roster, villageId, onRun, idleMessage, errorHint }: EngineCardProps) {
  const output = state.status === 'done' ? state.output : null;

  const matches: Array<FarmerMatch | null> = useMemo(
    () => (output ? output.rows.map((row) => matchFarmer(row.name, roster, { villageId, limit: 1 })[0] ?? null) : []),
    [output, roster, villageId],
  );

  const stats = useMemo(() => {
    if (!output) return null;
    const total = output.rows.length;
    const matched = matches.filter((m) => m && m.score >= MATCH_THRESHOLD).length;
    const clean = output.rows.filter((row) => row.parsed.flags.length === 0 && row.parsed.total !== null).length;
    const confidences = output.rows.map((row) => row.confidence).filter((c): c is number => c !== null);
    const avgConfidence =
      confidences.length > 0 ? Math.round(confidences.reduce((a, b) => a + b, 0) / confidences.length) : null;
    return { total, matched, clean, avgConfidence };
  }, [output, matches]);

  return (
    <div className="rounded-xl border border-neutral-200 bg-white min-w-0 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-neutral-900">{title}</h2>
          {output && <p className="text-[11px] text-neutral-500 truncate">{output.label}</p>}
        </div>
        {onRun && (
          <Button type="button" size="sm" variant="secondary" onClick={onRun} disabled={state.status === 'running'}>
            <RefreshCw className="h-3.5 w-3.5" />
            {state.status === 'idle' ? 'Run' : 'Re-run'}
          </Button>
        )}
      </div>

      <div className="p-4 space-y-3 flex-1">
        {state.status === 'idle' && <p className="text-sm text-neutral-500">{idleMessage ?? 'Not run yet.'}</p>}

        {state.status === 'running' && (
          <div className="flex items-center gap-2 py-6 justify-center text-sm text-neutral-600">
            <Spinner size="sm" />
            Reading slip…
          </div>
        )}

        {state.status === 'error' && (
          <div className="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="font-medium break-words">{state.message}</p>
              {errorHint && <p className="text-xs text-danger-700">{errorHint}</p>}
            </div>
          </div>
        )}

        {output && stats && (
          <>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="neutral" size="sm">{(output.durationMs / 1000).toFixed(1)}s</Badge>
              <Badge variant="neutral" size="sm">{stats.total} rows</Badge>
              <Badge variant={stats.total > 0 && stats.matched === stats.total ? 'success' : 'warning'} size="sm">
                {stats.matched}/{stats.total} farmers matched
              </Badge>
              <Badge variant={stats.total > 0 && stats.clean === stats.total ? 'success' : 'warning'} size="sm">
                {stats.clean}/{stats.total} quantities parsed
              </Badge>
              {stats.avgConfidence !== null && (
                <Badge variant={stats.avgConfidence >= 70 ? 'success' : 'warning'} size="sm">
                  avg confidence {stats.avgConfidence}%
                </Badge>
              )}
            </div>

            {output.rows.length === 0 ? (
              <p className="text-sm text-neutral-500">No text rows were read from this image.</p>
            ) : (
              <div className="overflow-x-auto -mx-4 px-4">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-neutral-500 border-b border-neutral-100">
                      <th className="py-1.5 pr-2 font-medium">#</th>
                      <th className="py-1.5 pr-2 font-medium">Name read → farmer</th>
                      <th className="py-1.5 pr-2 font-medium text-right">Whole</th>
                      <th className="py-1.5 pr-2 font-medium text-right">Tally</th>
                      <th className="py-1.5 font-medium text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {output.rows.map((row, i) => {
                      const match = matches[i];
                      const matched = !!match && match.score >= MATCH_THRESHOLD;
                      return (
                        <tr key={i} className="border-b border-neutral-50 align-top">
                          <td className="py-1.5 pr-2 text-neutral-400">{i + 1}</td>
                          <td className="py-1.5 pr-2 min-w-[9rem]">
                            <div className="font-medium text-neutral-900 break-words">{row.name || <em className="text-neutral-400">blank</em>}</div>
                            <div className={cn('text-[11px]', matched ? 'text-success-700' : 'text-warning-700')}>
                              {match
                                ? `→ ${match.farmer.name_hi} (${Math.round(match.score * 100)}%${matched ? '' : ', too low'})`
                                : '→ no match'}
                            </div>
                            {row.confidence !== null && (
                              <div className="text-[11px] text-neutral-400">line confidence {Math.round(row.confidence)}%</div>
                            )}
                            {row.parsed.flags.length > 0 && (
                              <div className="text-[11px] text-danger-600">{row.parsed.flags.join(', ')}</div>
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
              <summary className="cursor-pointer text-neutral-500 hover:text-neutral-700">Raw engine output</summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-neutral-50 p-3 font-mono text-[11px] text-neutral-700">
                {output.rawOutput || '(empty)'}
              </pre>
            </details>
          </>
        )}
      </div>
    </div>
  );
}
