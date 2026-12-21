import { prisma } from '../../index.js';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { parsePagination, paginatedResponse } from '../../lib/pagination.js';
import { Prisma } from '@prisma/client';
import type { RecordRemittanceInput, ListRemittancesQuery } from './agent-remittances.types.js';

type Db = Pick<typeof prisma, 'payment' | 'agentRemittance'>;

// ---------------------------------------------------------------------------
// Cash an agent is holding: money they took from customers minus what they
// have handed to the office (Req 5.3, 8.1)
// ---------------------------------------------------------------------------
export async function getUnremittedBalance(agentId: string, db: Db = prisma): Promise<Prisma.Decimal> {
  const [collectionsAgg, remittancesAgg] = await Promise.all([
    db.payment.aggregate({
      where: { isFieldCollection: true, collectedBy: agentId },
      _sum: { amount: true },
    }),
    db.agentRemittance.aggregate({
      where: { agentId },
      _sum: { amount: true },
    }),
  ]);

  const totalCollected = collectionsAgg._sum.amount ?? new Prisma.Decimal(0);
  const totalRemitted = remittancesAgg._sum.amount ?? new Prisma.Decimal(0);

  return totalCollected.sub(totalRemitted);
}

// ---------------------------------------------------------------------------
// Admin receives money from an agent (Req 5.1, 5.2, 5.4, 5.5)
// ---------------------------------------------------------------------------
export async function recordRemittance(
  input: RecordRemittanceInput,
  adminUserId: string,
) {
  const { agentId, amount, paymentMethod, remittanceDate, notes } = input;

  // Validate agent exists and has delivery_agent role
  const agent = await prisma.user.findUnique({ where: { id: agentId } });
  if (!agent) {
    throw new NotFoundError('Delivery agent not found');
  }
  if (agent.role !== 'delivery_agent') {
    throw new ValidationError('User is not a delivery agent');
  }

  const remittanceAmount = new Prisma.Decimal(amount);

  return prisma.$transaction(async (tx) => {
    // One handover per agent at a time, so a double tap can't take the same
    // cash twice.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${agentId}))::text`;

    const balance = await getUnremittedBalance(agentId, tx);
    if (remittanceAmount.gt(balance)) {
      throw new ValidationError(
        balance.lte(0)
          ? `${agent.name} has no cash to hand over.`
          : `Remittance amount exceeds un-remitted balance: ${agent.name} holds only ₹${balance.toFixed(2)}.`,
      );
    }

    const remittance = await tx.agentRemittance.create({
      data: {
        agentId,
        amount: remittanceAmount,
        paymentMethod,
        remittanceDate: new Date(remittanceDate + 'T00:00:00.000Z'),
        notes: notes ?? null,
        receivedBy: adminUserId,
      },
      include: {
        agent: { select: { id: true, name: true, email: true } },
        receiver: { select: { id: true, name: true, email: true } },
      },
    });

    return { ...remittance, balanceAfter: balance.sub(remittanceAmount) };
  });
}

