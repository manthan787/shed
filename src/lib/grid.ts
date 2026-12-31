/**
 * The beat grid: tempo and time signature in segments.
 *
 * Each segment starts on a downbeat and runs until the next one, so a song
 * can change tempo or metre between sections (a 3/4 bridge, a double-time
 * shout chorus). Bar numbers continue across segments. Before the first
 * segment there is no grid (a rubato intro, a pickup).
 *
 * `bpm` counts the beat unit as written: in 6/8, eighths per minute.
 */

export interface TempoSegment {
  id: string;
  /** Downbeat of the segment's first bar, in seconds of the recording. */
  start: number;
  bpm: number;
  /** Beats per bar (the time signature's top number). */
  beats: number;
  /** Beat unit (the bottom number): 4 or 8, sometimes 2. */
  unit: number;
  /** Its first downbeat was set by hand (a sheet's bar 1 at a cycle's start): tapping or detecting changes the tempo only. */
  pinned?: boolean;
}

export type Grid = TempoSegment[];

export interface Beat {
  time: number;
  /** Bar number, from 1. */
  bar: number;
  /** Beat in the bar, from 1. */
  beat: number;
}

const EPS = 1e-6;
export const DEFAULT_SIG = { beats: 4, unit: 4 };

export const period = (s: TempoSegment) => 60 / s.bpm;
const newId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const sorted = (g: Grid) => [...g].sort((a, b) => a.start - b.start);

export const segmentEnd = (g: Grid, i: number, duration: number) => g[i + 1]?.start ?? duration;

/** Index of the segment containing time `t`, or -1 before the first one. */
export function segmentIndexAt(g: Grid, t: number): number {
  let idx = -1;
  for (let i = 0; i < g.length; i++) if (g[i].start <= t + EPS) idx = i;
  return idx;
}

/** Bar number at the start of each segment. A partial last bar counts. */
function firstBars(g: Grid, duration: number): number[] {
  const out: number[] = [];
  let bar = 1;
  g.forEach((s, i) => {
    out.push(bar);
    const beats = (segmentEnd(g, i, duration) - s.start) / period(s);
    bar += Math.max(1, Math.ceil(beats / s.beats - EPS));
  });
  return out;
}

/** Every beat in `[from, to)`. */
export function beatsBetween(g: Grid, from: number, to: number, duration: number): Beat[] {
  const out: Beat[] = [];
  const bars = firstBars(g, duration);
  g.forEach((s, i) => {
    const end = Math.min(segmentEnd(g, i, duration), to);
    const p = period(s);
    let k = Math.max(0, Math.ceil((from - s.start) / p - EPS));
    for (let t = s.start + k * p; t < end - EPS; k++, t = s.start + k * p) {
      out.push({ time: t, bar: bars[i] + Math.floor(k / s.beats), beat: (k % s.beats) + 1 });
    }
  });
  return out;
}

/** Bar and beat at time `t` (with the fraction through the beat), or null before the grid. */
export function positionAt(g: Grid, t: number, duration: number): { bar: number; beat: number; frac: number } | null {
  const i = segmentIndexAt(g, t);
  if (i < 0) return null;
  const s = g[i];
  const k = (t - s.start) / period(s);
  const whole = Math.floor(k + EPS);
  return {
    bar: firstBars(g, duration)[i] + Math.floor(whole / s.beats),
    beat: (whole % s.beats) + 1,
    frac: Math.max(0, k - whole),
  };
}

/** The nearest beat to `t`, if `t` is inside the grid. */
export function nearestBeat(g: Grid, t: number, duration: number): Beat | null {
  const i = segmentIndexAt(g, t);
  if (i < 0) return null;
  const p = period(g[i]);
  const near = beatsBetween(g, t - p, t + p, duration);
  return near.reduce<Beat | null>((best, b) => (!best || Math.abs(b.time - t) < Math.abs(best.time - t) ? b : best), null);
}

/** Least-squares fit of `times[i] ≈ phase + i * period`. */
export function fitLine(times: number[]): { period: number; phase: number } {
  const n = times.length;
  const mi = (n - 1) / 2;
  const mt = times.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  times.forEach((t, i) => {
    num += (i - mi) * (t - mt);
    den += (i - mi) ** 2;
  });
  const p = den > 0 ? num / den : 0;
  return { period: p, phase: mt - p * mi };
}

/**
 * Beat period and the time of the first beat from tapped times. Tolerates
 * a missed tap (gaps are counted as whole beats) and a stray one (dropped).
 * Returns null with fewer than four usable taps.
 */
