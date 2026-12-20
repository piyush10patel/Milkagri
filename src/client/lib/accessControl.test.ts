import { describe, it, expect } from 'vitest';
import { canAccessFeature, hasAgentAssignment } from './accessControl';
import type { User } from '@/hooks/useAuth';

function makeUser(overrides: Partial<User>): User {
  return {
    id: 'user-1',
    email: 'test@example.com',
    name: 'Test User',
    role: 'delivery_agent',
    ...overrides,
  };
}

describe('hasAgentAssignment', () => {
  it('reads the matching flag for each assignment type', () => {
    const user = makeUser({
      assignments: { hasDeliveryAssignment: true, hasCollectionAssignment: false, hasPickupAssignment: true },
    });
    expect(hasAgentAssignment(user, 'delivery')).toBe(true);
    expect(hasAgentAssignment(user, 'collection')).toBe(false);
    expect(hasAgentAssignment(user, 'pickup')).toBe(true);
  });

  it('is false for every type when assignments is null/undefined', () => {
    const user = makeUser({ assignments: null });
    expect(hasAgentAssignment(user, 'delivery')).toBe(false);
    expect(hasAgentAssignment(user, 'collection')).toBe(false);
    expect(hasAgentAssignment(user, 'pickup')).toBe(false);
  });
});

describe('canAccessFeature', () => {
  const permissions = new Set(['deliveries', 'milk_collection']);

  it('a collection-only agent cannot access a delivery-only feature', () => {
    const user = makeUser({
      assignments: { hasDeliveryAssignment: false, hasCollectionAssignment: true, hasPickupAssignment: false },
    });
    expect(canAccessFeature(user, permissions, false, { permission: 'deliveries', requiresAgentAssignment: 'delivery' })).toBe(false);
  });

  it('a delivery-only agent cannot access a collection-only feature', () => {
    const user = makeUser({
      assignments: { hasDeliveryAssignment: true, hasCollectionAssignment: false, hasPickupAssignment: false },
    });
    expect(canAccessFeature(user, permissions, false, { permission: 'milk_collection', requiresAgentAssignment: 'collection' })).toBe(false);
  });

  it('an agent assigned to both sees both', () => {
    const user = makeUser({
      assignments: { hasDeliveryAssignment: true, hasCollectionAssignment: true, hasPickupAssignment: false },
    });
    expect(canAccessFeature(user, permissions, false, { permission: 'deliveries', requiresAgentAssignment: 'delivery' })).toBe(true);
    expect(canAccessFeature(user, permissions, false, { permission: 'milk_collection', requiresAgentAssignment: 'collection' })).toBe(true);
    expect(canAccessFeature(user, permissions, false, { permission: 'agent_collections_dashboard', requiresAgentAssignment: 'pickup' })).toBe(false);
  });

  it('requiresAgentAssignment is ignored for non-agent roles — permission alone decides', () => {
    const admin = makeUser({ role: 'admin', assignments: null });
    expect(canAccessFeature(admin, permissions, false, { permission: 'deliveries', requiresAgentAssignment: 'delivery' })).toBe(true);
    expect(canAccessFeature(admin, new Set(), false, { permission: 'deliveries', requiresAgentAssignment: 'delivery' })).toBe(false);
  });

  it('super_admin always passes the permission check regardless of the permission set', () => {
    const superAdmin = makeUser({ role: 'super_admin', assignments: null });
    expect(canAccessFeature(superAdmin, new Set(), true, { permission: 'billing' })).toBe(true);
  });

  it('an item with no permission and no assignment requirement is always visible', () => {
    const user = makeUser({ assignments: null });
    expect(canAccessFeature(user, new Set(), false, {})).toBe(true);
  });
});
