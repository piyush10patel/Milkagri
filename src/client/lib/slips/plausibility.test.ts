import { describe, expect, it } from 'vitest';
import { flagUnusualQuantities, isUnusualQuantity, usualFor } from './plausibility';
import type { SlipEntry } from './types';

describe('isUnusualQuantity', () => {
  it('catches the swaps that change the litres a lot', () => {
    expect(isUnusualQuantity(8, 4)).toBe(true); // ४ read as 8
    expect(isUnusualQuantity(2, 8)).toBe(true); // ८ read as २
  });

  it('lets normal day-to-day variation through', () => {
    expect(isUnusualQuantity(5, 4)).toBe(false);
    expect(isUnusualQuantity(2, 1)).toBe(false); // doubled, but only 1 L more
    expect(isUnusualQuantity(7, 8)).toBe(false); // ७ vs ८ is too close to catch this way
  });

  it('says nothing without history or a number', () => {
    expect(isUnusualQuantity(8, null)).toBe(false);
    expect(isUnusualQuantity(null, 4)).toBe(false);
    expect(isUnusualQuantity(0, 4)).toBe(false);
  });
});

describe('flagUnusualQuantities', () => {
  const usual = [{ farmerId: 'f1', morning: 4, evening: 2 }];
  const entry = (farmerId: string | null, total: number) =>
    ({ id: farmerId ?? 'x', verified_farmer_id: farmerId, verified_total: total, flags: [] }) as unknown as SlipEntry;

  it("flags rows far from the matched farmer's usual milk for the shift", () => {
    const [far, near, unmatched] = flagUnusualQuantities([entry('f1', 8), entry('f1', 4.25), entry(null, 8)], usual, 'morning');
    expect(far.flags).toEqual(['unusual_quantity']);
    expect(near.flags).toEqual([]);
    expect(unmatched.flags).toEqual([]);
  });

  it('uses the shift being scanned', () => {
    expect(usualFor(usual, 'f1', 'evening')).toBe(2);
    expect(flagUnusualQuantities([entry('f1', 4)], usual, 'evening')[0].flags).toEqual(['unusual_quantity']);
  });
});
