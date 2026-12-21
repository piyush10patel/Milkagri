import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

const mockRouteFindMany = vi.fn();
const mockMilkCollectionFindMany = vi.fn();
const mockVillageIndividualCollectionFindMany = vi.fn();
const mockFarmerFindMany = vi.fn();
const mockFarmerFindUnique = vi.fn();
const mockFarmerUpdateMany = vi.fn();
const mockUserFindUnique = vi.fn();
const mockUserFindMany = vi.fn();
const mockMilkCollectionRouteStopFindMany = vi.fn();
const mockMilkCollectionUpsert = vi.fn();
const mockRouteFindUnique = vi.fn();
const mockVillageFindMany = vi.fn();
const mockTransaction = vi.fn();
const mockRouteAgentDeleteMany = vi.fn();
const mockRouteAgentCreateMany = vi.fn();
const mockRouteStopDeleteMany = vi.fn();
const mockRouteStopCreate = vi.fn();
const mockRouteStopFarmerCreateMany = vi.fn();
const mockMilkVehicleShiftLoadFindMany = vi.fn();
const mockRouteCount = vi.fn();

vi.mock('../../index.js', () => ({
  prisma: {
    route: {
      findMany: (...args: any[]) => mockRouteFindMany(...args),
      findUnique: (...args: any[]) => mockRouteFindUnique(...args),
      count: (...args: any[]) => mockRouteCount(...args),
    },
    milkVehicleShiftLoad: {
      findMany: (...args: any[]) => mockMilkVehicleShiftLoadFindMany(...args),
    },
    milkCollection: {
      findMany: (...args: any[]) => mockMilkCollectionFindMany(...args),
      upsert: (...args: any[]) => mockMilkCollectionUpsert(...args),
    },
    villageIndividualCollection: {
      findMany: (...args: any[]) => mockVillageIndividualCollectionFindMany(...args),
    },
    farmer: {
      findMany: (...args: any[]) => mockFarmerFindMany(...args),
      findUnique: (...args: any[]) => mockFarmerFindUnique(...args),
      updateMany: (...args: any[]) => mockFarmerUpdateMany(...args),
    },
    user: {
      findUnique: (...args: any[]) => mockUserFindUnique(...args),
      findMany: (...args: any[]) => mockUserFindMany(...args),
    },
    village: {
      findMany: (...args: any[]) => mockVillageFindMany(...args),
    },
    milkCollectionRouteStop: {
      findMany: (...args: any[]) => mockMilkCollectionRouteStopFindMany(...args),
    },
    routeAgent: {
      deleteMany: (...args: any[]) => mockRouteAgentDeleteMany(...args),
      createMany: (...args: any[]) => mockRouteAgentCreateMany(...args),
    },
    $transaction: (...args: any[]) => mockTransaction(...args),
  },
  redis: {},
}));

import {
  getAgentCollectionDashboard,
  getMilkCollectionSummary,
  hindiNameFromSlip,
  saveCollectionRouteStops,
  saveMilkCollection,
} from './milk-collections.service.js';

beforeEach(() => {
  vi.clearAllMocks();
  mockUserFindUnique.mockResolvedValue({ id: 'agent-1', role: 'delivery_agent' });
  mockMilkCollectionFindMany.mockResolvedValue([]);
  mockVillageIndividualCollectionFindMany.mockResolvedValue([]);
  mockMilkVehicleShiftLoadFindMany.mockResolvedValue([]);
  mockVillageFindMany.mockResolvedValue([]);
  mockRouteStopCreate.mockResolvedValue({ id: 'created-stop-1' });
  mockTransaction.mockImplementation(async (callback: any) => {
    const tx = {
      routeAgent: {
        deleteMany: mockRouteAgentDeleteMany,
        createMany: mockRouteAgentCreateMany,
      },
      milkCollectionRouteStop: {
        deleteMany: mockRouteStopDeleteMany,
        create: mockRouteStopCreate,
      },
      milkCollectionRouteStopFarmer: {
        createMany: mockRouteStopFarmerCreateMany,
      },
    };
    return callback(tx);
  });
});

