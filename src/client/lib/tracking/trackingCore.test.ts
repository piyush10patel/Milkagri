import { describe, expect, it } from 'vitest';
import {
  bearingDegrees,
  enqueuePing,
  haversineMeters,
  liveStateFor,
  sessionForTime,
  shouldSendFix,
  toPing,
  type Fix,
  type QueuedPing,
} from './trackingCore';

const base: Fix = { latitude: 23.0225, longitude: 72.5714, accuracyMeters: 8, at: 1_000_000 };
/** Roughly `meters` north of base. */
const north = (meters: number, at: number, accuracyMeters = 8): Fix => ({
  latitude: base.latitude + meters / 111_320,
  longitude: base.longitude,
  accuracyMeters,
  at,
});

describe('haversineMeters', () => {
  it('measures short distances accurately', () => {
    expect(haversineMeters(base, north(100, 0))).toBeCloseTo(100, 0);
  });
});

describe('shouldSendFix', () => {
  it('always sends the first fix', () => {
    expect(shouldSendFix(null, base)).toBe(true);
  });

  it('never sends twice within a few seconds', () => {
    expect(shouldSendFix(base, north(200, base.at + 1_000))).toBe(false);
  });

  it('sends promptly after a real move', () => {
    expect(shouldSendFix(base, north(40, base.at + 4_000))).toBe(true);
  });

  it('sends every few seconds while moving slowly', () => {
    expect(shouldSendFix(base, north(15, base.at + 5_000))).toBe(false);
    expect(shouldSendFix(base, north(15, base.at + 9_000))).toBe(true);
  });

  it('ignores GPS jitter while standing, but still checks in now and then', () => {
    expect(shouldSendFix(base, north(4, base.at + 20_000))).toBe(false);
    expect(shouldSendFix(base, north(4, base.at + 46_000))).toBe(true);
  });

  it('holds back very inaccurate fixes', () => {
    expect(shouldSendFix(base, north(300, base.at + 10_000, 900))).toBe(false);
    expect(shouldSendFix(base, north(300, base.at + 50_000, 900))).toBe(true);
  });
});

describe('sessionForTime', () => {
  it('uses India time', () => {
    expect(sessionForTime(new Date('2026-12-21T02:00:00Z'))).toBe('morning'); // 7:30 AM IST
    expect(sessionForTime(new Date('2026-12-21T08:29:00Z'))).toBe('morning'); // 1:59 PM IST
    expect(sessionForTime(new Date('2026-12-21T08:31:00Z'))).toBe('evening'); // 2:01 PM IST
    expect(sessionForTime(new Date('2026-12-21T19:00:00Z'))).toBe('morning'); // 0:30 AM IST
  });
});

describe('enqueuePing', () => {
  it('drops the oldest pings once full', () => {
    const ping = (n: number): QueuedPing => ({ latitude: n, longitude: 0, capturedAt: String(n) });
    let queue: QueuedPing[] = [];
    for (let i = 0; i < 5; i += 1) queue = enqueuePing(queue, ping(i), 3);
    expect(queue.map((item) => item.latitude)).toEqual([2, 3, 4]);
  });
});

describe('toPing', () => {
  it('keeps values inside what the server accepts', () => {
    const ping = toPing({ ...base, speedKmph: 512, headingDegrees: 360.04, accuracyMeters: 25_000 }, { routeId: null });
    expect(ping.speedKmph).toBe(300);
    expect(ping.headingDegrees).toBe(360);
    expect(ping.accuracyMeters).toBe(10_000);
    expect(ping.routeId).toBeUndefined();
    expect(ping.capturedAt).toBe(new Date(base.at).toISOString());
  });

  it('uses the page-provided shift when there is one', () => {
    expect(toPing(base, { deliverySession: 'evening' }).deliverySession).toBe('evening');
  });
});

describe('bearingDegrees', () => {
  it('points north and east', () => {
    expect(bearingDegrees(base, north(100, 0))).toBeCloseTo(0, 0);
    expect(bearingDegrees(base, { latitude: base.latitude, longitude: base.longitude + 0.001 })).toBeCloseTo(90, 0);
  });
});

describe('liveStateFor', () => {
  const now = Date.parse('2026-12-21T06:00:00Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();
  it('labels agents by how fresh and fast their last update is', () => {
    expect(liveStateFor(ago(10_000), 22, now)).toBe('moving');
    expect(liveStateFor(ago(10_000), 1, now)).toBe('stopped');
    expect(liveStateFor(ago(5 * 60_000), 22, now)).toBe('idle');
    expect(liveStateFor(ago(15 * 60_000), 22, now)).toBe('offline');
  });
});
