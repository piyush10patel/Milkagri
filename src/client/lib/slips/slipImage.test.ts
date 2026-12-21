import { describe, it, expect } from 'vitest';
import { chooseCuts, flattenAndStretch, MAX_STRIPS } from './slipImage';

describe('flattenAndStretch', () => {
  it('turns shadowed paper white while keeping ink dark', () => {
    // Paper at 200 in the light and 100 in a shadow; ink at 40 in the light and 20 in the shadow.
    const gray = new Uint8ClampedArray([200, 200, 40, 100, 100, 20]);
    const background = new Uint8ClampedArray([200, 200, 200, 100, 100, 100]);
    const out = flattenAndStretch(gray, background);
    expect(out[0]).toBe(255);
    expect(out[3]).toBe(255); // shadowed paper is as white as lit paper
    expect(out[2]).toBeLessThan(30);
    expect(out[5]).toBeLessThan(30); // ink in the shadow is as dark as ink in the light
  });

  it('keeps faint strokes visible rather than erasing them', () => {
    const gray = new Uint8ClampedArray([200, 200, 200, 30, 150]);
    const background = new Uint8ClampedArray([200, 200, 200, 200, 200]);
    const out = flattenAndStretch(gray, background);
    expect(out[4]).toBeGreaterThan(out[3]);
    expect(out[4]).toBeLessThan(255);
  });
});

/** A synthetic slip: `rows` lines of writing, each `rowHeight` px, with blank gaps between. */
function slipProfile(rows: number, rowHeight: number, gap: number, width: number): number[] {
  const profile: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let y = 0; y < rowHeight; y++) profile.push(Math.round(width * 0.2));
    for (let y = 0; y < gap; y++) profile.push(0);
  }
  return profile;
}

describe('chooseCuts', () => {
  it('leaves a short slip whole', () => {
    expect(chooseCuts(slipProfile(5, 40, 20, 1000), 1000, 1000)).toEqual([]);
  });

  it('cuts a tall slip only in the blank gaps between rows', () => {
    const width = 1000;
    const profile = slipProfile(40, 40, 20, width); // 2400px tall
    const cuts = chooseCuts(profile, width, width);
    expect(cuts.length).toBeGreaterThanOrEqual(1);
    for (const cut of cuts) expect(profile[cut]).toBe(0);
  });

  it('treats a ruled line between rows as a good place to cut', () => {
    const width = 1000;
    const profile: number[] = [];
    for (let r = 0; r < 40; r++) {
      for (let y = 0; y < 55; y++) profile.push(300); // dense writing, no blank gap
      for (let y = 0; y < 5; y++) profile.push(980); // ruled line
    }
    const cuts = chooseCuts(profile, width, width);
    expect(cuts.length).toBeGreaterThanOrEqual(1);
    for (const cut of cuts) expect(profile[cut]).toBe(980);
  });

  it('does not cut through a thin tally stroke hanging below a row', () => {
    const width = 900;
    const profile: number[] = [];
    for (let r = 0; r < 30; r++) {
      for (let y = 0; y < 50; y++) profile.push(200); // the row's writing
      for (let y = 0; y < 12; y++) profile.push(4); // a tally stroke reaching below it
      for (let y = 0; y < 20; y++) profile.push(0); // blank gap
      for (let y = 0; y < 3; y++) profile.push(880); // ruled line
    }
    const cuts = chooseCuts(profile, width, width);
    expect(cuts.length).toBeGreaterThanOrEqual(1);
    for (const cut of cuts) {
      // Every pixel row within a few px of the cut must be blank or ruled.
      for (let k = -4; k <= 4; k++) expect([0, 880]).toContain(profile[cut + k]);
    }
  });

  it('never makes more strips than the server accepts', () => {
    const cuts = chooseCuts(slipProfile(400, 40, 20, 500), 500, 500);
    expect(cuts.length + 1).toBeLessThanOrEqual(MAX_STRIPS);
  });
});