describe('getAgentCollectionDashboard', () => {
  it('shows farmers for an agent assigned to a delivery route that has collection stops', async () => {
    const agentId = 'agent-1';
    const villageId = 'village-1';
    const routeId = 'route-1';

    mockRouteFindMany
      .mockResolvedValueOnce([{ id: routeId, name: 'Delivery Route A' }])
      .mockResolvedValueOnce([
        {
          id: routeId,
          name: 'Delivery Route A',
          collectionRouteStops: [
            {
              id: 'stop-1',
              villageId,
              deliverySession: 'morning',
              village: { id: villageId, name: 'Rampur' },
              villageStop: { farmers: [] },
              farmers: [],
            },
          ],
        },
      ]);
    mockFarmerFindMany.mockResolvedValue([
      { id: 'farmer-1', name: 'Asha Farmer', villageId },
      { id: 'farmer-2', name: 'Bharat Farmer', villageId },
    ]);

    const dashboard = await getAgentCollectionDashboard(agentId, '2026-06-04');

    expect(mockRouteFindMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          isActive: true,
          routeAgents: { some: { userId: agentId } },
          OR: [
            { routeType: 'collection' },
            { collectionRouteStops: { some: {} } },
          ],
        }),
      }),
    );
    expect(mockRouteFindMany.mock.calls[1][0].where).not.toHaveProperty('routeType');
    expect(dashboard.collectionRoutes).toHaveLength(1);
    expect(dashboard.collectionRoutes[0].villages).toEqual([
      {
        villageId,
        villageName: 'Rampur',
        deliverySession: 'morning',
        farmers: [
          { id: 'farmer-1', name: 'Asha Farmer' },
          { id: 'farmer-2', name: 'Bharat Farmer' },
        ],
      },
    ]);
  });

  it('keeps an assigned collection route visible when no stops are mapped', async () => {
    const agentId = 'agent-1';
    const routeId = 'route-1';

    mockRouteFindMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: routeId,
          name: 'Collection Route A',
          collectionRouteStops: [],
        },
      ]);
    mockFarmerFindMany.mockResolvedValue([]);

    const dashboard = await getAgentCollectionDashboard(agentId, '2026-06-04');

    expect(dashboard.collectionRoutes).toEqual([
      {
        id: routeId,
        name: 'Collection Route A',
        villages: [],
      },
    ]);
  });
});

describe('saveCollectionRouteStops', () => {
  it('saves selected collection agents together with village assignments', async () => {
    const routeId = 'route-1';
    const agentId = 'agent-1';
    const villageId = 'village-1';
    const farmerId = 'farmer-1';

    mockRouteFindUnique.mockResolvedValueOnce({ id: routeId, name: 'Collection Route A', isActive: true });
    mockVillageFindMany.mockResolvedValueOnce([{ id: villageId, name: 'Rampur', isActive: true }]);
    mockUserFindMany.mockResolvedValueOnce([{ id: agentId, name: 'Ravi', role: 'delivery_agent', agentRoles: ['collection'] }]);
    mockRouteFindUnique.mockResolvedValueOnce({
      id: routeId,
      name: 'Collection Route A',
      isActive: true,
      routeAgents: [{ user: { id: agentId, name: 'Ravi', role: 'delivery_agent', isActive: true } }],
    });
    mockMilkCollectionRouteStopFindMany.mockResolvedValue([]);
    mockFarmerFindMany
      .mockResolvedValueOnce([{ id: farmerId, villageId, isActive: true }])
      .mockResolvedValueOnce([{ id: farmerId, name: 'Asha Farmer', villageId }]);

    await saveCollectionRouteStops({
      routeId,
      deliverySession: 'morning',
      agentIds: [agentId],
      stops: [{ villageId, sequenceOrder: 1, farmerIds: [farmerId] }],
    });

    expect(mockRouteAgentDeleteMany).toHaveBeenCalledWith({ where: { routeId } });
    expect(mockRouteAgentCreateMany).toHaveBeenCalledWith({
      data: [{ routeId, userId: agentId }],
    });
    expect(mockRouteStopDeleteMany).toHaveBeenCalledWith({ where: { routeId, deliverySession: 'morning' } });
  });
});

describe('saveMilkCollection', () => {
  it('allows a delivery agent to save milk for any farmer in an assigned collection-stop village', async () => {
    const agentId = 'agent-1';
    const villageId = 'village-1';
    const farmerId = 'farmer-1';

    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    mockMilkCollectionRouteStopFindMany.mockResolvedValue([
      { villageId, deliverySession: 'morning' },
    ]);
    mockFarmerFindUnique.mockResolvedValue({
      id: farmerId,
      name: 'Asha Farmer',
      villageId,
      isActive: true,
      village: { id: villageId, isActive: true },
    });
    mockMilkCollectionUpsert.mockResolvedValue({
      id: 'collection-1',
      villageId,
      farmerId,
      collectionDate: new Date('2026-06-04'),
      deliverySession: 'morning',
      quantity: new Prisma.Decimal(3.25),
      recordedBy: agentId,
    });

    await expect(
      saveMilkCollection(
        {
          villageId,
          farmerId,
          collectionDate: '2026-06-04',
          deliverySession: 'morning',
          quantity: 3.25,
        },
        agentId,
      ),
    ).resolves.toMatchObject({ id: 'collection-1', villageId, farmerId });

    expect(mockMilkCollectionRouteStopFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          route: {
            routeAgents: { some: { userId: agentId } },
          },
        },
      }),
    );
    expect(mockMilkCollectionUpsert).toHaveBeenCalled();
    expect(mockFarmerUpdateMany).not.toHaveBeenCalled();
  });

  describe('learning a Hindi name from a scanned slip', () => {
    const input = {
      villageId: 'village-1',
      farmerId: 'farmer-1',
      collectionDate: '2026-06-04',
      deliverySession: 'morning' as const,
      quantity: 2,
    };

    beforeEach(() => {
      mockUserFindUnique.mockResolvedValue({ role: 'admin' });
      mockMilkCollectionUpsert.mockResolvedValue({ id: 'collection-1' });
    });

    function farmerWith(nameHi: string | null) {
      mockFarmerFindUnique.mockResolvedValue({
        id: 'farmer-1',
        name: 'Ramlal',
        nameHi,
        villageId: 'village-1',
        isActive: true,
        village: { id: 'village-1', isActive: true },
      });
    }

    it('saves the slip name when the farmer has no Hindi name yet', async () => {
      farmerWith(null);
      await saveMilkCollection({ ...input, slipName: ' रामलाल ' }, 'admin-1');
      expect(mockFarmerUpdateMany).toHaveBeenCalledWith({
        where: { id: 'farmer-1', nameHi: null },
        data: { nameHi: 'रामलाल' },
      });
    });

    it('never overwrites an existing Hindi name', async () => {
      farmerWith('रामलाल जी');
      await saveMilkCollection({ ...input, slipName: 'रामलाल' }, 'admin-1');
      expect(mockFarmerUpdateMany).not.toHaveBeenCalled();
    });

    it('ignores a slip name that is not Hindi script', async () => {
      farmerWith(null);
      await saveMilkCollection({ ...input, slipName: 'Ramlal' }, 'admin-1');
      expect(mockFarmerUpdateMany).not.toHaveBeenCalled();
    });
  });
});

