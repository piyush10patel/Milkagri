// Prepares a cropped slip photo for the vision model, on the phone, before
// upload:
//
// 1. Cleans it up like a document scanner: grayscale, divides out uneven
//    lighting and shadows, then stretches contrast so ink is dark and paper
//    is white. Deliberately NOT thresholded to pure black/white — that
//    erases the thin strokes (matras, the dot of ं, tally marks) the model
//    most needs.
// 2. Cuts a tall slip into roughly square strips, cutting only where there
//    is no writing (blank gaps or ruled lines between rows). The model's
//    provider shrinks every image to about 1120px on its longest side, so a
//    tall slip sent whole loses half its detail; as strips, each part keeps
//    it.
//
// The pixel math lives in pure functions (flattenAndStretch, chooseCuts) so
// it can be unit-tested; the canvas plumbing around them is thin.

/** Longest edge of each uploaded strip. Above ~1120px the provider downsizes anyway. */
const MAX_STRIP_EDGE = 1400;
/** A slip taller than this × its width is cut into strips. */
const SPLIT_ASPECT = 1.35;
/** Target strip height as a multiple of the width (1 = square, the model's best fit). */
const STRIP_ASPECT = 1;
/** Max strips per slip — must not exceed the server's MAX_SLIP_PARTS. */
export const MAX_STRIPS = 6;
/** Background is estimated at 1/BG_DOWNSCALE resolution — wider than any pen stroke. */
const BG_DOWNSCALE = 24;
/** Pixel value below which a pixel counts as ink when looking for cut lines. */
const INK_LEVEL = 140;

/**
 * Shadow/lighting removal + contrast stretch. `gray` and `background` are
 * per-pixel luminance (0-255); `background` is a heavily blurred copy of
 * the image, i.e. the paper's brightness at each point. Dividing by it makes
 * the paper uniformly white wherever the shadow falls. Returns new values.
 */
export function flattenAndStretch(gray: Uint8ClampedArray, background: Uint8ClampedArray): Uint8ClampedArray {
  const n = gray.length;
  const flat = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const bg = Math.max(background[i], 1);
    flat[i] = Math.min(1, gray[i] / bg);
  }

  // Stretch: the darkest ~1% of pixels (ink) go to black. Paper is already
  // ~1 after flattening.
  const histogram = new Uint32Array(256);
  for (let i = 0; i < n; i++) histogram[Math.round(flat[i] * 255)]++;
  let seen = 0;
  let low = 0;
  const lowTarget = n * 0.01;
  for (let v = 0; v < 256; v++) {
    seen += histogram[v];
    if (seen >= lowTarget) {
      low = v / 255;
      break;
    }
  }
  const high = 0.92; // anything this close to the paper's brightness is paper
  const range = Math.max(high - low, 0.05);

  const out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) {
    const t = Math.min(1, Math.max(0, (flat[i] - low) / range));
    // Gamma < 1 keeps faint pencil strokes visible instead of washing them out.
    out[i] = Math.round(Math.pow(t, 1.4) * 255);
  }
  return out;
}

/**
 * Picks y positions to cut a slip `height` px tall into strips about
 * `targetHeight` px tall. `inkPerRow[y]` is the number of ink pixels on pixel
 * row y. Each cut lands on the cleanest row near its ideal position — a
 * blank gap or a ruled line (a row that is almost all ink, edge to edge) —
 * so no line of handwriting is ever cut in half.
 */
