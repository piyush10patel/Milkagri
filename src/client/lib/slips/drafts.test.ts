import { describe, expect, it } from 'vitest';
import { pickResumableBatch, stalePhotoBatches } from './drafts';
import type { SlipBatch } from './types';

const NOW = Date.parse('2026-12-21T10:00:00Z');
const HOUR = 60 * 60 * 1000;

function batch(id: string, patch: Partial<SlipBatch>): SlipBatch {
  return {
    id,
    villageId: 'v1',
    villageName: 'Rampur',
    collectionDate: '2026-12-21',
    deliverySession: 'morning',
    status: 'needs_review',
    createdAt: NOW - HOUR,
    updatedAt: NOW - HOUR,
    ...patch,
  } as SlipBatch;
}

describe('pickResumableBatch', () => {
  it('picks the most recently touched unfinished slip for this village and day', () => {
    const picked = pickResumableBatch(
      [batch('older', { updatedAt: NOW - 3 * HOUR }), batch('newer', { updatedAt: NOW - HOUR })],
      'v1',
      '2026-12-21',
      NOW,
    );
    expect(picked?.id).toBe('newer');
  });

  it('resumes a photo still being cropped only if the photo was kept', () => {
    const withPhoto = batch('photo', { status: 'capturing', imageBlob: new Blob(['x']) });
    const withoutPhoto = batch('nophoto', { status: 'capturing', updatedAt: NOW });
    expect(pickResumableBatch([withPhoto, withoutPhoto], 'v1', '2026-12-21', NOW)?.id).toBe('photo');
  });

  it('ignores other villages, other days, recorded slips and stale drafts', () => {
    const picked = pickResumableBatch(
      [
        batch('other-village', { villageId: 'v2' }),
        batch('other-day', { collectionDate: '2026-12-20' }),
        batch('recorded', { status: 'verified' }),
        batch('stale', { updatedAt: NOW - 13 * HOUR }),
      ],
      'v1',
      '2026-12-21',
      NOW,
    );
    expect(picked).toBeNull();
  });
});

describe('stalePhotoBatches', () => {
  it('drops unrecorded scans older than 2 days but keeps queued and recent ones', () => {
    const old = NOW - 3 * 24 * HOUR;
    const stale = stalePhotoBatches(
      [
        batch('old-failed', { status: 'failed', updatedAt: old }),
        batch('old-review', { status: 'needs_review', updatedAt: old }),
        batch('old-queued', { status: 'failed', updatedAt: old }),
        batch('old-verified', { status: 'verified', updatedAt: old }),
        batch('recent', { status: 'needs_review', updatedAt: NOW - HOUR }),
      ],
      new Set(['old-queued']),
      NOW,
    );
    expect(stale.map((b) => b.id)).toEqual(['old-failed', 'old-review']);
  });
});
