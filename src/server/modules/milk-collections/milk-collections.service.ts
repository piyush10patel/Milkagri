import { addDays, businessToday, dateOnly, daysBetween } from '../../lib/businessDate.js';
import { digitValue } from '../../lib/devanagariDigits.js';
import { prisma } from '../../index.js';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors.js';
import type {
  AssignCollectionRouteAgentsInput,
  CollectionRouteManifestQuery,
  CreateFarmerInput,
  CreateVillageStopInput,
  CreateVillageInput,
  SaveCollectionRouteStopsInput,
  SaveMilkCollectionInput,
  SubmitMilkCollectionInput,
  SaveMilkVehicleLoadInput,
  SaveMilkVehicleShiftLoadInput,
  SaveVillageIndividualCollectionInput,
  UpdateFarmerInput,
  UpdateVillageStopInput,
} from './milk-collections.types.js';

function prismaAny() {
  return prisma as any;
}

function formatAssignedAgents(
  route: { routeAgents?: Array<{ user: { name: string; role?: string; isActive?: boolean } }> },
) {
  return (route.routeAgents ?? [])
    .filter((assignment) => (assignment.user.isActive ?? true) && (assignment.user.role ?? 'delivery_agent') === 'delivery_agent')
    .map((assignment) => assignment.user.name);
}

async function assertValidCollectionAgentIds(agentIds: string[]) {
  if (agentIds.length === 0) return;

  const agents = await prisma.user.findMany({
    where: { id: { in: agentIds }, isActive: true },
    select: { id: true, name: true, role: true, agentRoles: true },
  });
  const agentMap = new Map(agents.map((agent) => [agent.id, agent]));

  for (const agentId of agentIds) {
    const agent = agentMap.get(agentId);
    if (!agent) {
      throw new NotFoundError(`Agent not found or inactive: ${agentId}`);
    }
    if (agent.role !== 'delivery_agent') {
      throw new ValidationError('Only delivery agents can be assigned to collection routes');
    }
    if (!agent.agentRoles.includes('collection')) {
      throw new ValidationError(
        `${agent.name} does not have the Milk collection role. Give it to them under Employees & job roles first.`,
      );
    }
  }
}

function villageSessionKey(villageId: string, deliverySession: 'morning' | 'evening') {
  return `${villageId}:${deliverySession}`;
}

async function getAgentAssignedVillageSessionSet(userId: string): Promise<Set<string>> {
  const stops = await prismaAny().milkCollectionRouteStop.findMany({
    where: {
      route: {
        routeAgents: { some: { userId } },
      },
    },
    select: { villageId: true, deliverySession: true },
  });

  return new Set(stops.map((stop: any) => villageSessionKey(stop.villageId, stop.deliverySession)));
}

async function assertAgentCanRecordVillageCollection(
  userId: string,
  villageId: string,
  deliverySession: 'morning' | 'evening',
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (!user) throw new NotFoundError('User not found');
  if (user.role !== 'delivery_agent') return;

  const assigned = await getAgentAssignedVillageSessionSet(userId);
  if (!assigned.has(villageSessionKey(villageId, deliverySession))) {
    throw new ValidationError('You can only record milk for villages assigned to your collection route and shift');
  }
}

type AgentDashboardVillage = {
  villageId: string;
  villageName: string;
  deliverySession: 'morning' | 'evening';
  farmers: Array<{ id: string; name: string }>;
};

export async function listVillages() {
  const [villages, allStops, stopFarmers, villageFarmers] = await Promise.all([
    prisma.village.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    }),
    prisma.villageCollectionStop.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    }),
    prisma.villageCollectionStopFarmer.findMany({
      include: {
        farmer: {
          select: { id: true, name: true, isActive: true },
        },
      },
    }),
    prisma.farmer.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    }),
  ]);

  const villageFarmersMap: Record<string, any[]> = {};
  for (const f of villageFarmers) {
    if (f.villageId) {
      const vId = f.villageId.toString();
      if (!villageFarmersMap[vId]) villageFarmersMap[vId] = [];
      villageFarmersMap[vId].push(f);
    }
  }

  const stopFarmersMap: Record<string, any[]> = {};
  for (const sf of stopFarmers) {
    if (sf.stopId) {
      const sId = sf.stopId.toString();
      if (!stopFarmersMap[sId]) stopFarmersMap[sId] = [];
      stopFarmersMap[sId].push(sf);
    }
  }

  const stopsMap: Record<string, any[]> = {};
  for (const stop of allStops) {
    if (stop.villageId) {
      const vId = stop.villageId.toString();
      if (!stopsMap[vId]) stopsMap[vId] = [];
      stopsMap[vId].push({
        ...stop,
        farmers: stopFarmersMap[stop.id.toString()] ?? [],
      });
    }
  }

  return villages.map(v => ({
    ...v,
    stops: stopsMap[v.id.toString()] ?? [],
    farmers: villageFarmersMap[v.id.toString()] ?? [],
  }));
}

export async function listCollectionRoutes() {
  return prisma.route.findMany({
    where: { isActive: true, routeType: 'collection' },
    select: {
      id: true,
      name: true,
      routeAgents: {
        include: {
          user: {
            select: { id: true, name: true, role: true, isActive: true },
          },
        },
      },
    },
    orderBy: { name: 'asc' },
  }).then((routes) =>
    routes.map((route) => ({
      id: route.id,
      name: route.name,
      agentIds: route.routeAgents
        .filter((assignment) => assignment.user.isActive && assignment.user.role === 'delivery_agent')
        .map((assignment) => assignment.user.id),
      agentNames: formatAssignedAgents(route),
    })),
  );
}

async function getVillageRouteAssignmentsByDate(_targetDate: Date) {
  const routeStops = await prisma.milkCollectionRouteStop.findMany({
    select: {
      villageId: true,
      deliverySession: true,
      route: {
        select: {
          id: true,
          name: true,
          routeAgents: {
            select: {
              user: {
                select: { id: true, name: true, role: true, isActive: true },
              },
            },
          },
        },
      },
    },
  });

  const byVillageAndSession = new Map<
    string,
    { routeId: string; routeName: string; agentNames: string[]; deliverySession: 'morning' | 'evening' }
  >();

  for (const stop of routeStops) {
    byVillageAndSession.set(villageSessionKey(stop.villageId, stop.deliverySession), {
      routeId: stop.route.id,
      routeName: stop.route.name,
      agentNames: formatAssignedAgents(stop.route),
      deliverySession: stop.deliverySession,
    });
  }

  return { byVillageAndSession };
}