export function fitTaps(taps: number[]): { period: number; first: number } | null {
  if (taps.length < 4) return null;
  const gaps = taps.slice(1).map((t, i) => t - taps[i]).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  if (!(median > 0.12)) return null; // faster than 500 BPM: not beats
  // Index each tap by whole beats from the first.
  let pts = taps.map((t) => ({ i: Math.round((t - taps[0]) / median), t }));
  for (let pass = 0; pass < 2; pass++) {
    const fit = fitIndexed(pts);
    const kept = pts.filter((q) => Math.abs(q.t - (fit.phase + q.i * fit.period)) < fit.period * 0.2);
    if (kept.length < 4) break;
    pts = kept;
  }
  const fit = fitIndexed(pts);
  if (!(fit.period > 0)) return null;
  return { period: fit.period, first: fit.phase + pts[0].i * fit.period };
}

function fitIndexed(pts: { i: number; t: number }[]) {
  const n = pts.length;
  const mi = pts.reduce((a, q) => a + q.i, 0) / n;
  const mt = pts.reduce((a, q) => a + q.t, 0) / n;
  let num = 0;
  let den = 0;
  for (const q of pts) {
    num += (q.i - mi) * (q.t - mt);
    den += (q.i - mi) ** 2;
  }
  const p = den > 0 ? num / den : 0;
  return { period: p, phase: mt - p * mi };
}

/**
 * Set the tempo from a beat at `beat` seconds and a beat `periodSecs`, as
 * found by tapping or detection. Updates the segment containing that beat,
 * keeping which beat of the bar it was, or starts a grid with that beat as
 * a downbeat.
 */
export function retime(g: Grid, beat: number, periodSecs: number, duration: number): Grid {
  const bpm = Math.round((60 / periodSecs) * 100) / 100;
  const i = segmentIndexAt(g, beat);
  // Just before the grid starts (tapping or detecting from the top): that's
  // the first segment, starting a little earlier, not a new one.
  if (i < 0 && g[0] && g[0].start - beat < Math.max(period(g[0]), periodSecs) * 4) {
    const sig = { beats: g[0].beats, unit: g[0].unit };
    return g.map((x, j) => (j === 0 ? { ...x, ...sig, bpm, start: beat } : x));
  }
  if (i < 0) {
    const sig = g[0] ? { beats: g[0].beats, unit: g[0].unit } : DEFAULT_SIG;
    return sorted([...g, { id: newId(), start: beat, bpm, ...sig }]);
  }
  // Tapping a pinned bar from its start: the first tap can come a hair early.
  const next = g[i + 1];
  if (next?.pinned && next.start - beat < periodSecs * 0.75) return g.map((x, j) => (j === i + 1 ? { ...x, bpm } : x));
  const s = g[i];
  if (s.pinned) return g.map((x, j) => (j === i ? { ...x, bpm } : x));
  const old = positionAt(g, beat, duration)!;
  // Which beat of the bar (0-based) the anchor was, rounding to the nearest.
  const inBar = (old.beat - 1 + (old.frac > 0.5 ? 1 : 0)) % s.beats;
  const p = 60 / bpm;
  const n0 = Math.round((beat - s.start) / p);
  // n beats back from the anchor is a downbeat when n ≡ inBar (mod beats).
  const up = n0 + ((((inBar - n0) % s.beats) + s.beats) % s.beats);
  const candidates = [up, up - s.beats].filter((n) => n >= 0);
  const n = candidates.reduce((a, b) => (Math.abs(beat - b * p - s.start) < Math.abs(beat - a * p - s.start) ? b : a));
  let start = beat - n * p;
  const lo = i > 0 ? g[i - 1].start + p : -Infinity;
  const hi = segmentEnd(g, i, duration) - p;
  while (start < lo) start += s.beats * p;
  if (start > hi) start = s.start;
  return g.map((x, j) => (j === i ? { ...x, bpm, start } : x));
}

/** Snap `t` to the nearest beat if one is within `tolerance` beats. */
export function snapToBeat(g: Grid, t: number, duration: number, tolerance = 0.3): number {
  const b = nearestBeat(g, t, duration);
  const i = segmentIndexAt(g, t);
  if (!b || i < 0) return t;
  return Math.abs(b.time - t) <= tolerance * period(g[i]) ? b.time : t;
}

