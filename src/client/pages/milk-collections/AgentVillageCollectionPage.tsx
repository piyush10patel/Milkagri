import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Lock, Save, ScanLine, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import { IngestAiModal } from './IngestAiModal';
import { cn } from '@/lib/cn';
import { FarmerName } from '@/components/FarmerName';
import { usePersistedState } from '@/lib/persistedState';
import { draftKey, parseQuantity, pendingChanges, pruneDrafts, type Drafts } from '@/lib/collectionDrafts';

type DeliverySession = 'morning' | 'evening';

interface Village {
  id: string;
  name: string;
  isActive: boolean;
}

interface FarmerRow {
  farmerId: string;
  farmerName: string;
  farmerNameHi?: string | null;
  villageId: string;
  isActive: boolean;
  morningQuantity: number;
  eveningQuantity: number;
}

interface Submission {
  villageId: string;
  deliverySession: DeliverySession;
  submittedAt: string;
  submittedBy: string | null;
}

interface MilkCollectionSummary {
  date: string;
  villages: Village[];
  farmerRows: FarmerRow[];
  submissions?: Submission[];
  editWindow?: { today: string; firstOpenDate: string; days: number; locked: boolean };
}

/** Today's date on this device's own clock (not UTC, which is a day behind before 5:30 am IST). */
function todayStr(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// How long this page's choices (date, village, shift, an open scan) are
// kept for when the phone closes the app in the background.
const RESTORE_WITHIN_MS = 3 * 60 * 60 * 1000;
// Unsaved numbers are kept longer: losing typed milk is worse than a stale choice.
const DRAFTS_KEPT_MS = 24 * 60 * 60 * 1000;
const isDateString = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isSession = (v: unknown) => v === 'morning' || v === 'evening';
const isDrafts = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);

function defaultSession(): DeliverySession {
  return new Date().getHours() < 14 ? 'morning' : 'evening';
}

