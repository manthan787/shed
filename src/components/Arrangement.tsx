import type { Verdict } from "../lib/assess";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { markerColor, sectionEnd as endOfSection, type Marker, type Region, type View } from "../lib/types";
import { clamp, css, formatTime } from "../lib/time";
import { engine, SPEC_LOW_MIDI, SPEC_PER_SEMITONE, SPEC_ROWS, type TimedNote, type WaveDetail } from "../lib/engine";
import { CycleIcon } from "./Icons";
import { noteName } from "../lib/chords";
import { beatsBetween, divisionsBetween, period, segmentEnd, sigLabel, tempoLabel, type Grid, type GridDivision, type TempoSegment } from "../lib/grid";

/** Heights of the stacked lanes, in CSS pixels. */
export const MARKER_H = 26;
export const TEMPO_H = 20;
export const RULER_H = 30;
/** Top of the ruler (below the marker and tempo lanes). */
const RULER_Y = MARKER_H + TEMPO_H;
const TOP = RULER_Y + RULER_H;
/** The MIDI track's share of the track area, and its minimum height. */
const MIDI_SHARE = 0.42;
const MIDI_MIN_H = 110;
const EDGE_PX = 6;
const DRAG_PX = 3;
const SNAP_PX = 8;
const MIN_VIEW_SECS = 0.004; // deep enough to see individual samples
/** Below this many coarse peaks per pixel, fetch full-resolution detail. */
const DETAIL_BELOW_PEAKS_PER_PX = 2;

export type LaneHit =
  | { kind: "marker"; marker: Marker }
  | { kind: "lane"; time: number }
  | { kind: "tempo"; time: number; segment: TempoSegment | null }
  | { kind: "beat"; time: number }
  | { kind: "clip"; id: string };

/** What the MIDI track shows: a take, a saved lick, or notes being recorded. */
export interface MidiClip {
  id: string;
  label: string;
  notes: TimedNote[];
  /** Region box to draw; defaults to the notes' span. */
  region?: Region;
  kind: "take" | "lick" | "live";
  /** A reference to play against (a lick), drawn as outlines behind the notes. */
  ghost?: TimedNote[];
  /** Per note, how it compared with the reference. */
  verdicts?: (Verdict | "extra")[];
  /** Per ghost note, whether it was missed. */
  missed?: boolean[];
  /** The clip's own bars (a sheet read from its cycle's start), drawn in place of the song's. */
  grid?: Grid;
}

const VERDICT_COLOR: Record<Verdict | "extra", string> = {
  good: "#8fe0a6",
  close: "#f2c94c",
  off: "#ff9a3c",
  wrong: "#ff6a5c",
  missed: "#ff6a5c",
  extra: "#9a9ca3",
};

/** Saved licks from this recording, drawn as boxes on the MIDI track. */
export interface LickBox {
  id: string;
  title: string;
  region: Region;
}

interface Props {
  name: string;
  /** Add a section at the playhead. */
  onAddMarker: () => void;
  /** The audio track as a waveform, or as a spectrogram laid out by pitch. */
  display: "wave" | "spectrum";
  /** The recording is muted (the notes are playing solo). */
  muted: boolean;
  /** How finely to divide the beats with grid lines (and snap). */
  division: GridDivision;
  /** Make a section from a range (a dragged span in the section strip, or the cycle). */
  onSectionFromRange: (start: number, end: number) => void;
  /** A click on a section (Shift: cycle from the selected one through this one). */
  onSectionClick: (id: string, shift: boolean) => void;
  onLoopSection: (id: string) => void;
  peaks: number[];
  rms: number[];
  /** Vertical (amplitude) zoom factor. */
  ampZoom: number;
  onAmpZoom: (z: number) => void;
  peaksPerSecond: number;
  duration: number;
  position: number;
  view: View;
  loop: Region | null;
  loopEnabled: boolean;
  markers: Marker[];
  selectedMarker: string | null;
  editingMarker: string | null;
  /** Every clip on the MIDI track; the selected one draws on top. */
  clips: MidiClip[];
  selectedClip: string | null;
  /** The selected clip is selected for editing (outlined; Delete removes it). */
  clipActive: boolean;
  onSelectClip: (id: string | null) => void;
  lickBoxes: LickBox[];
  recording: boolean;
  onSelectLick: (id: string) => void;
  onSeek: (t: number) => void;
  onViewChange: (v: View) => void;
  onLoopChange: (r: Region) => void;
  onMarkerMove: (id: string, time: number) => void;
  /** Move the end of a section marked as a span. */
  onMarkerEnd: (id: string, end: number) => void;
  onMarkerSelect: (id: string | null) => void;
  onMarkerRename: (id: string, label: string) => void;
  onEditMarker: (id: string | null) => void;
  onContextMenu: (x: number, y: number, hit: LaneHit) => void;
  grid: Grid;
  selectedSegment: string | null;
  onSelectSegment: (id: string | null) => void;
  onEditSegment: (id: string) => void;
  onSegmentMove: (id: string, start: number) => void;
  /** Zoom the view to a region (double-clicking a MIDI clip). */
  onZoomTo: (r: Region) => void;
  /** Slide a take along the track (its notes and bars) by `delta` seconds. */
  onClipMove?: (id: string, delta: number) => void;
}

type Drag =
  | { kind: "pending"; x: number; y: number; t: number; zone: "ruler" | "wave" }
  | { kind: "zoom"; y: number; anchor: number; anchorX: number; span: number }
  | { kind: "select"; anchor: number }
  | { kind: "edge"; edge: "start" | "end" }
  | { kind: "moveLoop"; offset: number; length: number }
  | { kind: "marker"; id: string; offset: number; x: number; moved: boolean }
  | { kind: "markerEnd"; id: string }
  /** In the section strip, away from a boundary: a click selects, a drag draws a new section. */
  | { kind: "newSection"; anchor: number; x: number; moved: boolean; hit: string | null; shift: boolean }
  | { kind: "segment"; id: string; offset: number; x: number; moved: boolean }
  | { kind: "clip"; id: string; grab: number; start: number; applied: number; x: number; moved: boolean };

/** Ruler label with enough precision for the tick spacing. */
function rulerLabel(t: number, step: number) {
  if (step >= 1) return formatTime(t, false);
  if (step >= 0.01) return formatTime(t, true);
  const m = Math.floor(t / 60);
  const sec = (t - m * 60).toFixed(3).padStart(6, "0");
  return `${m}:${sec}`;
}

