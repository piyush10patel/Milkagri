import type { Request, Response, NextFunction } from 'express';
import { registerDemoAccount, verifyCredentials, type AuthenticatedUser } from './auth.service.js';
import { UnauthorizedError } from '../../lib/errors.js';
import { getAgentRouteAssignmentSummary } from '../milk-collections/milk-collections.service.js';
import { hasPickupAssignment } from '../agent-assignments/agent-assignments.service.js';

export interface AgentAssignmentSummary {
  hasDeliveryAssignment: boolean;
  hasCollectionAssignment: boolean;
  hasPickupAssignment: boolean;
}

/**
 * These three flags are only meaningful for delivery_agent accounts —
 * every other role's nav/page visibility is governed by the permission
 * matrix instead, not by a personal assignment. A single delivery_agent
 * can be any combination of the three "hats":
 *  - delivery: assigned a delivery route (customer milk/product delivery)
 *  - collection: assigned a milk-collection route (farmers/villages)
 *  - pickup: has customers assigned to them for payment pickup
 */
async function getAssignmentsForUser(role: string, userId: string): Promise<AgentAssignmentSummary | null> {
  if (role !== 'delivery_agent') return null;
  const [routeAssignments, pickup] = await Promise.all([
    getAgentRouteAssignmentSummary(userId),
    hasPickupAssignment(userId),
  ]);
  return { ...routeAssignments, hasPickupAssignment: pickup };
}

async function saveUserSession(req: Request, res: Response, next: NextFunction, user: AuthenticatedUser, status = 200) {
  const assignments = await getAssignmentsForUser(user.role, user.id);

  // Regenerate the session ID on login/register so a session a client
  // obtained before authenticating (e.g. just by hitting /api/csrf-token)
  // can never be "promoted" to an authenticated session — otherwise an
  // attacker who plants a known session ID in a victim's browser inherits
  // the victim's session the moment they log in (session fixation).
  req.session.regenerate((regenerateErr) => {
    if (regenerateErr) {
      next(regenerateErr);
      return;
    }

    (req.session as any).userId = user.id;
    (req.session as any).userRole = user.role;
    (req.session as any).userName = user.name;
    (req.session as any).userEmail = user.email;
    (req.session as any).isDemo = user.isDemo;
    req.session.save((err) => {
      if (err) {
        next(err);
        return;
      }

      res.status(status).json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          isDemo: user.isDemo,
          assignments,
        },
      });
    });
  });
}

export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Body is already validated by Zod via validate({ body: loginSchema }) in routes
    const { email, password } = req.body;

    const user = await verifyCredentials(email, password);

    await saveUserSession(req, res, next, user);
  } catch (err) {
    next(err);
  }
}

export async function register(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await registerDemoAccount(req.body);
    await saveUserSession(req, res, next, user, 201);
  } catch (err) {
    next(err);
  }
}

export async function logout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    req.session.destroy((err) => {
      if (err) {
        next(err);
        return;
      }
      res.clearCookie('milk.sid');
      res.json({ message: 'Logged out successfully' });
    });
  } catch (err) {
    next(err);
  }
}

export async function me(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = (req.session as any)?.userId;
    if (!userId) {
      throw new UnauthorizedError('Not authenticated');
    }

    const role = (req.session as any).userRole;
    const assignments = await getAssignmentsForUser(role, userId);

    res.json({
      user: {
        id: userId,
        email: (req.session as any).userEmail,
        name: (req.session as any).userName,
        role,
        isDemo: Boolean((req.session as any).isDemo),
        assignments,
      },
    });
  } catch (err) {
    next(err);
  }
}
