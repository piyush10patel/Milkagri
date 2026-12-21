import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const mockMilkCollectionGroupBy = vi.fn();
const mockMilkCollectionDeleteMany = vi.fn();
const mockSubmissionFindMany = vi.fn();
const mockSubmissionUpsert = vi.fn();
const mockVillageFindUnique = vi.fn();
const mockCorrectionCreate = vi.fn();
const mockCorrectionFindMany = vi.fn();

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
      groupBy: (...args: any[]) => mockMilkCollectionGroupBy(...args),
      deleteMany: (...args: any[]) => mockMilkCollectionDeleteMany(...args),
    },
    slipDigitCorrection: {
      create: (...args: any[]) => mockCorrectionCreate(...args),
      findMany: (...args: any[]) => mockCorrectionFindMany(...args),
    },
    milkCollectionSubmission: {
      findMany: (...args: any[]) => mockSubmissionFindMany(...args),
      upsert: (...args: any[]) => mockSubmissionUpsert(...args),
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
      findUnique: (...args: any[]) => mockVillageFindUnique(...args),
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
  billingCsvRows,
  firstOpenCollectionDate,
  getAgentCollectionDashboard,
  getBillingCollections,
  digitCorrectionFrom,
  getRecentDigitCorrections,
  getUsualQuantities,
  isCollectionDateLocked,
  submitMilkCollection,
  getMilkCollectionSummary,
  hindiNameFromSlip,
  saveCollectionRouteStops,
  saveMilkCollection,
} from './milk-collections.service.js';

