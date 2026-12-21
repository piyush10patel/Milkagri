import { describe, expect, it, vi } from 'vitest';

vi.mock('../../index.js', () => ({ prisma: {} }));

import { clampPingTime } from './delivery.service.js';
import { gpsLocationPingBatchSchema } from './delivery.types.js';

describe('clampPingTime', () => {
  const now = new Date('2026-12-21T06:00:00Z');

  it('uses the server time when the phone sends none', () => {
    expect(clampPingTime(undefined, now)).toEqual(now);
  });

  it('keeps a buffered fix from a few minutes ago', () => {
    expect(clampPingTime('2026-12-21T05:50:00Z', now)).toEqual(new Date('2026-12-21T05:50:00Z'));
  });

  it('pulls a fix stamped in the future back to now', () => {
    expect(clampPingTime('2026-12-21T07:00:00Z', now)).toEqual(now);
  });

  it('drops fixes more than a day old', () => {
    expect(clampPingTime('2026-12-19T06:00:00Z', now)).toBeNull();
  });
});

describe('gpsLocationPingBatchSchema', () => {
  const ping = { latitude: 23.02, longitude: 72.57, capturedAt: '2026-12-21T05:59:00Z' };

  it('accepts up to 50 pings', () => {
    expect(gpsLocationPingBatchSchema.safeParse({ pings: Array(50).fill(ping) }).success).toBe(true);
    expect(gpsLocationPingBatchSchema.safeParse({ pings: Array(51).fill(ping) }).success).toBe(false);
    expect(gpsLocationPingBatchSchema.safeParse({ pings: [] }).success).toBe(false);
  });
});
