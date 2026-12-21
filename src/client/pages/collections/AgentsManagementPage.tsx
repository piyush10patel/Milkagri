import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { fetchAllPages } from '@/lib/fetchAllPages';
import type { AgentRole } from '@/lib/accessControl';

type SessionType = 'morning' | 'evening';

interface FieldEmployee {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  agentRoles: AgentRole[];
  deliveryRoutes: Array<{ id: string; name: string }>;
  collectionRoutes: Array<{ id: string; name: string }>;
  pickupCustomerCount: number;
}

const ROLE_COLUMNS: Array<{ role: AgentRole; label: string; hint: string }> = [
  { role: 'delivery', label: 'Delivery', hint: 'Delivers milk to customers' },
  { role: 'collection', label: 'Milk collection', hint: 'Collects milk from farmers' },
  { role: 'pickup', label: 'Pickup', hint: 'Collects money from customers' },
];

interface DeliveryRoute {
  id: string;
  name: string;
  routeAgents?: Array<{ userId: string }>;
}

interface CollectionRoute {
  id: string;
  name: string;
  agentIds?: string[];
}

interface VillageData {
  id: string;
  name: string;
  isActive: boolean;
  farmers?: Array<{ id: string; name: string; isActive: boolean }>;
  stops?: Array<{
    id: string;
    name: string;
    isActive: boolean;
    farmers?: Array<{ farmer: { id: string; name: string; isActive: boolean } }>;
  }>;
}

interface CollectionRouteStopsResponse {
  route: { id: string; name: string; isActive: boolean; agentIds?: string[]; agentNames?: string[] };
  deliverySession: SessionType;
  stops: Array<{
    id: string;
    villageStopId?: string | null;
    villageId: string;
    villageName: string;
    stopName?: string;
    sequenceOrder: number;
    farmerIds?: string[];
    defaultFarmerIds?: string[];
    farmerNames?: string[];
    availableFarmers?: Array<{ id: string; name: string }>;
  }>;
}

interface CustomerOption {
  id: string;
  name: string;
}

interface AgentAssignment {
  id: string;
  customerId: string;
  agentId: string;
  customer: { id: string; name: string };
  agent: { id: string; name: string };
}

function asListResponse<T>(payload: any): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (Array.isArray(payload?.data)) return payload.data as T[];
  if (Array.isArray(payload?.items)) return payload.items as T[];
  return [];
}

