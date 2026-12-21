import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type PermissionMatrix = { [role: string]: { [permission: string]: boolean } };

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ROLES = ['super_admin', 'admin', 'billing_staff', 'delivery_agent', 'read_only'] as const;

// Mirrors FIELD_AGENT_PERMISSIONS on the server.
const FIELD_AGENT_PERMISSIONS = new Set(['deliveries', 'route_map', 'notifications', 'agent_collections_dashboard']);

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  billing_staff: 'Billing Staff',
  delivery_agent: 'Field Agent',
  read_only: 'Read Only',
};

/** Rows grouped by area, each with the pages it opens. Mirrors PERMISSION_NAMES on the server. */
const PERMISSION_GROUPS: Array<{ title: string; rows: Array<{ key: string; label: string; opens: string }> }> = [
  {
    title: 'Customers & sales',
    rows: [
      { key: 'customers', label: 'Customers', opens: 'Customer list, profiles and ledgers' },
      { key: 'products', label: 'Products', opens: 'Products and Inventory' },
      { key: 'pricing', label: 'Pricing', opens: 'Price categories and price changes' },
      { key: 'subscriptions', label: 'Subscriptions', opens: 'Customer subscriptions' },
      { key: 'orders', label: 'Orders', opens: 'Daily orders' },
      { key: 'milk_summary', label: 'Milk Summary', opens: 'Milk needed per day' },
    ],
  },
  {
    title: 'Delivery & milk collection',
    rows: [
      { key: 'deliveries', label: 'Deliveries', opens: 'Delivery manifest and delivery status' },
      { key: 'routes', label: 'Routes', opens: 'Delivery routes, and assigning delivery agents to them' },
      { key: 'route_map', label: 'Route Map', opens: 'Route map view' },
      { key: 'live_gps', label: 'Live GPS', opens: 'Live map of agents on duty' },
      { key: 'milk_collection', label: 'Milk Collection', opens: 'Villages, farmers, collection routes and entries' },
    ],
  },
  {
    title: 'Money',
    rows: [
      { key: 'billing', label: 'Billing', opens: 'Invoices and Collection Billing' },
      { key: 'payments', label: 'Payments', opens: 'Payments, outstanding and reconciliation' },
      { key: 'remittances', label: 'Agent Cash', opens: 'Receive money from agents and clear their balance' },
      { key: 'agent_balances', label: 'Agent Balances', opens: 'Cash each agent is holding (shown on Agent Cash)' },
      { key: 'collections_overview', label: 'Pickup Overview', opens: 'Daily money pickup expected vs received' },
      { key: 'agent_collections_dashboard', label: 'My Pickups', opens: 'Agent page to record money taken from customers' },
    ],
  },
  {
    title: 'Admin',
    rows: [
      { key: 'agent_assignments', label: 'Agents Management', opens: 'Job roles, route agents and pickup customers' },
      { key: 'users', label: 'Users', opens: 'Staff accounts' },
      { key: 'reports', label: 'Reports', opens: 'Reports and exports' },
      { key: 'notifications', label: 'Notifications', opens: 'Notification inbox' },
      { key: 'audit_logs', label: 'Audit Logs', opens: 'Who changed what' },
      { key: 'settings', label: 'Settings', opens: 'Business settings' },
    ],
  },
];