function formatQuantity(value: number): string {
  return value > 0 ? String(value) : '';
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/**
 * The collection agent's milk entry for their own village(s): pick a day
 * inside the edit window (today and the 2 days before), type each farmer's
 * litres for the shift, then Save. Submit marks the village's shift as done;
 * numbers can still be corrected and saved again until the day locks and
 * goes to billing.
 */
export default function AgentVillageCollectionPage() {
  const { toast } = useToast();
  const [date, setDate] = usePersistedState('agent-collection:date', todayStr, RESTORE_WITHIN_MS, (v) => isDateString(v) && (v as string) <= todayStr());

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['milk-collections', date],
    queryFn: () => api.get<MilkCollectionSummary>(`/api/v1/milk-collections?date=${date}`),
  });

  const villages = useMemo(() => (data?.villages ?? []).filter((v) => v.isActive), [data]);
  const [selectedVillageId, setSelectedVillageId] = usePersistedState('agent-collection:village', '', RESTORE_WITHIN_MS, (v) => typeof v === 'string');
  const [session, setSession] = usePersistedState<DeliverySession>('agent-collection:session', defaultSession, RESTORE_WITHIN_MS, isSession);
  // Kept so a slip being reviewed reopens if the phone closed the app (e.g. while the camera was open).
  const [ingestOpen, setIngestOpen] = usePersistedState('agent-collection:ingest-open', false, RESTORE_WITHIN_MS, (v) => typeof v === 'boolean');
  const [drafts, setDrafts] = usePersistedState<Drafts>('agent-collection:drafts', {}, DRAFTS_KEPT_MS, isDrafts);
  const [busy, setBusy] = useState<'saving' | 'submitting' | null>(null);

  useEffect(() => {
    if (villages.length > 0 && !villages.some((v) => v.id === selectedVillageId)) {
      setSelectedVillageId(villages[0].id);
    }
  }, [villages, selectedVillageId]);

  const dataForDate = data?.date === date ? data : undefined;
  const editWindow = dataForDate?.editWindow;
  const locked = editWindow?.locked ?? false;
  const windowDays = editWindow?.days ?? 3;

  const farmerRows = useMemo(
    () =>
      (dataForDate?.farmerRows ?? [])
        .filter((row) => row.villageId === selectedVillageId && row.isActive)
        .sort((a, b) => a.farmerName.localeCompare(b.farmerName)),
    [dataForDate, selectedVillageId],
  );

  // Once saved numbers come back from the server, drafts that match them are done.
  useEffect(() => {
    if (!dataForDate) return;
    setDrafts((prev) => pruneDrafts(prev, date, dataForDate.farmerRows));
  }, [dataForDate, date, setDrafts]);

  const { changes, invalid } = useMemo(() => pendingChanges(drafts, date, farmerRows), [drafts, date, farmerRows]);
  const invalidKeys = useMemo(() => new Set(invalid), [invalid]);

  const submission = dataForDate?.submissions?.find((s) => s.villageId === selectedVillageId && s.deliverySession === session) ?? null;

  function cellText(row: FarmerRow, shift: DeliverySession): string {
    const key = draftKey(date, row.farmerId, shift);
    if (key in drafts) return drafts[key];
    return formatQuantity(shift === 'morning' ? row.morningQuantity : row.eveningQuantity);
  }

  function cellValue(row: FarmerRow, shift: DeliverySession): number {
    return parseQuantity(cellText(row, shift)) ?? 0;
  }

  function updateDraft(farmerId: string, shift: DeliverySession, value: string) {
    setDrafts((prev) => ({ ...prev, [draftKey(date, farmerId, shift)]: value }));
  }

  /** Saves every changed number for this village and day. Returns true if all saved. */
  async function saveChanges(): Promise<boolean> {
    if (invalid.length > 0) {
      toast('error', 'Fix the highlighted numbers', 'Use litres like 5 or 5.25.');
      return false;
    }
    if (changes.length === 0) return true;

    let failed = 0;
    let firstError = '';
    for (const change of changes) {
      try {
        await api.post('/api/v1/milk-collections', {
          villageId: selectedVillageId,
          farmerId: change.farmerId,
          collectionDate: date,
          deliverySession: change.shift,
          quantity: change.quantity,
        });
      } catch (err: any) {
        failed += 1;
        firstError ||= err.message || 'Could not save.';
      }
    }
    await refetch();

    if (failed > 0) {
      toast('error', `${failed} of ${changes.length} not saved`, `${firstError} Your numbers are kept — try Save again.`);
      return false;
    }
    return true;
  }

  async function handleSave() {
    setBusy('saving');
    try {
      const count = changes.length;
      if (await saveChanges()) toast('success', 'Saved', `${count} ${count === 1 ? 'entry' : 'entries'} saved.`);
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmit() {
    setBusy('submitting');
    try {
      if (!(await saveChanges())) return;
      const result = await api.post<{ editableUntil: string }>('/api/v1/milk-collections/submissions', {
        villageId: selectedVillageId,
        collectionDate: date,
        deliverySession: session,
      });
      await refetch();
      toast('success', `${session === 'morning' ? 'Morning' : 'Evening'} collection submitted`, `You can still correct it until ${result.editableUntil}.`);
    } catch (err: any) {
      toast('error', 'Could not submit', err.message || 'Try again.');
    } finally {
      setBusy(null);
    }
  }

  // Enter moves to the next farmer's box, so a whole slip can be typed without tapping each row.
  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-entry-input]'));
    const next = inputs[inputs.indexOf(e.currentTarget) + 1];
    if (next) next.focus();
    else e.currentTarget.blur();
  }

  if (isLoading) {
    return <p className="text-sm text-gray-500">Loading your assigned villages…</p>;
  }

  if (error) {
    return <p className="text-sm text-red-600">Failed to load your assigned villages.</p>;
  }

  if (villages.length === 0) {
    return (
      <div className="rounded-lg border border-gray-200 bg-white p-8 text-center">
        <p className="text-sm font-medium text-gray-900">No village assigned yet</p>
        <p className="mt-1 text-sm text-gray-500">Ask an admin to assign you a milk collection route.</p>
      </div>
    );
  }

  const selectedVillage = villages.find((v) => v.id === selectedVillageId) ?? villages[0];
  const shiftLabel = session === 'morning' ? 'morning' : 'evening';

  function renderCell(row: FarmerRow, shift: DeliverySession) {
    const text = cellText(row, shift);
    if (session !== shift || locked) {
      return <span className="font-mono text-sm text-gray-700">{text || '—'}</span>;
    }
    const key = draftKey(date, row.farmerId, shift);
    const isInvalid = invalidKeys.has(key);
    const isChanged = changes.some((c) => c.farmerId === row.farmerId && c.shift === shift);
    return (
      <input
        type="text"
        inputMode="decimal"
        enterKeyHint="next"
        data-entry-input
        value={text}
        onChange={(e) => updateDraft(row.farmerId, shift, e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="0"
        aria-invalid={isInvalid}
        aria-label={`${row.farmerName} ${shift} litres`}
        className={cn(
          'w-24 rounded-md border px-2 py-1 text-right font-mono text-sm focus:outline-none focus:ring-2',
          isInvalid
            ? 'border-red-400 bg-red-50 focus:ring-red-200'
            : isChanged
              ? 'border-amber-400 bg-amber-50 focus:ring-amber-200'
              : 'border-gray-300 focus:border-blue-400 focus:ring-blue-200',
        )}
      />
    );
  }

  return (
    <div className="space-y-4 pb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">{selectedVillage.name}</h1>
          <label className="mt-1 flex items-center gap-2 text-sm text-gray-500">
            Date
            <input
              type="date"
              value={date}
              min={editWindow?.firstOpenDate}
              max={editWindow?.today ?? todayStr()}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="rounded-md border border-gray-300 px-2 py-1 text-sm text-gray-900 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
            {date !== (editWindow?.today ?? todayStr()) && (
              <button type="button" onClick={() => setDate(editWindow?.today ?? todayStr())} className="text-blue-600 hover:underline">
                Today
              </button>
            )}
          </label>
          <p className="mt-1 text-xs text-gray-400">
            You can enter or change today and the {windowDays - 1} days before. Older days are locked and go to billing.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIngestOpen(true)}
          disabled={locked}
          className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ScanLine className="h-4 w-4" />
          Ingest AI
        </button>
      </div>

      {villages.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {villages.map((village) => (
            <button
              key={village.id}
              type="button"
              onClick={() => setSelectedVillageId(village.id)}
              className={cn(
                'rounded-full border px-4 py-1.5 text-sm font-medium',
                village.id === selectedVillageId
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50',
              )}
            >
              {village.name}
            </button>
          ))}
        </div>
      )}

      {locked && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Entries for {date} are locked. They are more than {windowDays} days old and have gone to billing. Ask an admin to correct them.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden" role="tablist" aria-label="Shift">
          {(['morning', 'evening'] as const).map((s, i) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={session === s}
              onClick={() => setSession(s)}
              className={cn(
                'px-5 py-2 text-sm font-medium capitalize',
                i > 0 && 'border-l border-gray-300',
                session === s ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50',
              )}
            >
              {s}
            </button>
          ))}
        </div>
        {submission && (
          <span className="inline-flex items-center gap-1 text-sm text-green-700">
            <CheckCircle2 className="h-4 w-4" />
            Submitted {formatTime(submission.submittedAt)}
            {submission.submittedBy ? ` by ${submission.submittedBy}` : ''}
          </span>
        )}
      </div>

      <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium uppercase text-gray-500">Name</th>
                <th className="px-4 py-3 text-right text-xs font-medium uppercase text-gray-500">Morning</th>
                <th className="px-4 py-3 text-right text-xs font-medium uppercase text-gray-500">Evening</th>
                <th className="px-4 py-3 text-right text-xs font-medium uppercase text-gray-500">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {farmerRows.map((row) => {
                const total = cellValue(row, 'morning') + cellValue(row, 'evening');
                return (
                  <tr key={row.farmerId} className="hover:bg-gray-50">
                    <td className="px-4 py-2.5 text-sm text-gray-900"><FarmerName name={row.farmerName} nameHi={row.farmerNameHi} /></td>
                    <td className="px-4 py-2.5 text-right">{renderCell(row, 'morning')}</td>
                    <td className="px-4 py-2.5 text-right">{renderCell(row, 'evening')}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-sm font-semibold text-gray-900">
                      {total > 0 ? total.toFixed(3) : '—'}
                    </td>
                  </tr>
                );
              })}
              {farmerRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-sm text-gray-500">
                    No farmers in this village yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {!locked && farmerRows.length > 0 && (
        <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur lg:-mx-6 lg:px-6">
          <p className="mr-auto text-sm text-gray-600">
            {invalid.length > 0
              ? `${invalid.length} number${invalid.length === 1 ? '' : 's'} to fix`
              : changes.length > 0
                ? `${changes.length} unsaved change${changes.length === 1 ? '' : 's'}`
                : submission
                  ? 'All saved and submitted. You can still change numbers and save again.'
                  : 'All saved.'}
          </p>
          <button
            type="button"
            onClick={handleSave}
            disabled={busy !== null || changes.length === 0 || invalid.length > 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {busy === 'saving' ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={busy !== null || invalid.length > 0 || (!!submission && changes.length === 0)}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            {busy === 'submitting'
              ? 'Submitting…'
              : submission
                ? `Save & resubmit ${shiftLabel}`
                : `Submit ${shiftLabel}`}
          </button>
        </div>
      )}

      {ingestOpen && (
        <IngestAiModal
          villageId={selectedVillage.id}
          villageName={selectedVillage.name}
          farmers={farmerRows.map((row) => ({ id: row.farmerId, name: row.farmerName, nameHi: row.farmerNameHi, isActive: row.isActive }))}
          date={date}
          onClose={() => setIngestOpen(false)}
          onRecorded={() => refetch()}
        />
      )}
    </div>
  );
}