beforeEach(() => {
  vi.clearAllMocks();
  // Most fixtures use 4 Jun 2026; pin "today" (IST) to it so the 7-day lock doesn't refuse them.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-04T06:30:00Z'));
  mockUserFindUnique.mockResolvedValue({ id: 'agent-1', role: 'delivery_agent' });
  mockMilkCollectionFindMany.mockResolvedValue([]);
  mockVillageIndividualCollectionFindMany.mockResolvedValue([]);
  mockMilkVehicleShiftLoadFindMany.mockResolvedValue([]);
  mockVillageFindMany.mockResolvedValue([]);
  mockSubmissionFindMany.mockResolvedValue([]);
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

afterEach(() => {
  vi.useRealTimers();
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

describe('3-day collection edit window', () => {
  it('keeps today and the 2 days before it open, and locks anything older', () => {
    expect(isCollectionDateLocked('2026-06-10', '2026-06-10')).toBe(false);
    expect(isCollectionDateLocked('2026-06-08', '2026-06-10')).toBe(false);
    expect(isCollectionDateLocked('2026-06-07', '2026-06-10')).toBe(true);
    expect(firstOpenCollectionDate('2026-06-10')).toBe('2026-06-08');
    expect(firstOpenCollectionDate('2026-03-01')).toBe('2026-02-27');
  });

  const entry = (collectionDate: string) => ({
    villageId: 'village-1',
    farmerId: 'farmer-1',
    collectionDate,
    deliverySession: 'morning' as const,
    quantity: 2,
  });

  function arrangeSavableEntry() {
    mockMilkCollectionRouteStopFindMany.mockResolvedValue([{ villageId: 'village-1', deliverySession: 'morning' }]);
    mockFarmerFindUnique.mockResolvedValue({
      id: 'farmer-1',
      name: 'Asha',
      villageId: 'village-1',
      isActive: true,
      village: { id: 'village-1', isActive: true },
    });
    mockMilkCollectionUpsert.mockResolvedValue({ id: 'collection-1', quantity: new Prisma.Decimal(2) });
  }

  it('refuses an agent saving a day more than 3 days old', async () => {
    arrangeSavableEntry();
    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    await expect(saveMilkCollection(entry('2026-06-01'), 'agent-1')).rejects.toThrow(/locked/);
    expect(mockMilkCollectionUpsert).not.toHaveBeenCalled();
  });

  it('refuses billing staff too', async () => {
    arrangeSavableEntry();
    mockUserFindUnique.mockResolvedValue({ role: 'billing_staff' });
    await expect(saveMilkCollection(entry('2026-06-01'), 'billing-1')).rejects.toThrow(/locked/);
  });

  it('lets an agent go back up to 2 days', async () => {
    arrangeSavableEntry();
    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    await expect(saveMilkCollection(entry('2026-06-02'), 'agent-1')).resolves.toMatchObject({ id: 'collection-1' });
  });

  it('lets an admin correct a locked day', async () => {
    arrangeSavableEntry();
    mockUserFindUnique.mockResolvedValue({ role: 'admin' });
    await expect(saveMilkCollection(entry('2026-05-01'), 'admin-1')).resolves.toMatchObject({ id: 'collection-1' });
  });

  it('refuses a future date for everyone', async () => {
    arrangeSavableEntry();
    mockUserFindUnique.mockResolvedValue({ role: 'super_admin' });
    await expect(saveMilkCollection(entry('2026-06-05'), 'admin-1')).rejects.toThrow(/future/);
  });

  it('clears an entry when 0 is saved', async () => {
    arrangeSavableEntry();
    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    mockMilkCollectionDeleteMany.mockResolvedValue({ count: 1 });
    await expect(saveMilkCollection({ ...entry('2026-06-04'), quantity: 0 }, 'agent-1')).resolves.toEqual({
      cleared: true,
      farmerId: 'farmer-1',
      removed: 1,
    });
    expect(mockMilkCollectionDeleteMany).toHaveBeenCalledWith({
      where: { farmerId: 'farmer-1', collectionDate: new Date('2026-06-04'), deliverySession: 'morning' },
    });
    expect(mockMilkCollectionUpsert).not.toHaveBeenCalled();
  });

  it('cannot clear a locked day either', async () => {
    arrangeSavableEntry();
    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    await expect(saveMilkCollection({ ...entry('2026-05-30'), quantity: 0 }, 'agent-1')).rejects.toThrow(/locked/);
    expect(mockMilkCollectionDeleteMany).not.toHaveBeenCalled();
  });

  it('uses the India date, not UTC, to decide what today is', async () => {
    // 23:00 UTC on 3 Jun is already 4:30 am on 4 Jun in India.
    vi.setSystemTime(new Date('2026-06-03T23:00:00Z'));
    arrangeSavableEntry();
    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    await expect(saveMilkCollection(entry('2026-06-04'), 'agent-1')).resolves.toMatchObject({ id: 'collection-1' });
  });
});

describe('getBillingCollections', () => {
  beforeEach(() => {
    mockMilkCollectionGroupBy.mockResolvedValue([
      // groupBy sums morning + evening into one figure per farmer per day.
      { collectionDate: new Date('2026-06-03'), villageId: 'v1', farmerId: 'f2', _sum: { quantity: new Prisma.Decimal(5.5) } },
      { collectionDate: new Date('2026-05-20'), villageId: 'v1', farmerId: 'f1', _sum: { quantity: new Prisma.Decimal(4.25) } },
      { collectionDate: new Date('2026-06-03'), villageId: 'v1', farmerId: 'f1', _sum: { quantity: new Prisma.Decimal(3) } },
      { collectionDate: new Date('2026-05-21'), villageId: 'v1', farmerId: 'f2', _sum: { quantity: new Prisma.Decimal(0) } },
    ]);
    mockFarmerFindMany.mockResolvedValue([
      { id: 'f1', name: 'Ramlal', nameHi: 'रामलाल' },
      { id: 'f2', name: 'Shyam', nameHi: null },
    ]);
    mockVillageFindMany.mockResolvedValue([{ id: 'v1', name: 'Rampur' }]);
  });

  it('groups by day, village and farmer with one combined total, and filters the range and village', async () => {
    await getBillingCollections({ startDate: '2026-05-01', endDate: '2026-06-30', villageId: 'v1' });
    expect(mockMilkCollectionGroupBy).toHaveBeenCalledWith({
      by: ['collectionDate', 'villageId', 'farmerId'],
      where: {
        collectionDate: { gte: new Date('2026-05-01'), lte: new Date('2026-06-30') },
        villageId: 'v1',
      },
      _sum: { quantity: true },
    });
  });

  it('returns daily rows, per-farmer totals and marks days still open', async () => {
    const result = await getBillingCollections({ startDate: '2026-05-01', endDate: '2026-06-30' });

    expect(result.days.map((d) => [d.date, d.farmerName, d.totalQuantity, d.locked])).toEqual([
      ['2026-05-20', 'Ramlal', 4.25, true],
      ['2026-06-03', 'Ramlal', 3, false],
      ['2026-06-03', 'Shyam', 5.5, false],
    ]);
    expect(result.farmers).toEqual([
      expect.objectContaining({ farmerName: 'Ramlal', farmerNameHi: 'रामलाल', days: 2, totalQuantity: 7.25 }),
      expect.objectContaining({ farmerName: 'Shyam', days: 1, totalQuantity: 5.5 }),
    ]);
    expect(result.totals).toEqual({ totalQuantity: 12.75, farmerCount: 2, dayCount: 2, openDayCount: 1 });
    expect(result.firstOpenDate).toBe('2026-06-02');
  });

  it('exports totals only, with no morning or evening columns', async () => {
    const result = await getBillingCollections({ startDate: '2026-05-01', endDate: '2026-06-30' });

    const perFarmer = billingCsvRows(result, 'farmer');
    expect(Object.keys(perFarmer[0])).toEqual(['Village', 'Farmer', 'Farmer (Hindi)', 'Days with milk', 'Total litres']);
    expect(perFarmer.at(-1)).toMatchObject({ Village: 'TOTAL', 'Total litres': 12.75 });

    const daily = billingCsvRows(result, 'daily');
    expect(Object.keys(daily[0])).toEqual(['Date', 'Village', 'Farmer', 'Farmer (Hindi)', 'Total litres', 'Status']);
    expect(daily[0]).toMatchObject({ Date: '2026-05-20', Status: 'Locked' });
    expect(daily).toHaveLength(4);
  });
});

describe('submitMilkCollection', () => {
  const input = { villageId: 'village-1', collectionDate: '2026-06-03', deliverySession: 'evening' as const };

  beforeEach(() => {
    mockMilkCollectionRouteStopFindMany.mockResolvedValue([{ villageId: 'village-1', deliverySession: 'evening' }]);
    mockVillageFindUnique.mockResolvedValue({ id: 'village-1', isActive: true });
    mockSubmissionUpsert.mockImplementation(async (args: any) => ({
      ...args.create,
      submitter: { name: 'Ravi' },
    }));
  });

  it("marks the agent's village shift as submitted and says until when it can still be corrected", async () => {
    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    const result = await submitMilkCollection(input, 'agent-1');

    expect(mockSubmissionUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          villageId_collectionDate_deliverySession: {
            villageId: 'village-1',
            collectionDate: new Date('2026-06-03'),
            deliverySession: 'evening',
          },
        },
      }),
    );
    expect(result).toMatchObject({
      villageId: 'village-1',
      collectionDate: '2026-06-03',
      deliverySession: 'evening',
      submittedBy: 'Ravi',
      editableUntil: '2026-06-05',
    });
  });

  it('refuses a locked day', async () => {
    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    await expect(submitMilkCollection({ ...input, collectionDate: '2026-06-01' }, 'agent-1')).rejects.toThrow(/locked/);
    expect(mockSubmissionUpsert).not.toHaveBeenCalled();
  });

  it("refuses a village the agent isn't assigned to", async () => {
    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    mockMilkCollectionRouteStopFindMany.mockResolvedValue([]);
    await expect(submitMilkCollection(input, 'agent-1')).rejects.toThrow();
    expect(mockSubmissionUpsert).not.toHaveBeenCalled();
  });
});

describe('learning from corrected slip digits', () => {
  it('counts only a real misread of the whole litres', () => {
    expect(digitCorrectionFrom('८', 7.25)).toEqual({ aiRead: '८', corrected: '7' });
    expect(digitCorrectionFrom('8', 4)).toEqual({ aiRead: '8', corrected: '4' });
    expect(digitCorrectionFrom('४', 4.5)).toBeNull(); // read right; only the tally changed
    expect(digitCorrectionFrom('', 4)).toBeNull(); // nothing was read
    expect(digitCorrectionFrom(undefined, 4)).toBeNull(); // typed by hand, not scanned
  });

  it('remembers the correction once the entry is saved', async () => {
    mockUserFindUnique.mockResolvedValue({ role: 'admin' });
    mockFarmerFindUnique.mockResolvedValue({
      id: 'farmer-1',
      name: 'Asha',
      nameHi: 'आशा',
      villageId: 'village-1',
      isActive: true,
      village: { id: 'village-1', isActive: true },
    });
    mockMilkCollectionUpsert.mockResolvedValue({ id: 'collection-1' });
    mockCorrectionCreate.mockResolvedValue({});

    await saveMilkCollection(
      { villageId: 'village-1', farmerId: 'farmer-1', collectionDate: '2026-06-04', deliverySession: 'morning', quantity: 7, aiWhole: '८' },
      'admin-1',
    );
    expect(mockCorrectionCreate).toHaveBeenCalledWith({ data: { villageId: 'village-1', aiRead: '८', corrected: '7' } });
    expect(mockMilkCollectionUpsert.mock.invocationCallOrder[0]).toBeLessThan(mockCorrectionCreate.mock.invocationCallOrder[0]);
  });

  it('never fails a save because the correction could not be stored', async () => {
    mockUserFindUnique.mockResolvedValue({ role: 'admin' });
    mockFarmerFindUnique.mockResolvedValue({
      id: 'farmer-1',
      name: 'Asha',
      nameHi: 'आशा',
      villageId: 'village-1',
      isActive: true,
      village: { id: 'village-1', isActive: true },
    });
    mockMilkCollectionUpsert.mockResolvedValue({ id: 'collection-1' });
    mockCorrectionCreate.mockRejectedValue(new Error('db down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      saveMilkCollection(
        { villageId: 'village-1', farmerId: 'farmer-1', collectionDate: '2026-06-04', deliverySession: 'morning', quantity: 7, aiWhole: '८' },
        'admin-1',
      ),
    ).resolves.toMatchObject({ id: 'collection-1' });
    warn.mockRestore();
  });

  it("summarises the village's most frequent recent corrections", async () => {
    mockCorrectionFindMany.mockResolvedValue([
      { aiRead: '८', corrected: '7' },
      { aiRead: '२', corrected: '8' },
      { aiRead: '८', corrected: '7' },
      { aiRead: '८', corrected: '7' },
      { aiRead: '२', corrected: '8' },
      { aiRead: '9', corrected: '1' },
    ]);
    expect(await getRecentDigitCorrections('village-1')).toEqual([
      { aiRead: '८', corrected: '7', count: 3 },
      { aiRead: '२', corrected: '8', count: 2 },
      { aiRead: '9', corrected: '1', count: 1 },
    ]);
    expect(mockCorrectionFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ villageId: 'village-1' }) }));
  });
});