const PERMISSION_LABELS: Record<string, string> = Object.fromEntries(
  PERMISSION_GROUPS.flatMap((group) => group.rows.map((row) => [row.key, row.label])),
);

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function PermissionMatrixPage() {
  const queryClient = useQueryClient();
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' } | null>(null);

  const { data: matrix, isLoading } = useQuery({
    queryKey: ['permissions'],
    queryFn: () => api.get<{ data: PermissionMatrix }>('/api/v1/permissions').then((r) => r.data),
  });

  const toggleMutation = useMutation({
    mutationFn: (vars: { role: string; permission: string; granted: boolean }) =>
      api.put('/api/v1/permissions', vars),
    onMutate: async (vars) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey: ['permissions'] });

      // Snapshot previous value
      const previous = queryClient.getQueryData<PermissionMatrix>(['permissions']);

      // Optimistically update
      if (previous) {
        const updated = { ...previous };
        updated[vars.role] = { ...updated[vars.role], [vars.permission]: vars.granted };
        queryClient.setQueryData(['permissions'], updated);
      }

      return { previous };
    },
    onError: (err: any, _vars, context) => {
      // Revert optimistic update
      if (context?.previous) {
        queryClient.setQueryData(['permissions'], context.previous);
      }
      setToast({ message: err?.message || 'Failed to update permission. Please try again.', type: 'error' });
    },
    onSuccess: (_data, vars) => {
      setToast({
        message: `${PERMISSION_LABELS[vars.permission]} ${vars.granted ? 'given to' : 'taken from'} ${ROLE_LABELS[vars.role]}. They see it the next time a page loads.`,
        type: 'success',
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['permissions'] });
    },
  });

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.type === 'error' ? 6000 : 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  function handleToggle(role: string, permission: string, currentValue: boolean) {
    toggleMutation.mutate({ role, permission, granted: !currentValue });
  }

  if (isLoading) {
    return <p className="text-sm text-gray-500" aria-live="polite">Loading permissions…</p>;
  }

  return (
    <div>
      <h1 className="text-xl font-semibold text-gray-900">Permission Matrix</h1>
      <p className="mt-1 mb-4 text-sm text-gray-500">
        Tick what each kind of account can open. Super Admin always has everything. Field agents only get the pages
        for their jobs (delivery, milk collection, pickup), which you set on Agents Management, not here.
      </p>

      {/* Toast notification */}
      {toast && (
        <div
          role="alert"
          className={`fixed bottom-4 left-1/2 z-50 -translate-x-1/2 max-w-xl rounded-md px-4 py-2 text-sm shadow-lg ${
            toast.type === 'error'
              ? 'bg-red-50 text-red-700 border border-red-200'
              : 'bg-green-50 text-green-700 border border-green-200'
          }`}
        >
          {toast.message}
        </div>
      )}

      <div className="overflow-x-auto bg-white rounded-lg border border-gray-200">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th
                scope="col"
                className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase sticky left-0 bg-gray-50 z-10"
              >
                Permission
              </th>
              {ROLES.map((role) => (
                <th
                  key={role}
                  scope="col"
                  className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase"
                >
                  {ROLE_LABELS[role]}
                </th>
              ))}
            </tr>
          </thead>
          {PERMISSION_GROUPS.map((group) => (
            <tbody key={group.title} className="divide-y divide-gray-200">
              <tr className="bg-gray-50">
                <th
                  scope="colgroup"
                  colSpan={ROLES.length + 1}
                  className="px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-600 sticky left-0"
                >
                  {group.title}
                </th>
              </tr>
              {group.rows.map(({ key: perm, label, opens }) => (
                <tr key={perm} className="hover:bg-gray-50">
                  <td className="px-4 py-2 sticky left-0 bg-white z-10 min-w-[14rem]">
                    <p className="text-sm text-gray-900">{label}</p>
                    <p className="text-xs text-gray-500">{opens}</p>
                  </td>
                  {ROLES.map((role) => {
                    const isSuperAdmin = role === 'super_admin';
                    // Field agents only ever get their job pages (server-enforced).
                    const notForFieldAgents = role === 'delivery_agent' && !FIELD_AGENT_PERMISSIONS.has(perm);
                    const granted = isSuperAdmin ? true : matrix?.[role]?.[perm] ?? false;
                    const pending =
                      toggleMutation.isPending &&
                      toggleMutation.variables?.role === role &&
                      toggleMutation.variables?.permission === perm;

                    return (
                      <td key={role} className="px-4 py-2 text-center">
                        {notForFieldAgents ? (
                          <span className="text-xs text-gray-300" title="Field agents see only the pages for their jobs">
                            —
                          </span>
                        ) : (
                          <input
                            type="checkbox"
                            checked={granted}
                            disabled={isSuperAdmin || pending}
                            onChange={() => {
                              if (!isSuperAdmin) handleToggle(role, perm, granted);
                            }}
                            aria-label={`${label} for ${ROLE_LABELS[role]}`}
                            className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}
