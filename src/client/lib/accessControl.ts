// Single source of truth for "can this user see this feature" — used by
// both the sidebar nav (Layout.tsx) and any other page that links to the
// same features (e.g. the Dashboard's Quick Actions). Previously each
// place re-implemented this check and drifted: Quick Actions had no check
// at all, so every role saw every link regardless of permission or
// assignment.

import type { User } from '@/hooks/useAuth';

/**
 * A delivery_agent can independently be any combination of three "hats":
 *  - delivery: assigned a delivery route (customer milk/product delivery)
 *  - collection: assigned a milk-collection route (farmers/villages)
 *  - pickup: has customers assigned to them for payment pickup
 * Meaningless for every other role, which uses `permission` instead.
 */
export type AgentAssignmentType = 'delivery' | 'collection' | 'pickup';

export function hasAgentAssignment(user: User, type: AgentAssignmentType): boolean {
  switch (type) {
    case 'delivery':
      return !!user.assignments?.hasDeliveryAssignment;
    case 'collection':
      return !!user.assignments?.hasCollectionAssignment;
    case 'pickup':
      return !!user.assignments?.hasPickupAssignment;
  }
}

export interface FeatureAccessOptions {
  /** Checked for every role except when requiresAgentAssignment overrides it for a delivery_agent. */
  permission?: string;
  /** Only checked for delivery_agent — see AgentAssignmentType. */
  requiresAgentAssignment?: AgentAssignmentType;
}

/**
 * Resolves visibility for one feature/nav item. For a delivery_agent, a
 * `requiresAgentAssignment` option takes over completely (delivery_agent
 * accounts are never granted org-wide permissions like `milk_collection`
 * by design, so permission alone would always hide it for them). Every
 * other role falls through to the ordinary permission check.
 */
export function canAccessFeature(
  user: User,
  permissions: Set<string>,
  isSuperAdmin: boolean,
  options: FeatureAccessOptions,
): boolean {
  if (options.requiresAgentAssignment && user.role === 'delivery_agent') {
    return hasAgentAssignment(user, options.requiresAgentAssignment);
  }

  if (options.permission && !isSuperAdmin && !permissions.has(options.permission)) {
    return false;
  }

  return true;
}