/** Start a new segment at `t`, carrying on the tempo in effect there. */
export function splitAt(g: Grid, t: number, duration: number): { grid: Grid; id: string } {
  const existing = g.find((s) => Math.abs(s.start - t) < 0.02);
  if (existing) return { grid: g, id: existing.id };
  const at = snapToBeat(g, t, duration);
  const i = segmentIndexAt(g, at);
  const base = i >= 0 ? g[i] : g[0];
  const seg: TempoSegment = {
    id: newId(),
    start: at,
    bpm: base?.bpm ?? 120,
    beats: base?.beats ?? DEFAULT_SIG.beats,
    unit: base?.unit ?? DEFAULT_SIG.unit,
  };
  return { grid: sorted([...g, seg]), id: seg.id };
}

/**
 * Give a section its own tempo: a change at its start, and the tempo before
 * it restored at its end. Returns the section's segment id.
 */
export function splitSection(g: Grid, start: number, end: number, duration: number): { grid: Grid; id: string } {
  let grid = g;
  if (end < duration - 0.05) grid = splitAt(grid, end, duration).grid;
  return splitAt(grid, start, duration);
}

/**
 * Start a bar exactly at `t` (a cycle's start, wherever it falls), carrying
 * on the tempo in effect there: the bar lines from `t` on are redrawn from it.
 * Unchanged outside the grid or when a segment already starts there.
 */
export function startBarAt(g: Grid, t: number): Grid {
  const i = segmentIndexAt(g, t);
  if (i < 0) return g;
  const at = g.find((s) => Math.abs(s.start - t) < 0.02);
  if (at) return at.pinned ? g : g.map((s) => (s === at ? { ...s, pinned: true } : s));
  const base = g[i];
  return sorted([...g, { id: newId(), start: t, bpm: base.bpm, beats: base.beats, unit: base.unit, pinned: true }]);
}

/** Make the beat nearest `t` the first beat of a bar. */
export function makeDownbeat(g: Grid, t: number, duration: number): Grid {
  const i = segmentIndexAt(g, t);
  if (i < 0) return g;
  const s = g[i];
  const p = period(s);
  const k = Math.round((t - s.start) / p);
  const shift = ((k % s.beats) + s.beats) % s.beats;
  if (shift === 0) return g;
  // The first segment grows backwards into the intro; later ones move their
  // start forwards so they don't overlap the previous segment.
  const start = i === 0 ? s.start - (s.beats - shift) * p : s.start + shift * p;
  if (start >= segmentEnd(g, i, duration)) return g;
  return g.map((x, j) => (j === i ? { ...x, start } : x));
}

export function updateSegment(g: Grid, id: string, patch: Partial<Omit<TempoSegment, "id">>): Grid {
  return sorted(g.map((s) => (s.id === id ? { ...s, ...patch } : s)));
}

export const removeSegment = (g: Grid, id: string): Grid => g.filter((s) => s.id !== id);

/** "♩ = 168" or "♪ = 210" for eighth-note beats. */
export const tempoLabel = (s: TempoSegment) => `${s.unit === 8 ? "♪" : s.unit === 2 ? "𝅗𝅥" : "♩"} ${Math.round(s.bpm)}`;
export const sigLabel = (s: TempoSegment) => `${s.beats}/${s.unit}`;

/**
 * A provisional grid from played notes alone, for writing a take out before
 * any tempo is set: the steadiest beat (50–200 BPM, favouring a medium
 * tempo) that onsets fall on, in 4/4, with the first beat at or before the
 * first note. Empty with too few notes.
 */
export function guessGrid(notes: { start: number }[]): Grid {
  const on = [...new Set(notes.map((n) => Math.round(n.start * 200) / 200))].sort((a, b) => a - b);
  if (on.length < 4) return [];
  const fit = (p: number) => {
    let cx = 0;
    let cy = 0;
    for (const t of on) {
      const a = (2 * Math.PI * t) / p;
      cx += Math.cos(a);
      cy += Math.sin(a);
    }
    return { r: Math.hypot(cx, cy) / on.length, angle: Math.atan2(cy, cx) };
  };
  let best = { score: -Infinity, period: 0.5, unit: 0.5, angle: 0 };
  for (let bpm = 50; bpm <= 200; bpm += 0.5) {
    const p = 60 / bpm;
    // Onsets on the beats, or on the eighths; a medium tempo is likelier.
    const beat = fit(p);
    const eighth = fit(p / 2);
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 110) / 0.8) ** 2);
    const [r, unit, angle] = beat.r >= eighth.r * 0.9 ? [beat.r, p, beat.angle] : [eighth.r * 0.9, p / 2, eighth.angle];
    if (r * prior > best.score) best = { score: r * prior, period: p, unit, angle };
  }
  const p = best.period;
  const u = best.unit;
  const phase = ((((best.angle / (2 * Math.PI)) * u) % u) + u) % u;
  const first = on[0] - ((((on[0] - phase) % u) + u) % u);
  // A note just before the grid line (played early) starts there, not a step earlier.
  const start = on[0] - first > u * 0.8 ? first + u : first;
  return [{ id: "guess", start: Math.min(start, on[0]), bpm: Math.round((60 / p) * 100) / 100, ...DEFAULT_SIG }];
}

