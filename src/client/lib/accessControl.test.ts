import { describe, it, expect } from 'vitest';
import { canAccessFeature, hasAgentRole } from './accessControl';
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

const DELIVERY = { permission: 'deliveries', requiresAgentRole: 'delivery' as const };
const COLLECTION = { permission: 'milk_collection', requiresAgentRole: 'collection' as const };
const PICKUP = { permission: 'agent_collections_dashboard', requiresAgentRole: 'pickup' as const };

describe('hasAgentRole', () => {
  it('is true only for roles the agent holds', () => {
    const user = makeUser({ agentRoles: ['delivery', 'pickup'] });
    expect(hasAgentRole(user, 'delivery')).toBe(true);
    expect(hasAgentRole(user, 'collection')).toBe(false);
    expect(hasAgentRole(user, 'pickup')).toBe(true);
  });

  it('is false for every role when agentRoles is null or missing', () => {
    expect(hasAgentRole(makeUser({ agentRoles: null }), 'delivery')).toBe(false);
    expect(hasAgentRole(makeUser({}), 'pickup')).toBe(false);
  });
});

describe('canAccessFeature', () => {
  const permissions = new Set(['deliveries', 'milk_collection', 'agent_collections_dashboard']);
  const can = (user: User, options: Parameters<typeof canAccessFeature>[3]) =>
    canAccessFeature(user, permissions, false, options);

  it('a collection-only agent sees milk collection and nothing else', () => {
    const user = makeUser({ agentRoles: ['collection'] });
    expect(can(user, COLLECTION)).toBe(true);
    expect(can(user, DELIVERY)).toBe(false);
    expect(can(user, PICKUP)).toBe(false);
  });

  it('a pickup-only agent never sees milk collection or deliveries', () => {
    const user = makeUser({ agentRoles: ['pickup'] });
    expect(can(user, PICKUP)).toBe(true);
    expect(can(user, COLLECTION)).toBe(false);
    expect(can(user, DELIVERY)).toBe(false);
  });

  it('an agent with two roles sees exactly those two', () => {
    const user = makeUser({ agentRoles: ['delivery', 'pickup'] });
    expect(can(user, DELIVERY)).toBe(true);
    expect(can(user, PICKUP)).toBe(true);
    expect(can(user, COLLECTION)).toBe(false);
  });

  it('an agent with all three roles sees all three', () => {
    const user = makeUser({ agentRoles: ['delivery', 'collection', 'pickup'] });
    expect([DELIVERY, COLLECTION, PICKUP].every((option) => can(user, option))).toBe(true);
  });

  it('an agent with no roles sees none of the field features', () => {
    const user = makeUser({ agentRoles: [] });
    expect([DELIVERY, COLLECTION, PICKUP].some((option) => can(user, option))).toBe(false);
  });

  it('requiresAgentRole is ignored for non-agent roles — permission alone decides', () => {
    const admin = makeUser({ role: 'admin', agentRoles: null });
    expect(can(admin, DELIVERY)).toBe(true);
    expect(canAccessFeature(admin, new Set(), false, DELIVERY)).toBe(false);
  });

  it('super_admin always passes the permission check regardless of the permission set', () => {
    const superAdmin = makeUser({ role: 'super_admin', agentRoles: null });
    expect(canAccessFeature(superAdmin, new Set(), true, { permission: 'billing' })).toBe(true);
  });

  it('an item with no permission and no role requirement is always visible', () => {
    expect(canAccessFeature(makeUser({ agentRoles: [] }), new Set(), false, {})).toBe(true);
  });
});
