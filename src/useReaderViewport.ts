import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';

// Scale the image and its overlays together; coordinates stay relative to the page.
export function useReaderViewport(drawing: boolean, page: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({ width: 800, height: 600 });
  const [ratio, setRatio] = useState(1.414);
  const [scale, setScale] = useState(1);
  const [fit, setFit] = useState<'width' | 'page' | 'custom'>('width');
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const frame = useRef<number | undefined>(undefined);
  const base = Math.max(1, bounds.width - 24);
  const zoom = fit === 'width' ? 1 : fit === 'page' ? Math.min(1, Math.max(1, bounds.height - 24) / ratio / base) : scale;
  const liveZoom = useRef(zoom);
  liveZoom.current = zoom;
  useLayoutEffect(() => {
    const view = ref.current;
    if (!view) return;
    const observer = new ResizeObserver(() => setBounds({ width: view.clientWidth, height: view.clientHeight }));
    observer.observe(view);
    return () => { observer.disconnect(); if (frame.current !== undefined) cancelAnimationFrame(frame.current); };
  }, []);
  useLayoutEffect(() => { ref.current?.scrollTo(0, 0); pointers.current.clear(); }, [page, drawing]);

  function resize(value: number, x?: number, y?: number) {
    const view = ref.current;
    if (!view) return;
    const rect = view.getBoundingClientRect();
    const px = x === undefined ? view.clientWidth / 2 : x - rect.left;
    const py = y === undefined ? view.clientHeight / 2 : y - rect.top;
    const wrapper = view.querySelector('.page-image-wrap') as HTMLElement;
    const imageLeft = wrapper?.offsetLeft || 12;
    const imageTop = wrapper?.offsetTop || 12;
    const next = Math.min(4, Math.max(.25, value));
    const factor = next / liveZoom.current;
    const left = (view.scrollLeft + px - imageLeft) * factor;
    const top = (view.scrollTop + py - imageTop) * factor;
    liveZoom.current = next;
    setScale(next); setFit('custom');
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      view.scrollLeft = left + (wrapper?.offsetLeft || 12) - px;
      view.scrollTop = top + (wrapper?.offsetTop || 12) - py;
    });
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (drawing || (e.target as HTMLElement).closest('button, a, input, [data-review-page]') || e.button !== 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const old = pointers.current.get(e.pointerId), view = ref.current;
    if (!old || !view || drawing) return;
    const before = [...pointers.current.values()];
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = [...pointers.current.values()];
    if (after.length === 2) {
      const distance = (points: typeof after) => Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      const previous = distance(before);
      if (previous > 0) resize(liveZoom.current * distance(after) / previous, (after[0].x + after[1].x) / 2, (after[0].y + after[1].y) / 2);
    } else if (after.length === 1) {
      view.scrollLeft -= e.clientX - old.x;
      view.scrollTop -= e.clientY - old.y;
    }
    e.preventDefault();
  }
  function end(e: PointerEvent<HTMLDivElement>) { pointers.current.delete(e.pointerId); }
  return { ref, zoom, fit, width: base * zoom, setRatio, resize, setFit,
    gestures: { onPointerDown: down, onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end } };
}
