import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Lock, Unlock } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { FarmerName } from '@/components/FarmerName';

interface DayRow {
  date: string;
  villageId: string;
  villageName: string;
  farmerId: string;
  farmerName: string;
  farmerNameHi?: string | null;
  totalQuantity: number;
  locked: boolean;
}

interface FarmerTotalRow {
  villageId: string;
  villageName: string;
  farmerId: string;
  farmerName: string;
  farmerNameHi?: string | null;
  days: number;
  totalQuantity: number;
}

interface BillingReviewResponse {
  startDate: string;
  endDate: string;
  today: string;
  firstOpenDate: string;
  days: DayRow[];
  farmers: FarmerTotalRow[];
  totals: { totalQuantity: number; farmerCount: number; dayCount: number; openDayCount: number };
}

interface Village {
  id: string;
  name: string;
}

type RangeMode = 'month' | 'range';
type ViewMode = 'farmer' | 'daily';

const pad = (n: number) => String(n).padStart(2, '0');

function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** First and last day of a YYYY-MM month. */
export function monthBounds(month: string): { startDate: string; endDate: string } {
  const [year, m] = month.split('-').map(Number);
  const lastDay = new Date(year, m, 0).getDate();
  return { startDate: `${month}-01`, endDate: `${month}-${pad(lastDay)}` };
}

function litres(value: number): string {
  return value.toFixed(3);
}

/**
 * Billing staff's view of milk collected from farmers. Each farmer's morning
 * and evening milk is shown as one combined figure per day, and the same
 * combined totals are what the CSV exports contain. Days still inside the
 * agents' 3-day edit window are flagged as open.
 */