export function chooseCuts(inkPerRow: number[], width: number, targetHeight: number): number[] {
  const height = inkPerRow.length;
  // Allow strips a little taller than the target before adding another cut.
  const count = Math.min(MAX_STRIPS, Math.max(1, Math.ceil(height / (targetHeight * 1.15))));
  if (count <= 1) return [];

  const stripHeight = height / count;
  const window = Math.round(stripHeight * 0.2);
  // A ruled line spans most of the width: it sits between rows, so it counts
  // as clean. Anything else on a pixel row is writing — even a lone tally
  // stroke, which is only a few pixels wide.
  const rowInk = inkPerRow.map((ink) => (ink > width * 0.5 ? 0 : ink));
  // A cut is only as clean as the dirtiest row near it, so it never lands
  // just under a line of writing or through a stroke's tip.
  const fullMargin = Math.max(4, Math.round(height * 0.003));
  const cost = (y: number, margin: number) => {
    let worst = 0;
    for (let k = -margin; k <= margin; k++) {
      worst = Math.max(worst, rowInk[Math.min(height - 1, Math.max(0, y + k))]);
    }
    return worst;
  };

  const cuts: number[] = [];
  for (let i = 1; i < count; i++) {
    const ideal = Math.round(stripHeight * i);
    const from = Math.max(1, ideal - window);
    const to = Math.min(height - 2, ideal + window);
    // Prefer a clean band; if writing sits right up against the ruled lines
    // (no blank gap anywhere nearby), settle for the cleanest single pixel
    // row — normally the ruled line itself.
    let costs: number[] = [];
    let lowest = Number.POSITIVE_INFINITY;
    for (const margin of [fullMargin, 0]) {
      costs = [];
      lowest = Number.POSITIVE_INFINITY;
      for (let y = from; y <= to; y++) {
        const c = cost(y, margin);
        costs.push(c);
        lowest = Math.min(lowest, c);
      }
      if (lowest === 0) break;
    }
    // Of the cleanest positions, take the clean run nearest the ideal and
    // cut through its middle — the middle of the gap between two rows.
    let best = ideal;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let y = from; y <= to; y++) {
      if (costs[y - from] !== lowest) continue;
      let runEnd = y;
      while (runEnd + 1 <= to && costs[runEnd + 1 - from] === lowest) runEnd++;
      const middle = Math.round((y + runEnd) / 2);
      const distance = Math.abs(middle - ideal);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = middle;
      }
      y = runEnd;
    }
    if (cuts.length === 0 || best > cuts[cuts.length - 1] + 20) cuts.push(best);
  }
  return cuts;
}

function toBlob(canvas: HTMLCanvasElement, quality = 0.9): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the slip image'))), 'image/jpeg', quality);
  });
}

function canvasOf(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available on this device');
  return { canvas, ctx };
}

export interface PreparedSlip {
  /** The whole cleaned-up slip, shown to the user as "what the AI read". */
  cleaned: Blob;
  /** What is uploaded: the cleaned slip, cut into strips if it is tall. */
  strips: Blob[];
  quality: PhotoQuality;
}