describe('getUsualQuantities', () => {
  const entry = (farmerId: string, deliverySession: string, quantity: number) => ({ farmerId, deliverySession, quantity: new Prisma.Decimal(quantity) });

  it("gives each farmer's median milk per shift over the previous 3 weeks", async () => {
    mockUserFindUnique.mockResolvedValue({ role: 'admin' });
    mockMilkCollectionFindMany.mockResolvedValue([
      entry('f1', 'morning', 4),
      entry('f1', 'morning', 4.5),
      entry('f1', 'morning', 12), // one odd day doesn't move the median
      entry('f1', 'evening', 3),
      entry('f1', 'evening', 3), // only 2 evenings: too little to go on
    ]);

    const result = await getUsualQuantities('village-1', '2026-06-04', 'admin-1');
    expect(result.items).toEqual([{ farmerId: 'f1', morning: 4.5, evening: null }]);
    expect(mockMilkCollectionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          villageId: 'village-1',
          collectionDate: { gte: new Date('2026-05-14'), lt: new Date('2026-06-04') },
          quantity: { gt: 0 },
        },
      }),
    );
  });

  it("refuses an agent asking about a village that isn't theirs", async () => {
    mockUserFindUnique.mockResolvedValue({ role: 'delivery_agent' });
    mockMilkCollectionRouteStopFindMany.mockResolvedValue([{ villageId: 'other-village', deliverySession: 'morning' }]);
    await expect(getUsualQuantities('village-1', '2026-06-04', 'agent-1')).rejects.toThrow(/assigned/);
  });
});
