import { useCallback, useEffect, useRef, useState } from "react";
import { markerColor, type Marker, type Region, type View } from "../lib/types";
import { clamp, css, formatTime } from "../lib/time";

/** Heights of the stacked lanes, in CSS pixels. */
export const MARKER_H = 26;
export const RULER_H = 24;
const TOP = MARKER_H + RULER_H;
const EDGE_PX = 6;
const DRAG_PX = 3;
const SNAP_PX = 8;
const MIN_VIEW_SECS = 0.25;

export type LaneHit = { kind: "marker"; marker: Marker } | { kind: "lane"; time: number };

interface Props {
  name: string;
  peaks: number[];
  peaksPerSecond: number;
  duration: number;
  position: number;
  view: View;
  loop: Region | null;
  loopEnabled: boolean;
  markers: Marker[];
  selectedMarker: string | null;
  editingMarker: string | null;
  onSeek: (t: number) => void;
  onViewChange: (v: View) => void;
  onLoopChange: (r: Region) => void;
  onMarkerMove: (id: string, time: number) => void;
  onMarkerSelect: (id: string | null) => void;
  onMarkerRename: (id: string, label: string) => void;
  onEditMarker: (id: string | null) => void;
  onContextMenu: (x: number, y: number, hit: LaneHit) => void;
}

type Drag =
  | { kind: "pending"; x: number; t: number; zone: "ruler" | "wave" }
  | { kind: "select"; anchor: number }
  | { kind: "edge"; edge: "start" | "end" }
  | { kind: "moveLoop"; offset: number; length: number }
  | { kind: "marker"; id: string; offset: number; x: number; moved: boolean };

function tickStep(secsPerPx: number) {
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  return steps.find((s) => s / secsPerPx >= 90) ?? 600;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), r);
}

/**
 * The arrangement: a marker lane with coloured sections, a ruler with the
 * cycle (loop) bar, and the recording drawn as a single region.
 */