export default function BillingCollectionReviewPage() {
  const now = new Date();
  const [rangeMode, setRangeMode] = useState<RangeMode>('month');
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`);
  const [rangeStart, setRangeStart] = useState(localDate(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [rangeEnd, setRangeEnd] = useState(localDate(now));
  const [villageId, setVillageId] = useState('');
  const [view, setView] = useState<ViewMode>('farmer');

  const { startDate, endDate } = rangeMode === 'month' ? monthBounds(month) : { startDate: rangeStart, endDate: rangeEnd };
  const rangeError = !startDate || !endDate
    ? 'Pick both dates.'
    : endDate < startDate
      ? 'The end date is before the start date.'
      : (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 > 366
        ? 'Pick a range of one year or less.'
        : '';

  const params = useMemo(() => {
    const p = new URLSearchParams({ startDate, endDate });
    if (villageId) p.set('villageId', villageId);
    return p;
  }, [startDate, endDate, villageId]);

  const villagesQuery = useQuery({
    queryKey: ['milk-collections', 'villages'],
    queryFn: () => api.get<{ items: Village[] }>('/api/v1/milk-collections/villages'),
    retry: false,
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['milk-collections', 'billing-review', params.toString()],
    queryFn: () => api.get<BillingReviewResponse>(`/api/v1/milk-collections/billing-review?${params}`),
    enabled: !rangeError,
  });

  function exportCsv(format: ViewMode) {
    const p = new URLSearchParams(params);
    p.set('format', format);
    window.open(`/api/v1/milk-collections/billing-review/csv?${p}`, '_blank');
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Milk Collection Billing</h1>
        <p className="text-sm text-gray-500">
          Review milk collected from farmers. Morning and evening are added together. Agents can change today and the 2 days before; older days are locked.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-white p-4">
        <div className="inline-flex overflow-hidden rounded-md border border-gray-300" role="tablist" aria-label="Period">
          {(['month', 'range'] as const).map((mode, i) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={rangeMode === mode}
              onClick={() => setRangeMode(mode)}
              className={cn(
                'px-3 py-1.5 text-sm font-medium',
                i > 0 && 'border-l border-gray-300',
                rangeMode === mode ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50',
              )}
            >
              {mode === 'month' ? 'Month' : 'Date range'}
            </button>
          ))}
        </div>

        {rangeMode === 'month' ? (
          <label className="text-sm text-gray-600">
            <span className="mb-1 block">Month</span>
            <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm" />
          </label>
        ) : (
          <>
            <label className="text-sm text-gray-600">
              <span className="mb-1 block">From</span>
              <input type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm" />
            </label>
            <label className="text-sm text-gray-600">
              <span className="mb-1 block">To</span>
              <input type="date" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm" />
            </label>
          </>
        )}

        <label className="text-sm text-gray-600">
          <span className="mb-1 block">Village</span>
          <select value={villageId} onChange={(e) => setVillageId(e.target.value)} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm">
            <option value="">All villages</option>
            {(villagesQuery.data?.items ?? []).map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
        </label>

        <div className="ml-auto flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!!rangeError}
            onClick={() => exportCsv('farmer')}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" /> Export per farmer
          </button>
          <button
            type="button"
            disabled={!!rangeError}
            onClick={() => exportCsv('daily')}
            className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <Download className="h-4 w-4" /> Export day by day
          </button>
        </div>
      </div>

      {rangeError && <p className="text-sm text-red-600">{rangeError}</p>}
      {isLoading && !rangeError && <p className="text-sm text-gray-500">Loading…</p>}
      {error && <p className="text-sm text-red-600">{(error as Error).message || 'Could not load collections.'}</p>}

      {data && !rangeError && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <SummaryCard label="Total milk" value={`${litres(data.totals.totalQuantity)} L`} />
            <SummaryCard label="Farmers" value={String(data.totals.farmerCount)} />
            <SummaryCard label="Days with milk" value={String(data.totals.dayCount)} />
          </div>

          {data.totals.openDayCount > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <Unlock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {data.totals.openDayCount} {data.totals.openDayCount === 1 ? 'day is' : 'days are'} still open (from {data.firstOpenDate}). Agents can still change them, so these totals may change until they lock.
              </span>
            </div>
          )}

          <div className="inline-flex overflow-hidden rounded-md border border-gray-300" role="tablist" aria-label="View">
            {(['farmer', 'daily'] as const).map((mode, i) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={view === mode}
                onClick={() => setView(mode)}
                className={cn(
                  'px-3 py-1.5 text-sm font-medium',
                  i > 0 && 'border-l border-gray-300',
                  view === mode ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50',
                )}
              >
                {mode === 'farmer' ? 'By farmer' : 'Day by day'}
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
            <div className="overflow-x-auto">
              {view === 'farmer' ? (
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <Th>Village</Th>
                      <Th>Farmer</Th>
                      <Th right>Days</Th>
                      <Th right>Total (L)</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {data.farmers.map((row) => (
                      <tr key={`${row.villageId}:${row.farmerId}`}>
                        <Td>{row.villageName}</Td>
                        <Td><FarmerName name={row.farmerName} nameHi={row.farmerNameHi} /></Td>
                        <Td right>{row.days}</Td>
                        <Td right mono strong>{litres(row.totalQuantity)}</Td>
                      </tr>
                    ))}
                    {data.farmers.length === 0 && <EmptyRow colSpan={4} />}
                  </tbody>
                </table>
              ) : (
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <Th>Date</Th>
                      <Th>Village</Th>
                      <Th>Farmer</Th>
                      <Th right>Total (L)</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {data.days.map((row) => (
                      <tr key={`${row.date}:${row.villageId}:${row.farmerId}`}>
                        <Td>{row.date}</Td>
                        <Td>{row.villageName}</Td>
                        <Td><FarmerName name={row.farmerName} nameHi={row.farmerNameHi} /></Td>
                        <Td right mono strong>{litres(row.totalQuantity)}</Td>
                        <Td>
                          {row.locked ? (
                            <span className="inline-flex items-center gap-1 text-gray-500"><Lock className="h-3.5 w-3.5" /> Locked</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-700"><Unlock className="h-3.5 w-3.5" /> Open</span>
                          )}
                        </Td>
                      </tr>
                    ))}
                    {data.days.length === 0 && <EmptyRow colSpan={5} />}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <p className="text-sm text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-gray-900">{value}</p>
    </div>
  );
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return <th className={cn('px-4 py-3 text-xs font-medium uppercase text-gray-500', right ? 'text-right' : 'text-left')}>{children}</th>;
}

function Td({ children, right, mono, strong }: { children: React.ReactNode; right?: boolean; mono?: boolean; strong?: boolean }) {
  return (
    <td className={cn('px-4 py-2.5 text-sm text-gray-900', right && 'text-right', mono && 'font-mono', strong && 'font-semibold')}>{children}</td>
  );
}

function EmptyRow({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-8 text-center text-sm text-gray-500">No milk recorded in this period.</td>
    </tr>
  );
}