export async function getCollectionRouteStops(
  routeId: string,
  deliverySession: 'morning' | 'evening',
) {
  const route = await prisma.route.findUnique({
    where: { id: routeId },
    select: {
      id: true,
      name: true,
      isActive: true,
      routeAgents: {
        include: {
          user: {
            select: { id: true, name: true, role: true, isActive: true },
          },
        },
      },
    },
  });
  if (!route) throw new NotFoundError('Route not found');

  const stops = await prisma.milkCollectionRouteStop.findMany({
    where: { routeId, deliverySession },
    include: {
      villageStop: {
        select: {
          id: true,
          name: true,
          isActive: true,
          farmers: {
            select: {
              farmer: {
                select: { id: true, name: true, isActive: true },
              },
            },
          },
        },
      },
      farmers: {
        select: {
          farmerId: true,
          farmer: {
            select: { id: true, name: true, isActive: true },
          },
        },
      },
      village: {
        select: {
          id: true,
          name: true,
          isActive: true,
        },
      },
    },
    orderBy: { sequenceOrder: 'asc' },
  });

  const villageIds = new Set<string>();
  for (const s of stops) {
    if (s.villageId) villageIds.add(s.villageId.toString());
  }

  const villageFarmersMap: Record<string, any[]> = {};
  if (villageIds.size > 0) {
    const vFarmers = await prisma.farmer.findMany({
      where: {
        villageId: { in: Array.from(villageIds) },
        isActive: true,
      },
      select: { id: true, name: true, villageId: true },
      orderBy: { name: 'asc' },
    });
    for (const f of vFarmers) {
      if (f.villageId) {
        const vId = f.villageId.toString();
        if (!villageFarmersMap[vId]) villageFarmersMap[vId] = [];
        villageFarmersMap[vId].push({ id: f.id, name: f.name });
      }
    }
  }

  return {
    route: {
      id: route.id,
      name: route.name,
      isActive: route.isActive,
      agentIds: route.routeAgents
        .filter((assignment) => assignment.user.isActive && assignment.user.role === 'delivery_agent')
        .map((assignment) => assignment.user.id),
      agentNames: formatAssignedAgents(route),
    },
    deliverySession,
    stops: stops.map((stop: any) => ({
      id: stop.id,
      villageStopId: stop.villageStopId,
      stopName: stop.villageStop?.name ?? `${stop.village.name} Main`,
      villageId: stop.villageId,
      villageName: stop.village.name,
      sequenceOrder: stop.sequenceOrder,
      farmerIds: stop.farmers.map((stopFarmer: any) => stopFarmer.farmerId),
      defaultFarmerIds:
        stop.villageStop?.farmers?.length
          ? stop.villageStop.farmers
              .map((stopFarmer: any) => stopFarmer.farmer)
              .filter((farmer: any) => farmer?.isActive)
              .map((farmer: any) => farmer.id)
          : [],
      farmerNames: (() => {
        const routeStopFarmerNames = stop.farmers
          .map((stopFarmer: any) => stopFarmer.farmer)
          .filter((farmer: any) => farmer?.isActive)
          .map((farmer: any) => farmer.name);
        const villageStopFarmerNames = (stop.villageStop?.farmers ?? [])
          .map((stopFarmer: any) => stopFarmer.farmer)
          .filter((farmer: any) => farmer?.isActive)
          .map((farmer: any) => farmer.name);
        const villageFarmerNames = (villageFarmersMap[stop.villageId.toString()] ?? []).map((farmer: any) => farmer.name);

        return routeStopFarmerNames.length > 0
          ? routeStopFarmerNames
          : villageStopFarmerNames.length > 0
            ? villageStopFarmerNames
            : villageFarmerNames;
      })(),
      availableFarmers: villageFarmersMap[stop.villageId.toString()] ?? [],
    })),
  };
}

export async function saveCollectionRouteStops(input: SaveCollectionRouteStopsInput) {
  const route = await prisma.route.findUnique({
    where: { id: input.routeId },
    select: { id: true, name: true, isActive: true },
  });
  if (!route) throw new NotFoundError('Route not found');

  const sequenceOrders = input.stops.map((stop) => stop.sequenceOrder);
  if (new Set(sequenceOrders).size !== sequenceOrders.length) {
    throw new ValidationError('Duplicate sequence orders in collection route stops');
  }

  const villageStopIds = Array.from(new Set(input.stops.map((stop) => stop.villageStopId).filter(Boolean) as string[]));
  const explicitVillageIds = Array.from(new Set(input.stops.map((stop) => stop.villageId).filter(Boolean) as string[]));

  const [villageStops, explicitVillages] = await Promise.all([
    villageStopIds.length > 0
      ? prismaAny().villageCollectionStop.findMany({
          where: { id: { in: villageStopIds } },
          select: { id: true, villageId: true, isActive: true, name: true },
        })
      : Promise.resolve([]),
    explicitVillageIds.length > 0
      ? prisma.village.findMany({
          where: { id: { in: explicitVillageIds } },
          select: { id: true, isActive: true, name: true },
        })
      : Promise.resolve([]),
  ]);

  if (villageStops.length !== villageStopIds.length) {
    throw new NotFoundError('One or more village stops were not found');
  }

  if (explicitVillages.length !== explicitVillageIds.length) {
    throw new NotFoundError('One or more villages were not found');
  }

  const villageStopMap = new Map<string, any>(villageStops.map((stop: any) => [stop.id, stop]));
  const explicitVillageMap = new Map<string, any>(explicitVillages.map((village: any) => [village.id, village]));
  const preparedStops = input.stops.map((stop) => {
    const villageStop = stop.villageStopId ? villageStopMap.get(stop.villageStopId) : null;
    const villageId = villageStop?.villageId ?? stop.villageId;
    if (!villageId) throw new ValidationError('Village or village stop is required');

    const explicitVillage = explicitVillageMap.get(villageId);
    if (villageStop && !villageStop.isActive) {
      throw new ValidationError('Inactive village stops cannot be added to collection route');
    }
    if (!villageStop && explicitVillage && !explicitVillage.isActive) {
      throw new ValidationError('Inactive villages cannot be added to collection route');
    }
    if (stop.villageId && villageStop && villageStop.villageId !== stop.villageId) {
      throw new ValidationError('Selected village stop must belong to the selected village');
    }

    return {
      villageId,
      villageStopId: villageStop?.id ?? null,
      sequenceOrder: stop.sequenceOrder,
      farmerIds: Array.from(new Set(stop.farmerIds ?? [])),
    };
  });

  const villageAssignmentKeys = preparedStops.map((stop) => stop.villageId);
  if (new Set(villageAssignmentKeys).size !== villageAssignmentKeys.length) {
    throw new ValidationError('Duplicate villages in collection route stops');
  }

  const assignedVillageIds = Array.from(new Set(preparedStops.map((stop) => stop.villageId)));
  if (assignedVillageIds.length > 0) {
    const conflictingStops = await prismaAny().milkCollectionRouteStop.findMany({
      where: {
        deliverySession: input.deliverySession,
        villageId: { in: assignedVillageIds },
        routeId: { not: input.routeId },
      },
      include: {
        village: { select: { id: true, name: true } },
        villageStop: { select: { id: true, name: true } },
        route: { select: { id: true, name: true } },
      },
    });

    if (conflictingStops.length > 0) {
      const details = conflictingStops
        .map((stop: any) => `${stop.village?.name ?? stop.villageStop?.name ?? 'Unknown village'} -> ${stop.route.name}`)
        .join(', ');
      throw new ValidationError(
        `Each village can be assigned to only one collection route per shift. Conflicts: ${details}`,
      );
    }
  }

  const allFarmerIds = preparedStops.flatMap((stop) => stop.farmerIds);
  if (allFarmerIds.length > 0) {
    const uniqueFarmerIds = Array.from(new Set(allFarmerIds));
    const farmers = await prisma.farmer.findMany({
      where: { id: { in: uniqueFarmerIds } },
      select: { id: true, villageId: true, isActive: true },
    });
    if (farmers.length !== uniqueFarmerIds.length) {
      throw new NotFoundError('One or more selected farmers were not found');
    }
    const farmerMap = new Map(farmers.map((farmer) => [farmer.id, farmer]));
    for (const stop of preparedStops) {
      for (const farmerId of stop.farmerIds) {
        const farmer = farmerMap.get(farmerId);
        if (!farmer) throw new NotFoundError('One or more selected farmers were not found');
        if (!farmer.isActive) throw new ValidationError('Inactive farmers cannot be assigned to route stops');
        if (farmer.villageId !== stop.villageId) {
          throw new ValidationError('Selected farmers must belong to the same village as the stop');
        }
      }
    }
  }

  const uniqueAgentIds = Array.from(new Set(input.agentIds ?? []));
  await assertValidCollectionAgentIds(uniqueAgentIds);

  await prisma.$transaction(async (tx) => {
    if (input.agentIds !== undefined) {
      await tx.routeAgent.deleteMany({ where: { routeId: input.routeId } });
      if (uniqueAgentIds.length > 0) {
        await tx.routeAgent.createMany({
          data: uniqueAgentIds.map((userId) => ({ routeId: input.routeId, userId })),
        });
      }
    }

    await (tx as any).milkCollectionRouteStop.deleteMany({
      where: { routeId: input.routeId, deliverySession: input.deliverySession },
    });

    if (preparedStops.length > 0) {
      for (const stop of preparedStops) {
        const createdStop = await (tx as any).milkCollectionRouteStop.create({
          data: {
            routeId: input.routeId,
            villageId: stop.villageId,
            villageStopId: stop.villageStopId,
            deliverySession: input.deliverySession,
            sequenceOrder: stop.sequenceOrder,
          },
        });

        if (stop.farmerIds.length > 0) {
          await (tx as any).milkCollectionRouteStopFarmer.createMany({
            data: stop.farmerIds.map((farmerId) => ({
              stopId: createdStop.id,
              farmerId,
            })),
          });
        }
      }
    }
  });

  return getCollectionRouteStops(input.routeId, input.deliverySession);
}