export function Arrangement(props: Props) {
  const { name, peaks, peaksPerSecond, duration, position, view, loop, loopEnabled, markers } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const drag = useRef<Drag | null>(null);
  const [cursor, setCursor] = useState("default");

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(canvasRef.current!);
    return () => ro.disconnect();
  }, []);

  const span = view.end - view.start;
  const tToX = useCallback((t: number) => ((t - view.start) / span) * size.w, [view.start, span, size.w]);
  const xToT = useCallback(
    (x: number) => clamp(view.start + (x / Math.max(1, size.w)) * span, 0, duration),
    [view.start, span, size.w, duration],
  );

  const sectionEnd = useCallback(
    (i: number) => markers[i + 1]?.time ?? duration,
    [markers, duration],
  );

  // ---------- Drawing ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { w, h } = size;
    const c = {
      bg: css("--g0"),
      lane: css("--g1"),
      line: css("--line"),
      grid: css("--grid"),
      text: css("--text"),
      dim: css("--text-dim"),
      cycle: css("--cycle"),
      cycleOff: css("--cycle-off"),
      region: css("--region"),
      regionHead: css("--region-head"),
      wave: css("--wave"),
      wavePlayed: css("--wave-played"),
      playhead: css("--playhead"),
    };
    const font = getComputedStyle(document.documentElement).fontFamily;

    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, w, h);

    // Lanes.
    ctx.fillStyle = c.lane;
    ctx.fillRect(0, 0, w, TOP);
    ctx.fillStyle = c.line;
    ctx.fillRect(0, MARKER_H - 1, w, 1);
    ctx.fillRect(0, TOP - 1, w, 1);

    // Grid + ruler labels.
    const secsPerPx = span / w;
    const step = tickStep(secsPerPx);
    const minor = step / 4;
    ctx.font = `500 10.5px ${font}`;
    ctx.textBaseline = "middle";
    for (let t = Math.ceil(view.start / minor) * minor; t <= view.end; t += minor) {
      const x = Math.round(tToX(t)) + 0.5;
      const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      ctx.fillStyle = c.grid;
      ctx.globalAlpha = major ? 1 : 0.45;
      ctx.fillRect(x - 0.5, TOP, 1, h - TOP);
      ctx.globalAlpha = 1;
      ctx.fillStyle = c.dim;
      ctx.fillRect(x - 0.5, TOP - (major ? 8 : 4), 1, major ? 7 : 3);
      if (major) ctx.fillText(formatTime(t, step < 1), x + 4, MARKER_H + 9);
    }

    // Region: the recording as one clip.
    const rx0 = tToX(0);
    const rx1 = tToX(duration);
    const ry = TOP + 6;
    const rh = h - ry - 6;
    const head = 18;
    ctx.save();
    roundRect(ctx, rx0 + 1, ry, rx1 - rx0 - 2, rh, 5);
    ctx.clip();
    ctx.fillStyle = c.region;
    ctx.fillRect(rx0, ry, rx1 - rx0, rh);
    ctx.fillStyle = c.regionHead;
    ctx.fillRect(rx0, ry, rx1 - rx0, head);
    ctx.fillStyle = c.text;
    ctx.font = `600 11px ${font}`;
    ctx.fillText(name, Math.max(rx0, 0) + 8, ry + head / 2 + 0.5);

    // Waveform.
    const top = ry + head;
    const mid = top + (rh - head) / 2;
    const amp = ((rh - head) / 2) * 0.82;
    const playX = tToX(position);
    for (let px = Math.max(0, Math.floor(rx0)); px < Math.min(w, rx1); px++) {
      const t0 = view.start + px * secsPerPx;
      let i0 = Math.floor(t0 * peaksPerSecond);
      const i1 = Math.max(i0 + 1, Math.ceil((t0 + secsPerPx) * peaksPerSecond));
      let p = 0;
      for (; i0 < i1 && i0 < peaks.length; i0++) p = Math.max(p, peaks[i0]);
      const bh = Math.max(0.5, p * amp);
      ctx.fillStyle = px < playX ? c.wavePlayed : c.wave;
      ctx.fillRect(px, mid - bh, 1, bh * 2);
    }
    ctx.restore();

    // Section boundaries through the track.
    markers.forEach((m, i) => {
      const x = Math.round(tToX(m.time)) + 0.5;
      if (x < 0 || x > w) return;
      ctx.strokeStyle = markerColor(m, i);
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(x, TOP);
      ctx.lineTo(x, h);
      ctx.stroke();
      ctx.globalAlpha = 1;
    });

    // Cycle: bar in the ruler and a wash over the track.
    if (loop) {
      const x0 = tToX(loop.start);
      const x1 = tToX(loop.end);
      const color = loopEnabled ? c.cycle : c.cycleOff;
      roundRect(ctx, x0, MARKER_H + 3, x1 - x0, RULER_H - 7, 3);
      ctx.globalAlpha = loopEnabled ? 0.9 : 0.6;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = loopEnabled ? 0.09 : 0.05;
      ctx.fillRect(x0, TOP, x1 - x0, h - TOP);
      ctx.globalAlpha = loopEnabled ? 0.7 : 0.35;
      ctx.fillRect(x0, TOP, 1, h - TOP);
      ctx.fillRect(x1 - 1, TOP, 1, h - TOP);
      ctx.globalAlpha = 1;
      if (x1 - x0 > 60) {
        ctx.fillStyle = "rgba(0,0,0,0.72)";
        ctx.font = `600 10px ${font}`;
        ctx.fillText(`${(loop.end - loop.start).toFixed(2)} s`, x0 + 6, MARKER_H + RULER_H / 2 - 0.5);
      }
    }

    // Markers as coloured sections.
    ctx.font = `600 11px ${font}`;
    markers.forEach((m, i) => {
      const x0 = tToX(m.time);
      const x1 = tToX(sectionEnd(i));
      if (x1 < 0 || x0 > w) return;
      const selected = m.id === props.selectedMarker;
      roundRect(ctx, x0 + 1, 3, x1 - x0 - 2, MARKER_H - 7, 4);
      ctx.fillStyle = markerColor(m, i);
      ctx.globalAlpha = selected ? 1 : 0.78;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (selected) {
        ctx.strokeStyle = c.text;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (m.id !== props.editingMarker && x1 - x0 > 16) {
        ctx.save();
        roundRect(ctx, x0 + 1, 3, x1 - x0 - 8, MARKER_H - 7, 4);
        ctx.clip();
        ctx.fillStyle = "rgba(10,10,12,0.86)";
        ctx.fillText(m.label || `Section ${i + 1}`, Math.max(x0, 0) + 7, MARKER_H / 2 - 0.5);
        ctx.restore();
      }
    });

    // Playhead.
    if (playX >= -6 && playX <= w + 6) {
      const x = Math.round(playX);
      ctx.fillStyle = c.playhead;
      ctx.fillRect(x - 0.5, MARKER_H, 1.5, h - MARKER_H);
      ctx.beginPath();
      ctx.moveTo(x - 5.5, MARKER_H);
      ctx.lineTo(x + 6, MARKER_H);
      ctx.lineTo(x + 0.25, MARKER_H + 7);
      ctx.closePath();
      ctx.fill();
    }
  }, [size, name, peaks, peaksPerSecond, duration, position, view, span, loop, loopEnabled, markers, props.selectedMarker, props.editingMarker, tToX, sectionEnd]);

  // ---------- Zoom / pan ----------
  useEffect(() => {
    const el = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      if (e.ctrlKey || e.metaKey) {
        const newSpan = clamp(span * Math.exp(e.deltaY * 0.01), MIN_VIEW_SECS, duration);
        const anchor = view.start + (x / rect.width) * span;
        const start = clamp(anchor - (x / rect.width) * newSpan, 0, duration - newSpan);
        props.onViewChange({ start, end: start + newSpan });
      } else {
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const start = clamp(view.start + (delta / rect.width) * span, 0, duration - span);
        props.onViewChange({ start, end: start + span });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [view, span, duration, props]);

  // ---------- Hit testing ----------
  const markerAt = (x: number): Marker | null => {
    for (let i = markers.length - 1; i >= 0; i--) {
      if (x >= tToX(markers[i].time) && x <= tToX(sectionEnd(i))) return markers[i];
    }
    return null;
  };
  const loopPart = (x: number): "start" | "end" | "body" | null => {
    if (!loop) return null;
    const x0 = tToX(loop.start);
    const x1 = tToX(loop.end);
    if (Math.abs(x - x0) <= EDGE_PX) return "start";
    if (Math.abs(x - x1) <= EDGE_PX) return "end";
    if (x > x0 && x < x1) return "body";
    return null;
  };
  /** Snap to section starts and the playhead when close. */
  const snap = (t: number, bypass: boolean) => {
    if (bypass) return t;
    const targets = [...markers.map((m) => m.time), position, 0, duration];
    let best = t;
    let bestPx = SNAP_PX;
    for (const s of targets) {
      const d = Math.abs(tToX(s) - tToX(t));
      if (d < bestPx) {
        best = s;
        bestPx = d;
      }
    }
    return best;
  };

  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const t = xToT(x);
    if (y < MARKER_H) {
      const m = markerAt(x);
      props.onMarkerSelect(m?.id ?? null);
      if (m) drag.current = { kind: "marker", id: m.id, offset: t - m.time, x, moved: false };
      return;
    }
    props.onMarkerSelect(null);
    if (y < TOP) {
      const part = loopPart(x);
      if (part === "start" || part === "end") drag.current = { kind: "edge", edge: part };
      else if (part === "body" && loop)
        drag.current = { kind: "moveLoop", offset: t - loop.start, length: loop.end - loop.start };
      else drag.current = { kind: "pending", x, t, zone: "ruler" };
      return;
    }
    drag.current = { kind: "pending", x, t, zone: "wave" };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const { x, y } = local(e);
    const d = drag.current;
    if (!d) {
      if (y < MARKER_H) setCursor(markerAt(x) ? "grab" : "default");
      else if (y < TOP) {
        const part = loopPart(x);
        setCursor(part === "start" || part === "end" ? "ew-resize" : part === "body" ? "grab" : "text");
      } else setCursor("text");
      return;
    }
    const t = xToT(x);
    const free = e.altKey;
    if (d.kind === "pending" && Math.abs(x - d.x) > DRAG_PX) drag.current = { kind: "select", anchor: snap(d.t, free) };
    const cur = drag.current!;
    if (cur.kind === "select") {
      const s = snap(t, free);
      props.onLoopChange({ start: Math.min(cur.anchor, s), end: Math.max(cur.anchor, s) });
    } else if (cur.kind === "edge" && loop) {
      const s = snap(t, free);
      const other = cur.edge === "start" ? loop.end : loop.start;
      props.onLoopChange({ start: Math.min(other, s), end: Math.max(other, s) });
      if ((cur.edge === "start" && s > loop.end) || (cur.edge === "end" && s < loop.start))
        drag.current = { kind: "edge", edge: cur.edge === "start" ? "end" : "start" };
    } else if (cur.kind === "moveLoop") {
      setCursor("grabbing");
      const start = clamp(snap(t - cur.offset, free), 0, duration - cur.length);
      props.onLoopChange({ start, end: start + cur.length });
    } else if (cur.kind === "marker") {
      if (!cur.moved && Math.abs(x - cur.x) <= DRAG_PX) return;
      cur.moved = true;
      setCursor("grabbing");
      const i = markers.findIndex((m) => m.id === cur.id);
      const lo = (markers[i - 1]?.time ?? 0) + 0.01;
      const hi = (markers[i + 1]?.time ?? duration) - 0.01;
      props.onMarkerMove(cur.id, clamp(snap(t - cur.offset, free), lo, hi));
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "pending") props.onSeek(d.t);
    if (d?.kind === "marker" && !d.moved) {
      const m = markers.find((mm) => mm.id === d.id);
      if (m) props.onSeek(m.time);
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const { x, y } = local(e);
    if (y < MARKER_H) {
      const m = markerAt(x);
      if (m) props.onEditMarker(m.id);
    }
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const { x, y } = local(e);
    if (y >= MARKER_H) return;
    const m = markerAt(x);
    if (m) props.onMarkerSelect(m.id);
    props.onContextMenu(e.clientX, e.clientY, m ? { kind: "marker", marker: m } : { kind: "lane", time: xToT(x) });
  };

  const editing = markers.findIndex((m) => m.id === props.editingMarker);
  const editingMarker = markers[editing];

  return (
    <div className="arrangement">
      <canvas
        ref={canvasRef}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      />
      {editingMarker && (
        <input
          className="marker-edit"
          autoFocus
          defaultValue={editingMarker.label}
          placeholder={`Section ${editing + 1}`}
          style={{
            left: Math.max(0, tToX(editingMarker.time)) + 1,
            width: Math.max(120, tToX(sectionEnd(editing)) - Math.max(0, tToX(editingMarker.time)) - 2),
          }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            props.onMarkerRename(editingMarker.id, e.currentTarget.value);
            props.onEditMarker(null);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") props.onEditMarker(null);
          }}
        />
      )}
    </div>
  );
}
