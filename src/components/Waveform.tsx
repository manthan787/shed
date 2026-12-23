import { useCallback, useEffect, useRef, useState } from "react";
import type { Marker, Region, View } from "../lib/types";
import { clamp, formatTime } from "../lib/time";

interface Props {
  peaks: number[];
  peaksPerSecond: number;
  duration: number;
  position: number;
  view: View;
  loop: Region | null;
  loopEnabled: boolean;
  markers: Marker[];
  onSeek: (t: number) => void;
  onViewChange: (v: View) => void;
  onLoopChange: (r: Region) => void;
}

const RULER_H = 22;
const EDGE_GRAB_PX = 7;
const DRAG_THRESHOLD_PX = 4;
const MIN_VIEW_SECS = 0.25;

type Drag =
  | { kind: "pending"; x: number; t: number }
  | { kind: "select"; anchor: number }
  | { kind: "edge"; edge: "start" | "end" };

function css(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Pick a ruler tick spacing that leaves ~80px between labels. */
function tickStep(secsPerPx: number) {
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  return steps.find((s) => s / secsPerPx >= 80) ?? 600;
}

export function Waveform(props: Props) {
  const { peaks, peaksPerSecond, duration, position, view, loop, loopEnabled, markers } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const drag = useRef<Drag | null>(null);
  const [cursor, setCursor] = useState("crosshair");

  useEffect(() => {
    const el = canvasRef.current!;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ w: width, h: height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const span = view.end - view.start;
  const xToT = useCallback(
    (x: number) => clamp(view.start + (x / Math.max(1, size.w)) * span, 0, duration),
    [view.start, span, size.w, duration],
  );
  const tToX = useCallback(
    (t: number) => ((t - view.start) / span) * size.w,
    [view.start, span, size.w],
  );

  // Draw.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { w, h } = size;

    const colors = {
      bg: css("--wave-bg"),
      ruler: css("--surface-2"),
      tick: css("--text-dim"),
      wave: css("--wave"),
      played: css("--wave-played"),
      accent: css("--accent"),
      loopFill: css("--loop-fill"),
      loopOff: css("--loop-fill-off"),
      marker: css("--marker"),
      playhead: css("--playhead"),
    };

    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, w, h);

    // Ruler.
    ctx.fillStyle = colors.ruler;
    ctx.fillRect(0, 0, w, RULER_H);
    const secsPerPx = span / w;
    const step = tickStep(secsPerPx);
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textBaseline = "middle";
    for (let t = Math.ceil(view.start / step) * step; t <= view.end; t += step) {
      const x = Math.round(tToX(t)) + 0.5;
      ctx.strokeStyle = colors.tick;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 6);
      ctx.lineTo(x, RULER_H);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = colors.tick;
      ctx.fillText(formatTime(t, step < 1), x + 4, RULER_H / 2);
    }

    const top = RULER_H;
    const waveH = h - top;
    const mid = top + waveH / 2;

    // Loop region.
    if (loop) {
      const x0 = tToX(loop.start);
      const x1 = tToX(loop.end);
      ctx.fillStyle = loopEnabled ? colors.loopFill : colors.loopOff;
      ctx.fillRect(x0, top, x1 - x0, waveH);
      ctx.fillStyle = loopEnabled ? colors.accent : colors.tick;
      ctx.fillRect(x0 - 1, top, 2, waveH);
      ctx.fillRect(x1 - 1, top, 2, waveH);
      // Grab tabs.
      ctx.fillRect(x0 - 1, top, 8, 14);
      ctx.fillRect(x1 - 7, top, 8, 14);
    }

    // Waveform: one bar per device pixel column, max of the covered peaks.
    const playX = tToX(position);
    const amp = (waveH / 2) * 0.92;
    for (let px = 0; px < w; px += 1) {
      const t0 = view.start + px * secsPerPx;
      const t1 = t0 + secsPerPx;
      let i0 = Math.floor(t0 * peaksPerSecond);
      const i1 = Math.max(i0 + 1, Math.ceil(t1 * peaksPerSecond));
      if (i0 >= peaks.length) break;
      let p = 0;
      for (; i0 < i1 && i0 < peaks.length; i0++) p = Math.max(p, peaks[i0]);
      const bh = Math.max(1, p * amp);
      ctx.fillStyle = px < playX ? colors.played : colors.wave;
      ctx.fillRect(px, mid - bh, 1, bh * 2);
    }

    // Markers.
    ctx.font = "11px -apple-system, BlinkMacSystemFont, sans-serif";
    for (const m of markers) {
      const x = Math.round(tToX(m.time)) + 0.5;
      if (x < -100 || x > w + 2) continue;
      ctx.strokeStyle = colors.marker;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, h);
      ctx.stroke();
      ctx.setLineDash([]);
      const label = m.label || "•";
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = colors.marker;
      ctx.fillRect(x, top, tw + 10, 16);
      ctx.fillStyle = colors.bg;
      ctx.textBaseline = "middle";
      ctx.fillText(label, x + 5, top + 8);
    }

    // Playhead.
    if (playX >= 0 && playX <= w) {
      ctx.fillStyle = colors.playhead;
      ctx.fillRect(Math.round(playX) - 1, 0, 2, h);
    }
  }, [size, peaks, peaksPerSecond, view, span, position, loop, loopEnabled, markers, tToX]);

  // Ctrl/⌘ + wheel (or trackpad pinch) zooms around the cursor; plain wheel pans.
  useEffect(() => {
    const el = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(e.deltaY * 0.01);
        const newSpan = clamp(span * factor, MIN_VIEW_SECS, duration);
        const anchor = view.start + (x / rect.width) * span;
        const start = clamp(anchor - (x / rect.width) * newSpan, 0, duration - newSpan);
        props.onViewChange({ start, end: start + newSpan });
      } else {
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const shift = (delta / rect.width) * span;
        const start = clamp(view.start + shift, 0, duration - span);
        props.onViewChange({ start, end: start + span });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [view, span, duration, props]);

  const edgeAt = (x: number): "start" | "end" | null => {
    if (!loop) return null;
    if (Math.abs(x - tToX(loop.start)) <= EDGE_GRAB_PX) return "start";
    if (Math.abs(x - tToX(loop.end)) <= EDGE_GRAB_PX) return "end";
    return null;
  };

  const localX = (e: React.PointerEvent) =>
    e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left;

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const x = localX(e);
    const edge = edgeAt(x);
    drag.current = edge ? { kind: "edge", edge } : { kind: "pending", x, t: xToT(x) };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const x = localX(e);
    const d = drag.current;
    if (!d) {
      setCursor(edgeAt(x) ? "ew-resize" : "crosshair");
      return;
    }
    const t = xToT(x);
    if (d.kind === "pending" && Math.abs(x - d.x) > DRAG_THRESHOLD_PX) {
      drag.current = { kind: "select", anchor: d.t };
    }
    const cur = drag.current!;
    if (cur.kind === "select") {
      props.onLoopChange({ start: Math.min(cur.anchor, t), end: Math.max(cur.anchor, t) });
    } else if (cur.kind === "edge" && loop) {
      const other = cur.edge === "start" ? loop.end : loop.start;
      props.onLoopChange({ start: Math.min(other, t), end: Math.max(other, t) });
      // Crossing over the other edge swaps which edge we're holding.
      if ((cur.edge === "start" && t > loop.end) || (cur.edge === "end" && t < loop.start)) {
        drag.current = { kind: "edge", edge: cur.edge === "start" ? "end" : "start" };
      }
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "pending") props.onSeek(d.t);
  };

  return (
    <canvas
      ref={canvasRef}
      className="waveform"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (drag.current = null)}
    />
  );
}
