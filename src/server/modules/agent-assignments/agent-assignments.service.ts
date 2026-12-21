import { prisma } from '../../index.js';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { parsePagination, paginatedResponse } from '../../lib/pagination.js';
import type { Prisma } from '@prisma/client';
import { AGENT_ROLES, type AgentRoleValue, type AssignCustomerInput, type ListAssignmentsQuery } from './agent-assignments.types.js';

// Shared include for assignment queries
const assignmentInclude = {
  customer: { select: { id: true, name: true, phone: true } },
  agent: { select: { id: true, name: true, email: true } },
} satisfies Prisma.CustomerAgentAssignmentInclude;

// ---------------------------------------------------------------------------
// Assign customer to agent (upsert — Req 1.1, 1.2, 1.3)
// ---------------------------------------------------------------------------
export async function assignCustomer(input: AssignCustomerInput) {
  const { customerId, agentId } = input;

  // Validate customer exists
  const customer = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!customer) {
    throw new NotFoundError('Customer not found');
  }

  // Validate agent exists
  const agent = await prisma.user.findUnique({ where: { id: agentId } });
  if (!agent) {
    throw new NotFoundError('Delivery agent not found');
  }

  // Verify agent has delivery_agent role
  if (agent.role !== 'delivery_agent') {
    throw new ValidationError('User is not a delivery agent');
  }
  if (!agent.agentRoles.includes('pickup')) {
    throw new ValidationError(`${agent.name} does not have the Pickup role. Give it to them under Employees & job roles first.`);
  }

  // Upsert — unique on customerId ensures at most one assignment per customer
  return prisma.customerAgentAssignment.upsert({
    where: { customerId },
    create: {
      customerId,
      agentId,
      assignedAt: new Date(),
    },
    update: {
      agentId,
      assignedAt: new Date(),
    },
    include: assignmentInclude,
  });
}


// ---------------------------------------------------------------------------
// Get all assignments for an agent (Req 1.5)
// ---------------------------------------------------------------------------
export async function getAssignmentsByAgent(agentId: string) {
  const agent = await prisma.user.findUnique({ where: { id: agentId } });
  if (!agent) {
    throw new NotFoundError('Delivery agent not found');
  }

  return prisma.customerAgentAssignment.findMany({
    where: { agentId },
    include: assignmentInclude,
    orderBy: { assignedAt: 'desc' },
  });
}

// ---------------------------------------------------------------------------
// Get assignment for a customer (Req 1.6)
// ---------------------------------------------------------------------------
export async function getAssignmentByCustomer(customerId: string) {
  const customer = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!customer) {
    throw new NotFoundError('Customer not found');
  }

  const assignment = await prisma.customerAgentAssignment.findUnique({
    where: { customerId },
    include: assignmentInclude,
  });

  if (!assignment) {
    throw new NotFoundError('No agent assignment found for this customer');
  }

  return assignment;
}

// ---------------------------------------------------------------------------
// Remove assignment (Req 1.1)
// ---------------------------------------------------------------------------
export async function removeAssignment(assignmentId: string) {
  const assignment = await prisma.customerAgentAssignment.findUnique({
    where: { id: assignmentId },
  });

  if (!assignment) {
    throw new NotFoundError('Assignment not found');
  }

  return prisma.customerAgentAssignment.delete({
    where: { id: assignmentId },
  });
}

// ---------------------------------------------------------------------------
// List assignments — paginated with optional agentId filter (Req 1.5, 1.7)
// ---------------------------------------------------------------------------
export async function listAssignments(query: ListAssignmentsQuery) {
  const { agentId, page, limit } = query;
  const pagination = parsePagination(page, limit);

  const where: Prisma.CustomerAgentAssignmentWhereInput = {};
  if (agentId) {
    where.agentId = agentId;
  }

  const [items, total] = await Promise.all([
    prisma.customerAgentAssignment.findMany({
      where,
      include: assignmentInclude,
      orderBy: { assignedAt: 'desc' },
      skip: pagination.skip,
      take: pagination.take,
    }),
    prisma.customerAgentAssignment.count({ where }),
  ]);

  return paginatedResponse(items, total, pagination);
}

// ---------------------------------------------------------------------------
// Field employees and their job roles (delivery / milk collection / pickup)
// ---------------------------------------------------------------------------
const ROLE_NAMES: Record<AgentRoleValue, string> = {
  delivery: 'Delivery',
  collection: 'Milk collection',
  pickup: 'Pickup',
};

export async function listFieldEmployees() {
  const users = await prisma.user.findMany({
    where: { role: 'delivery_agent' },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      agentRoles: true,
      routeAgents: { select: { route: { select: { id: true, name: true, routeType: true, isActive: true } } } },
      _count: { select: { agentAssignments: true } },
    },
    orderBy: { name: 'asc' },
  });

  return users.map((user) => {
    const activeRoutes = user.routeAgents.map((ra) => ra.route).filter((route) => route.isActive);
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      isActive: user.isActive,
      agentRoles: user.agentRoles,
      deliveryRoutes: activeRoutes.filter((r) => r.routeType === 'delivery').map(({ id, name }) => ({ id, name })),
      collectionRoutes: activeRoutes.filter((r) => r.routeType === 'collection').map(({ id, name }) => ({ id, name })),
      pickupCustomerCount: user._count.agentAssignments,
    };
  });
}

/**
 * Replaces a field agent's job roles. A role can't be taken away while work
 * under it is still assigned — the admin unassigns that work first, so
 * nothing is silently dropped.
 */
export async function setAgentRoles(userId: string, roles: AgentRoleValue[]) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true, agentRoles: true } });
  if (!user) throw new NotFoundError('Employee not found');
  if (user.role !== 'delivery_agent') {
    throw new ValidationError('Job roles can only be set on field agent accounts');
  }

  const requested = new Set(roles);
  const removed = user.agentRoles.filter((role) => !requested.has(role));

  const blockers: string[] = [];
  for (const role of removed) {
    if (role === 'pickup') {
      const count = await prisma.customerAgentAssignment.count({ where: { agentId: userId } });
      if (count > 0) blockers.push(`${count} pickup customer${count === 1 ? '' : 's'}`);
    } else {
      const count = await prisma.routeAgent.count({ where: { userId, route: { routeType: role } } });
      if (count > 0) blockers.push(`${count} ${ROLE_NAMES[role].toLowerCase()} route${count === 1 ? '' : 's'}`);
    }
  }
  if (blockers.length > 0) {
    throw new ValidationError(`Unassign ${user.name}'s ${blockers.join(' and ')} before removing that role.`);
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { agentRoles: AGENT_ROLES.filter((role) => requested.has(role)) },
    select: { id: true, agentRoles: true },
  });
  return updated;
}

