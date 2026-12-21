/**
 * App-wide live location sharing for field agents (delivery and collection),
 * like a rider app: once an agent is on duty, their phone reports its
 * position every few seconds while moving, from whichever page is open.
 * Fixes taken without signal are queued on the phone and sent when it's back.
 *
 * A web app only runs while it's on screen, so while on duty the screen is
 * kept awake (Screen Wake Lock) and tracking picks up again the moment the
 * app comes back to the front.
 */
import { useSyncExternalStore } from 'react';
import { api, type ApiError } from '@/lib/api';
import type { User } from '@/hooks/useAuth';
import {
  bearingDegrees,
  enqueuePing,
  haversineMeters,
  shouldSendFix,
  toPing,
  type Fix,
  type QueuedPing,
} from './trackingCore';

export type TrackerStatus = 'off' | 'starting' | 'live' | 'denied' | 'unsupported' | 'error';

export interface TrackerState {
  onDuty: boolean;
  status: TrackerStatus;
  lastSentAt: number | null;
  pending: number;
  message: string;
}

const HEARTBEAT_MS = 30_000;
const BATCH_SIZE = 50;

let state: TrackerState = { onDuty: false, status: 'off', lastSentAt: null, pending: 0, message: '' };
const listeners = new Set<() => void>();

let userId: string | null = null;
let queue: QueuedPing[] = [];
let lastSent: Fix | null = null;
let lastFix: Fix | null = null;
let context: { routeId?: string | null; deliverySession?: 'morning' | 'evening' | null } = {};
let watchId: number | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let wakeLock: { release: () => Promise<void> } | null = null;
let flushing = false;
let blocked = false;