/**
 * The grid re-barred for writing out a passage: bar 1 starts on the beat
 * nearest `anchor` (a cycle's start), keeping the song's tempo and beat. The
 * song's own bar lines can fall anywhere relative to a lick (an intro, a
 * pickup bar), so the lick's first beat would read as beat 3. Notes before
 * the anchor get whole bars in front of it. Unchanged when `anchor` is
 * outside the grid.
 *
 * The beat stays the song's: a take is played in time with the record, and a
 * cycle set by ear rarely sits exactly on its beat. Starting bar 1 at the raw
 * cycle start would shift every beat by that error and turn straight eighths
 * into triplets. A sheet started from a cycle gets a bar in the tempo map at
 * the cycle's start (`startBarAt`), so its nearest beat is the cycle's start.
 */
export function anchorGrid(g: Grid, anchor: number, firstNote: number, duration: number): Grid {
  const b = nearestBeat(g, anchor, duration);
  if (!b) return g;
  const i = segmentIndexAt(g, b.time);
  const s = g[i];
  const bar = period(s) * s.beats;
  const back = firstNote < b.time - EPS ? Math.ceil((b.time - firstNote) / bar - EPS) : 0;
  return [{ ...s, id: `${s.id}-anchor`, start: b.time - back * bar }, ...g.slice(i + 1)];
}

/** How finely to divide the beat grid on the track, like a DAW's grid setting. */
export type GridDivision = "auto" | "1/4" | "1/8" | "1/8t" | "1/16" | "1/16t";

export const GRID_DIVISIONS: { id: GridDivision; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "1/4", label: "1/4" },
  { id: "1/8", label: "1/8" },
  { id: "1/8t", label: "1/8T" },
  { id: "1/16", label: "1/16" },
  { id: "1/16t", label: "1/16T" },
];

/** Pixels a division line needs before it's drawn. */
const AUTO_PX = 14;
const MIN_PX = 5;

/**
 * Lines per beat for a division in a segment (1 = beats only). The note
 * value is read against the beat unit, so 1/16 is four a beat in 4/4 and
 * two in 6/8. "auto" divides as finely as `beatPx` (pixels per beat) has
 * room for, like a DAW's adaptive grid; a fixed division steps down to a
 * coarser one when its lines would run together.
 */
export function divisionsPerBeat(d: GridDivision, unit: number, beatPx: number): number {
  if (d === "auto") {
    for (const den of [16, 8]) {
      const n = Math.round(den / unit);
      if (n > 1 && beatPx / n >= AUTO_PX) return n;
    }
    return 1;
  }
  let n = Math.max(1, Math.round((den(d) / unit) * (d.endsWith("t") ? 1.5 : 1)));
  // Too close together: step down (16ths to 8ths, 16th triplets to 8th triplets) before giving up.
  while (n > 1 && beatPx / n < MIN_PX) n = n % 2 === 0 ? n / 2 : n % 3 === 0 ? n / 3 : 1;
  return n;
}

const den = (d: Exclude<GridDivision, "auto">) => Number(d.slice(2).replace("t", ""));

/** Whether a division shows in full at this zoom (false: zoom in to see all its lines). */
export function divisionFits(d: GridDivision, unit: number, beatPx: number): boolean {
  return d === "auto" || divisionsPerBeat(d, unit, beatPx) === divisionsPerBeat(d, unit, Infinity);
}

/** Division lines between the beats in `[from, to)` (not the beats themselves). */
export function divisionsBetween(g: Grid, from: number, to: number, duration: number, d: GridDivision, pxPerSec: number): number[] {
  const out: number[] = [];
  g.forEach((s, i) => {
    const p = period(s);
    const n = divisionsPerBeat(d, s.unit, p * pxPerSec);
    if (n <= 1) return;
    const end = Math.min(segmentEnd(g, i, duration), to);
    // From the beat at or before `from`, so the first partial beat is divided too.
    for (const b of beatsBetween(g, Math.max(s.start, from - p), end, duration)) {
      if (b.time < s.start - EPS) continue;
      for (let k = 1; k < n; k++) {
        const t = b.time + (k * p) / n;
        if (t >= from && t < end - EPS) out.push(t);
      }
    }
  });
  return out;
}
