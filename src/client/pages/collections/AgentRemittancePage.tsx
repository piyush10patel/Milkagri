import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useModalFocusTrap } from '@/hooks/useModalFocusTrap';

/**
 * Agent Cash: agents take money from customers, then hand it to the office.
 * When admin marks it received here, the agent's balance drops by that amount
 * (to ₹0 for a full handover).
 */

interface AgentBalance {
  agent: { id: string; name: string; email: string; isActive?: boolean };
  unremittedBalance: string | number;
  totalCollected?: string | number;
  totalRemitted?: string | number;
  collectionCount?: number;
  lastCollectionAt?: string | null;
  lastRemittanceAt?: string | null;
  pending: boolean;
}

interface CashInHand {
  balance: string | number;
  collections: Array<{
    id: string;
    amount: string | number;
    paymentMethod: string;
    paymentDate: string;
    createdAt: string;
    customer: { id: string; name: string };
  }>;
}

interface Remittance {
  id: string;
  agentId: string;
  amount: string | number;
  paymentMethod: string;
  remittanceDate: string;
  notes: string | null;
  createdAt: string;
  agent: { id: string; name: string };
  receiver: { id: string; name: string };
}

interface RemittanceListResponse {
  data: Remittance[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'card', label: 'Card' },
  { value: 'other', label: 'Other' },
] as const;

