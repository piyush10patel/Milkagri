import { useEffect, useRef, useState } from 'react';
import { RotateCcw, RotateCw, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface CropRotateCanvasProps {
  imageBlob: Blob;
  onConfirm: (croppedBlob: Blob) => void;
  onCancel: () => void;
}

interface CropBox {
  x: number; // fraction of rendered width, 0-1
  y: number;
  width: number;
  height: number;
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

const DEFAULT_BOX: CropBox = { x: 0.05, y: 0.05, width: 0.9, height: 0.9 };

// Longest edge of the exported crop. Generous on purpose: a tall slip is
// cut into strips before upload (see lib/slips/slipImage.ts), and each strip
// should keep the full width of the photo. This crop itself never leaves
// the phone.
const EXPORT_MAX_EDGE = 3200;
const EXPORT_MAX_BYTES = 4 * 1024 * 1024;

/**
 * Crop + rotate step before OCR. Quick 90° buttons handle a sideways
 * photo; the fine slider handles deskewing a slip that was photographed at
 * a slight angle. The crop box is stored as fractions of the rendered
 * canvas so it maps cleanly onto the full-resolution output regardless of
 * how large the preview is on screen.
 */
export function CropRotateCanvas({ imageBlob, onConfirm, onCancel }: CropRotateCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<ImageBitmap | null>(null);
  const dragRef = useRef<{ handle: DragHandle; startX: number; startY: number; box: CropBox } | null>(null);
  const rafRef = useRef<number | null>(null);

  const [quickRotation, setQuickRotation] = useState(0); // 0 | 90 | 180 | 270
  const [fineRotation, setFineRotation] = useState(0); // -15..15, deskew
  const [box, setBox] = useState<CropBox>(DEFAULT_BOX);
  const [renderSize, setRenderSize] = useState({ width: 0, height: 0 });

  // Coalesces redraws to once per animation frame. Needed because the
  // deskew slider fires onChange continuously while dragging — without
  // this, every tick triggers an immediate full-canvas redraw and can
  // visibly drop frames on a mid-range Android.
  function scheduleDraw() {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      draw();
    });
  }

  // Decode the source image once, capped at a sane preview resolution.
  // createImageBitmap's resize happens during decode (hardware-accelerated
  // where available) instead of decoding a full 12MP camera photo (~48MB
  // of raw pixels) and only then drawing it small — a real OOM risk on a
  // low-RAM Android device. 2000px wide keeps handwriting legible.
  useEffect(() => {
    let cancelled = false;
    let bitmap: ImageBitmap | null = null;
    createImageBitmap(imageBlob, { resizeWidth: 2000, resizeQuality: 'high' }).then((result) => {
      if (cancelled) {
        result.close();
        return;
      }
      bitmap = result;
      imageRef.current = result;
      scheduleDraw();
    });
    return () => {
      cancelled = true;
      bitmap?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageBlob]);

  // Redraw whenever rotation changes.
  useEffect(() => {
    scheduleDraw();
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickRotation, fineRotation]);

  function draw() {
    const img = imageRef.current;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!img || !canvas || !container) return;

    const totalRotationRad = ((quickRotation + fineRotation) * Math.PI) / 180;
    const swapDimensions = quickRotation === 90 || quickRotation === 270;
    const sourceW = swapDimensions ? img.height : img.width;
    const sourceH = swapDimensions ? img.width : img.height;

    const maxW = container.clientWidth;
    // Bounding by width alone let a tall/long slip photo render far taller
    // than the screen. The container has touch-action:none (needed so a
    // crop-handle drag doesn't also scroll the page) — when the canvas fills
    // the whole viewport, there's no touchable surface left to scroll from,
    // so the confirm button below it becomes unreachable on a small device.
    // Capping by available height too keeps the canvas from ever doing that.
    const maxH = window.innerHeight * 0.45;
    const scale = Math.min(1, maxW / sourceW, maxH / sourceH);
    const renderW = Math.round(sourceW * scale);
    const renderH = Math.round(sourceH * scale);

    canvas.width = renderW;
    canvas.height = renderH;
    setRenderSize({ width: renderW, height: renderH });

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, renderW, renderH);
    ctx.save();
    ctx.translate(renderW / 2, renderH / 2);
    ctx.rotate(totalRotationRad);
    const drawScale = scale;
    ctx.drawImage(img, (-img.width * drawScale) / 2, (-img.height * drawScale) / 2, img.width * drawScale, img.height * drawScale);
    ctx.restore();
  }

  function handlePointerDown(handle: DragHandle) {
    return (e: React.PointerEvent) => {
      e.stopPropagation();
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      dragRef.current = { handle, startX: e.clientX, startY: e.clientY, box };
    };
  }

  function handlePointerMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag || renderSize.width === 0) return;

    const dxFrac = (e.clientX - drag.startX) / renderSize.width;
    const dyFrac = (e.clientY - drag.startY) / renderSize.height;
    const { box: start, handle } = drag;

    let next: CropBox = { ...start };
    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

    if (handle === 'move') {
      next.x = clamp01(start.x + dxFrac);
      next.y = clamp01(start.y + dyFrac);
      next.x = Math.min(next.x, 1 - start.width);
      next.y = Math.min(next.y, 1 - start.height);
    } else {
      if (handle.includes('w')) {
        const newX = clamp01(start.x + dxFrac);
        next.width = start.width + (start.x - newX);
        next.x = newX;
      }
      if (handle.includes('e')) {
        next.width = clamp01(start.width + dxFrac);
      }
      if (handle.includes('n')) {
        const newY = clamp01(start.y + dyFrac);
        next.height = start.height + (start.y - newY);
        next.y = newY;
      }
      if (handle.includes('s')) {
        next.height = clamp01(start.height + dyFrac);
      }
      next.width = Math.max(0.05, next.width);
      next.height = Math.max(0.05, next.height);
    }

    setBox(next);
  }

  function handlePointerUp() {
    dragRef.current = null;
  }

  // Crops from the decoded photo at full resolution, not from the on-screen
  // preview canvas, which is shrunk to fit the screen and would hand the
  // vision model an image too small to read handwriting from.
  function handleConfirm() {
    const img = imageRef.current;
    if (!img) return;

    const swapDimensions = quickRotation === 90 || quickRotation === 270;
    const fullW = swapDimensions ? img.height : img.width;
    const fullH = swapDimensions ? img.width : img.height;

    const rotated = document.createElement('canvas');
    rotated.width = fullW;
    rotated.height = fullH;
    const rotatedCtx = rotated.getContext('2d');
    if (!rotatedCtx) return;
    rotatedCtx.fillStyle = '#ffffff';
    rotatedCtx.fillRect(0, 0, fullW, fullH);
    rotatedCtx.translate(fullW / 2, fullH / 2);
    rotatedCtx.rotate(((quickRotation + fineRotation) * Math.PI) / 180);
    rotatedCtx.drawImage(img, -img.width / 2, -img.height / 2);

    const pxX = Math.round(box.x * fullW);
    const pxY = Math.round(box.y * fullH);
    const pxW = Math.max(1, Math.round(box.width * fullW));
    const pxH = Math.max(1, Math.round(box.height * fullH));
    const outScale = Math.min(1, EXPORT_MAX_EDGE / Math.max(pxW, pxH));

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = Math.round(pxW * outScale);
    cropCanvas.height = Math.round(pxH * outScale);
    const ctx = cropCanvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(rotated, pxX, pxY, pxW, pxH, 0, 0, cropCanvas.width, cropCanvas.height);
    // Free the full-size intermediate right away on low-RAM phones.
    rotated.width = 0;
    rotated.height = 0;

    cropCanvas.toBlob((blob) => {
      if (!blob) return;
      if (blob.size <= EXPORT_MAX_BYTES) {
        onConfirm(blob);
        return;
      }
      cropCanvas.toBlob((smaller) => {
        if (smaller) onConfirm(smaller);
      }, 'image/jpeg', 0.8);
    }, 'image/jpeg', 0.92);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => setQuickRotation((r) => (r + 270) % 360)}>
            <RotateCcw className="h-3.5 w-3.5" />
            Rotate left
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setQuickRotation((r) => (r + 90) % 360)}>
            <RotateCw className="h-3.5 w-3.5" />
            Rotate right
          </Button>
        </div>
        <div className="flex items-center gap-2 text-xs text-neutral-500">
          <span className="shrink-0">Deskew</span>
          <input
            type="range"
            min={-15}
            max={15}
            step={0.5}
            value={fineRotation}
            onChange={(e) => setFineRotation(Number(e.target.value))}
            className="w-full sm:w-32"
          />
          <span className="font-mono w-10 shrink-0 text-right">{fineRotation.toFixed(1)}°</span>
        </div>
      </div>

      {/* Outer wrapper is the stable width budget draw() measures against —
          its size never depends on the image's aspect ratio, so capping the
          canvas by height (above) can never create a measurement feedback
          loop. The inner wrapper is sized to the canvas's actual rendered
          pixels, so the crop overlay (positioned as % of it) stays aligned
          with the image even when height-capping makes the canvas narrower
          than the outer budget. */}
      <div ref={containerRef} className="mx-auto w-full max-w-xl">
        <div
          className="relative mx-auto bg-neutral-900 rounded-lg overflow-hidden touch-none"
          style={renderSize.width > 0 ? { width: renderSize.width, height: renderSize.height, maxWidth: '100%' } : undefined}
        >
          <canvas ref={canvasRef} className="block" />
          {renderSize.width > 0 && (
            <div
              className="absolute border-2 border-primary-400 bg-primary-400/10 cursor-move"
              style={{
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.width * 100}%`,
                height: `${box.height * 100}%`,
              }}
              onPointerDown={handlePointerDown('move')}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
            >
              {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                <div
                  key={corner}
                  onPointerDown={handlePointerDown(corner)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  className="absolute h-4 w-4 rounded-full bg-primary-500 border-2 border-white shadow"
                  style={{
                    left: corner.includes('w') ? -8 : undefined,
                    right: corner.includes('e') ? -8 : undefined,
                    top: corner.includes('n') ? -8 : undefined,
                    bottom: corner.includes('s') ? -8 : undefined,
                    cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
      <p className="text-xs text-neutral-500 text-center">
        Drag the corners to trim borders, then rotate/deskew so rows read horizontally.
      </p>

      {/* Sticky within the modal's own scroll container as a second safety
          net — even if content above is taller than expected, the confirm
          action is never more than a glance away. */}
      <div className="sticky bottom-0 -mx-6 -mb-4 flex justify-end gap-2 border-t border-neutral-100 bg-white/95 backdrop-blur-sm px-6 py-3">
        <Button type="button" variant="secondary" onClick={onCancel}>
          <X className="h-4 w-4" />
          Cancel
        </Button>
        <Button type="button" onClick={handleConfirm}>
          <Check className="h-4 w-4" />
          Use this crop
        </Button>
      </div>
    </div>
  );
}