export async function assignCollectionRouteAgents(input: AssignCollectionRouteAgentsInput) {
  const route = await prisma.route.findUnique({ where: { id: input.routeId } });
  if (!route) throw new NotFoundError('Route not found');

  const uniqueAgentIds = Array.from(new Set(input.agentIds));
  await assertValidCollectionAgentIds(uniqueAgentIds);

  await prisma.$transaction(async (tx) => {
    await tx.routeAgent.deleteMany({ where: { routeId: input.routeId } });
    if (uniqueAgentIds.length > 0) {
      await tx.routeAgent.createMany({
        data: uniqueAgentIds.map((userId) => ({ routeId: input.routeId, userId })),
      });
    }
  });

  const updated = await prisma.route.findUnique({
    where: { id: input.routeId },
    select: {
      id: true,
      name: true,
      routeAgents: {
        include: {
          user: {
            select: { id: true, name: true, role: true, isActive: true },
          },
        },
      },
    },
  });

  if (!updated) throw new NotFoundError('Route not found');

  return {
    routeId: updated.id,
    routeName: updated.name,
    agentIds: updated.routeAgents
      .filter((assignment) => assignment.user.isActive && assignment.user.role === 'delivery_agent')
      .map((assignment) => assignment.user.id),
    agentNames: formatAssignedAgents(updated),
  };
}

export async function getCollectionRouteManifest(query: CollectionRouteManifestQuery) {
  const route = await prisma.route.findUnique({
    where: { id: query.routeId },
    select: {
      id: true,
      name: true,
      routeAgents: {
        include: {
          user: {
            select: { id: true, name: true, role: true, isActive: true },
          },
        },
      },
    },
  });
  if (!route) throw new NotFoundError('Route not found');

  const stops = await prismaAny().milkCollectionRouteStop.findMany({
    where: {
      routeId: query.routeId,
      deliverySession: query.deliverySession,
    },
    include: {
      villageStop: {
        select: {
          id: true,
          name: true,
          latitude: true,
          longitude: true,
          farmers: {
            include: {
              farmer: {
                select: { id: true, name: true, isActive: true },
              },
            },
          },
        },
      },
      farmers: {
        include: {
          farmer: {
            select: { id: true, name: true, isActive: true },
          },
        },
      },
      village: {
        select: {
          id: true,
          name: true,
          farmers: {
            where: { isActive: true },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          },
        },
      },
    },
    orderBy: { sequenceOrder: 'asc' },
  });

  return {
    routeId: route.id,
    routeName: route.name,
    agentNames: formatAssignedAgents(route),
    date: query.date,
    deliverySession: query.deliverySession,
    totalStops: stops.length,
    stops: stops.map((stop: any) => {
      const routeStopFarmerNames = stop.farmers
        .map((stopFarmer: any) => stopFarmer.farmer)
        .filter((farmer: any) => farmer?.isActive)
        .map((farmer: any) => farmer.name);
      const villageStopFarmerNames = (stop.villageStop?.farmers ?? [])
        .map((stopFarmer: any) => stopFarmer.farmer)
        .filter((farmer: any) => farmer?.isActive)
        .map((farmer: any) => farmer.name);
      const villageFarmerNames = stop.village.farmers.map((farmer: any) => farmer.name);
      const mergedStopFarmerNames = Array.from(new Set([...routeStopFarmerNames, ...villageStopFarmerNames]));
      const farmerNames = mergedStopFarmerNames.length > 0 ? mergedStopFarmerNames : villageFarmerNames;

      return {
        sequenceOrder: stop.sequenceOrder,
        villageStopId: stop.villageStopId,
        stopName: stop.villageStop?.name ?? `${stop.village.name} Main`,
        villageId: stop.villageId,
        villageName: stop.village.name,
        latitude:
          stop.villageStop?.latitude !== null && stop.villageStop?.latitude !== undefined
            ? Number(stop.villageStop.latitude)
            : null,
        longitude:
          stop.villageStop?.longitude !== null && stop.villageStop?.longitude !== undefined
            ? Number(stop.villageStop.longitude)
            : null,
        farmerNames,
        farmerCount: farmerNames.length,
      };
    }),
  };
}

export async function createVillage(input: CreateVillageInput) {
  const name = input.name.trim();
  const existing = await prisma.village.findFirst({
    where: { name: { equals: name, mode: 'insensitive' } },
  });

  if (existing) throw new ConflictError('Village already exists');

  return prisma.village.create({ data: { name } });
}

export async function deleteVillage(id: string) {
  const existing = await prisma.village.findUnique({
    where: { id },
    include: {
      _count: {
        select: {
          milkCollections: true,
          individualCollections: true,
          vehicleLoads: true,
        },
      },
    },
  });
  if (!existing) throw new NotFoundError('Village not found');

  const hasRecords =
    existing._count.milkCollections > 0 ||
    existing._count.individualCollections > 0 ||
    existing._count.vehicleLoads > 0;

  if (hasRecords) {
    await prisma.village.update({
      where: { id },
      data: { isActive: false },
    });
    return { id, mode: 'deactivated' as const };
  }

  // Hard delete — cascade will remove stops, stop-farmers, route-stops
  await prisma.village.delete({ where: { id } });
  return { id, mode: 'deleted' as const };
}

export async function createVillageStop(input: CreateVillageStopInput) {
  const village = await prisma.village.findUnique({ where: { id: input.villageId } });
  if (!village) throw new NotFoundError('Village not found');

  const name = input.name.trim();
  const existing = await prismaAny().villageCollectionStop.findFirst({
    where: {
      villageId: input.villageId,
      name: { equals: name, mode: 'insensitive' },
    },
  });
  if (existing) throw new ConflictError('Stop already exists for this village');

  const uniqueFarmerIds = Array.from(new Set(input.farmerIds ?? []));
  if (uniqueFarmerIds.length > 0) {
    const farmers = await prisma.farmer.findMany({
      where: { id: { in: uniqueFarmerIds } },
      select: { id: true, villageId: true, isActive: true },
    });
    if (farmers.length !== uniqueFarmerIds.length) {
      throw new NotFoundError('One or more selected farmers were not found');
    }
    const invalid = farmers.find((farmer) => !farmer.isActive || farmer.villageId !== input.villageId);
    if (invalid) {
      throw new ValidationError('Selected farmers must be active and belong to the selected village');
    }
  }

  return prisma.$transaction(async (tx) => {
    const stop = await (tx as any).villageCollectionStop.create({
      data: {
        villageId: input.villageId,
        name,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
      },
    });
    if (uniqueFarmerIds.length > 0) {
      await (tx as any).villageCollectionStopFarmer.createMany({
        data: uniqueFarmerIds.map((farmerId) => ({
          stopId: stop.id,
          farmerId,
        })),
      });
    }
    return stop;
  });
}

export async function updateVillageStop(id: string, input: UpdateVillageStopInput) {
  const existing = await prismaAny().villageCollectionStop.findUnique({
    where: { id },
    include: { _count: { select: { routeStops: true } } },
  });
  if (!existing) throw new NotFoundError('Village stop not found');

  if (input.name !== undefined) {
    const duplicate = await prismaAny().villageCollectionStop.findFirst({
      where: {
        villageId: existing.villageId,
        id: { not: id },
        name: { equals: input.name.trim(), mode: 'insensitive' },
      },
    });
    if (duplicate) throw new ConflictError('Stop already exists for this village');
  }

  if (input.farmerIds !== undefined) {
    const uniqueFarmerIds = Array.from(new Set(input.farmerIds));
    if (uniqueFarmerIds.length > 0) {
      const farmers = await prisma.farmer.findMany({
        where: { id: { in: uniqueFarmerIds } },
        select: { id: true, villageId: true, isActive: true },
      });
      if (farmers.length !== uniqueFarmerIds.length) {
        throw new NotFoundError('One or more selected farmers were not found');
      }
      const invalid = farmers.find((farmer) => !farmer.isActive || farmer.villageId !== existing.villageId);
      if (invalid) {
        throw new ValidationError('Selected farmers must be active and belong to the same village');
      }
    }
  }

  return prisma.$transaction(async (tx) => {
    const stop = await (tx as any).villageCollectionStop.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
        ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    if (input.farmerIds !== undefined) {
      await (tx as any).villageCollectionStopFarmer.deleteMany({ where: { stopId: id } });
      const uniqueFarmerIds = Array.from(new Set(input.farmerIds));
      if (uniqueFarmerIds.length > 0) {
        await (tx as any).villageCollectionStopFarmer.createMany({
          data: uniqueFarmerIds.map((farmerId) => ({ stopId: id, farmerId })),
        });
      }
    }

    return stop;
  });
}

