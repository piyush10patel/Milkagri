// Single source of truth for "can this user see this feature" — used by the
// sidebar nav (Layout.tsx), route guards (App.tsx) and any page that links
// to the same features (e.g. the Dashboard), so they can't drift apart.

import type { User } from '@/hooks/useAuth';

/**
 * Field jobs a delivery_agent account can hold, in any combination, set by
 * an admin on the Agents Management page:
 *  - delivery: delivers milk to customers
 *  - collection: collects milk from farmers in villages
 *  - pickup: collects money from customers and hands it to admin
 * Meaningless for every other role, which uses `permission` instead.
 */
export type AgentRole = 'delivery' | 'collection' | 'pickup';

export function hasAgentRole(user: User, role: AgentRole): boolean {
  return !!user.agentRoles?.includes(role);
}

export interface FeatureAccessOptions {
  /** Checked for every role except when requiresAgentRole overrides it for a delivery_agent. */
  permission?: string;
  /** Only checked for delivery_agent — see AgentRole. */
  requiresAgentRole?: AgentRole;
}

export function canAccessFeature(
  user: User,
  permissions: Set<string>,
  isSuperAdmin: boolean,
  options: FeatureAccessOptions,
): boolean {
  if (options.requiresAgentRole && user.role === 'delivery_agent') {
    return hasAgentRole(user, options.requiresAgentRole);
  }

  if (options.permission && !isSuperAdmin && !permissions.has(options.permission)) {
    return false;
  }

  return true;
}