function setState(patch: Partial<TrackerState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

const dutyKey = (id: string) => `milkagri:tracking:on-duty:${id}`;
const queueKey = (id: string) => `milkagri:tracking:queue:${id}`;

function readOnDuty(id: string): boolean {
  try {
    // On duty unless the agent switched it off themselves.
    return localStorage.getItem(dutyKey(id)) !== 'false';
  } catch {
    return true;
  }
}

function persistQueue() {
  if (!userId) return;
  try {
    if (queue.length) localStorage.setItem(queueKey(userId), JSON.stringify(queue));
    else localStorage.removeItem(queueKey(userId));
  } catch {
    // Storage full or blocked — the queue still lives in memory.
  }
  setState({ pending: queue.length });
}

function loadQueue(id: string): QueuedPing[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(queueKey(id)) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Field agents with a delivery or collection job share their location. */
export function isTrackedAgent(user: Pick<User, 'role' | 'agentRoles'> | null | undefined): boolean {
  if (!user || user.role !== 'delivery_agent') return false;
  return !!user.agentRoles?.some((role) => role === 'delivery' || role === 'collection');
}

async function flush() {
  if (flushing || blocked || queue.length === 0) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  flushing = true;
  try {
    while (queue.length > 0) {
      const batch = queue.slice(0, BATCH_SIZE);
      try {
        await api.post('/api/v1/delivery/location/pings', { pings: batch });
      } catch (err) {
        const status = (err as ApiError)?.status;
        if (status === 400 || status === 422) {
          // A malformed fix would block everything behind it forever.
          queue = queue.slice(batch.length);
          persistQueue();
          continue;
        }
        if (status === 401 || status === 403) {
          blocked = true;
          setState({ status: 'error', message: 'Location sharing is not allowed for this account.' });
        }
        return;
      }
      queue = queue.slice(batch.length);
      persistQueue();
      setState({ lastSentAt: Date.now(), message: '' });
    }
  } finally {
    flushing = false;
  }
}

function onPosition(position: GeolocationPosition) {
  const coords = position.coords;
  const fix: Fix = {
    latitude: coords.latitude,
    longitude: coords.longitude,
    accuracyMeters: Number.isFinite(coords.accuracy) ? coords.accuracy : undefined,
    speedKmph: coords.speed !== null && Number.isFinite(coords.speed) ? coords.speed * 3.6 : undefined,
    headingDegrees: coords.heading !== null && Number.isFinite(coords.heading) ? coords.heading : undefined,
    at: position.timestamp || Date.now(),
  };

  // Many phones report no speed or heading; work them out from the last fix.
  if (lastFix && fix.at > lastFix.at) {
    const moved = haversineMeters(lastFix, fix);
    if (fix.speedKmph === undefined) fix.speedKmph = (moved / ((fix.at - lastFix.at) / 1000)) * 3.6;
    if (fix.headingDegrees === undefined && moved >= 15) fix.headingDegrees = bearingDegrees(lastFix, fix);
  }
  lastFix = fix;

  if (state.status !== 'live') setState({ status: 'live', message: '' });
  if (!shouldSendFix(lastSent, fix)) return;
  lastSent = fix;
  queue = enqueuePing(queue, toPing(fix, context));
  persistQueue();
  void flush();
}

function onPositionError(error: GeolocationPositionError) {
  if (error.code === error.PERMISSION_DENIED) {
    stopWatching();
    setState({ status: 'denied', message: 'Location permission is off. Allow location for this app to share it.' });
    return;
  }
  // Timeouts and lost signal are temporary — keep watching.
  setState({ message: error.code === error.TIMEOUT ? 'Waiting for GPS signal…' : 'GPS signal lost. Retrying…' });
}

const GEO_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 };

function pollNow() {
  navigator.geolocation?.getCurrentPosition(onPosition, () => {}, { ...GEO_OPTIONS, maximumAge: 15_000 });
}

async function keepScreenAwake() {
  const wakeLockApi = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
  if (!wakeLockApi || wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await wakeLockApi.request('screen');
    (wakeLock as unknown as EventTarget).addEventListener?.('release', () => {
      wakeLock = null;
    });
  } catch {
    wakeLock = null;
  }
}

function onVisibilityChange() {
  if (document.visibilityState !== 'visible' || !state.onDuty) return;
  // The OS may have paused us in the background; catch up straight away.
  pollNow();
  void flush();
  void keepScreenAwake();
}

function onOnline() {
  void flush();
}

function startWatching() {
  if (watchId !== null) return;
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    setState({ status: 'unsupported', message: 'This phone or browser cannot share location.' });
    return;
  }
  setState({ status: 'starting', message: 'Finding your location…' });
  watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, GEO_OPTIONS);
  heartbeat = setInterval(() => {
    pollNow();
    void flush();
  }, HEARTBEAT_MS);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('online', onOnline);
  void keepScreenAwake();
}

function stopWatching() {
  if (watchId !== null) navigator.geolocation?.clearWatch(watchId);
  watchId = null;
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('online', onOnline);
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}

/** Starts sharing for a signed-in field agent. Returns a stop function (sign-out, unmount). */
export function startAgentTracking(user: Pick<User, 'id' | 'role' | 'agentRoles'>): () => void {
  if (!isTrackedAgent(user)) return () => {};
  userId = user.id;
  blocked = false;
  queue = loadQueue(user.id);
  lastSent = null;
  lastFix = null;
  const onDuty = readOnDuty(user.id);
  setState({ onDuty, status: 'off', pending: queue.length, message: '' });
  if (onDuty) startWatching();
  void flush();

  return () => {
    stopWatching();
    userId = null;
    setState({ onDuty: false, status: 'off', message: '' });
  };
}

/** The agent's own "On duty / Off duty" switch. */
export function setOnDuty(onDuty: boolean) {
  if (!userId) return;
  try {
    localStorage.setItem(dutyKey(userId), String(onDuty));
  } catch {
    // ignore
  }
  setState({ onDuty });
  if (onDuty) {
    blocked = false;
    startWatching();
    pollNow();
  } else {
    stopWatching();
    lastSent = null;
    setState({ status: 'off', message: '' });
  }
}

/** Pages that know the agent's route and shift (e.g. deliveries) tag the pings with them. */
export function setTrackingContext(next: { routeId?: string | null; deliverySession?: 'morning' | 'evening' | null }) {
  context = next;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAgentTracking(): TrackerState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}