export async function deleteVillageStop(id: string) {
  const existing = await prismaAny().villageCollectionStop.findUnique({
    where: { id },
    include: { _count: { select: { routeStops: true } } },
  });
  if (!existing) throw new NotFoundError('Village stop not found');

  if (existing._count.routeStops > 0) {
    await prismaAny().villageCollectionStop.update({
      where: { id },
      data: { isActive: false },
    });
    return { id, mode: 'deactivated' as const };
  }

  await prismaAny().villageCollectionStop.delete({ where: { id } });
  return { id, mode: 'deleted' as const };
}

export async function createFarmer(input: CreateFarmerInput) {
  const village = await prisma.village.findUnique({ where: { id: input.villageId } });
  if (!village) throw new NotFoundError('Village not found');

  const name = input.name.trim();
  const existing = await prisma.farmer.findFirst({
    where: {
      villageId: input.villageId,
      name: { equals: name, mode: 'insensitive' },
    },
  });

  if (existing) throw new ConflictError('Farmer already exists for this village');

  return prisma.farmer.create({
    data: {
      villageId: input.villageId,
      name,
      nameHi: input.nameHi ?? null,
    },
  });
}

export async function updateFarmer(id: string, input: UpdateFarmerInput) {
  const existing = await prisma.farmer.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('Farmer not found');

  const data: { name?: string; nameHi?: string | null; isActive?: boolean } = {};

  if (input.name !== undefined) {
    const name = input.name.trim();
    const duplicate = await prisma.farmer.findFirst({
      where: {
        villageId: existing.villageId,
        id: { not: id },
        name: { equals: name, mode: 'insensitive' },
      },
    });

    if (duplicate) throw new ConflictError('Farmer already exists for this village');
    data.name = name;
  }

  if (input.nameHi !== undefined) {
    data.nameHi = input.nameHi;
  }

  if (input.isActive !== undefined) {
    data.isActive = input.isActive;
  }

  return prisma.farmer.update({
    where: { id },
    data,
  });
}

export async function deleteFarmer(id: string) {
  const existing = await prisma.farmer.findUnique({
    where: { id },
    include: {
      _count: { select: { milkCollections: true } },
    },
  });
  if (!existing) throw new NotFoundError('Farmer not found');

  if (existing._count.milkCollections > 0) {
    await prisma.farmer.update({
      where: { id },
      data: { isActive: false },
    });
    return { id, mode: 'deactivated' as const };
  }

  await prisma.farmer.delete({ where: { id } });
  return { id, mode: 'deleted' as const };
}

/** Field staff can enter or change today and the previous days in this window (a rolling 3 days). */
export const EDIT_WINDOW_DAYS = 3;
/** Roles that may still correct a locked day. */
const LOCK_EXEMPT_ROLES = new Set(['admin', 'super_admin']);

/** True once a collection day has left the edit window and gone to billing. */
export function isCollectionDateLocked(collectionDate: string, today: string = businessToday()): boolean {
  return daysBetween(collectionDate, today) >= EDIT_WINDOW_DAYS;
}

/** First date (YYYY-MM-DD) still open for entry. */
export function firstOpenCollectionDate(today: string = businessToday()): string {
  return addDays(today, -(EDIT_WINDOW_DAYS - 1));
}

function formatDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Entries can be made for today and the previous EDIT_WINDOW_DAYS - 1 days.
 * After that the day is locked and belongs to billing; only an admin can
 * still correct it. No one can record a day that hasn't happened yet.
 */
async function assertCollectionDateEditable(userId: string, collectionDate: string) {
  const today = businessToday();
  if (daysBetween(collectionDate, today) < 0) {
    throw new ValidationError("You can't record milk for a future date.");
  }
  if (!isCollectionDateLocked(collectionDate, today)) return;

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (user && LOCK_EXEMPT_ROLES.has(user.role)) return;
  throw new ValidationError(
    `Entries for ${formatDay(collectionDate)} are locked — they are more than ${EDIT_WINDOW_DAYS} days old and have gone to billing. Ask an admin to correct them.`,
  );
}

/** A slip's written name is usable as a Hindi name only if it is purely Devanagari. */
export function hindiNameFromSlip(slipName: string | undefined): string | null {
  const name = slipName?.replace(/\s+/g, ' ').trim() ?? '';
  if (!name || !/[\u0900-\u097F]/.test(name)) return null;
  if (!/^[\u0900-\u097F\u200C\u200D .]+$/.test(name)) return null;
  return name;
}

export async function saveMilkCollection(input: SaveMilkCollectionInput, userId: string) {
  await assertCollectionDateEditable(userId, input.collectionDate);
  await assertAgentCanRecordVillageCollection(userId, input.villageId, input.deliverySession);

  const farmer = await prisma.farmer.findUnique({
    where: { id: input.farmerId },
    include: { village: true },
  });

  if (!farmer) throw new NotFoundError('Farmer not found');
  if (farmer.villageId !== input.villageId) throw new ValidationError('Selected farmer does not belong to the selected village');
  if (!farmer.village.isActive) throw new ValidationError('Cannot record collection for an inactive village');
  if (!farmer.isActive) throw new ValidationError('Cannot record collection for an inactive farmer');

  const collectionDate = new Date(input.collectionDate);

  // Saving 0 clears the farmer's entry for that shift — how an agent removes
  // a number typed by mistake (agents can't use the admin delete).
  if (input.quantity === 0) {
    const { count } = await prisma.milkCollection.deleteMany({
      where: { farmerId: input.farmerId, collectionDate, deliverySession: input.deliverySession },
    });
    return { cleared: true as const, farmerId: input.farmerId, removed: count };
  }

  const learnedHindiName = !farmer.nameHi ? hindiNameFromSlip(input.slipName) : null;
  if (learnedHindiName) {
    // Only fills an empty name, so an admin's own spelling is never overwritten.
    await prisma.farmer.updateMany({ where: { id: farmer.id, nameHi: null }, data: { nameHi: learnedHindiName } });
  }

  const saved = await prisma.milkCollection.upsert({
    where: {
      farmerId_collectionDate_deliverySession: {
        farmerId: input.farmerId,
        collectionDate,
        deliverySession: input.deliverySession,
      },
    },
    update: {
      villageId: input.villageId,
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      recordedBy: userId,
    },
    create: {
      villageId: input.villageId,
      farmerId: input.farmerId,
      collectionDate,
      deliverySession: input.deliverySession,
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      recordedBy: userId,
    },
    include: {
      village: true,
      farmer: true,
      recorder: { select: { id: true, name: true } },
    },
  });
  // Only once the entry is saved, so a retried upload isn't counted twice.
  await rememberDigitCorrection(input.villageId, input.aiWhole, input.quantity);
  return saved;
}

export async function saveVillageIndividualCollection(input: SaveVillageIndividualCollectionInput, userId: string) {
  await assertCollectionDateEditable(userId, input.collectionDate);
  await assertAgentCanRecordVillageCollection(userId, input.villageId, input.deliverySession);

  const village = await prisma.village.findUnique({ where: { id: input.villageId } });
  if (!village) throw new NotFoundError('Village not found');
  if (!village.isActive) throw new ValidationError('Cannot record individual collection for an inactive village');

  const collectionDate = new Date(input.collectionDate);

  return prisma.villageIndividualCollection.upsert({
    where: {
      villageId_collectionDate_deliverySession: {
        villageId: input.villageId,
        collectionDate,
        deliverySession: input.deliverySession,
      },
    },
    update: {
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      recordedBy: userId,
    },
    create: {
      villageId: input.villageId,
      collectionDate,
      deliverySession: input.deliverySession,
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      recordedBy: userId,
    },
    include: {
      village: true,
      recorder: { select: { id: true, name: true } },
    },
  });
}