export default function AgentsManagementPage() {
  const queryClient = useQueryClient();
  const [deliveryRouteId, setDeliveryRouteId] = useState('');
  const [collectionRouteId, setCollectionRouteId] = useState('');
  const [collectionSession, setCollectionSession] = useState<SessionType>('morning');
  const [customerId, setCustomerId] = useState('');
  const [paymentAgentId, setPaymentAgentId] = useState('');
  const [selectedDeliveryAgents, setSelectedDeliveryAgents] = useState<string[]>([]);
  const [selectedCollectionAgents, setSelectedCollectionAgents] = useState<string[]>([]);
  const [selectedVillageIds, setSelectedVillageIds] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');

  // Success notes fade on their own; errors stay until dismissed.
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  const [savingRolesFor, setSavingRolesFor] = useState<string | null>(null);

  const { data: employeesData } = useQuery({
    queryKey: ['agents-management-employees'],
    queryFn: () => api.get<{ data: FieldEmployee[] }>('/api/agent-assignments/employees'),
  });

  const agents = useMemo(
    () => asListResponse<FieldEmployee>(employeesData).filter((employee) => employee.isActive),
    [employeesData],
  );

  // An employee shows up in a section's picker only if they hold that job
  // role — plus anyone already assigned there, so they can be unticked.
  function agentsForRole(role: AgentRole, selected: string[]) {
    return agents.filter((agent) => agent.agentRoles.includes(role) || selected.includes(agent.id));
  }

  const { data: deliveryRoutesData } = useQuery({
    queryKey: ['agents-management-delivery-routes'],
    queryFn: () => fetchAllPages<DeliveryRoute>('/api/v1/delivery/routes?routeType=delivery'),
  });

  const deliveryRoutes = useMemo(
    () => asListResponse<DeliveryRoute>(deliveryRoutesData).sort((a, b) => a.name.localeCompare(b.name)),
    [deliveryRoutesData],
  );

  const { data: collectionRoutesData } = useQuery({
    queryKey: ['agents-management-collection-routes'],
    queryFn: () => api.get('/api/v1/milk-collections/routes'),
  });

  const collectionRoutes = useMemo(
    () => asListResponse<CollectionRoute>(collectionRoutesData).sort((a, b) => a.name.localeCompare(b.name)),
    [collectionRoutesData],
  );

  const { data: villagesData } = useQuery({
    queryKey: ['agents-management-villages'],
    queryFn: () => api.get('/api/v1/milk-collections/villages'),
  });

  const villages = useMemo(() => asListResponse<VillageData>(villagesData), [villagesData]);

  const villageAssignmentOptions = useMemo(
    () =>
      villages
        .filter((village) => village.isActive)
        .map((village) => ({
          id: village.id,
          villageId: village.id,
          villageName: village.name,
          farmerIds: (village.farmers ?? [])
            .filter((farmer) => farmer?.isActive)
            .map((farmer) => farmer.id),
          farmerNames: (village.farmers ?? [])
            .filter((farmer) => farmer?.isActive)
            .map((farmer) => farmer.name),
        }))
        .sort((a, b) => a.villageName.localeCompare(b.villageName)),
    [villages],
  );

  const { data: routeStopsData } = useQuery({
    queryKey: ['agents-management-route-stops', collectionRouteId, collectionSession],
    queryFn: () =>
      api.get<CollectionRouteStopsResponse>(
        `/api/v1/milk-collections/route-stops?routeId=${collectionRouteId}&deliverySession=${collectionSession}`,
      ),
    enabled: !!collectionRouteId,
  });

  const { data: customersData } = useQuery({
    queryKey: ['agents-management-customers'],
    queryFn: () => fetchAllPages<CustomerOption>('/api/v1/customers?status=active'),
  });

  const customers = useMemo(
    () => asListResponse<CustomerOption>(customersData).sort((a, b) => a.name.localeCompare(b.name)),
    [customersData],
  );

  const { data: assignmentsData } = useQuery({
    queryKey: ['agents-management-assignments'],
    queryFn: () => fetchAllPages<AgentAssignment>('/api/v1/agent-assignments'),
  });

  const paymentAssignments = useMemo(
    () => asListResponse<AgentAssignment>(assignmentsData),
    [assignmentsData],
  );

  const assignedAgentByCustomer = useMemo(
    () => new Map(paymentAssignments.map((assignment) => [assignment.customerId, assignment.agent.name])),
    [paymentAssignments],
  );

  const visibleAssignments = useMemo(() => {
    const term = customerSearch.trim().toLowerCase();
    const sorted = [...paymentAssignments].sort((a, b) => a.customer.name.localeCompare(b.customer.name));
    if (!term) return sorted;
    return sorted.filter(
      (assignment) =>
        assignment.customer.name.toLowerCase().includes(term) || assignment.agent.name.toLowerCase().includes(term),
    );
  }, [paymentAssignments, customerSearch]);

  useEffect(() => {
    if (!routeStopsData) return;
    const existingVillageIds = Array.from(new Set(routeStopsData.stops.map((stop) => stop.villageId)));
    setSelectedVillageIds(existingVillageIds);
    setSelectedCollectionAgents(routeStopsData.route.agentIds ?? []);
  }, [routeStopsData]);

  function refreshEmployees() {
    queryClient.invalidateQueries({ queryKey: ['agents-management-employees'] });
  }

  const saveRolesMutation = useMutation({
    mutationFn: (body: { userId: string; roles: AgentRole[] }) =>
      api.put(`/api/agent-assignments/employees/${body.userId}/roles`, { roles: body.roles }),
    onMutate: ({ userId, roles }) => {
      setSavingRolesFor(userId);
      // Show the tick straight away; a refusal puts it back.
      queryClient.setQueryData(['agents-management-employees'], (old: any) => {
        const list = asListResponse<FieldEmployee>(old);
        const next = list.map((employee) => (employee.id === userId ? { ...employee, agentRoles: roles } : employee));
        return old && !Array.isArray(old) ? { ...old, data: next } : next;
      });
    },
    onSuccess: () => {
      setMessage('Job roles updated. The employee sees the change the next time they open the app.');
      setError('');
      refreshEmployees();
    },
    onError: (err: any) => {
      setError(err.message || 'Failed to update job roles');
      setMessage('');
      refreshEmployees();
    },
    onSettled: () => setSavingRolesFor(null),
  });

  function toggleRole(employee: FieldEmployee, role: AgentRole) {
    const roles = employee.agentRoles.includes(role)
      ? employee.agentRoles.filter((r) => r !== role)
      : [...employee.agentRoles, role];
    saveRolesMutation.mutate({ userId: employee.id, roles });
  }

  const assignPaymentMutation = useMutation({
    mutationFn: (body: { customerId: string; agentId: string }) => api.post('/api/agent-assignments', body),
    onSuccess: () => {
      setMessage('Pickup agent assigned');
      setError('');
      setCustomerId('');
      queryClient.invalidateQueries({ queryKey: ['agents-management-assignments'] });
      refreshEmployees();
    },
    onError: (err: any) => {
      setError(err.message || 'Failed to assign pickup agent');
      setMessage('');
    },
  });

  const removePaymentAssignmentMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/api/agent-assignments/${id}`),
    onSuccess: () => {
      setMessage('Pickup assignment removed');
      setError('');
      queryClient.invalidateQueries({ queryKey: ['agents-management-assignments'] });
      refreshEmployees();
    },
    onError: (err: any) => {
      setError(err.message || 'Failed to remove assignment');
      setMessage('');
    },
  });

  const saveDeliveryAgentsMutation = useMutation({
    mutationFn: (body: { routeId: string; agentIds: string[] }) =>
      api.put(`/api/v1/delivery/routes/${body.routeId}/agents`, { agentIds: body.agentIds }),
    onSuccess: () => {
      setMessage('Delivery route agents updated');
      setError('');
      queryClient.invalidateQueries({ queryKey: ['agents-management-delivery-routes'] });
      refreshEmployees();
    },
    onError: (err: any) => {
      setError(err.message || 'Failed to save delivery route agents');
      setMessage('');
    },
  });

  const saveVillageAssignmentsMutation = useMutation({
    mutationFn: (body: { routeId: string; deliverySession: SessionType; agentIds: string[]; stops: Array<{ villageId: string; villageStopId: string | null; sequenceOrder: number; farmerIds: string[] }> }) =>
      api.put('/api/v1/milk-collections/route-stops', body),
    onSuccess: () => {
      setMessage('Milk collection route saved');
      setError('');
      refreshEmployees();
      queryClient.invalidateQueries({ queryKey: ['agents-management-route-stops'] });
      queryClient.invalidateQueries({ queryKey: ['agents-management-collection-routes'] });
      queryClient.invalidateQueries({ queryKey: ['milk-collections'] });
    },
    onError: (err: any) => {
      setError(err.message || 'Failed to save village assignments');
      setMessage('');
    },
  });

  function toggleSelection(value: string, selected: string[], setter: (values: string[]) => void) {
    if (selected.includes(value)) setter(selected.filter((item) => item !== value));
    else setter([...selected, value]);
  }

  function saveVillageAssignments() {
    if (!collectionRouteId) return;
    const villageMap = new Map(villageAssignmentOptions.map((village) => [village.id, village]));
    // Villages already on the route keep their stop and place in the order;
    // newly ticked ones go on the end.
    const existingStops = [...(routeStopsData?.stops ?? [])].sort((a, b) => a.sequenceOrder - b.sequenceOrder);
    const existingByVillage = new Map(existingStops.map((stop) => [stop.villageId, stop]));
    const ordered = [
      ...existingStops.map((stop) => stop.villageId).filter((id, i, all) => selectedVillageIds.includes(id) && all.indexOf(id) === i),
      ...selectedVillageIds.filter((id) => !existingByVillage.has(id)),
    ];
    saveVillageAssignmentsMutation.mutate({
      routeId: collectionRouteId,
      deliverySession: collectionSession,
      agentIds: selectedCollectionAgents,
      stops: ordered.map((villageId, index) => ({
        villageId,
        villageStopId: existingByVillage.get(villageId)?.villageStopId ?? null,
        sequenceOrder: index + 1,
        farmerIds: villageMap.get(villageId)?.farmerIds ?? [],
      })),
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Agents Management</h1>
        <p className="mt-1 text-sm text-gray-500">
          Give each field employee their job roles, then assign their delivery routes, milk collection routes and
          pickup customers below.
        </p>
      </div>

      {(message || error) && (
        <div className="fixed inset-x-0 bottom-4 z-50 flex justify-center px-4" aria-live="polite">
          {error ? (
            <div role="alert" className="flex max-w-xl items-start gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 shadow-lg">
              <span className="flex-1">{error}</span>
              <button type="button" onClick={() => setError('')} className="font-medium text-red-800 hover:underline">
                Dismiss
              </button>
            </div>
          ) : (
            <div className="max-w-xl rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 shadow-lg">
              {message}
            </div>
          )}
        </div>
      )}

      <section className="rounded-lg border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-gray-900">Employees &amp; job roles</h2>
        <p className="mt-0.5 text-xs text-gray-500">
          An employee can hold one, two or all three roles, and only sees the pages for the roles they hold. New
          employees are added on the{' '}
          <Link to="/users/new" className="text-blue-600 hover:underline">Users page</Link> with the Field Agent role.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-3 py-2 text-left text-xs font-medium uppercase text-gray-500">Employee</th>
                {ROLE_COLUMNS.map((column) => (
                  <th key={column.role} className="px-3 py-2 text-center text-xs font-medium uppercase text-gray-500" title={column.hint}>
                    {column.label}
                  </th>
                ))}
                <th className="px-3 py-2 text-left text-xs font-medium uppercase text-gray-500">Assigned work</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {agents.map((employee) => {
                const work = [
                  employee.deliveryRoutes.length > 0 && `Delivery: ${employee.deliveryRoutes.map((r) => r.name).join(', ')}`,
                  employee.collectionRoutes.length > 0 && `Milk: ${employee.collectionRoutes.map((r) => r.name).join(', ')}`,
                  employee.pickupCustomerCount > 0 &&
                    `Pickup: ${employee.pickupCustomerCount} customer${employee.pickupCustomerCount === 1 ? '' : 's'}`,
                ].filter(Boolean);
                const saving = savingRolesFor === employee.id;
                return (
                  <tr key={employee.id} className={saving ? 'opacity-60' : undefined}>
                    <td className="px-3 py-2">
                      <p className="text-sm font-medium text-gray-900">{employee.name}</p>
                      <p className="text-xs text-gray-500">{employee.email}</p>
                    </td>
                    {ROLE_COLUMNS.map((column) => (
                      <td key={column.role} className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${employee.name}: ${column.label}`}
                          checked={employee.agentRoles.includes(column.role)}
                          disabled={saving}
                          onChange={() => toggleRole(employee, column.role)}
                          className="h-4 w-4"
                        />
                      </td>
                    ))}
                    <td className="px-3 py-2 text-xs text-gray-600">
                      {work.length > 0 ? work.join(' · ') : employee.agentRoles.length > 0 ? 'Nothing assigned yet' : 'No job role'}
                    </td>
                  </tr>
                );
              })}
              {agents.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-center text-sm text-gray-500">
                    No field employees yet. Add one on the Users page with the Field Agent role.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-gray-900">Pickup Agent</h2>
        <p className="mt-0.5 text-xs text-gray-500">Assign a customer to an agent responsible for collecting payment from them and handing it to admin.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="rounded-md border border-gray-300 px-3 py-2 text-sm">
            <option value="">Select customer</option>
            {customers.map((customer) => {
              const current = assignedAgentByCustomer.get(customer.id);
              return (
                <option key={customer.id} value={customer.id}>
                  {customer.name}{current ? ` (now: ${current})` : ''}
                </option>
              );
            })}
          </select>
          <select value={paymentAgentId} onChange={(e) => setPaymentAgentId(e.target.value)} className="rounded-md border border-gray-300 px-3 py-2 text-sm">
            <option value="">Select pickup agent</option>
            {agentsForRole('pickup', []).map((agent) => (
              <option key={agent.id} value={agent.id}>{agent.name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              if (!customerId || !paymentAgentId) return;
              assignPaymentMutation.mutate({ customerId, agentId: paymentAgentId });
            }}
            disabled={assignPaymentMutation.isPending || !customerId || !paymentAgentId}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {assignPaymentMutation.isPending ? 'Saving...' : 'Assign pickup agent'}
          </button>
        </div>
        {paymentAssignments.length > 0 && (
          <input
            type="search"
            value={customerSearch}
            onChange={(e) => setCustomerSearch(e.target.value)}
            placeholder={`Search ${paymentAssignments.length} pickup assignments by customer or agent`}
            className="mt-4 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        )}
        <div className="mt-2 max-h-96 overflow-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="sticky top-0 bg-gray-50">
              <tr>
                <th className="px-3 py-2 text-left text-xs font-medium uppercase text-gray-500">Customer</th>
                <th className="px-3 py-2 text-left text-xs font-medium uppercase text-gray-500">Agent</th>
                <th className="px-3 py-2 text-right text-xs font-medium uppercase text-gray-500">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {visibleAssignments.map((assignment) => (
                <tr key={assignment.id}>
                  <td className="px-3 py-2 text-sm text-gray-900">{assignment.customer.name}</td>
                  <td className="px-3 py-2 text-sm text-gray-700">{assignment.agent.name}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      disabled={removePaymentAssignmentMutation.isPending}
                      onClick={() => {
                        if (window.confirm(`Stop ${assignment.agent.name} collecting money from ${assignment.customer.name}?`)) {
                          removePaymentAssignmentMutation.mutate(assignment.id);
                        }
                      }}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
              {visibleAssignments.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-3 py-4 text-center text-sm text-gray-500">
                    {paymentAssignments.length === 0 ? 'No pickup assignments' : 'No assignment matches the search'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-gray-900">Delivery Route Assignment</h2>
        <div className="mt-3">
          <select
            value={deliveryRouteId}
            onChange={(e) => {
              const nextRouteId = e.target.value;
              setDeliveryRouteId(nextRouteId);
              const route = deliveryRoutes.find((item) => item.id === nextRouteId);
              setSelectedDeliveryAgents((route?.routeAgents ?? []).map((entry) => entry.userId));
            }}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          >
            <option value="">Select delivery route</option>
            {deliveryRoutes.map((route) => (
              <option key={route.id} value={route.id}>{route.name}</option>
            ))}
          </select>
        </div>
        <div className="mt-3 grid gap-2 md:grid-cols-3">
          {agentsForRole('delivery', selectedDeliveryAgents).map((agent) => (
            <label key={agent.id} className="flex items-center gap-2 rounded-md border border-gray-200 px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={selectedDeliveryAgents.includes(agent.id)}
                onChange={() => toggleSelection(agent.id, selectedDeliveryAgents, setSelectedDeliveryAgents)}
              />
              <span>{agent.name}</span>
              {!agent.agentRoles.includes('delivery') && (
                <span className="text-xs text-amber-600">(no Delivery role)</span>
              )}
            </label>
          ))}
          {agentsForRole('delivery', selectedDeliveryAgents).length === 0 && (
            <p className="text-sm text-gray-500 md:col-span-3">
              No employee has the Delivery role yet. Tick it under Employees &amp; job roles above.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => deliveryRouteId && saveDeliveryAgentsMutation.mutate({ routeId: deliveryRouteId, agentIds: selectedDeliveryAgents })}
          disabled={!deliveryRouteId || saveDeliveryAgentsMutation.isPending}
          className="mt-3 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {saveDeliveryAgentsMutation.isPending ? 'Saving...' : 'Save Delivery Agents'}
        </button>
      </section>

      <section className="rounded-lg border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-gray-900">Milk Collection Route + Village Assignment</h2>
        <p className="mt-0.5 text-xs text-gray-500">
          Pick a route and shift, tick its agents and villages, then press Save route once.
        </p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <select
            value={collectionRouteId}
            onChange={(e) => {
              const nextRouteId = e.target.value;
              setCollectionRouteId(nextRouteId);
              const route = collectionRoutes.find((item) => item.id === nextRouteId);
              setSelectedCollectionAgents(route?.agentIds ?? []);
            }}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm"
          >
            <option value="">Select collection route</option>
            {collectionRoutes.map((route) => (
              <option key={route.id} value={route.id}>{route.name}</option>
            ))}
          </select>
          <select
            value={collectionSession}
            onChange={(e) => setCollectionSession(e.target.value as SessionType)}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm"
          >
            <option value="morning">Morning</option>
            <option value="evening">Evening</option>
          </select>
        </div>
        {!collectionRouteId && (
          <p className="mt-2 text-xs text-gray-500">Pick a route to choose its agents and villages.</p>
        )}

        <h3 className="mt-4 text-xs font-semibold uppercase text-gray-600">Agents on this route</h3>
        <div className="mt-2 grid gap-2 md:grid-cols-3">
          {agentsForRole('collection', selectedCollectionAgents).map((agent) => (
            <label key={agent.id} className="flex items-center gap-2 rounded-md border border-gray-200 px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={selectedCollectionAgents.includes(agent.id)}
                onChange={() => toggleSelection(agent.id, selectedCollectionAgents, setSelectedCollectionAgents)}
              />
              <span>{agent.name}</span>
              {!agent.agentRoles.includes('collection') && (
                <span className="text-xs text-amber-600">(no Milk collection role)</span>
              )}
            </label>
          ))}
          {agentsForRole('collection', selectedCollectionAgents).length === 0 && (
            <p className="text-sm text-gray-500 md:col-span-3">
              No employee has the Milk collection role yet. Tick it under Employees &amp; job roles above.
            </p>
          )}
        </div>

        <div className="mt-4 rounded-md border border-gray-200 p-3">
          <h3 className="text-xs font-semibold uppercase text-gray-600">Assign Villages (Stops)</h3>
          <p className="mt-1 text-xs text-gray-500">
            Assign the village itself. All active farmers in the assigned village are available to the agent.
          </p>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {villageAssignmentOptions.map((village) => (
              <label key={village.id} className="flex items-center gap-2 rounded-md border border-gray-200 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={selectedVillageIds.includes(village.id)}
                  onChange={() => toggleSelection(village.id, selectedVillageIds, setSelectedVillageIds)}
                />
                <span>
                  {village.villageName}
                  {village.farmerNames.length > 0 && (
                    <span className="ml-1 text-xs text-gray-500">
                      ({village.farmerNames.join(', ')})
                    </span>
                  )}
                </span>
              </label>
            ))}
            {villageAssignmentOptions.length === 0 && (
              <p className="text-sm text-gray-500">No active villages found. Create a village in Milk Collection first.</p>
            )}
          </div>
          <button
            type="button"
            onClick={saveVillageAssignments}
            disabled={!collectionRouteId || saveVillageAssignmentsMutation.isPending}
            className="mt-3 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {saveVillageAssignmentsMutation.isPending ? 'Saving...' : 'Save route (agents + villages)'}
          </button>
        </div>
      </section>

      {routeStopsData && (
        <section className="rounded-lg border border-gray-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-gray-900">Current Milk Collection Route Mapping</h2>
          <p className="mt-1 text-xs text-gray-500">
            {routeStopsData.route.name} ({collectionSession})
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase text-gray-500">Seq</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase text-gray-500">Village</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase text-gray-500">Stop</th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase text-gray-500">Farmers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {routeStopsData.stops.map((stop) => (
                  <tr key={stop.id}>
                    <td className="px-3 py-2 text-sm text-gray-700">{stop.sequenceOrder}</td>
                    <td className="px-3 py-2 text-sm text-gray-900">{stop.villageName}</td>
                    <td className="px-3 py-2 text-sm text-gray-700">{stop.stopName ?? 'Main'}</td>
                    <td className="px-3 py-2 text-sm text-gray-700">
                      {(stop.farmerNames?.length ? stop.farmerNames : stop.availableFarmers?.map((farmer) => farmer.name) ?? []).join(', ') || 'No farmers'}
                    </td>
                  </tr>
                ))}
                {routeStopsData.stops.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-4 text-center text-sm text-gray-500">No villages assigned for this route/session</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
