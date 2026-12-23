import { useEffect, useRef, useState } from "react";
import type { Region, View } from "../lib/types";
import { clamp, css } from "../lib/time";

interface Props {
  peaks: number[];
  duration: number;
  position: number;
  view: View;
  loop: Region | null;
  onViewChange: (v: View) => void;
}

/** The whole song at a glance; drag the window to navigate the zoomed view. */
export function Overview({ peaks, duration, position, view, loop, onViewChange }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const dragOffset = useRef<number | null>(null);
  const H = 30;

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = ref.current;
    if (!c || w === 0 || duration === 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = H * dpr;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = css("--g1");
    ctx.fillRect(0, 0, w, H);

    const perPx = peaks.length / w;
    ctx.fillStyle = css("--overview-wave");
    for (let x = 0; x < w; x++) {
      let p = 0;
      const i1 = Math.min(peaks.length, Math.ceil((x + 1) * perPx));
      for (let i = Math.floor(x * perPx); i < i1; i++) p = Math.max(p, peaks[i]);
      const bh = Math.max(0.5, p * (H / 2 - 3));
      ctx.fillRect(x, H / 2 - bh, 1, bh * 2);
    }

    const tx = (t: number) => (t / duration) * w;
    if (loop) {
      ctx.fillStyle = css("--cycle");
      ctx.globalAlpha = 0.35;
      ctx.fillRect(tx(loop.start), 0, Math.max(2, tx(loop.end) - tx(loop.start)), H);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fillRect(tx(view.start), 0, Math.max(4, tx(view.end) - tx(view.start)), H);
    ctx.strokeStyle = css("--text-dim");
    ctx.lineWidth = 1;
    ctx.strokeRect(tx(view.start) + 0.5, 0.5, Math.max(4, tx(view.end) - tx(view.start)) - 1, H - 1);
    ctx.fillStyle = css("--playhead");
    ctx.fillRect(tx(position) - 0.5, 0, 1.5, H);
  }, [w, peaks, duration, position, view, loop]);

  const tAt = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return ((e.clientX - rect.left) / rect.width) * duration;
  };

  const moveTo = (start: number) => {
    const span = view.end - view.start;
    const s = clamp(start, 0, duration - span);
    onViewChange({ start: s, end: s + span });
  };

  return (
    <canvas
      ref={ref}
      className="overview"
      style={{ height: H }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const t = tAt(e);
        const inside = t >= view.start && t <= view.end;
        // Grab the window where clicked, or centre it on the click.
        dragOffset.current = inside ? t - view.start : (view.end - view.start) / 2;
        if (!inside) moveTo(t - dragOffset.current);
      }}
      onPointerMove={(e) => {
        if (dragOffset.current !== null) moveTo(tAt(e) - dragOffset.current);
      }}
      onPointerUp={() => (dragOffset.current = null)}
    />
  );
}