export async function saveMilkVehicleLoad(input: SaveMilkVehicleLoadInput, userId: string) {
  const village = await prisma.village.findUnique({ where: { id: input.villageId } });
  if (!village) throw new NotFoundError('Village not found');
  if (!village.isActive) throw new ValidationError('Cannot record vehicle load for an inactive village');

  const loadDate = new Date(input.loadDate);

  return prisma.milkVehicleLoad.upsert({
    where: {
      villageId_loadDate_deliverySession_milkType: {
        villageId: input.villageId,
        loadDate,
        deliverySession: input.deliverySession,
        milkType: input.milkType,
      },
    },
    update: {
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      recordedBy: userId,
    },
    create: {
      villageId: input.villageId,
      loadDate,
      deliverySession: input.deliverySession,
      milkType: input.milkType,
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      recordedBy: userId,
    },
    include: {
      village: true,
      recorder: { select: { id: true, name: true } },
    },
  });
}

export async function saveMilkVehicleShiftLoad(input: SaveMilkVehicleShiftLoadInput, userId: string) {
  const loadDate = new Date(input.loadDate);

  return prisma.milkVehicleShiftLoad.upsert({
    where: {
      loadDate_deliverySession_milkType: {
        loadDate,
        deliverySession: input.deliverySession,
        milkType: input.milkType,
      },
    },
    update: {
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      recordedBy: userId,
    },
    create: {
      loadDate,
      deliverySession: input.deliverySession,
      milkType: input.milkType,
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      recordedBy: userId,
    },
    include: {
      recorder: { select: { id: true, name: true } },
    },
  });
}

export async function deleteMilkCollection(id: string, userId: string) {
  const existing = await prisma.milkCollection.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('Milk collection entry not found');
  await assertCollectionDateEditable(userId, dateOnly(existing.collectionDate));

  await prisma.milkCollection.delete({ where: { id } });
  return { id };
}

export async function deleteVillageIndividualCollection(id: string, userId: string) {
  const existing = await prisma.villageIndividualCollection.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('Village individual collection record not found');
  await assertCollectionDateEditable(userId, dateOnly(existing.collectionDate));
  await prisma.villageIndividualCollection.delete({ where: { id } });
  return { id };
}

export async function deleteMilkVehicleShiftLoad(id: string) {
  const existing = await prisma.milkVehicleShiftLoad.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('Vehicle shift load record not found');
  await prisma.milkVehicleShiftLoad.delete({ where: { id } });
  return { id };
}