// ---------------------------------------------------------------------------
// List remittances — paginated with filters (Req 5.6)
// ---------------------------------------------------------------------------
export async function listRemittances(query: ListRemittancesQuery) {
  const { agentId, startDate, endDate, page, limit } = query;
  const pagination = parsePagination(page, limit);

  const where: Prisma.AgentRemittanceWhereInput = {};

  if (agentId) {
    where.agentId = agentId;
  }

  if (startDate || endDate) {
    where.remittanceDate = {};
    if (startDate) {
      where.remittanceDate.gte = new Date(startDate + 'T00:00:00.000Z');
    }
    if (endDate) {
      where.remittanceDate.lte = new Date(endDate + 'T00:00:00.000Z');
    }
  }

  const [items, total] = await Promise.all([
    prisma.agentRemittance.findMany({
      where,
      include: {
        agent: { select: { id: true, name: true, email: true } },
        receiver: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: pagination.skip,
      take: pagination.take,
    }),
    prisma.agentRemittance.count({ where }),
  ]);

  return paginatedResponse(items, total, pagination);
}

// ---------------------------------------------------------------------------
// Every agent who handles customer money, with the cash they are holding
// (Req 8.1, 8.2, 8.3, 8.4)
// ---------------------------------------------------------------------------
export async function getAgentBalances() {
  const [collected, remitted, pickupAgents] = await Promise.all([
    prisma.payment.groupBy({
      by: ['collectedBy'],
      where: { isFieldCollection: true, collectedBy: { not: null } },
      _sum: { amount: true },
      _max: { createdAt: true },
      _count: { _all: true },
    }),
    prisma.agentRemittance.groupBy({
      by: ['agentId'],
      _sum: { amount: true },
      _max: { createdAt: true },
    }),
    prisma.user.findMany({
      where: { role: 'delivery_agent', isActive: true, agentRoles: { has: 'pickup' } },
      select: { id: true },
    }),
  ]);

  const collectedBy = new Map(collected.filter((row) => row.collectedBy).map((row) => [row.collectedBy as string, row]));
  const remittedBy = new Map(remitted.map((row) => [row.agentId, row]));

  // Pickup agents always show (even at ₹0); anyone else only while they've
  // ever handled money.
  const agentIds = Array.from(new Set([...pickupAgents.map((agent) => agent.id), ...collectedBy.keys(), ...remittedBy.keys()]));
  if (agentIds.length === 0) return [];

  const agents = await prisma.user.findMany({
    where: { id: { in: agentIds } },
    select: { id: true, name: true, email: true, isActive: true },
  });
  const agentMap = new Map(agents.map((agent) => [agent.id, agent]));

  const zero = new Prisma.Decimal(0);
  const balances = agentIds.map((agentId) => {
    const collection = collectedBy.get(agentId);
    const remittance = remittedBy.get(agentId);
    const totalCollected = collection?._sum.amount ?? zero;
    const totalRemitted = remittance?._sum.amount ?? zero;
    const balance = totalCollected.sub(totalRemitted);
    return {
      agent: agentMap.get(agentId) ?? { id: agentId, name: 'Unknown', email: '', isActive: false },
      unremittedBalance: balance,
      totalCollected,
      totalRemitted,
      collectionCount: collection?._count._all ?? 0,
      lastCollectionAt: collection?._max.createdAt ?? null,
      lastRemittanceAt: remittance?._max.createdAt ?? null,
      pending: balance.gt(0),
    };
  });

  // Most cash in hand first, then by name.
  balances.sort((a, b) => {
    if (a.unremittedBalance.gt(b.unremittedBalance)) return -1;
    if (a.unremittedBalance.lt(b.unremittedBalance)) return 1;
    return a.agent.name.localeCompare(b.agent.name);
  });

  return balances;
}

// ---------------------------------------------------------------------------
// The customer payments behind an agent's cash in hand: everything collected
// since the last time their balance was cleared (newest first).
// ---------------------------------------------------------------------------
export async function getCashInHandCollections(agentId: string) {
  const agent = await prisma.user.findUnique({ where: { id: agentId }, select: { id: true } });
  if (!agent) throw new NotFoundError('Agent not found');

  const balance = await getUnremittedBalance(agentId);
  if (balance.lte(0)) return { balance, collections: [] };

  // Walk back from the newest payment until the balance is accounted for.
  const recent = await prisma.payment.findMany({
    where: { isFieldCollection: true, collectedBy: agentId },
    orderBy: [{ createdAt: 'desc' }],
    take: 300,
    select: {
      id: true,
      amount: true,
      paymentMethod: true,
      paymentDate: true,
      createdAt: true,
      customer: { select: { id: true, name: true } },
    },
  });

  const collections: typeof recent = [];
  let covered = new Prisma.Decimal(0);
  for (const payment of recent) {
    if (covered.gte(balance)) break;
    collections.push(payment);
    covered = covered.add(payment.amount);
  }
  return { balance, collections };
}