describe('hindiNameFromSlip', () => {
  it('accepts pure Devanagari and tidies spacing', () => {
    expect(hindiNameFromSlip('  राम   लाल ')).toBe('राम लाल');
  });

  it('rejects empty, English and mixed-script names', () => {
    expect(hindiNameFromSlip(undefined)).toBeNull();
    expect(hindiNameFromSlip('')).toBeNull();
    expect(hindiNameFromSlip('Ramlal')).toBeNull();
    expect(hindiNameFromSlip('रामलाल 12')).toBeNull();
  });
});

describe('getMilkCollectionSummary — agent scoping', () => {
  const village1 = { id: 'village-1', name: 'Rampur', isActive: true, stops: [], farmers: [] };
  const village2 = { id: 'village-2', name: 'Shivpur', isActive: true, stops: [], farmers: [] };

  function entry(villageId: string, villageName: string) {
    return {
      id: `entry-${villageId}`,
      villageId,
      farmerId: 'farmer-1',
      deliverySession: 'morning',
      quantity: new Prisma.Decimal(5),
      notes: null,
      updatedAt: new Date('2026-06-04T00:00:00.000Z'),
      recorder: { id: 'agent-1', name: 'Ravi' },
      village: { name: villageName },
      farmer: { name: 'Asha Farmer' },
    };
  }

  it('returns every village unfiltered when no agentUserId is given (admin view)', async () => {
    mockVillageFindMany.mockResolvedValueOnce([village1, village2]);
    mockMilkCollectionFindMany.mockResolvedValueOnce([entry('village-1', 'Rampur'), entry('village-2', 'Shivpur')]);
    mockMilkCollectionRouteStopFindMany.mockResolvedValueOnce([]); // getVillageRouteAssignmentsByDate

    const summary = await getMilkCollectionSummary('2026-06-04');

    expect(summary.villages.map((v: any) => v.id)).toEqual(['village-1', 'village-2']);
    expect(summary.entries.map((e: any) => e.villageId)).toEqual(['village-1', 'village-2']);
  });

  it('scopes villages/entries to only the agent-assigned village when agentUserId is given', async () => {
    mockVillageFindMany.mockResolvedValueOnce([village1, village2]);
    mockMilkCollectionFindMany.mockResolvedValueOnce([entry('village-1', 'Rampur'), entry('village-2', 'Shivpur')]);
    mockMilkCollectionRouteStopFindMany
      .mockResolvedValueOnce([]) // getVillageRouteAssignmentsByDate
      .mockResolvedValueOnce([{ villageId: 'village-1' }]); // this agent's assigned collection stops

    const summary = await getMilkCollectionSummary('2026-06-04', 'agent-1');

    expect(summary.villages.map((v: any) => v.id)).toEqual(['village-1']);
    expect(summary.villageRows.map((r: any) => r.villageId)).toEqual(['village-1']);
    expect(summary.entries.map((e: any) => e.villageId)).toEqual(['village-1']);
    expect(summary.shiftTotals.morning).toBe(5);
  });

  it('returns no villages when the agent has no collection route assignment at all', async () => {
    mockVillageFindMany.mockResolvedValueOnce([village1, village2]);
    mockMilkCollectionFindMany.mockResolvedValueOnce([entry('village-1', 'Rampur'), entry('village-2', 'Shivpur')]);
    mockMilkCollectionRouteStopFindMany
      .mockResolvedValueOnce([]) // getVillageRouteAssignmentsByDate
      .mockResolvedValueOnce([]); // no assigned stops for this agent

    const summary = await getMilkCollectionSummary('2026-06-04', 'agent-with-no-routes');

    expect(summary.villages).toEqual([]);
    expect(summary.entries).toEqual([]);
    expect(summary.shiftTotals.total).toBe(0);
  });
});