export async function getAgentCollectionDashboard(userId: string, date: string) {
  const [user, deliveryRoutes, rawRoutes, entries, individualCollections] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    }),
    prisma.route.findMany({
      where: {
        isActive: true,
        routeType: 'delivery',
        routeAgents: { some: { userId } },
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.route.findMany({
      where: {
        isActive: true,
        routeAgents: { some: { userId } },
        OR: [
          { routeType: 'collection' },
          { collectionRouteStops: { some: {} } },
        ],
      },
      select: {
        id: true,
        name: true,
        collectionRouteStops: {
          select: {
            id: true,
            villageId: true,
            deliverySession: true,
            village: {
              select: { id: true, name: true },
            },
            villageStop: {
              select: {
                farmers: {
                  select: {
                    farmer: {
                      select: { id: true, name: true, isActive: true },
                    },
                  },
                },
              },
            },
            farmers: {
              select: {
                farmer: {
                  select: { id: true, name: true, isActive: true },
                },
              },
            },
          },
          orderBy: [{ deliverySession: 'asc' }, { sequenceOrder: 'asc' }],
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.milkCollection.findMany({
      where: {
        collectionDate: new Date(date),
        recordedBy: userId,
      },
      select: {
        id: true,
        villageId: true,
        farmerId: true,
        deliverySession: true,
        quantity: true,
      },
    }),
    prisma.villageIndividualCollection.findMany({
      where: {
        collectionDate: new Date(date),
        recordedBy: userId,
      },
      select: {
        id: true,
        villageId: true,
        deliverySession: true,
        quantity: true,
      },
    }),
  ]);
  if (!user) throw new NotFoundError('User not found');

  const villageIdsToFetch = new Set<string>();
  for (const r of rawRoutes) {
    for (const stop of r.collectionRouteStops) {
      if (stop.villageId) villageIdsToFetch.add(stop.villageId.toString());
    }
  }

  const villageFarmersMap: Record<string, Array<{ id: string; name: string }>> = {};
  if (villageIdsToFetch.size > 0) {
    const vFarmers = await prisma.farmer.findMany({
      where: {
        villageId: { in: Array.from(villageIdsToFetch) },
        isActive: true,
      },
      select: { id: true, name: true, villageId: true },
      orderBy: { name: 'asc' },
    });
    for (const f of vFarmers) {
      if (f.villageId) {
        const vId = f.villageId.toString();
        if (!villageFarmersMap[vId]) villageFarmersMap[vId] = [];
        villageFarmersMap[vId].push({ id: f.id, name: f.name });
      }
    }
  }

  const collectionRoutes = rawRoutes.map((route: any) => {
    const villages: AgentDashboardVillage[] = [];
    const villageMap = new Map<string, AgentDashboardVillage & { farmerIds: Set<string> }>();

    for (const stop of route.collectionRouteStops) {
      const vId = stop.villageId?.toString();
      if (!vId) continue;

      const key = `${vId}|${stop.deliverySession}`;
      if (!villageMap.has(key)) {
        villageMap.set(key, {
          villageId: vId,
          villageName: stop.village?.name ?? 'Unknown Village',
          deliverySession: stop.deliverySession,
          farmers: [],
          farmerIds: new Set<string>(),
        });
      }

      const routeStopFarmers = (stop.farmers ?? [])
        .map((sf: any) => sf.farmer)
        .filter((f: any) => f?.isActive)
        .map((f: any) => ({ id: f.id, name: f.name }));
      const villageStopFarmers = (stop.villageStop?.farmers ?? [])
        .map((sf: any) => sf.farmer)
        .filter((f: any) => f?.isActive)
        .map((f: any) => ({ id: f.id, name: f.name }));
      const explicitFarmers = [...routeStopFarmers, ...villageStopFarmers];
      const villageEntry = villageMap.get(key)!;

      for (const farmer of explicitFarmers) {
        if (villageEntry.farmerIds.has(farmer.id)) continue;
        villageEntry.farmerIds.add(farmer.id);
        villageEntry.farmers.push(farmer);
      }
    }

    for (const villageEntry of villageMap.values()) {
      for (const farmer of villageFarmersMap[villageEntry.villageId] ?? []) {
        if (villageEntry.farmerIds.has(farmer.id)) continue;
        villageEntry.farmerIds.add(farmer.id);
        villageEntry.farmers.push(farmer);
      }

      villageEntry.farmers.sort((a, b) => a.name.localeCompare(b.name));
      villages.push({
        villageId: villageEntry.villageId,
        villageName: villageEntry.villageName,
        deliverySession: villageEntry.deliverySession,
        farmers: villageEntry.farmers,
      });
    }

    return { id: route.id, name: route.name, villages };
  });

  return {
    date,
    deliveryRoutes,
    collectionRoutes,
    recordedMilkCollections: entries.map((entry) => ({
      id: entry.id,
      villageId: entry.villageId,
      farmerId: entry.farmerId,
      deliverySession: entry.deliverySession,
      quantity: Number(entry.quantity),
    })),
    recordedVillageTotals: individualCollections.map((entry) => ({
      id: entry.id,
      villageId: entry.villageId,
      deliverySession: entry.deliverySession,
      quantity: Number(entry.quantity),
    })),
  };
}

/**
 * @param agentUserId When provided, scopes the result to only the villages
 * this agent is actually assigned a collection route for — e.g. a
 * collection-only agent must not see other agents' villages/farmers/
 * entries. Admin/super_admin calls omit this and see everything, as before.
 */
export async function getMilkCollectionSummary(date: string, agentUserId?: string) {
  const targetDate = new Date(date);
  const [villages, entries, individualCollections, vehicleShiftLoads, villageRouteAssignmentsData, assignedStops] = await Promise.all([
    prismaAny().village.findMany({
      include: {
        stops: {
          where: { isActive: true },
          include: {
            farmers: {
              include: {
                farmer: {
                  select: { id: true, name: true, isActive: true },
                },
              },
            },
          },
          orderBy: { name: 'asc' },
        },
        farmers: {
          orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
        },
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    }),
    prisma.milkCollection.findMany({
      where: { collectionDate: targetDate },
      include: {
        village: true,
        farmer: true,
        recorder: { select: { id: true, name: true } },
      },
      orderBy: [
        { deliverySession: 'asc' },
        { village: { name: 'asc' } },
        { farmer: { name: 'asc' } },
      ],
    }),
    prisma.villageIndividualCollection.findMany({
      where: { collectionDate: targetDate },
      include: {
        village: true,
        recorder: { select: { id: true, name: true } },
      },
      orderBy: [
        { deliverySession: 'asc' },
        { village: { name: 'asc' } },
      ],
    }),
    prisma.milkVehicleShiftLoad.findMany({
      where: { loadDate: targetDate },
      include: {
        recorder: { select: { id: true, name: true } },
      },
      orderBy: [
        { deliverySession: 'asc' },
        { milkType: 'asc' },
      ],
    }),
    getVillageRouteAssignmentsByDate(targetDate),
    agentUserId
      ? prisma.milkCollectionRouteStop.findMany({
          where: { route: { isActive: true, routeAgents: { some: { userId: agentUserId } } } },
          select: { villageId: true },
        })
      : Promise.resolve(null),
  ]);
  const submissions = await prisma.milkCollectionSubmission.findMany({
    where: { collectionDate: targetDate },
    include: { submitter: { select: { id: true, name: true } } },
  });

  const allowedVillageIds = assignedStops ? new Set(assignedStops.map((s) => s.villageId)) : null;
  const inScope = (villageId: string) => !allowedVillageIds || allowedVillageIds.has(villageId);

  const shiftTotals = { morning: 0, evening: 0 };
  const villagesList = (villages as any[]).filter((v) => inScope(v.id));
  const scopedEntries = entries.filter((e) => inScope(e.villageId));
  const scopedIndividualCollections = individualCollections.filter((e) => inScope(e.villageId));

  const villageRows = villagesList.map((village: any) => ({
    villageId: village.id,
    villageName: village.name,
    isActive: village.isActive,
    farmerMorningQuantity: 0,
    farmerEveningQuantity: 0,
    farmerTotalQuantity: 0,
    individualMorningQuantity: 0,
    individualEveningQuantity: 0,
    individualTotalQuantity: 0,
    morningQuantity: 0,
    eveningQuantity: 0,
    totalQuantity: 0,
    morningDifference: 0,
    eveningDifference: 0,
    totalDifference: 0,
    morningRouteName: null as string | null,
    morningAgentNames: [] as string[],
    eveningRouteName: null as string | null,
    eveningAgentNames: [] as string[],
  }));

  const farmerRows = villagesList.flatMap((village: any) =>
    village.farmers.map((farmer: any) => ({
      farmerId: farmer.id,
      farmerName: farmer.name,
      farmerNameHi: farmer.nameHi ?? null,
      villageId: village.id,
      villageName: village.name,
      isActive: farmer.isActive,
      morningQuantity: 0,
      eveningQuantity: 0,
      totalQuantity: 0,
    })),
  );

  const villageRowMap = new Map(villageRows.map((row: any) => [row.villageId, row]));
  const farmerRowMap = new Map(farmerRows.map((row: any) => [row.farmerId, row]));

  for (const entry of scopedEntries) {
    const quantity = Number(entry.quantity);

    const villageRow = villageRowMap.get(entry.villageId);
    if (villageRow) {
      if (entry.deliverySession === 'morning') villageRow.farmerMorningQuantity += quantity;
      if (entry.deliverySession === 'evening') villageRow.farmerEveningQuantity += quantity;
      villageRow.farmerTotalQuantity += quantity;
    }

    const farmerRow = farmerRowMap.get(entry.farmerId);
    if (farmerRow) {
      if (entry.deliverySession === 'morning') farmerRow.morningQuantity += quantity;
      if (entry.deliverySession === 'evening') farmerRow.eveningQuantity += quantity;
      farmerRow.totalQuantity += quantity;
    }
  }

  for (const entry of scopedIndividualCollections) {
    const quantity = Number(entry.quantity);

    const villageRow = villageRowMap.get(entry.villageId);
    if (villageRow) {
      if (entry.deliverySession === 'morning') villageRow.individualMorningQuantity += quantity;
      if (entry.deliverySession === 'evening') villageRow.individualEveningQuantity += quantity;
      villageRow.individualTotalQuantity += quantity;
    }
  }

  shiftTotals.morning = 0;
  shiftTotals.evening = 0;

  for (const villageRow of villageRows) {
    // Village individual record is treated as manually recorded village total.
    // If not recorded, we fall back to farmer sum for that shift.
    const morningRecorded = villageRow.individualMorningQuantity > 0 ? villageRow.individualMorningQuantity : null;
    const eveningRecorded = villageRow.individualEveningQuantity > 0 ? villageRow.individualEveningQuantity : null;

    villageRow.morningQuantity = Number((morningRecorded ?? villageRow.farmerMorningQuantity).toFixed(3));
    villageRow.eveningQuantity = Number((eveningRecorded ?? villageRow.farmerEveningQuantity).toFixed(3));
    villageRow.totalQuantity = Number((villageRow.morningQuantity + villageRow.eveningQuantity).toFixed(3));
    villageRow.morningDifference = Number((villageRow.morningQuantity - villageRow.farmerMorningQuantity).toFixed(3));
    villageRow.eveningDifference = Number((villageRow.eveningQuantity - villageRow.farmerEveningQuantity).toFixed(3));
    villageRow.totalDifference = Number((villageRow.morningDifference + villageRow.eveningDifference).toFixed(3));

    const morningAssignment = villageRouteAssignmentsData.byVillageAndSession.get(
      villageSessionKey(villageRow.villageId, 'morning'),
    );
    if (morningAssignment) {
      villageRow.morningRouteName = morningAssignment.routeName;
      villageRow.morningAgentNames = morningAssignment.agentNames;
    }

    const eveningAssignment = villageRouteAssignmentsData.byVillageAndSession.get(
      villageSessionKey(villageRow.villageId, 'evening'),
    );
    if (eveningAssignment) {
      villageRow.eveningRouteName = eveningAssignment.routeName;
      villageRow.eveningAgentNames = eveningAssignment.agentNames;
    }

    shiftTotals.morning += villageRow.morningQuantity;
    shiftTotals.evening += villageRow.eveningQuantity;
  }

  const today = businessToday();
  return {
    date,
    // Lets the entry page offer only open days and show a locked day as read-only.
    editWindow: {
      today,
      firstOpenDate: firstOpenCollectionDate(today),
      days: EDIT_WINDOW_DAYS,
      locked: isCollectionDateLocked(date, today),
    },
    // Which village shifts the agent has marked as done for this day.
    submissions: submissions
      .filter((s) => inScope(s.villageId))
      .map((s) => ({
        villageId: s.villageId,
        deliverySession: s.deliverySession,
        submittedAt: s.submittedAt.toISOString(),
        submittedBy: s.submitter?.name ?? null,
      })),
    shiftTotals: {
      morning: Number(shiftTotals.morning.toFixed(3)),
      evening: Number(shiftTotals.evening.toFixed(3)),
      total: Number((shiftTotals.morning + shiftTotals.evening).toFixed(3)),
    },
    villages: villagesList,
    villageRows,
    villageRouteAssignments: villageRows.map((row: any) => ({
      villageId: row.villageId,
      villageName: row.villageName,
      morning: row.morningRouteName ? { routeName: row.morningRouteName, agentNames: row.morningAgentNames } : null,
      evening: row.eveningRouteName ? { routeName: row.eveningRouteName, agentNames: row.eveningAgentNames } : null,
    })),
    farmerRows,
    individualCollections: scopedIndividualCollections.map((entry) => ({
      id: entry.id,
      villageId: entry.villageId,
      villageName: entry.village.name,
      deliverySession: entry.deliverySession,
      quantity: Number(entry.quantity),
      notes: entry.notes,
      recordedAt: entry.updatedAt.toISOString(),
      recorder: entry.recorder,
    })),
    vehicleShiftLoads: vehicleShiftLoads.map((entry) => ({
      id: entry.id,
      deliverySession: entry.deliverySession,
      milkType: entry.milkType,
      quantity: Number(entry.quantity),
      notes: entry.notes,
      recordedAt: entry.updatedAt.toISOString(),
      recorder: entry.recorder,
    })),
    entries: scopedEntries.map((entry) => ({
      id: entry.id,
      villageId: entry.villageId,
      villageName: entry.village.name,
      farmerId: entry.farmerId,
      farmerName: entry.farmer.name,
      farmerNameHi: entry.farmer.nameHi ?? null,
      deliverySession: entry.deliverySession,
      quantity: Number(entry.quantity),
      notes: entry.notes,
      recordedAt: entry.updatedAt.toISOString(),
      recorder: entry.recorder,
    })),
  };
}

export async function getFarmerMilkReport(query: { startDate: string; endDate: string; villageId?: string }) {
  const startDate = new Date(query.startDate);
  const endDate = new Date(query.endDate);

  const where: any = {
    collectionDate: { gte: startDate, lte: endDate },
  };
  if (query.villageId) {
    where.villageId = query.villageId;
  }

  const grouped = await prisma.milkCollection.groupBy({
    by: ['farmerId', 'villageId', 'deliverySession'],
    where,
    _sum: { quantity: true },
  });

  const farmerIds = [...new Set(grouped.map((g: any) => g.farmerId))];
  const villageIds = [...new Set(grouped.map((g: any) => g.villageId))];

  const [farmers, villages] = await Promise.all([
    prisma.farmer.findMany({
      where: { id: { in: farmerIds } },
      select: { id: true, name: true, nameHi: true },
    }),
    prisma.village.findMany({
      where: { id: { in: villageIds } },
      select: { id: true, name: true },
    }),
  ]);

  const farmerMap = new Map(farmers.map((f) => [f.id, f.name]));
  const farmerHindiMap = new Map(farmers.map((f) => [f.id, f.nameHi]));
  const villageMap = new Map(villages.map((v) => [v.id, v.name]));

  const farmerTotals = new Map<string, { farmerId: string; farmerName: string; villageId: string; villageName: string; morning: number; evening: number; total: number; dayCount: Set<string> }>();

  for (const g of grouped as any[]) {
    const key = g.farmerId;
    if (!farmerTotals.has(key)) {
      farmerTotals.set(key, {
        farmerId: g.farmerId,
        farmerName: farmerMap.get(g.farmerId) ?? 'Unknown',
        villageId: g.villageId,
        villageName: villageMap.get(g.villageId) ?? 'Unknown',
        morning: 0,
        evening: 0,
        total: 0,
        dayCount: new Set(),
      });
    }
    const entry = farmerTotals.get(key)!;
    const qty = Number(g._sum.quantity ?? 0);
    if (g.deliverySession === 'morning') entry.morning += qty;
    if (g.deliverySession === 'evening') entry.evening += qty;
    entry.total += qty;
  }

  return {
    items: Array.from(farmerTotals.values())
      .map((entry) => ({
        farmerId: entry.farmerId,
        farmerName: entry.farmerName,
        farmerNameHi: farmerHindiMap.get(entry.farmerId) ?? null,
        villageId: entry.villageId,
        villageName: entry.villageName,
        totalMorningQuantity: Number(entry.morning.toFixed(3)),
        totalEveningQuantity: Number(entry.evening.toFixed(3)),
        totalQuantity: Number(entry.total.toFixed(3)),
      }))
      .sort((a, b) => a.farmerName.localeCompare(b.farmerName)),
  };
}

export async function getMilkCollectionTotalsByDate(date: Date) {
  const [farmerGrouped, individualTotals] = await Promise.all([
    prisma.milkCollection.groupBy({
      by: ['villageId', 'deliverySession'],
      where: { collectionDate: date },
      _sum: { quantity: true },
    }),
    prisma.villageIndividualCollection.findMany({
      where: { collectionDate: date },
      select: {
        villageId: true,
        deliverySession: true,
        quantity: true,
      },
    }),
  ]);

  const totals = { morning: 0, evening: 0, total: 0 };
  const farmerMap = new Map<string, number>();
  const recordedMap = new Map<string, number>();

  for (const row of farmerGrouped) {
    const key = `${row.villageId}|${row.deliverySession}`;
    farmerMap.set(key, Number(row._sum.quantity ?? 0));
  }

  for (const row of individualTotals) {
    const key = `${row.villageId}|${row.deliverySession}`;
    recordedMap.set(key, Number(row.quantity ?? 0));
  }

  const allKeys = new Set<string>([...farmerMap.keys(), ...recordedMap.keys()]);
  for (const key of allKeys) {
    const [, session] = key.split('|') as [string, 'morning' | 'evening'];
    const farmerQty = farmerMap.get(key) ?? 0;
    const recordedQty = recordedMap.get(key);
    const effectiveQty = recordedQty ?? farmerQty;

    totals[session] += effectiveQty;
    totals.total += effectiveQty;
  }

  return {
    morning: Number(totals.morning.toFixed(3)),
    evening: Number(totals.evening.toFixed(3)),
    total: Number(totals.total.toFixed(3)),
  };
}

const litres = (value: number) => Number(value.toFixed(3));

export interface BillingDayRow {
  date: string;
  villageId: string;
  villageName: string;
  farmerId: string;
  farmerName: string;
  farmerNameHi: string | null;
  /** Morning + evening together — billing never needs them apart. */
  totalQuantity: number;
  locked: boolean;
}

export interface BillingFarmerRow {
  villageId: string;
  villageName: string;
  farmerId: string;
  farmerName: string;
  farmerNameHi: string | null;
  days: number;
  totalQuantity: number;
}

/**
 * Milk collected per farmer per day over a date range, morning and evening
 * added together, for billing to review and export. Days still inside the
 * edit window are marked so billing knows they may still change.
 */
export async function getBillingCollections(query: { startDate: string; endDate: string; villageId?: string }) {
  const where: Record<string, unknown> = {
    collectionDate: { gte: new Date(query.startDate), lte: new Date(query.endDate) },
  };
  if (query.villageId) where.villageId = query.villageId;

  const grouped = await prisma.milkCollection.groupBy({
    by: ['collectionDate', 'villageId', 'farmerId'],
    where,
    _sum: { quantity: true },
  });

  const farmerIds = [...new Set(grouped.map((g) => g.farmerId))];
  const villageIds = [...new Set(grouped.map((g) => g.villageId))];
  const [farmers, villages] = await Promise.all([
    prisma.farmer.findMany({ where: { id: { in: farmerIds } }, select: { id: true, name: true, nameHi: true } }),
    prisma.village.findMany({ where: { id: { in: villageIds } }, select: { id: true, name: true } }),
  ]);
  const farmerMap = new Map(farmers.map((f) => [f.id, f]));
  const villageMap = new Map(villages.map((v) => [v.id, v.name]));
  const today = businessToday();

  const days: BillingDayRow[] = grouped
    .map((g) => {
      const date = dateOnly(g.collectionDate);
      const farmer = farmerMap.get(g.farmerId);
      return {
        date,
        villageId: g.villageId,
        villageName: villageMap.get(g.villageId) ?? 'Unknown',
        farmerId: g.farmerId,
        farmerName: farmer?.name ?? 'Unknown',
        farmerNameHi: farmer?.nameHi ?? null,
        totalQuantity: litres(Number(g._sum.quantity ?? 0)),
        locked: isCollectionDateLocked(date, today),
      };
    })
    .filter((row) => row.totalQuantity > 0)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.villageName.localeCompare(b.villageName) ||
        a.farmerName.localeCompare(b.farmerName),
    );

  const byFarmer = new Map<string, BillingFarmerRow>();
  for (const row of days) {
    const existing = byFarmer.get(row.farmerId);
    if (existing) {
      existing.days += 1;
      existing.totalQuantity = litres(existing.totalQuantity + row.totalQuantity);
    } else {
      byFarmer.set(row.farmerId, {
        villageId: row.villageId,
        villageName: row.villageName,
        farmerId: row.farmerId,
        farmerName: row.farmerName,
        farmerNameHi: row.farmerNameHi,
        days: 1,
        totalQuantity: row.totalQuantity,
      });
    }
  }
  const farmerTotals = [...byFarmer.values()].sort(
    (a, b) => a.villageName.localeCompare(b.villageName) || a.farmerName.localeCompare(b.farmerName),
  );

  const openDates = new Set(days.filter((row) => !row.locked).map((row) => row.date));
  return {
    startDate: query.startDate,
    endDate: query.endDate,
    today,
    firstOpenDate: firstOpenCollectionDate(today),
    days,
    farmers: farmerTotals,
    totals: {
      totalQuantity: litres(days.reduce((sum, row) => sum + row.totalQuantity, 0)),
      farmerCount: farmerTotals.length,
      dayCount: new Set(days.map((row) => row.date)).size,
      openDayCount: openDates.size,
    },
  };
}

/** CSV rows for billing: totals only (morning + evening together), one per farmer per day or per farmer. */
export function billingCsvRows(
  result: Awaited<ReturnType<typeof getBillingCollections>>,
  format: 'daily' | 'farmer',
): Record<string, unknown>[] {
  if (format === 'farmer') {
    const rows: Record<string, unknown>[] = result.farmers.map((row) => ({
      Village: row.villageName,
      Farmer: row.farmerName,
      'Farmer (Hindi)': row.farmerNameHi ?? '',
      'Days with milk': row.days,
      'Total litres': row.totalQuantity,
    }));
    rows.push({ Village: 'TOTAL', Farmer: '', 'Farmer (Hindi)': '', 'Days with milk': '', 'Total litres': result.totals.totalQuantity });
    return rows;
  }
  const rows: Record<string, unknown>[] = result.days.map((row) => ({
    Date: row.date,
    Village: row.villageName,
    Farmer: row.farmerName,
    'Farmer (Hindi)': row.farmerNameHi ?? '',
    'Total litres': row.totalQuantity,
    Status: row.locked ? 'Locked' : 'Open',
  }));
  rows.push({ Date: 'TOTAL', Village: '', Farmer: '', 'Farmer (Hindi)': '', 'Total litres': result.totals.totalQuantity, Status: '' });
  return rows;
}

/**
 * The agent marks one village's shift as done for the day. Entries stay
 * editable afterwards while the day is inside the edit window; submitting
 * again just updates the time.
 */
export async function submitMilkCollection(input: SubmitMilkCollectionInput, userId: string) {
  await assertCollectionDateEditable(userId, input.collectionDate);
  await assertAgentCanRecordVillageCollection(userId, input.villageId, input.deliverySession);

  const village = await prisma.village.findUnique({ where: { id: input.villageId }, select: { id: true, isActive: true } });
  if (!village) throw new NotFoundError('Village not found');
  if (!village.isActive) throw new ValidationError('Cannot submit collection for an inactive village');

  const collectionDate = new Date(input.collectionDate);
  const submittedAt = new Date();
  const saved = await prisma.milkCollectionSubmission.upsert({
    where: {
      villageId_collectionDate_deliverySession: {
        villageId: input.villageId,
        collectionDate,
        deliverySession: input.deliverySession,
      },
    },
    update: { submittedBy: userId, submittedAt },
    create: {
      villageId: input.villageId,
      collectionDate,
      deliverySession: input.deliverySession,
      submittedBy: userId,
      submittedAt,
    },
    include: { submitter: { select: { name: true } } },
  });

  return {
    villageId: saved.villageId,
    collectionDate: input.collectionDate,
    deliverySession: saved.deliverySession,
    submittedAt: saved.submittedAt.toISOString(),
    submittedBy: saved.submitter?.name ?? null,
    editableUntil: addDays(input.collectionDate, EDIT_WINDOW_DAYS - 1),
  };
}

/**
 * The whole-litres digits a person corrected on a scanned slip: what the AI
 * read vs what was recorded. Only real digit misreads count — a blank
 * reading or a matching value is not a correction.
 */
export function digitCorrectionFrom(aiWhole: string | undefined, quantity: number): { aiRead: string; corrected: string } | null {
  const aiRead = aiWhole?.trim() ?? '';
  if (!aiRead || quantity <= 0) return null;
  const corrected = String(Math.trunc(quantity));
  return digitValue(aiRead) === corrected ? null : { aiRead, corrected };
}

async function rememberDigitCorrection(villageId: string, aiWhole: string | undefined, quantity: number) {
  const correction = digitCorrectionFrom(aiWhole, quantity);
  if (!correction) return;
  try {
    await prisma.slipDigitCorrection.create({ data: { villageId, ...correction } });
  } catch (err) {
    // Learning is a bonus; never fail the save over it.
    console.warn('[milk-collections] Could not remember a slip digit correction:', (err as Error).message);
  }
}

const CORRECTION_LOOKBACK_DAYS = 60;
const MAX_CORRECTION_ROWS = 200;

/** The village's most frequent recent digit corrections, for the AI's instructions. */
export async function getRecentDigitCorrections(villageId: string, limit = 8) {
  const since = new Date(Date.now() - CORRECTION_LOOKBACK_DAYS * 86_400_000);
  const rows = await prisma.slipDigitCorrection.findMany({
    where: { villageId, createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: MAX_CORRECTION_ROWS,
    select: { aiRead: true, corrected: true },
  });
  const counts = new Map<string, { aiRead: string; corrected: string; count: number; order: number }>();
  rows.forEach((row, order) => {
    const key = `${row.aiRead}\u0000${row.corrected}`;
    const existing = counts.get(key);
    if (existing) existing.count += 1;
    else counts.set(key, { ...row, count: 1, order });
  });
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, limit)
    .map(({ aiRead, corrected, count }) => ({ aiRead, corrected, count }));
}

const USUAL_LOOKBACK_DAYS = 21;
const USUAL_MIN_SAMPLES = 3;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Each farmer's usual milk per shift: the median of the previous 3 weeks'
 * entries before `date`, or null with fewer than 3 days to go on. Lets a
 * scanned number far from normal (४ read as 8 doubles it) be flagged.
 */
export async function getUsualQuantities(villageId: string, date: string, userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (user?.role === 'delivery_agent') {
    const assigned = await getAgentAssignedVillageSessionSet(userId);
    if (!assigned.has(villageSessionKey(villageId, 'morning')) && !assigned.has(villageSessionKey(villageId, 'evening'))) {
      throw new ValidationError('You can only see villages assigned to your collection route');
    }
  }

  const entries = await prisma.milkCollection.findMany({
    where: {
      villageId,
      collectionDate: { gte: new Date(addDays(date, -USUAL_LOOKBACK_DAYS)), lt: new Date(date) },
      quantity: { gt: 0 },
    },
    select: { farmerId: true, deliverySession: true, quantity: true },
  });

  const byFarmer = new Map<string, { morning: number[]; evening: number[] }>();
  for (const entry of entries) {
    const slot = byFarmer.get(entry.farmerId) ?? { morning: [], evening: [] };
    slot[entry.deliverySession as 'morning' | 'evening'].push(Number(entry.quantity));
    byFarmer.set(entry.farmerId, slot);
  }

  const usual = (values: number[]) => (values.length >= USUAL_MIN_SAMPLES ? Number(median(values).toFixed(3)) : null);
  return {
    items: [...byFarmer.entries()].map(([farmerId, slot]) => ({
      farmerId,
      morning: usual(slot.morning),
      evening: usual(slot.evening),
    })),
  };
}
