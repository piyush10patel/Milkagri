import { useRef, useState } from 'react';
import { Modal } from '@/components/ui/modal';

interface ImageZoomModalProps {
  open: boolean;
  onClose: () => void;
  src: string;
}

/** Full-screen pan/zoom view of a row thumbnail — pinch/scroll to zoom, drag to pan. */
export function ImageZoomModal({ open, onClose, src }: ImageZoomModalProps) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragState = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);

  function handleWheel(e: React.WheelEvent) {
    e.preventDefault();
    setScale((s) => Math.min(6, Math.max(1, s - e.deltaY * 0.0015)));
  }

  function handlePointerDown(e: React.PointerEvent) {
    dragState.current = { startX: e.clientX, startY: e.clientY, originX: offset.x, originY: offset.y };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: React.PointerEvent) {
    if (!dragState.current) return;
    const dx = e.clientX - dragState.current.startX;
    const dy = e.clientY - dragState.current.startY;
    setOffset({ x: dragState.current.originX + dx, y: dragState.current.originY + dy });
  }

  function handlePointerUp() {
    dragState.current = null;
  }

  function handleClose() {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    onClose();
  }

  return (
    <Modal open={open} onClose={handleClose} title="Slip row" size="full">
      <div
        className="overflow-hidden touch-none select-none bg-neutral-900 rounded-lg"
        style={{ height: '70vh', cursor: scale > 1 ? 'grab' : 'default' }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        <img
          src={src}
          alt="Cropped slip row"
          className="h-full w-full object-contain transition-transform duration-75"
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
          draggable={false}
        />
      </div>
      <p className="mt-2 text-xs text-neutral-400 text-center">Scroll to zoom · drag to pan</p>
    </Modal>
  );
}