function tickStep(secsPerPx: number) {
  const steps = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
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
/** The time span a clip covers: its region, or its notes with a little air. */
/** A grid line drawn over the waveform or a clip: bars strongest, divisions faintest. */
const overlay = (a: number) => `rgba(255,255,255,${Math.min(0.14, a * 0.2).toFixed(3)})`;

export function clipRegion(clip: MidiClip): Region {
  if (clip.region) return clip.region;
  const s = Math.min(...clip.notes.map((n) => n.start));
  const e = Math.max(...clip.notes.map((n) => n.end));
  const pad = Math.max(0.1, (e - s) * 0.05);
  return { start: s - pad, end: e + pad };
}

/** Where a clip is drawn: its region, or its notes (growing with the playhead while recording). */
function clipSpan(clip: MidiClip, position: number): Region {
  if (clip.region) return clip.region;
  return {
    start: Math.min(...clip.notes.map((n) => n.start), clip.kind === "live" ? position : Infinity) - 0.1,
    end: Math.max(...clip.notes.map((n) => n.end), clip.kind === "live" ? position : -Infinity) + 0.1,
  };
}

/** Pitches shown in the spectrogram: E1 to C7 holds nearly everything a band plays. */
const SPEC_LO = 28;
const SPEC_HI = 96;

/** Spectrogram colours, quiet to loud: the track's blue, then the "in the recording" orange, then near white. */
const SPEC_STOPS: [number, [number, number, number, number]][] = [
  [0, [37, 47, 69, 0]],
  [0.35, [52, 84, 170, 140]],
  [0.62, [86, 132, 255, 220]],
  [0.82, [255, 154, 60, 255]],
  [1, [255, 244, 222, 255]],
];

/** 256 RGBA colours; `gain` above 1 brightens quiet detail. */
function specLut(gain: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 4);
  const gamma = 1 / (1 + Math.log2(Math.max(1, gain)) * 0.35);
  for (let i = 0; i < 256; i++) {
    const t = Math.pow(i / 255, gamma);
    let k = 1;
    while (k < SPEC_STOPS.length - 1 && SPEC_STOPS[k][0] < t) k++;
    const [t0, c0] = SPEC_STOPS[k - 1];
    const [t1, c1] = SPEC_STOPS[k];
    const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    for (let j = 0; j < 4; j++) lut[i * 4 + j] = c0[j] + (c1[j] - c0[j]) * f;
  }
  return lut;
}

