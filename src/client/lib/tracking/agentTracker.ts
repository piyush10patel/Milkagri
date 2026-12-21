/**
 * App-wide live location sharing for field agents (delivery and collection).
 * Once a field agent has the app open, their phone reports its position every
 * few seconds, from whichever page they are on — no switch, no status shown.
 *
 * A web app only runs while it is on screen, so this sends locations only
 * while the app is open and in the foreground. When the app is backgrounded,
 * locked or closed, the phone pauses it and nothing is sent until it is
 * opened again; fixes taken just before a short gap are buffered and sent on
 * return. True background tracking (screen off) needs a native app.
 */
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

const HEARTBEAT_MS = 30_000;
const BATCH_SIZE = 50;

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

const queueKey = (id: string) => `milkagri:tracking:queue:${id}`;

function persistQueue() {
  if (!userId) return;
  try {
    if (queue.length) localStorage.setItem(queueKey(userId), JSON.stringify(queue));
    else localStorage.removeItem(queueKey(userId));
  } catch {
    // Storage full or blocked — the queue still lives in memory.
  }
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
        if (status === 401 || status === 403) blocked = true;
        return;
      }
      queue = queue.slice(batch.length);
      persistQueue();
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

  if (!shouldSendFix(lastSent, fix)) return;
  lastSent = fix;
  queue = enqueuePing(queue, toPing(fix, context));
  persistQueue();
  void flush();
}

function onPositionError() {
  // Permission denied, timeout or lost signal — keep the watch alive; it
  // recovers on its own once a fix is available again. Nothing is surfaced.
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
  if (document.visibilityState !== 'visible') return;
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
  if (typeof navigator === 'undefined' || !navigator.geolocation) return;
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

/**
 * Starts sharing for a signed-in field agent, automatically. Returns a stop
 * function to call on sign-out or unmount.
 */
export function startAgentTracking(user: Pick<User, 'id' | 'role' | 'agentRoles'>): () => void {
  if (!isTrackedAgent(user)) return () => {};
  userId = user.id;
  blocked = false;
  queue = loadQueue(user.id);
  lastSent = null;
  lastFix = null;
  startWatching();
  pollNow();
  void flush();

  return () => {
    stopWatching();
    userId = null;
  };
}

/** Pages that know the agent's route and shift (e.g. deliveries) tag the pings with them. */
export function setTrackingContext(next: { routeId?: string | null; deliverySession?: 'morning' | 'evening' | null }) {
  context = next;
}
