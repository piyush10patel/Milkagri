import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Lock, ScanLine } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import { IngestAiModal } from './IngestAiModal';
import { cn } from '@/lib/cn';
import { FarmerName } from '@/components/FarmerName';
import { usePersistedState } from '@/lib/persistedState';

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

interface MilkCollectionSummary {
  date: string;
  villages: Village[];
  farmerRows: FarmerRow[];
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
const isDateString = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isSession = (v: unknown) => v === 'morning' || v === 'evening';

function defaultSession(): DeliverySession {
  return new Date().getHours() < 14 ? 'morning' : 'evening';
}

/**
 * The collection agent's direct landing view for milk collection — a date
 * picker limited to the editable window (today and the 6 days before; older
 * days are locked for billing), no admin filters, just their own assigned village(s) with a
 * Name | Morning | Evening | Total entry table. Saving one farmer's
 * quantity only updates that row locally; it never triggers a full
 * query invalidation, so the list doesn't visibly "refresh" after every
 * entry the way the admin-facing detail page used to.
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
  const [savingId, setSavingId] = useState<string | null>(null);
  // Kept so a slip being reviewed reopens if the phone closed the app (e.g. while the camera was open).
  const [ingestOpen, setIngestOpen] = usePersistedState('agent-collection:ingest-open', false, RESTORE_WITHIN_MS, (v) => typeof v === 'boolean');

  // Local, editable mirror of each farmer's quantities. Seeded from the
  // server response once, then only ever patched for the single row being
  // saved — the table never re-derives itself from a fresh fetch after a
  // save, which is what made every entry feel like a full page refresh.
  const [localRows, setLocalRows] = useState<Record<string, { morning: string; evening: string }>>({});

  useEffect(() => {
    if (villages.length > 0 && !villages.some((v) => v.id === selectedVillageId)) {
      setSelectedVillageId(villages[0].id);
    }
  }, [villages, selectedVillageId]);

  useEffect(() => {
    if (!data) return;
    const next: Record<string, { morning: string; evening: string }> = {};
    for (const row of data.farmerRows) {
      next[row.farmerId] = {
        morning: row.morningQuantity > 0 ? String(row.morningQuantity) : '',
        evening: row.eveningQuantity > 0 ? String(row.eveningQuantity) : '',
      };
    }
    setLocalRows(next);
  }, [data]);

  const editWindow = data?.date === date ? data.editWindow : undefined;
  const locked = editWindow?.locked ?? false;

  const farmerRows = useMemo(
    () =>
      (data?.farmerRows ?? [])
        .filter((row) => row.villageId === selectedVillageId && row.isActive)
        .sort((a, b) => a.farmerName.localeCompare(b.farmerName)),
    [data, selectedVillageId],
  );

  function updateLocal(farmerId: string, field: DeliverySession, value: string) {
    setLocalRows((prev) => ({ ...prev, [farmerId]: { ...prev[farmerId], [field]: value } }));
  }

  async function saveEntry(farmerId: string, rawValue: string) {
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const quantity = Number(trimmed);
    if (!Number.isFinite(quantity) || quantity <= 0) return;
    if (locked) return;

    setSavingId(farmerId);
    try {
      await api.post('/api/v1/milk-collections', {
        villageId: selectedVillageId,
        farmerId,
        collectionDate: date,
        deliverySession: session,
        quantity,
      });
    } catch (err: any) {
      toast('error', 'Failed to save', err.message || 'Could not save this entry — try again.');
    } finally {
      setSavingId(null);
    }
  }

  function handleBlur(farmerId: string) {
    return (e: React.FocusEvent<HTMLInputElement>) => saveEntry(farmerId, e.target.value);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') e.currentTarget.blur();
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

  return (
    <div className="space-y-4">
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
          <p className="mt-1 text-xs text-gray-400">You can enter or change the last 7 days. Older days are locked and go to billing.</p>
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
          <span>Entries for {date} are locked. They are more than 7 days old and have gone to billing. Ask an admin to correct them.</span>
        </div>
      )}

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
                const local = localRows[row.farmerId] ?? { morning: '', evening: '' };
                const total = (Number(local.morning) || 0) + (Number(local.evening) || 0);
                return (
                  <tr key={row.farmerId} className="hover:bg-gray-50">
                    <td className="px-4 py-2.5 text-sm text-gray-900"><FarmerName name={row.farmerName} nameHi={row.farmerNameHi} /></td>
                    <td className="px-4 py-2.5 text-right">
                      {session === 'morning' && !locked ? (
                        <input
                          type="text"
                          inputMode="decimal"
                          value={local.morning}
                          onChange={(e) => updateLocal(row.farmerId, 'morning', e.target.value)}
                          onBlur={handleBlur(row.farmerId)}
                          onKeyDown={handleKeyDown}
                          placeholder="0.000"
                          className="w-24 rounded-md border border-gray-300 px-2 py-1 text-right font-mono text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-200"
                        />
                      ) : (
                        <span className="font-mono text-sm text-gray-700">{local.morning || '—'}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {session === 'evening' && !locked ? (
                        <input
                          type="text"
                          inputMode="decimal"
                          value={local.evening}
                          onChange={(e) => updateLocal(row.farmerId, 'evening', e.target.value)}
                          onBlur={handleBlur(row.farmerId)}
                          onKeyDown={handleKeyDown}
                          placeholder="0.000"
                          className="w-24 rounded-md border border-gray-300 px-2 py-1 text-right font-mono text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-200"
                        />
                      ) : (
                        <span className="font-mono text-sm text-gray-700">{local.evening || '—'}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-sm font-semibold text-gray-900">
                      {total > 0 ? total.toFixed(3) : '—'}
                      {savingId === row.farmerId && <span className="ml-2 text-xs font-normal text-blue-500">Saving…</span>}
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