/** Cleans up a cropped slip photo and cuts it into strips for upload. */
export async function prepareSlipImage(cropped: Blob): Promise<PreparedSlip> {
  const bitmap = await createImageBitmap(cropped);
  const { width, height } = bitmap;
  const { canvas, ctx } = canvasOf(width, height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  // 1. Grayscale.
  const image = ctx.getImageData(0, 0, width, height);
  const px = image.data;
  const gray = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (px[p] * 299 + px[p + 1] * 587 + px[p + 2] * 114) / 1000;
  }

  // 2. Paper brightness: shrink hard then scale back up with smoothing — a
  //    cheap, wide blur done by the GPU. Ink is thin and sparse, so the
  //    paper dominates each averaged block.
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    px[p] = px[p + 1] = px[p + 2] = gray[i];
  }
  ctx.putImageData(image, 0, 0);
  const small = canvasOf(Math.max(1, Math.round(width / BG_DOWNSCALE)), Math.max(1, Math.round(height / BG_DOWNSCALE)));
  small.ctx.imageSmoothingQuality = 'high';
  small.ctx.drawImage(canvas, 0, 0, small.canvas.width, small.canvas.height);
  const bgCanvas = canvasOf(width, height);
  bgCanvas.ctx.imageSmoothingQuality = 'high';
  bgCanvas.ctx.drawImage(small.canvas, 0, 0, width, height);
  const bgData = bgCanvas.ctx.getImageData(0, 0, width, height).data;
  const background = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < background.length; i++, p += 4) background[i] = bgData[p];

  // 3. Flatten + stretch, and count ink per pixel row for choosing cuts.
  const cleanedGray = flattenAndStretch(gray, background);
  const inkPerRow = new Array<number>(height).fill(0);
  for (let y = 0, i = 0; y < height; y++) {
    let ink = 0;
    for (let x = 0; x < width; x++, i++) if (cleanedGray[i] < INK_LEVEL) ink++;
    inkPerRow[y] = ink;
  }
  for (let i = 0, p = 0; i < cleanedGray.length; i++, p += 4) {
    px[p] = px[p + 1] = px[p + 2] = cleanedGray[i];
    px[p + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);

  // 4. Cut tall slips into strips at the cleanest rows.
  const bounds: Array<[number, number]> = [];
  if (height > width * SPLIT_ASPECT) {
    const cuts = chooseCuts(inkPerRow, width, width * STRIP_ASPECT);
    let top = 0;
    for (const cut of cuts) {
      bounds.push([top, cut]);
      top = cut;
    }
    bounds.push([top, height]);
  } else {
    bounds.push([0, height]);
  }

  const strips: Blob[] = [];
  for (const [top, bottom] of bounds) {
    const stripH = bottom - top;
    const scale = Math.min(1, MAX_STRIP_EDGE / Math.max(width, stripH));
    const strip = canvasOf(Math.round(width * scale), Math.round(stripH * scale));
    strip.ctx.imageSmoothingQuality = 'high';
    strip.ctx.drawImage(canvas, 0, top, width, stripH, 0, 0, strip.canvas.width, strip.canvas.height);
    strips.push(await toBlob(strip.canvas));
  }

  const cleaned = await toBlob(canvas, 0.85);
  let paper = 0;
  for (let i = 0; i < background.length; i++) paper += background[i];
  const quality: PhotoQuality = {
    sharpness: edgeSharpness(cleanedGray, width, height),
    paperBrightness: Math.round(paper / Math.max(1, background.length)),
  };
  return { cleaned, strips, quality };
}

/** How usable a slip photo is, measured on the cleaned-up image. */
export interface PhotoQuality {
  /** Strength of the sharpest ink edges (0-510); a blurred photo has only soft edges. */
  sharpness: number;
  /** Average paper brightness before clean-up (0-255); low means a dark photo. */
  paperBrightness: number;
}

const QUALITY_WIDTH = 800;

/**
 * Edge strength of the sharpest 0.5% of pixels, at a fixed ~800px width so
 * the camera's resolution doesn't matter. Taken from the strongest edges
 * only, so a slip with little writing isn't mistaken for a blurry one.
 */
export function edgeSharpness(gray: ArrayLike<number>, width: number, height: number): number {
  const f = Math.max(1, Math.round(width / QUALITY_WIDTH));
  const w = Math.floor(width / f);
  const h = Math.floor(height / f);
  if (w < 3 || h < 3) return 0;

  const pooled = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let dy = 0; dy < f; dy++) {
        const row = (y * f + dy) * width + x * f;
        for (let dx = 0; dx < f; dx++) sum += gray[row + dx];
      }
      pooled[y * w + x] = sum / (f * f);
    }
  }

  const histogram = new Uint32Array(511);
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const g = Math.abs(pooled[i + 1] - pooled[i - 1]) + Math.abs(pooled[i + w] - pooled[i - w]);
      histogram[Math.min(510, Math.round(g))]++;
      n++;
    }
  }
  let seen = 0;
  for (let v = 510; v >= 0; v--) {
    seen += histogram[v];
    if (seen >= n * 0.005) return v;
  }
  return 0;
}

// Measured on synthetic handwriting: sharp ~420-470, slightly soft 130-260,
// clearly blurred 75-95, badly blurred under 50. Only clearly unreadable photos warn.
export const MIN_SHARPNESS = 60;
export const MIN_PAPER_BRIGHTNESS = 60;

export function photoProblem(quality: PhotoQuality): 'blurry' | 'dark' | null {
  if (quality.paperBrightness < MIN_PAPER_BRIGHTNESS) return 'dark';
  if (quality.sharpness < MIN_SHARPNESS) return 'blurry';
  return null;
}