/** Today's date in India time, YYYY-MM-DD. */
function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function currency(value: string | number): string {
  return `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatMethod(method: string): string {
  return PAYMENT_METHODS.find((m) => m.value === method)?.label ?? method;
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export default function AgentRemittancePage() {
  const queryClient = useQueryClient();
  const [receiving, setReceiving] = useState<AgentBalance | null>(null);
  const [notice, setNotice] = useState('');
  const [showAll, setShowAll] = useState(false);

  const [agentFilter, setAgentFilter] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const { data: balancesData, isLoading: balancesLoading, error: balancesError } = useQuery({
    queryKey: ['agent-balances'],
    queryFn: () => api.get<{ data: AgentBalance[] }>('/api/v1/agent-remittances/balances'),
    refetchInterval: 60_000,
  });
  const balances = balancesData?.data ?? [];
  const holding = balances.filter((b) => Number(b.unremittedBalance) > 0);
  const totalHeld = holding.reduce((sum, b) => sum + Number(b.unremittedBalance), 0);
  const shown = showAll ? balances : holding;

  const listParams = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), limit: '20' });
    if (agentFilter) p.set('agentId', agentFilter);
    return p.toString();
  }, [page, agentFilter]);

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ['agent-remittances', page, agentFilter],
    queryFn: () => api.get<RemittanceListResponse>(`/api/v1/agent-remittances?${listParams}`),
  });
  const history = historyData?.data ?? [];
  const pagination = historyData?.pagination;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Agent Cash</h1>
        <p className="mt-1 text-sm text-gray-500">
          Money agents have taken from customers and not yet handed in. When an agent gives you the money, press{' '}
          <strong>Receive</strong> — their balance is cleared.
        </p>
      </div>

      {notice && (
        <div className="fixed inset-x-0 bottom-4 z-50 flex justify-center px-4" aria-live="polite">
          <div className="max-w-xl rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 shadow-lg">
            {notice}
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
          <p className="text-xs uppercase tracking-wide text-amber-800">Cash with agents</p>
          <p className="mt-1 text-2xl font-semibold text-amber-900">{currency(totalHeld)}</p>
        </div>
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <p className="text-xs uppercase tracking-wide text-gray-500">Agents to collect from</p>
          <p className="mt-1 text-2xl font-semibold text-gray-900">{holding.length}</p>
        </div>
      </div>

      <section className="rounded-lg border border-gray-200 bg-white">
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-gray-900">Agents</h2>
          <label className="flex items-center gap-2 text-xs text-gray-600">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            Also show agents with ₹0
          </label>
        </div>
        {balancesError && <p className="px-4 py-3 text-sm text-red-600">Could not load agent balances.</p>}
        {balancesLoading && <p className="px-4 py-3 text-sm text-gray-500">Loading…</p>}
        <ul className="divide-y divide-gray-100">
          {shown.map((b) => {
            const amount = Number(b.unremittedBalance);
            return (
              <li key={b.agent.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900">
                    {b.agent.name}
                    {b.agent.isActive === false && <span className="ml-2 text-xs text-gray-400">(inactive)</span>}
                  </p>
                  <p className="text-xs text-gray-500">
                    Last pickup {formatWhen(b.lastCollectionAt)} · Last handed in {formatWhen(b.lastRemittanceAt)}
                  </p>
                </div>
                <p className={`text-lg font-semibold ${amount > 0 ? 'text-amber-800' : 'text-gray-400'}`}>
                  {currency(amount)}
                </p>
                {amount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setReceiving(b)}
                    className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 min-h-[40px]"
                  >
                    Receive
                  </button>
                ) : (
                  <span className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-800">Clear</span>
                )}
              </li>
            );
          })}
          {!balancesLoading && shown.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-gray-500">
              {balances.length === 0
                ? 'No agent has collected money yet. Give an employee the Pickup role and assign customers on Agents Management.'
                : 'Every agent has handed in their cash.'}
            </li>
          )}
        </ul>
      </section>

      <section className="rounded-lg border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-gray-900">Money received from agents</h2>
          <select
            value={agentFilter}
            onChange={(e) => {
              setAgentFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm"
            aria-label="Filter by agent"
          >
            <option value="">All agents</option>
            {balances.map((b) => (
              <option key={b.agent.id} value={b.agent.id}>{b.agent.name}</option>
            ))}
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">Date</th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">Agent</th>
                <th className="px-4 py-2 text-right text-xs font-medium uppercase text-gray-500">Amount</th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">How</th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">Received by</th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {history.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2 text-sm text-gray-600">
                    {new Date(r.remittanceDate).toLocaleDateString('en-IN', { timeZone: 'UTC' })}
                  </td>
                  <td className="px-4 py-2 text-sm text-gray-900">{r.agent.name}</td>
                  <td className="px-4 py-2 text-right text-sm font-medium">{currency(r.amount)}</td>
                  <td className="px-4 py-2 text-sm text-gray-700">{formatMethod(r.paymentMethod)}</td>
                  <td className="px-4 py-2 text-sm text-gray-700">{r.receiver.name}</td>
                  <td className="px-4 py-2 text-sm text-gray-500 max-w-xs truncate">{r.notes || '—'}</td>
                </tr>
              ))}
              {!historyLoading && history.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-sm text-gray-500">Nothing received yet</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {pagination && pagination.totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3">
            <p className="text-sm text-gray-500">Page {pagination.page} of {pagination.totalPages}</p>
            <div className="flex gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
                className="rounded-md border border-gray-300 px-3 py-1 text-sm disabled:opacity-50"
              >
                Previous
              </button>
              <button
                disabled={page >= pagination.totalPages}
                onClick={() => setPage(page + 1)}
                className="rounded-md border border-gray-300 px-3 py-1 text-sm disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {receiving && (
        <ReceiveCashModal
          balance={receiving}
          onClose={() => setReceiving(null)}
          onDone={(message) => {
            setReceiving(null);
            setNotice(message);
            queryClient.invalidateQueries({ queryKey: ['agent-balances'] });
            queryClient.invalidateQueries({ queryKey: ['agent-remittances'] });
          }}
        />
      )}
    </div>
  );
}

function ReceiveCashModal({
  balance,
  onClose,
  onDone,
}: {
  balance: AgentBalance;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const held = Number(balance.unremittedBalance);
  const [amount, setAmount] = useState(held.toFixed(2));
  const [method, setMethod] = useState('cash');
  const [date, setDate] = useState(todayIst);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const trapRef = useModalFocusTrap(true, onClose);

  const { data: cashData } = useQuery({
    queryKey: ['agent-cash-in-hand', balance.agent.id],
    queryFn: () => api.get<{ data: CashInHand }>(`/api/v1/agent-remittances/balances/${balance.agent.id}/collections`),
  });
  const collections = cashData?.data.collections ?? [];

  const value = Number(amount);
  const valid = Number.isFinite(value) && value > 0 && value <= held + 0.0001;
  const full = valid && Math.abs(value - held) < 0.005;

  const receive = useMutation({
    mutationFn: () =>
      api.post('/api/v1/agent-remittances', {
        agentId: balance.agent.id,
        amount: Math.round(value * 100) / 100,
        paymentMethod: method,
        remittanceDate: date,
        notes: notes.trim() || undefined,
      }),
    onSuccess: () => {
      const left = held - value;
      onDone(
        full || left < 0.005
          ? `${currency(value)} received from ${balance.agent.name}. Their balance is clear.`
          : `${currency(value)} received from ${balance.agent.name}. ${currency(left)} still with them.`,
      );
    },
    onError: (err: any) => setError(err?.message || 'Could not record this. Please try again.'),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4">
      <div
        ref={trapRef as any}
        role="dialog"
        aria-modal="true"
        aria-labelledby="receive-title"
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-xl bg-white p-5 shadow-xl sm:rounded-xl"
      >
        <h2 id="receive-title" className="text-lg font-semibold text-gray-900">
          Receive cash from {balance.agent.name}
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          {balance.agent.name} is holding <strong>{currency(held)}</strong>.
        </p>

        {collections.length > 0 && (
          <div className="mt-3 rounded-md border border-gray-200">
            <p className="border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium uppercase text-gray-500">
              Taken from customers
            </p>
            <ul className="max-h-48 divide-y divide-gray-100 overflow-y-auto">
              {collections.map((c) => (
                <li key={c.id} className="flex items-center justify-between px-3 py-1.5 text-sm">
                  <span className="text-gray-800">
                    {c.customer.name}
                    <span className="ml-2 text-xs text-gray-500">
                      {new Date(c.paymentDate).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' })}
                      {' · '}
                      {formatMethod(c.paymentMethod)}
                    </span>
                  </span>
                  <span className="font-medium text-gray-900">{currency(c.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError('');
            if (!valid) {
              setError(`Enter an amount between ₹0.01 and ${currency(held)}.`);
              return;
            }
            receive.mutate();
          }}
        >
          <div>
            <label htmlFor="receive-amount" className="block text-xs text-gray-500 mb-1">Amount received (₹)</label>
            <input
              id="receive-amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              max={held.toFixed(2)}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-lg font-semibold"
            />
            <p className="mt-1 text-xs text-gray-500">
              {full
                ? 'Full amount — the balance will be cleared.'
                : valid
                  ? `Part payment — ${currency(held - value)} will stay with the agent.`
                  : ' '}
              {!full && (
                <button type="button" onClick={() => setAmount(held.toFixed(2))} className="ml-1 text-blue-600 hover:underline">
                  Use full amount
                </button>
              )}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="receive-method" className="block text-xs text-gray-500 mb-1">Received as</label>
              <select
                id="receive-method"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="receive-date" className="block text-xs text-gray-500 mb-1">Date</label>
              <input
                id="receive-date"
                type="date"
                value={date}
                max={todayIst()}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label htmlFor="receive-notes" className="block text-xs text-gray-500 mb-1">Notes (optional)</label>
            <input
              id="receive-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="rounded-md border border-gray-300 px-4 py-2 text-sm">
              Cancel
            </button>
            <button
              type="submit"
              disabled={receive.isPending || !valid || !date}
              className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {receive.isPending ? 'Saving…' : valid ? `Mark ${currency(value)} received` : 'Mark received'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
