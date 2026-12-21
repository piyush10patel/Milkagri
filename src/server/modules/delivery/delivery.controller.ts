import type { Request, Response, NextFunction } from 'express';
import * as deliveryService from './delivery.service.js';

function param(req: Request, name: string): string {
  const val = req.params[name];
  return Array.isArray(val) ? val[0] : val;
}

function sessionUserId(req: Request): string {
  return (req.session as any)?.userId ?? '';
}

// ---------------------------------------------------------------------------
// GET /delivery/manifest?date=YYYY-MM-DD
// Returns a flat list of delivery items for the manifest page.
// Admins see all orders; delivery agents see only their assigned routes.
// ---------------------------------------------------------------------------
export async function manifest(req: Request, res: Response, next: NextFunction) {
  try {
    const date = req.query.date as string;
    const userId = sessionUserId(req);
    const role = (req.session as any)?.userRole ?? '';
    const isAdmin = ['super_admin', 'admin'].includes(role);
    const result = await deliveryService.getManifestFlat(userId, date, isAdmin);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// PATCH /delivery/orders/:id/status
// ---------------------------------------------------------------------------
export async function updateStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const orderId = param(req, 'id');
    const agentId = sessionUserId(req);
    const order = await deliveryService.markDeliveryStatus(orderId, req.body, agentId);
    res.json(order);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// PATCH /delivery/orders/:id/notes
// ---------------------------------------------------------------------------
export async function updateNotes(req: Request, res: Response, next: NextFunction) {
  try {
    const orderId = param(req, 'id');
    const order = await deliveryService.addDeliveryNotes(orderId, req.body.deliveryNotes);
    res.json(order);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// GET /delivery/reconciliation?date=YYYY-MM-DD
// ---------------------------------------------------------------------------
export async function reconciliation(req: Request, res: Response, next: NextFunction) {
  try {
    const date = req.query.date as string;
    const agentId = sessionUserId(req);
    const result = await deliveryService.getReconciliation(agentId, date);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// GET /delivery/overview?date=YYYY-MM-DD
// ---------------------------------------------------------------------------
export async function overview(req: Request, res: Response, next: NextFunction) {
  try {
    const date = req.query.date as string;
    const result = await deliveryService.getAdminOverview(date);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// POST /delivery/location/ping
// ---------------------------------------------------------------------------
export async function saveLocationPing(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = sessionUserId(req);
    const result = await deliveryService.saveLocationPing(userId, req.body);
    res.status(201).json({ data: result });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// POST /delivery/location/pings
// ---------------------------------------------------------------------------
export async function saveLocationPings(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = sessionUserId(req);
    const result = await deliveryService.saveLocationPings(userId, req.body.pings);
    res.status(201).json({ data: result });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// GET /delivery/location/live?minutes=120
// ---------------------------------------------------------------------------
export async function liveLocations(req: Request, res: Response, next: NextFunction) {
  try {
    const minutes = req.query.minutes ? Number(req.query.minutes) : undefined;
    const result = await deliveryService.getLiveLocations(minutes);
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
}
