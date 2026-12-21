import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFindMany = vi.fn();
const mockUpsert = vi.fn();
const mockUpdateMany = vi.fn();

vi.mock('../../index.js', () => ({
  prisma: {
    rolePermission: {
      findMany: (...args: any[]) => mockFindMany(...args),
      upsert: (...args: any[]) => mockUpsert(...args),
      updateMany: (...args: any[]) => mockUpdateMany(...args),
    },
  },
}));

import {
  getPermissionsForRole,
  hasPermission,
  invalidateCache,
  revokeOfficePermissionsFromFieldAgents,
  setPermission,
} from './permissions.service.js';
import { FIELD_AGENT_PERMISSIONS } from './permissions.types.js';

beforeEach(() => {
  vi.clearAllMocks();
  invalidateCache();
});

describe('field agent permissions', () => {
  it('ignores office permissions an old database granted to field agents', async () => {
    // What older databases hold: office pages ticked for the field agent role.
    mockFindMany.mockResolvedValue(
      ['products', 'subscriptions', 'orders', 'routes', 'payments', 'collections_overview', 'remittances', 'deliveries', 'notifications'].map(
        (permission) => ({ permission, granted: true }),
      ),
    );

    expect(await hasPermission('delivery_agent', 'products')).toBe(false);
    expect(await hasPermission('delivery_agent', 'payments')).toBe(false);
    expect((await getPermissionsForRole('delivery_agent')).sort()).toEqual(['deliveries', 'notifications']);
  });

  it('still honours those grants for office roles', async () => {
    mockFindMany.mockResolvedValue([{ permission: 'products', granted: true }]);
    expect(await hasPermission('billing_staff', 'products')).toBe(true);
  });

  it('refuses to grant an office permission to field agents, but allows revoking it', async () => {
    await expect(setPermission('delivery_agent', 'orders', true)).rejects.toThrow(/Field agents/);
    expect(mockUpsert).not.toHaveBeenCalled();

    await setPermission('delivery_agent', 'orders', false);
    await setPermission('delivery_agent', 'deliveries', true);
    expect(mockUpsert).toHaveBeenCalledTimes(2);
  });

  it('clears stale office grants for field agents at startup', async () => {
    mockUpdateMany.mockResolvedValue({ count: 5 });
    expect(await revokeOfficePermissionsFromFieldAgents()).toBe(5);
    expect(mockUpdateMany).toHaveBeenCalledWith({
      where: { role: 'delivery_agent', granted: true, permission: { notIn: [...FIELD_AGENT_PERMISSIONS] } },
      data: { granted: false },
    });
  });
});
