import { describe, it, expect } from 'vitest';
import { chooseCuts, edgeSharpness, flattenAndStretch, MAX_STRIPS, MIN_SHARPNESS, photoProblem } from './slipImage';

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

describe('photo quality', () => {
  // A small page with crisp dark strokes on white paper.
  function page(width: number, height: number): Float32Array {
    const img = new Float32Array(width * height).fill(255);
    for (let line = 20; line < height - 20; line += 40) {
      for (let x = 30; x < width - 30; x++) {
        for (let t = 0; t < 3; t++) img[(line + Math.round(8 * Math.sin(x / 6)) + t) * width + x] = 20;
      }
    }
    return img;
  }

  function boxBlur(img: Float32Array, width: number, height: number, r: number): Float32Array {
    let src = img;
    for (let pass = 0; pass < 3; pass++) {
      const out = new Float32Array(src.length);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let sum = 0;
          let count = 0;
          for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
              const xx = x + dx;
              const yy = y + dy;
              if (xx >= 0 && yy >= 0 && xx < width && yy < height) {
                sum += src[yy * width + xx];
                count++;
              }
            }
          }
          out[y * width + x] = sum / count;
        }
      }
      src = out;
    }
    return src;
  }

  it('passes a sharp photo and warns about a badly blurred one', () => {
    const sharp = page(400, 300);
    expect(edgeSharpness(sharp, 400, 300)).toBeGreaterThan(MIN_SHARPNESS * 3);
    expect(edgeSharpness(boxBlur(sharp, 400, 300, 5), 400, 300)).toBeLessThan(MIN_SHARPNESS);
  });

  it('names the problem, darkness first', () => {
    expect(photoProblem({ sharpness: 300, paperBrightness: 180 })).toBeNull();
    expect(photoProblem({ sharpness: 20, paperBrightness: 180 })).toBe('blurry');
    expect(photoProblem({ sharpness: 20, paperBrightness: 30 })).toBe('dark');
  });
});