/** Spectrogram rows (the engine's, from A0 up, three per semitone) as an image, highest pitch on top. */
function specImage(data: Uint8Array, columns: number, gain: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = columns;
  canvas.height = SPEC_ROWS;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(columns, SPEC_ROWS);
  const lut = specLut(gain);
  for (let r = 0; r < SPEC_ROWS; r++) {
    const y = SPEC_ROWS - 1 - r;
    for (let c = 0; c < columns; c++) {
      const v = data[r * columns + c] * 4;
      const o = (y * columns + c) * 4;
      img.data[o] = lut[v];
      img.data[o + 1] = lut[v + 1];
      img.data[o + 2] = lut[v + 2];
      img.data[o + 3] = lut[v + 3];
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function Arrangement(props: Props) {
  const { name, peaks, peaksPerSecond, duration, position, view, loop, loopEnabled, markers, grid } = props;
  /** Tempo chips as drawn, for hit testing. */
  const chips = useRef<{ id: string; x0: number; x1: number }[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  /** A section being drawn in the section strip. */
  const [draft, setDraft] = useState<{ start: number; end: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const [cursor, setCursor] = useState("default");
  const [detail, setDetail] = useState<{ start: number; end: number; columns: number; data: WaveDetail } | null>(null);
  /** The spectrogram of (about) the visible window, raw. */
  const [spec, setSpec] = useState<{ start: number; end: number; columns: number; data: Uint8Array } | null>(null);
  const specWanted = useRef<{ start: number; end: number; columns: number } | null>(null);
  const specBusy = useRef(false);
  /** Mouse height over the spectrogram, for naming the pitch there. */
  const [hoverY, setHoverY] = useState<number | null>(null);
  const inFlight = useRef(false);
  const wanted = useRef<{ start: number; end: number; columns: number } | null>(null);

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

  // Spectrogram: fetch the visible window shortly after the view settles.
  // One request at a time; the latest view wins.
  useEffect(() => {
    if (props.display !== "spectrum" || size.w === 0 || duration <= 0) return;
    const columns = Math.min(2400, Math.round(size.w * Math.min(2, window.devicePixelRatio || 1)));
    const start = Math.max(0, view.start);
    const end = Math.min(duration, view.end);
    const t = setTimeout(() => {
      specWanted.current = { start, end, columns };
      const pump = () => {
        const req = specWanted.current;
        if (specBusy.current || !req) return;
        specBusy.current = true;
        specWanted.current = null;
        engine
          .spectrogram(req.start, req.end, req.columns)
          .then((data) => {
            if (data.length === SPEC_ROWS * req.columns) setSpec({ ...req, data });
          })
          .catch(() => {})
          .finally(() => {
            specBusy.current = false;
            pump();
          });
      };
      pump();
    }, 120);
    return () => clearTimeout(t);
  }, [props.display, view.start, view.end, size.w, duration]);
  const specCanvas = useMemo(() => (spec ? specImage(spec.data, spec.columns, props.ampZoom) : null), [spec, props.ampZoom]);

  // Deep zoom: ask the engine for full-resolution detail of the visible
  // window. One request in flight at a time; the latest view wins.
  useEffect(() => {
    if (size.w === 0) return;
    const columns = Math.round(size.w * Math.min(2, window.devicePixelRatio || 1));
    const peaksPerPx = ((view.end - view.start) * peaksPerSecond) / size.w;
    if (peaksPerPx >= DETAIL_BELOW_PEAKS_PER_PX) {
      wanted.current = null;
      return;
    }
    wanted.current = { start: view.start, end: view.end, columns };
    const pump = () => {
      const req = wanted.current;
      if (inFlight.current || !req) return;
      inFlight.current = true;
      engine
        .waveform(req.start, req.end, req.columns)
        .then((data) => {
          if (data) setDetail({ ...req, data });
        })
        .catch(() => {})
        .finally(() => {
          inFlight.current = false;
          if (wanted.current && wanted.current !== req) pump();
        });
    };
    pump();
  }, [view.start, view.end, size.w, peaksPerSecond]);

  const sectionEnd = useCallback(
    (i: number) => endOfSection(markers, i, duration),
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
      waveDim: css("--wave-dim"),
      playhead: css("--playhead"),
      midiRegion: css("--midi-region"),
      midiHead: css("--midi-head"),
      midiNote: css("--midi-note"),
      rec: css("--rec"),
    };
    const font = getComputedStyle(document.documentElement).fontFamily;

    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, w, h);

    // Lanes.
    ctx.fillStyle = c.lane;
    ctx.fillRect(0, 0, w, TOP);
    ctx.fillStyle = c.line;
    ctx.fillRect(0, MARKER_H - 1, w, 1);
    ctx.fillRect(0, RULER_Y - 1, w, 1);
    ctx.fillRect(0, TOP - 1, w, 1);

    // Grid + ruler. With a beat grid: bars and beats. Elsewhere (no grid
    // yet, or before the first tempo segment): clock time.
    const secsPerPx = span / w;
    /** Grid lines to repeat faintly over the waveform: x and strength. */
    const lines: { x: number; a: number }[] = [];
    const gridStart = grid[0]?.start ?? Infinity;
    const step = tickStep(secsPerPx);
    const minor = step / 4;
    ctx.font = `500 10.5px ${font}`;
    ctx.textBaseline = "middle";
    for (let t = Math.ceil(view.start / minor) * minor; t <= Math.min(view.end, gridStart); t += minor) {
      const x = Math.round(tToX(t)) + 0.5;
      const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      ctx.fillStyle = c.grid;
      ctx.globalAlpha = major ? 1 : 0.45;
      ctx.fillRect(x - 0.5, TOP, 1, h - TOP);
      if (major) lines.push({ x, a: 0.5 });
      ctx.globalAlpha = 1;
      ctx.fillStyle = c.dim;
      ctx.fillRect(x - 0.5, TOP - (major ? 8 : 4), 1, major ? 7 : 3);
      if (major && tToX(gridStart) - x > 50) ctx.fillText(rulerLabel(t, step), x + 4, RULER_Y + RULER_H - 9);
    }
    if (grid.length) {
      const beats = beatsBetween(grid, view.start, view.end + 1e-3, duration);
      grid.forEach((seg, i) => {
        const beatPx = period(seg) / secsPerPx;
        const barPx = beatPx * seg.beats;
        const every = [1, 2, 4, 8, 16, 32, 64].find((n) => barPx * n >= 34) ?? 128;
        const segEnd = segmentEnd(grid, i, duration);
        for (const b of beats) {
          if (b.time < seg.start - 1e-6 || b.time >= segEnd - 1e-6) continue;
          const x = Math.round(tToX(b.time)) + 0.5;
          const isBar = b.beat === 1;
          // Thin the grid as you zoom out: beats need room, and only every
          // Nth bar gets a line when bars are close together.
          if (!isBar && beatPx < 10) continue;
          if (isBar && barPx < 14 && (b.bar - 1) % every !== 0) continue;
          ctx.fillStyle = c.grid;
          ctx.globalAlpha = isBar ? ((b.bar - 1) % every === 0 ? 1 : 0.6) : 0.35;
          ctx.fillRect(x - 0.5, TOP, 1, h - TOP);
          lines.push({ x, a: ctx.globalAlpha });
          ctx.globalAlpha = 1;
          ctx.fillStyle = c.dim;
          const labelled = isBar && (b.bar - 1) % every === 0;
          ctx.fillRect(x - 0.5, TOP - (labelled ? 9 : isBar ? 6 : 3), 1, labelled ? 8 : isBar ? 5 : 2);
          if (labelled) {
            ctx.fillStyle = c.text;
            ctx.font = `600 10.5px ${font}`;
            ctx.fillText(String(b.bar), x + 4, RULER_Y + RULER_H - 9);
          } else if (!isBar && beatPx >= 44) {
            ctx.fillStyle = c.dim;
            ctx.font = `500 9.5px ${font}`;
            ctx.fillText(`${b.bar}.${b.beat}`, x + 3, RULER_Y + RULER_H - 9);
          }
        }
      });
      // Divisions between the beats (8ths, 16ths, triplets): faint lines, small ticks.
      for (const t of divisionsBetween(grid, view.start, view.end + 1e-3, duration, props.division, 1 / secsPerPx)) {
        const x = Math.round(tToX(t)) + 0.5;
        ctx.fillStyle = c.grid;
        ctx.globalAlpha = 0.6;
        ctx.fillRect(x - 0.5, TOP, 1, h - TOP);
        lines.push({ x, a: 0.25 });
        ctx.globalAlpha = 0.6;
        ctx.fillStyle = c.dim;
        ctx.fillRect(x - 0.5, TOP - 2, 1, 1);
        ctx.globalAlpha = 1;
      }
      ctx.font = `500 10.5px ${font}`;
    }

    // Tempo lane: a chip at each tempo or metre change.
    chips.current = [];
    if (grid.length === 0) {
      ctx.fillStyle = c.dim;
      ctx.globalAlpha = 0.7;
      ctx.font = `500 10.5px ${font}`;
      ctx.fillText("Tempo: press T and tap along, or Detect in the inspector", 8, MARKER_H + TEMPO_H / 2);
      ctx.globalAlpha = 1;
    }
    grid.forEach((seg, i) => {
      const x0 = tToX(seg.start);
      const x1 = tToX(segmentEnd(grid, i, duration));
      if (x1 < 0 || x0 > w) return;
      const selected = seg.id === props.selectedSegment;
      ctx.fillStyle = selected ? c.text : c.dim;
      ctx.fillRect(Math.round(x0), MARKER_H + 2, 1.5, TEMPO_H - 4);
      ctx.font = `600 10.5px ${font}`;
      const label = `${tempoLabel(seg)}   ${sigLabel(seg)}`;
      const tw = ctx.measureText(label).width;
      const cx = Math.max(x0, 0) + 1.5;
      const cw = Math.min(tw + 14, Math.max(0, x1 - cx - 2));
      if (cw < 18) return;
      roundRect(ctx, cx, MARKER_H + 3, cw, TEMPO_H - 6, 3);
      ctx.fillStyle = selected ? "rgba(236,237,240,0.22)" : "rgba(236,237,240,0.09)";
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = selected ? c.text : "#c9cbd1";
      ctx.fillText(label, cx + 7, MARKER_H + TEMPO_H / 2 + 0.5);
      ctx.restore();
      chips.current.push({ id: seg.id, x0: cx - 3, x1: cx + cw });
    });

    // Region: the recording as one clip.
    const rx0 = tToX(0);
    const rx1 = tToX(duration);
    const trackH = h - TOP;
    const midiH = Math.round(Math.max(MIDI_MIN_H, trackH * MIDI_SHARE));
    const ry = TOP + 6;
    const rh = trackH - midiH - 12;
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

    // Waveform: peak envelope with an RMS core, like a DAW. Uses coarse
    // peaks when zoomed out and full-resolution detail when zoomed in.
    const top = ry + head;
    const mid = Math.round(top + (rh - head) / 2) + 0.5;
    const amp = ((rh - head) / 2) * 0.9;
    const playX = tToX(position);
    // Amplitude zoom scales the wave; peaks beyond the lane are clipped.
    const yOf = (v: number) => mid - Math.max(-1, Math.min(1, v * props.ampZoom)) * amp;
    const spectrum = props.display === "spectrum";
    // Spectrogram: pitch rows from SPEC_LO (bottom) to SPEC_HI (top).
    const specBottom = ry + rh - 2;
    const rowPx = (specBottom - top - 2) / ((SPEC_HI - SPEC_LO + 1) * SPEC_PER_SEMITONE);
    const yOfPitch = (m: number) => specBottom - (m - SPEC_LO + 0.5) * SPEC_PER_SEMITONE * rowPx;
    if (spectrum) {
      if (specCanvas && spec) {
        // Rows SPEC_LO..SPEC_HI of the image (highest pitch on top).
        const sy = SPEC_ROWS - (SPEC_HI - SPEC_LOW_MIDI + 1) * SPEC_PER_SEMITONE;
        const sh = (SPEC_HI - SPEC_LO + 1) * SPEC_PER_SEMITONE;
        const dx0 = tToX(spec.start);
        const dx1 = tToX(spec.end);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(specCanvas, 0, sy, spec.columns, sh, dx0, specBottom - sh * rowPx, dx1 - dx0, sh * rowPx);
      } else {
        ctx.fillStyle = c.dim;
        ctx.font = `500 11px ${font}`;
        ctx.fillText("Drawing the spectrogram…", Math.max(rx0, 0) + 10, top + 18);
      }
      // A line and a name at each C, like the keys of a piano.
      ctx.font = `500 9px ${font}`;
      for (let m = Math.ceil(SPEC_LO / 12) * 12; m <= SPEC_HI; m += 12) {
        const y = Math.round(yOfPitch(m) + (SPEC_PER_SEMITONE * rowPx) / 2) + 0.5;
        ctx.fillStyle = "rgba(255,255,255,0.10)";
        ctx.fillRect(Math.max(0, rx0), y, Math.min(w, rx1) - Math.max(0, rx0), 1);
        ctx.fillStyle = "rgba(236,237,240,0.55)";
        if (y - 12 > top) ctx.fillText(noteName(m), Math.max(rx0, 0) + 5, y - 6);
      }
      // The selected take's notes over it: does the transcription match what sounds?
      const shown = props.clips.find((k) => k.id === props.selectedClip) ?? null;
      if (shown) {
        ctx.lineWidth = 1;
        for (const n of shown.notes) {
          if (n.pitch < SPEC_LO || n.pitch > SPEC_HI) continue;
          const nx0 = tToX(n.start);
          const nx1 = Math.max(nx0 + 3, tToX(n.end));
          if (nx1 < 0 || nx0 > w) continue;
          const nh = Math.max(4, SPEC_PER_SEMITONE * rowPx);
          roundRect(ctx, nx0 + 0.5, yOfPitch(n.pitch) - nh / 2 + 0.5, nx1 - nx0 - 1, nh - 1, 2);
          ctx.strokeStyle = "rgba(143,224,166,0.95)";
          ctx.stroke();
        }
      }
      // The pitch under the mouse.
      if (hoverY !== null && hoverY > top && hoverY < specBottom) {
        const m = Math.round(SPEC_LO - 0.5 + (specBottom - hoverY) / (SPEC_PER_SEMITONE * rowPx));
        const y = yOfPitch(m);
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.fillRect(Math.max(0, rx0), y - (SPEC_PER_SEMITONE * rowPx) / 2, Math.min(w, rx1) - Math.max(0, rx0), SPEC_PER_SEMITONE * rowPx);
        const label = noteName(m);
        ctx.font = `600 10.5px ${font}`;
        const lw = ctx.measureText(label).width + 10;
        roundRect(ctx, w - lw - 8, y - 8, lw, 16, 4);
        ctx.fillStyle = "rgba(20,21,24,0.85)";
        ctx.fill();
        ctx.fillStyle = c.text;
        ctx.fillText(label, w - lw - 3, y + 0.5);
      }
    }
    if (!spectrum) {
    ctx.fillStyle = c.grid;
    ctx.fillRect(Math.max(0, rx0), mid - 0.5, Math.min(w, rx1) - Math.max(0, rx0), 1);
    const useDetail = detail && Math.abs(detail.start - view.start) < span * 0.02 && Math.abs(detail.end - view.end) < span * 0.02;
    if (useDetail && detail.data.kind === "samples") {
      // Individual samples: a line, with dots when there's room.
      const d = detail.data;
      const xs = (i: number) => tToX((d.first + i) / d.sampleRate);
      const pxPerSample = w / (span * d.sampleRate);
      ctx.strokeStyle = c.wavePlayed;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      d.samples.forEach((v, i) => (i === 0 ? ctx.moveTo(xs(i), yOf(v)) : ctx.lineTo(xs(i), yOf(v))));
      ctx.stroke();
      if (pxPerSample > 6) {
        ctx.fillStyle = c.wavePlayed;
        d.samples.forEach((v, i) => {
          ctx.beginPath();
          ctx.arc(xs(i), yOf(v), 2, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    } else {
      const columns = useDetail && detail.data.kind === "columns" ? detail.data : null;
      const n = columns ? columns.min.length : Math.ceil(w);
      const colW = w / n;
      for (let i = 0; i < n; i++) {
        const x = i * colW;
        if (x + colW < rx0 || x > rx1) continue;
        let lo: number, hi: number, r: number;
        if (columns) {
          lo = columns.min[i];
          hi = columns.max[i];
          r = columns.rms[i];
        } else {
          const t0 = view.start + x * (span / w);
          let i0 = Math.floor(t0 * peaksPerSecond);
          const i1 = Math.max(i0 + 1, Math.ceil((t0 + colW * (span / w)) * peaksPerSecond));
          let p = 0;
          let sq = 0;
          let cnt = 0;
          for (; i0 < i1 && i0 < peaks.length; i0++) {
            p = Math.max(p, peaks[i0]);
            sq += (props.rms[i0] ?? 0) ** 2;
            cnt++;
          }
          if (cnt === 0) continue;
          lo = -p;
          hi = p;
          r = Math.sqrt(sq / cnt);
        }
        const played = x < playX;
        ctx.fillStyle = played ? c.wave : c.waveDim;
        const y0 = yOf(hi);
        const y1 = yOf(lo);
        ctx.fillRect(x, y0, Math.max(1, colW - (colW > 3 ? 0.5 : 0)), Math.max(1, y1 - y0));
        ctx.fillStyle = played ? c.wavePlayed : c.wave;
        const ry0 = yOf(Math.min(hi, r));
        const ry1 = yOf(Math.max(lo, -r));
        if (ry1 > ry0) ctx.fillRect(x, ry0, Math.max(1, colW - (colW > 3 ? 0.5 : 0)), ry1 - ry0);
      }
    }
    }
    // Muted while the notes play solo: dim the recording and say so in its header.
    if (props.muted) {
      ctx.fillStyle = "rgba(18,19,22,0.55)";
      ctx.fillRect(rx0, top, rx1 - rx0, rh - head);
      ctx.font = `600 10.5px ${font}`;
      const label = "Muted: notes playing solo";
      const lw = ctx.measureText(label).width;
      ctx.fillStyle = c.dim;
      ctx.fillText(label, Math.min(rx1, w) - lw - 10, ry + head / 2 + 0.5);
    }
    // Bars and beats over the waveform, so transients can be lined up.
    for (const l of lines) {
      ctx.fillStyle = overlay(l.a);
      ctx.fillRect(l.x - 0.5, top, 1, rh - head);
    }
    ctx.restore();

    // MIDI track: divider, saved lick boxes, then the current clip.
    const my = TOP + trackH - midiH;
    ctx.fillStyle = c.line;
    ctx.fillRect(0, my - 1, w, 1);
    const mTop = my + 5;
    const mH = midiH - 10;
    for (const box of props.lickBoxes) {
      const x0 = tToX(box.region.start);
      const x1 = tToX(box.region.end);
      if (x1 < 0 || x0 > w) continue;
      roundRect(ctx, x0, mTop, x1 - x0, mH, 4);
      ctx.strokeStyle = c.midiHead;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = c.dim;
      ctx.font = `500 10.5px ${font}`;
      ctx.fillText(box.title, x0 + 6, mTop + mH - 9);
    }
    const ordered = [...props.clips.filter((k) => k.id !== props.selectedClip), ...props.clips.filter((k) => k.id === props.selectedClip)];
    for (const clip of ordered) {
      if (clip.notes.length === 0 && clip.kind !== "live" && !clip.region) continue;
      const span = clipSpan(clip, position);
      const selected = clip.id === props.selectedClip;
      // Other takes sit behind the selected one, dimmed.
      const dim = !selected && props.selectedClip !== null;
      const x0 = tToX(span.start);
      const x1 = tToX(span.end);
      const mhead = 16;
      if (Math.max(x1, x0 + 72) < 0 || x0 > w) continue;
      ctx.save();
      ctx.globalAlpha = dim ? 0.4 : 1;
      roundRect(ctx, x0, mTop, Math.max(72, x1 - x0), mH, 4);
      ctx.clip();
      ctx.fillStyle = clip.kind === "live" ? "rgba(255,69,58,0.14)" : c.midiRegion;
      ctx.fillRect(x0, mTop, Math.max(72, x1 - x0), mH);
      ctx.fillStyle = clip.kind === "live" ? c.rec : c.midiHead;
      ctx.fillRect(x0, mTop, Math.max(72, x1 - x0), mhead);
      ctx.fillStyle = clip.kind === "live" ? "#fff" : c.text;
      ctx.font = `600 10.5px ${font}`;
      ctx.fillText(clip.label, Math.max(x0, 0) + 6, mTop + mhead / 2 + 0.5);
      // A sheet's own bars: lines through the clip and bar numbers in its header.
      if (clip.grid) {
        const beatPx = period(clip.grid[0]) / secsPerPx;
        const labelEnd = Math.max(x0, 0) + 12 + ctx.measureText(clip.label).width;
        for (const b of beatsBetween(clip.grid, span.start, Math.max(span.end, xToT(x0 + 72)) + 1e-3, duration)) {
          const isBar = b.beat === 1;
          if (!isBar && beatPx < 10) continue;
          const x = Math.round(tToX(b.time)) + 0.5;
          ctx.fillStyle = overlay(isBar ? 1 : 0.35);
          ctx.fillRect(x - 0.5, mTop + mhead, 1, mH - mhead);
          if (isBar && x + 4 > labelEnd && beatPx * clip.grid[0].beats >= 24) {
            ctx.fillStyle = c.dim;
            ctx.font = `500 10px ${font}`;
            ctx.fillText(String(b.bar), x + 4, mTop + mhead / 2 + 0.5);
            ctx.font = `600 10.5px ${font}`;
          }
        }
      }
      if (clip.notes.length) {
        const pitches = [...clip.notes, ...(clip.ghost ?? [])].map((n) => n.pitch);
        let lo = Math.min(...pitches);
        let hi = Math.max(...pitches);
        if (hi - lo < 9) {
          const midP = (hi + lo) / 2;
          lo = Math.floor(midP - 4.5);
          hi = Math.ceil(midP + 4.5);
        }
        const area = mH - mhead - 8;
        // Rows between 6 and 12 px: notes stay visible, and a short line
        // doesn't turn into fat blocks.
        const rowH = Math.min(12, Math.max(6, area / (hi - lo + 1)));
        const rollTop = mTop + mhead + 4 + Math.max(0, (area - rowH * (hi - lo + 1)) / 2);
        const yOfPitch = (p: number) => rollTop + (hi - p) * rowH;
        // A faint line at each C for orientation.
        ctx.fillStyle = "rgba(255,255,255,0.07)";
        for (let p = lo; p <= hi; p++) if (p % 12 === 0) ctx.fillRect(x0, Math.round(yOfPitch(p) + rowH) - 0.5, x1 - x0, 1);
        // The grid through the notes, to see where each one lands.
        for (const l of clip.grid ? [] : lines) {
          if (l.x < x0 || l.x > x1) continue;
          ctx.fillStyle = overlay(l.a);
          ctx.fillRect(l.x - 0.5, mTop + mhead, 1, mH - mhead);
        }
        // The reference: outlines, red where you missed a note.
        clip.ghost?.forEach((n, gi) => {
          const nx0 = tToX(n.start);
          const nx1 = Math.max(nx0 + 3, tToX(n.end));
          if (nx1 < 0 || nx0 > w) return;
          const nh = Math.max(5, rowH - 1);
          roundRect(ctx, nx0 + 0.5, yOfPitch(n.pitch) + 0.5, nx1 - nx0 - 1, nh - 1, Math.min(2, nh / 2));
          ctx.strokeStyle = clip.missed?.[gi] ? "rgba(255,106,92,0.9)" : "rgba(236,237,240,0.5)";
          ctx.setLineDash(clip.missed?.[gi] ? [] : [3, 2]);
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.setLineDash([]);
        });
        clip.notes.forEach((n, ni) => {
          const nx0 = tToX(n.start);
          const nx1 = Math.max(nx0 + 3, tToX(n.end));
          if (nx1 < 0 || nx0 > w) return;
          const ny = yOfPitch(n.pitch);
          const nh = Math.max(5, rowH - 1);
          ctx.globalAlpha = (dim ? 0.4 : 1) * (0.72 + 0.28 * (n.velocity / 127));
          roundRect(ctx, nx0, ny, nx1 - nx0, nh, Math.min(2, nh / 2));
          const v = clip.verdicts?.[ni];
          ctx.fillStyle = v ? VERDICT_COLOR[v] : c.midiNote;
          ctx.fill();
          ctx.globalAlpha = dim ? 0.4 : 1;
          if (nx1 - nx0 > 5) {
            ctx.strokeStyle = "rgba(10,30,16,0.55)";
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        });
        // Range labels on the clip's left edge.
        ctx.fillStyle = "rgba(236,237,240,0.55)";
        ctx.font = `500 9px ${font}`;
        ctx.fillText(noteName(hi), Math.max(x0, 0) + 4, rollTop + rowH / 2);
        ctx.fillText(noteName(lo), Math.max(x0, 0) + 4, yOfPitch(lo) + rowH / 2);
      }
      ctx.restore();
      if (selected && props.clipActive && clip.kind !== "live") {
        roundRect(ctx, x0 - 1, mTop - 1, Math.max(72, x1 - x0) + 2, mH + 2, 5);
        ctx.strokeStyle = "#f5f6f8";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
    }

    // Section boundaries through the track: each start, and the end of a
    // section that stops short of the next one.
    markers.forEach((m, i) => {
      const end = sectionEnd(i);
      const edges = [m.time, ...(end < (markers[i + 1]?.time ?? duration) - 0.01 ? [end] : [])];
      for (const t of edges) {
        const x = Math.round(tToX(t)) + 0.5;
        if (x < 0 || x > w) continue;
        ctx.strokeStyle = markerColor(m, i);
        ctx.globalAlpha = t === m.time ? 0.55 : 0.3;
        ctx.beginPath();
        ctx.moveTo(x, TOP);
        ctx.lineTo(x, h);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    });

    // Cycle: bar in the ruler and a wash over the track.
    if (loop) {
      const x0 = tToX(loop.start);
      const x1 = tToX(loop.end);
      const color = loopEnabled ? c.cycle : c.cycleOff;
      // Cycle bar sits in the top half of the ruler; time labels stay readable below.
      roundRect(ctx, x0, RULER_Y + 2, x1 - x0, 11, 3);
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
        ctx.fillText(`${(loop.end - loop.start).toFixed(2)} s`, x0 + 6, RULER_Y + 8);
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
        roundRect(ctx, x0 + 1, 3, x1 - x0 - (selected ? 30 : 8), MARKER_H - 7, 4);
        ctx.clip();
        ctx.fillStyle = "rgba(10,10,12,0.86)";
        ctx.fillText(m.label || `Section ${i + 1}`, Math.max(x0, 0) + 7, MARKER_H / 2 - 0.5);
        ctx.restore();
      }
    });

    // Playhead.
    if (playX >= -6 && playX <= w + 6) {
      const x = Math.round(playX);
      ctx.fillStyle = props.recording ? c.rec : c.playhead;
      ctx.fillRect(x - 0.5, RULER_Y, 1.5, h - RULER_Y);
      ctx.beginPath();
      ctx.moveTo(x - 5.5, RULER_Y);
      ctx.lineTo(x + 6, RULER_Y);
      ctx.lineTo(x + 0.25, RULER_Y + 7);
      ctx.closePath();
      ctx.fill();
    }
  }, [size, name, peaks, peaksPerSecond, duration, position, view, span, loop, loopEnabled, markers, props.selectedMarker, props.editingMarker, props.clips, props.selectedClip, props.clipActive, props.lickBoxes, props.rms, props.ampZoom, detail, tToX, sectionEnd, grid, props.selectedSegment, props.display, props.division, props.muted, spec, specCanvas, hoverY]);

  // ---------- Zoom / pan ----------
  useEffect(() => {
    const el = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      if (e.altKey) {
        props.onAmpZoom(clamp(props.ampZoom * Math.exp(-e.deltaY * 0.01), 1, 16));
      } else if (e.ctrlKey || e.metaKey) {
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
  /** The section edge under x: any section's start, or the end of one marked as a span. */
  const markerEdgeAt = (x: number): { marker: Marker; edge: "start" | "end" } | null => {
    let best: { marker: Marker; edge: "start" | "end" } | null = null;
    let dist = EDGE_PX + 1;
    markers.forEach((m, i) => {
      const ds = Math.abs(tToX(m.time) - x);
      if (ds <= EDGE_PX && ds < dist) {
        best = { marker: m, edge: "start" };
        dist = ds;
      }
      // An end of its own, short of the next section.
      const end = sectionEnd(i);
      if (m.end !== undefined && end < (markers[i + 1]?.time ?? duration) - 0.01) {
        const de = Math.abs(tToX(end) - x);
        if (de <= EDGE_PX && de < dist) {
          best = { marker: m, edge: "end" };
          dist = de;
        }
      }
    });
    return best;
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
  /** Snap to beats (or bars, zoomed out), sections and the playhead. */
  const snap = (t: number, bypass: boolean, exceptSegment?: string) => {
    if (bypass) return t;
    const g = exceptSegment ? grid.filter((x) => x.id !== exceptSegment) : grid;
    const near = beatsBetween(g, xToT(tToX(t) - SNAP_PX * 2), xToT(tToX(t) + SNAP_PX * 2), duration);
    const fine = g.length > 0 && period(g[0]) / (span / Math.max(1, size.w)) >= 10;
    const beatTargets = near.filter((b) => fine || b.beat === 1).map((b) => b.time);
    // The grid's divisions too, where they're drawn.
    const divTargets = divisionsBetween(g, xToT(tToX(t) - SNAP_PX * 2), xToT(tToX(t) + SNAP_PX * 2), duration, props.division, Math.max(1, size.w) / span);
    const targets = [...markers.map((m) => m.time), ...beatTargets, ...divTargets, position, 0, duration];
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

  /** The clip under x on the MIDI track, the selected one first. */
  const clipAt = (x: number): MidiClip | null => {
    const order = [...props.clips.filter((k) => k.id === props.selectedClip), ...[...props.clips].reverse().filter((k) => k.id !== props.selectedClip)];
    for (const k of order) {
      if (k.notes.length === 0 && !k.region) continue;
      const r = clipSpan(k, position);
      const x0 = tToX(r.start);
      if (x >= x0 - 2 && x <= Math.max(tToX(r.end), x0 + 72) + 2) return k;
    }
    return null;
  };
  const midiTop = () => TOP + (size.h - TOP) - Math.round(Math.max(MIDI_MIN_H, (size.h - TOP) * MIDI_SHARE));
  const chipAt = (x: number) => chips.current.find((c) => x >= c.x0 && x <= c.x1) ?? null;
  const segmentAtTime = (t: number) => {
    let found: TempoSegment | null = null;
    for (const g of grid) if (g.start <= t) found = g;
    return found;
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
    const hitClip = y >= midiTop() ? clipAt(x) : null;
    if (hitClip) {
      // Clicking a clip selects it, like a region in a DAW; the playhead stays.
      props.onMarkerSelect(null);
      props.onSelectSegment(null);
      props.onSelectClip(hitClip.id);
      // Takes slide along the track; licks stay where they were saved.
      drag.current =
        hitClip.kind === "take" && props.onClipMove
          ? { kind: "clip", id: hitClip.id, grab: xToT(x), start: clipSpan(hitClip, position).start, applied: 0, x, moved: false }
          : null;
      return;
    }
    props.onSelectClip(null);
    if (y < MARKER_H) {
      // Grab a section's left edge to move it; anywhere else, drag to draw a new section.
      const edge = markerEdgeAt(x);
      if (edge?.edge === "end") {
        props.onMarkerSelect(edge.marker.id);
        drag.current = { kind: "markerEnd", id: edge.marker.id };
      } else if (edge) {
        props.onMarkerSelect(edge.marker.id);
        drag.current = { kind: "marker", id: edge.marker.id, offset: t - edge.marker.time, x, moved: false };
      } else {
        drag.current = { kind: "newSection", anchor: snap(t, e.altKey), x, moved: false, hit: markerAt(x)?.id ?? null, shift: e.shiftKey };
      }
      return;
    }
    props.onMarkerSelect(null);
    if (y < RULER_Y) {
      const chip = chipAt(x);
      props.onSelectSegment(chip?.id ?? null);
      const seg = chip && grid.find((g) => g.id === chip.id);
      if (seg) drag.current = { kind: "segment", id: seg.id, offset: t - seg.start, x, moved: false };
      return;
    }
    props.onSelectSegment(null);
    if (y < TOP) {
      const part = loopPart(x);
      if (part === "start" || part === "end") drag.current = { kind: "edge", edge: part };
      else if (part === "body" && loop)
        drag.current = { kind: "moveLoop", offset: t - loop.start, length: loop.end - loop.start };
      else drag.current = { kind: "pending", x, y, t, zone: "ruler" };
      return;
    }
    if (y >= midiTop()) {
      const box = props.lickBoxes.find((b) => t >= b.region.start && t <= b.region.end);
      if (box) {
        props.onSelectLick(box.id);
        drag.current = null;
        return;
      }
    }
    drag.current = { kind: "pending", x, y, t, zone: "wave" };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const { x, y } = local(e);
    const d = drag.current;
    if (!d) {
      if (props.display === "spectrum") setHoverY(y >= TOP && y < midiTop() ? y : null);
      if (y < MARKER_H) setCursor(markerEdgeAt(x) ? "ew-resize" : "text");
      else if (y < RULER_Y) setCursor(chipAt(x) ? "grab" : "default");
      else if (y < TOP) {
        const part = loopPart(x);
        setCursor(part === "start" || part === "end" ? "ew-resize" : part === "body" ? "grab" : "text");
      } else if (y >= midiTop() && clipAt(x)) setCursor(clipAt(x)?.kind === "take" && props.onClipMove ? "grab" : "pointer");
      else setCursor("text");
      return;
    }
    const t = xToT(x);
    const free = e.altKey;
    if (d.kind === "zoom") {
      // Drag down to zoom in, up to zoom out, around where the drag started.
      const newSpan = clamp(d.span * Math.exp((y - d.y) * -0.012), MIN_VIEW_SECS, duration);
      const start = clamp(d.anchor - (d.anchorX / size.w) * newSpan, 0, duration - newSpan);
      props.onViewChange({ start, end: start + newSpan });
      return;
    }
    if (d.kind === "pending" && d.zone === "ruler" && Math.abs(y - d.y) > 4 && Math.abs(y - d.y) > Math.abs(x - d.x)) {
      drag.current = { kind: "zoom", y: d.y, anchor: d.t, anchorX: d.x, span };
      setCursor("zoom-in");
      return;
    }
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
    } else if (cur.kind === "newSection") {
      if (!cur.moved && Math.abs(x - cur.x) <= DRAG_PX) return;
      cur.moved = true;
      const s = snap(t, free);
      setDraft({ start: Math.max(0, Math.min(cur.anchor, s)), end: Math.min(duration, Math.max(cur.anchor, s)) });
    } else if (cur.kind === "marker") {
      if (!cur.moved && Math.abs(x - cur.x) <= DRAG_PX) return;
      cur.moved = true;
      setCursor("grabbing");
      const i = markers.findIndex((m) => m.id === cur.id);
      const lo = (markers[i - 1]?.time ?? 0) + 0.01;
      const hi = sectionEnd(i) - 0.05;
      props.onMarkerMove(cur.id, clamp(snap(t - cur.offset, free), lo, hi));
    } else if (cur.kind === "markerEnd") {
      setCursor("ew-resize");
      const i = markers.findIndex((m) => m.id === cur.id);
      if (i < 0) return;
      const lo = markers[i].time + 0.05;
      const hi = markers[i + 1]?.time ?? duration;
      props.onMarkerEnd(cur.id, clamp(snap(t, free), lo, hi));
    } else if (cur.kind === "segment") {
      if (!cur.moved && Math.abs(x - cur.x) <= DRAG_PX) return;
      cur.moved = true;
      setCursor("grabbing");
      const i = grid.findIndex((g) => g.id === cur.id);
      const lo = i > 0 ? grid[i - 1].start + 0.05 : -Infinity;
      const hi = (grid[i + 1]?.start ?? duration) - 0.05;
      props.onSegmentMove(cur.id, clamp(snap(t - cur.offset, free, cur.id), lo, hi));
    } else if (cur.kind === "clip") {
      if (!cur.moved && Math.abs(x - cur.x) <= DRAG_PX) return;
      cur.moved = true;
      setCursor("grabbing");
      const delta = Math.max(-cur.start, snap(cur.start + t - cur.grab, free) - cur.start);
      if (Math.abs(delta - cur.applied) > 1e-4) {
        props.onClipMove?.(cur.id, delta - cur.applied);
        cur.applied = delta;
      }
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "pending") props.onSeek(d.t);
    if (d?.kind === "marker" && !d.moved) props.onSectionClick(d.id, false);
    if (d?.kind === "newSection") {
      if (d.moved && draft) props.onSectionFromRange(draft.start, draft.end);
      else if (d.hit) props.onSectionClick(d.hit, d.shift);
      else props.onMarkerSelect(null);
    }
    setDraft(null);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const { x, y } = local(e);
    if (y < MARKER_H) {
      const m = markerAt(x);
      if (m) props.onEditMarker(m.id);
    } else if (y < RULER_Y) {
      const chip = chipAt(x);
      if (chip) props.onEditSegment(chip.id);
    } else if (y >= midiTop()) {
      const k = clipAt(x);
      if (k) props.onZoomTo(clipRegion(k));
    }
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const { x, y } = local(e);
    const t = xToT(x);
    if (y >= MARKER_H && y < RULER_Y) {
      const chip = chipAt(x);
      const seg = chip ? grid.find((g) => g.id === chip.id) ?? null : null;
      if (seg) props.onSelectSegment(seg.id);
      props.onContextMenu(e.clientX, e.clientY, { kind: "tempo", time: t, segment: seg });
      return;
    }
    if (y >= midiTop()) {
      const k = clipAt(x);
      if (k && k.kind !== "live") {
        props.onSelectClip(k.id);
        props.onContextMenu(e.clientX, e.clientY, { kind: "clip", id: k.id });
        return;
      }
    }
    if (y >= RULER_Y) {
      if (segmentAtTime(t)) props.onContextMenu(e.clientX, e.clientY, { kind: "beat", time: t });
      return;
    }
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
        onPointerLeave={() => setHoverY(null)}
        onPointerCancel={() => {
          drag.current = null;
          setDraft(null);
        }}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      />
      {draft && (
        <div className="section-draft" style={{ left: tToX(draft.start), width: Math.max(2, tToX(draft.end) - tToX(draft.start)), height: MARKER_H - 4 }}>
          New section
        </div>
      )}
      {markers.length === 0 && !draft && <div className="section-hint" style={{ height: MARKER_H - 1 }}>Drag here to mark a section, or press M at the playhead</div>}
      {(() => {
        // The cycle as a section, unless it already is one.
        const on = (t: number) => markers.some((m, j) => Math.abs(m.time - t) < 0.05 || Math.abs(sectionEnd(j) - t) < 0.05) || Math.abs(duration - t) < 0.05;
        const cycleIsNew = loop && !(on(loop.start) && on(loop.end));
        return cycleIsNew ? (
          <button className="add-section strong" style={{ height: MARKER_H - 6 }} onClick={() => loop && props.onSectionFromRange(loop.start, loop.end)} title="Make the cycle a section, and name it">
            + Make cycle a section
          </button>
        ) : (
          <button className="add-section" style={{ height: MARKER_H - 6 }} onClick={props.onAddMarker} title="Add a section at the playhead (M). Or drag along this strip to mark one.">
            + Section
          </button>
        );
      })()}
      {(() => {
        // A cycle button on the selected section.
        const i = markers.findIndex((m) => m.id === props.selectedMarker);
        if (i < 0 || editingMarker) return null;
        const x0 = Math.max(0, tToX(markers[i].time));
        const x1 = Math.min(size.w, tToX(sectionEnd(i)));
        if (x1 - x0 < 70 || Math.min(x1 - 24, size.w - (loop ? 200 : 110)) < x0 + 40) return null;
        const cycling = !!loop && loopEnabled && Math.abs(loop.start - markers[i].time) < 0.02 && Math.abs(loop.end - sectionEnd(i)) < 0.02;
        return (
          <button
            className={`section-cycle ${cycling ? "on" : ""}`}
            style={{ left: Math.min(x1 - 24, size.w - (loop ? 200 : 110)) }}
            onClick={() => props.onLoopSection(markers[i].id)}
            title={cycling ? "Cycling this section. Click another section to move the cycle, or Shift-click to cycle through to it." : "Cycle this section (Shift+number). Shift-click another section to cycle through to it."}
            aria-label="Cycle this section"
          >
            <CycleIcon />
          </button>
        );
      })()}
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
