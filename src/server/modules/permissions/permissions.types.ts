import { z } from 'zod';

// ---------------------------------------------------------------------------
// Permission names — fixed set matching platform features
// ---------------------------------------------------------------------------

export const PERMISSION_NAMES = [
  'customers', 'products', 'pricing', 'subscriptions', 'orders',
  'milk_summary', 'milk_collection', 'deliveries', 'routes',
  'route_map', 'live_gps', 'billing', 'payments', 'reports',
  'users', 'notifications', 'audit_logs', 'settings',
  'collections_overview', 'agent_assignments', 'remittances',
  'agent_balances', 'agent_collections_dashboard',
] as const;

export type PermissionName = typeof PERMISSION_NAMES[number];

// ---------------------------------------------------------------------------
// Manageable roles (excludes super_admin — always has full access)
// ---------------------------------------------------------------------------

export const MANAGEABLE_ROLES = ['admin', 'billing_staff', 'delivery_agent', 'read_only'] as const;

/**
 * The only permissions a field agent (delivery_agent) account can ever hold.
 * Which field pages each agent sees is decided by their job roles
 * (delivery / collection / pickup); office pages such as products,
 * subscriptions, orders, routes, payments and the pickup admin pages are
 * never theirs, whatever the permission matrix says. Older databases had
 * some of these granted to field agents, which leaked office pages to them.
 */
export const FIELD_AGENT_PERMISSIONS: ReadonlySet<string> = new Set([
  'deliveries',
  'route_map',
  'notifications',
  'agent_collections_dashboard',
]);

export function isAllowedForRole(role: string, permission: string): boolean {
  return role !== 'delivery_agent' || FIELD_AGENT_PERMISSIONS.has(permission);
}

// ---------------------------------------------------------------------------
// Permission matrix interface
// ---------------------------------------------------------------------------

export interface PermissionMatrix {
  [role: string]: { [permission: string]: boolean };
}

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------

export const updatePermissionSchema = z.object({
  role: z.enum(MANAGEABLE_ROLES),
  permission: z.enum(PERMISSION_NAMES),
  granted: z.boolean(),
});

export type UpdatePermissionInput = z.infer<typeof updatePermissionSchema>;
