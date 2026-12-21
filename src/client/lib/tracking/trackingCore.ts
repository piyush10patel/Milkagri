/**
 * Pure helpers for agent location sharing — kept free of browser APIs and
 * `@/` imports so they can be unit tested.
 */

export interface Fix {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  speedKmph?: number;
  headingDegrees?: number;
  /** ms since epoch */
  at: number;
}

export interface QueuedPing {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  speedKmph?: number;
  headingDegrees?: number;
  routeId?: string;
  deliverySession?: 'morning' | 'evening';
  capturedAt: string;
}

/** Send at least this often while the agent is moving. */
export const MOVING_INTERVAL_MS = 8_000;
/** A bigger jump than this is sent sooner than the interval. */
export const MOVE_SEND_METERS = 30;
export const MIN_SEND_GAP_MS = 3_000;
/** A standing agent still reports in, so the office can tell them from a dead phone. */
export const STANDING_INTERVAL_MS = 45_000;
/** Fixes vaguer than this are ignored unless nothing better has come for a while. */
export const POOR_ACCURACY_METERS = 150;
export const MAX_QUEUE = 300;

export function haversineMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Decide whether a new GPS fix is worth sending. Like a rider app: often while
 * moving, rarely while standing, never for a wildly inaccurate reading unless
 * it's all we've had for a while.
 */
export function shouldSendFix(last: Fix | null, next: Fix): boolean {
  if (!last) return true;
  const gap = next.at - last.at;
  if (gap < MIN_SEND_GAP_MS) return false;

  const poor = (next.accuracyMeters ?? 0) > POOR_ACCURACY_METERS;
  if (poor) return gap >= STANDING_INTERVAL_MS;

  const moved = haversineMeters(last, next);
  // Ignore jitter smaller than the reading's own uncertainty.
  const meaningful = moved > Math.max(10, (next.accuracyMeters ?? 0) * 0.5);
  if (moved >= MOVE_SEND_METERS) return true;
  if (meaningful && gap >= MOVING_INTERVAL_MS) return true;
  return gap >= STANDING_INTERVAL_MS;
}

/** Morning shift before 2 PM India time, evening after. */
export function sessionForTime(at: Date): 'morning' | 'evening' {
  const istHour = new Date(at.getTime() + 330 * 60_000).getUTCHours();
  return istHour < 14 ? 'morning' : 'evening';
}

/** Adds a ping to the offline queue, dropping the oldest once it is full. */
export function enqueuePing(queue: QueuedPing[], ping: QueuedPing, max = MAX_QUEUE): QueuedPing[] {
  const next = [...queue, ping];
  return next.length > max ? next.slice(next.length - max) : next;
}

export function toPing(fix: Fix, context: { routeId?: string | null; deliverySession?: 'morning' | 'evening' | null }): QueuedPing {
  const round = (value: number | undefined, digits: number) =>
    value === undefined || !Number.isFinite(value) ? undefined : Number(value.toFixed(digits));
  const heading = round(fix.headingDegrees, 1);
  const speed = round(fix.speedKmph, 2);
  const accuracy = round(fix.accuracyMeters, 1);
  return {
    latitude: Number(fix.latitude.toFixed(7)),
    longitude: Number(fix.longitude.toFixed(7)),
    accuracyMeters: accuracy === undefined ? undefined : Math.min(10000, Math.max(0, accuracy)),
    speedKmph: speed === undefined ? undefined : Math.min(300, Math.max(0, speed)),
    headingDegrees: heading === undefined ? undefined : Math.min(360, Math.max(0, heading)),
    routeId: context.routeId ?? undefined,
    deliverySession: context.deliverySession ?? sessionForTime(new Date(fix.at)),
    capturedAt: new Date(fix.at).toISOString(),
  };
}

/** Compass bearing from one point to another, for pointing the map arrow when the phone gives no heading. */
export function bearingDegrees(from: { latitude: number; longitude: number }, to: { latitude: number; longitude: number }) {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const y = Math.sin(toRad(to.longitude - from.longitude)) * Math.cos(toRad(to.latitude));
  const x =
    Math.cos(toRad(from.latitude)) * Math.sin(toRad(to.latitude)) -
    Math.sin(toRad(from.latitude)) * Math.cos(toRad(to.latitude)) * Math.cos(toRad(to.longitude - from.longitude));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export type LiveState = 'moving' | 'stopped' | 'idle' | 'offline';

/** How the office map labels an agent, from how long ago they last reported and how fast. */
export function liveStateFor(lastPingAt: string, speedKmph: number | null, now = Date.now()): LiveState {
  const ageMs = now - new Date(lastPingAt).getTime();
  if (ageMs > 10 * 60_000) return 'offline';
  if (ageMs > 2 * 60_000) return 'idle';
  return (speedKmph ?? 0) >= 3 ? 'moving' : 'stopped';
}
