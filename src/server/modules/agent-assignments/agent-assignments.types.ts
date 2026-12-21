import { z } from 'zod';

// ---------------------------------------------------------------------------
// POST /agent-assignments — Assign customer to agent (Req 1.1)
// ---------------------------------------------------------------------------
export const assignCustomerSchema = z.object({
  customerId: z.string().uuid('Invalid customer ID'),
  agentId: z.string().uuid('Invalid agent ID'),
});

export type AssignCustomerInput = z.infer<typeof assignCustomerSchema>;

// ---------------------------------------------------------------------------
// GET /agent-assignments — List assignments (Req 1.5, 1.7)
// ---------------------------------------------------------------------------
export const listAssignmentsQuerySchema = z.object({
  agentId: z.string().uuid('Invalid agent ID').optional(),
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(500).optional(),
});

export type ListAssignmentsQuery = z.infer<typeof listAssignmentsQuerySchema>;

// ---------------------------------------------------------------------------
// PUT /agent-assignments/employees/:id/roles — Set a field agent's job roles
// ---------------------------------------------------------------------------
export const AGENT_ROLES = ['delivery', 'collection', 'pickup'] as const;
export type AgentRoleValue = (typeof AGENT_ROLES)[number];

export const setAgentRolesSchema = z.object({
  roles: z.array(z.enum(AGENT_ROLES)).max(AGENT_ROLES.length),
});

export type SetAgentRolesInput = z.infer<typeof setAgentRolesSchema>;
