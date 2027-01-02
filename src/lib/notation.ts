/**
 * From played notes to notation.
 *
 * Notes live on the recording's timeline in seconds. With a beat grid they
 * can be placed in bars: each onset is quantised to the chosen feel, chords
 * are merged, the line is made single-voice, and every bar is filled with
 * notes and rests split into values a reader expects (tied across beats
 * for syncopations and across bar lines).
 *
 * Swing is written the way jazz charts write it: performed long-short
 * eighths become plain eighths. The performed swing ratio is measured and
 * reported.
 */

import { spellIn, xmlTranspose } from "./keys";
import { parseRoot } from "./harmony";
import type { TimedNote } from "./engine";
import { beatsBetween, segmentIndexAt, type Grid } from "./grid";

/**
 * How offbeat 8ths are read: swung (long-short, written as plain 8ths) or
 * straight. 16ths and triplets are found from the notes, beat by beat.
 */
export type Feel = "swing8" | "straight8";

export const FEELS: { id: Feel; label: string }[] = [
  { id: "swing8", label: "Swing" },
  { id: "straight8", label: "Straight" },
];

/**
 * The finest rhythm to write, like a score quantize in a DAW. "auto" picks
 * 8ths, triplets or 16ths beat by beat; the rest fix the grid.
 */
export type Resolution = "auto" | "4" | "8" | "8t" | "16";

export const RESOLUTIONS: { id: Resolution; label: string; title: string }[] = [
  { id: "auto", label: "Auto", title: "8ths, triplets or 16ths, whichever fits each beat" },
  { id: "4", label: "1/4", title: "Quarter notes" },
  { id: "8", label: "1/8", title: "Eighth notes (swung or straight)" },
  { id: "8t", label: "1/8T", title: "Eighth-note triplets" },
  { id: "16", label: "1/16", title: "Eighths and sixteenths, no triplets" },
];

/** Steps per beat: 8ths (6), triplets (4) and 16ths (3) all land on it. */
const S = 12;

/** A way to divide one beat: where its notes are written, and where they're heard. */
interface Division {
  steps: number[];
  fracs: number[];
  /** Simpler readings win unless the notes clearly need this one. */
  cost: number;
}

function divisions(feel: Feel, swing: number, res: Resolution = "auto"): Division[] {
  const and = feel === "swing8" ? swing : 0.5;
  const eighths = { steps: [0, 6], fracs: [0, and], cost: 0 };
  const triplets = { steps: [0, 4, 8], fracs: [0, 1 / 3, 2 / 3], cost: 0.012 };
  const sixteenths = { steps: [0, 3, 6, 9], fracs: [0, 0.25, 0.5, 0.75], cost: 0.01 };
  switch (res) {
    case "4":
      return [{ steps: [0], fracs: [0], cost: 0 }];
    case "8":
      return [eighths];
    case "8t":
      return [{ ...triplets, cost: 0 }];
    case "16":
      return [eighths, sixteenths];
    default:
      return [eighths, triplets, sixteenths];
  }
}

const nearest = (fracs: number[], f: number) => fracs.reduce((best, x, k) => (Math.abs(x - f) < Math.abs(fracs[best] - f) ? k : best), 0);

export interface Bar {
  bar: number;
  start: number;
  end: number;
  beats: number;
  unit: number;
  /** Seconds per beat. */
  period: number;
}

/** One engraved note, chord or rest. */
export interface NoteValue {
  /** MIDI pitches, or null for a rest. */
  pitches: number[] | null;
  /** VexFlow base duration: "w", "h", "q", "8", "16", "32". */
  duration: string;
  dots: number;
  /** Part of a triplet group (3 in the time of 2). */
  triplet: boolean;
  /** Tied to the next value (same pitches). */
  tieNext: boolean;
  /** Beat of the bar this value starts in (0-based), for grouping. */
  beat: number;
  /** Where it sits on the recording, from the grid. */
  time: number;
  end: number;
  /** Length in quarter notes (for MusicXML). */
  quarters: number;
  /** The played notes this value starts (its first piece only), for editing. */
  src?: TimedNote[];
  /** Sharp or flat spelling asked for, by pitch (notes outside the key). */
  prefer?: Record<number, 1 | -1>;
}

export interface Measure {
  bar: number;
  beats: number;
  unit: number;
  values: NoteValue[];
}

export interface Sheet {
  measures: Measure[];
  /** Measured swing ratio (0.5 = straight, 0.67 = triplet swing), if enough offbeats. */
  swing: number | null;
}

/** Bars of the grid overlapping `[from, to)`. */
export function barsBetween(g: Grid, from: number, to: number, duration: number): Bar[] {
  // Run to the end of the bar containing `to`, so the last bar is whole.
  const longestBar = Math.max(...g.map((x) => (60 / x.bpm) * x.beats));
  const beats = beatsBetween(g, 0, Math.min(duration, to + longestBar), duration);
  const bars: Bar[] = [];
  for (const b of beats) {
    const last = bars[bars.length - 1];
    if (!last || last.bar !== b.bar) {
      const seg = g[segmentIndexAt(g, b.time)];
      bars.push({ bar: b.bar, start: b.time, end: b.time, beats: 0, unit: seg.unit, period: 60 / seg.bpm });
    }
    const cur = bars[bars.length - 1];
    cur.beats++;
    cur.end = b.time + cur.period;
  }
  return bars.filter((b) => b.end > from && b.start < to);
}

/**
 * The swing ratio: the median offbeat position, from beats played as an
 * eighth pair (one note after the beat). Beats with more notes inside are
 * 16ths or triplets, and their offbeats would drag the ratio towards 50%.
 */
export function measureSwing(onsetBeats: number[]): number | null {
  const inner = new Map<number, number[]>();
  for (const b of onsetBeats) {
    const beat = Math.floor(b);
    const f = b - beat;
    // A note just before a beat is that beat's downbeat, played early.
    if (f <= 0.12 || f >= 0.88) continue;
    inner.set(beat, [...(inner.get(beat) ?? []), f]);
  }
  const offs = [...inner.values()].filter((fs) => fs.length === 1 && fs[0] > 0.38).map((fs) => fs[0]);
  if (offs.length < 3) return null;
  offs.sort((a, b) => a - b);
  return Math.min(0.8, Math.max(0.5, offs[Math.floor(offs.length / 2)]));
}

/** Sixteenths → [duration, dots], longest first. `0.5` is a 32nd. */
const VALUES: [number, string, number][] = [
  [16, "w", 0],
  [12, "h", 1],
  [8, "h", 0],
  [6, "q", 1],
  [4, "q", 0],
  [3, "8", 1],
  [2, "8", 0],
  [1.5, "16", 1],
  [1, "16", 0],
  [0.5, "32", 0],
];

function decompose(sixteenths: number): [string, number, number][] {
  const out: [string, number, number][] = [];
  let left = sixteenths;
  while (left > 0.24) {
    const v = VALUES.find(([n]) => n <= left + 1e-9) ?? VALUES[VALUES.length - 1];
    out.push([v[1], v[2], v[0]]);
    left -= v[0];
  }
  return out;
}

interface Event {
  s: number;
  e: number;
  pitches: number[];
  src: TimedNote[];
  prefer?: Record<number, 1 | -1>;
}

/**
 * Build notation for `notes` against the grid. Each beat is read as 8ths,
 * triplets or 16ths, whichever is simplest that fits where its notes fall.
 * `span` fixes the bars to cover (for the second staff of a piano score,
 * which must line up with the first even where it rests).
 */
export function buildSheet(notes: TimedNote[], g: Grid, duration: number, feel: Feel, span?: { from: number; to: number }, res: Resolution = "auto"): Sheet {
  if (g.length === 0 || (notes.length === 0 && !span)) return { measures: [], swing: null };
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const from = span?.from ?? sorted[0].start;
  const to = span?.to ?? Math.max(...sorted.map((n) => n.end));
  const bars = barsBetween(g, from - 1e-3, to + 1e-3, duration);
  if (bars.length === 0) return { measures: [], swing: null };

  // Absolute step at the start of each bar.
  const barStep: number[] = [];
  bars.reduce((acc, b, i) => ((barStep[i] = acc), acc + b.beats * S), 0);
  const barOf = (t: number) => {
    let i = 0;
    while (i + 1 < bars.length && bars[i + 1].start <= t + 1e-6) i++;
    return i;
  };
  const beatPos = (t: number) => {
    const i = barOf(t);
    return { i, f: Math.max(0, (t - bars[i].start) / bars[i].period) };
  };
  /** Beat number from the first bar, and how far into it (a note just before a beat belongs to it). */
  const where = (t: number) => {
    const { i, f } = beatPos(t);
    const beat = Math.floor(f);
    const frac = f - beat;
    return frac >= 0.875 ? { beat: barStep[i] / S + beat + 1, frac: frac - 1 } : { beat: barStep[i] / S + beat, frac };
  };

  const absBeat = (t: number) => {
    const { i, f } = beatPos(t);
    return barStep[i] / S + f;
  };
  const swing = measureSwing(
    sorted.map((n) => {
      const { i, f } = beatPos(n.start);
      return barStep[i] / S + f;
    }),
  );
  const divs = divisions(feel, feel === "swing8" ? (swing ?? 2 / 3) : 0.5, res);

  // Choose each beat's division from the onsets in it.
  const fracsByBeat = new Map<number, number[]>();
  for (const n of sorted) {
    const w = where(n.start);
    const list = fracsByBeat.get(w.beat) ?? [];
    list.push(w.frac);
    fracsByBeat.set(w.beat, list);
  }
  const division = new Map<number, Division>();
  for (const [beat, fracs] of fracsByBeat) {
    let best = divs[0];
    let bestCost = Infinity;
    for (const d of divs) {
      const err = fracs.reduce((sum, f) => sum + (f - d.fracs[nearest(d.fracs, f)]) ** 2, 0);
      const cost = err + (fracs.some((f) => Math.abs(f) > 0.06) ? d.cost : 0);
      if (cost < bestCost - 1e-9) {
        best = d;
        bestCost = cost;
      }
    }
    division.set(beat, best);
  }
  // A note written as a triplet eighth puts its beat in triplets, even alone.
  const tripletDiv = divs.find((d) => d.steps.length === 3);
  const beatsOf = (n: TimedNote) => absBeat(n.end) - absBeat(n.start);
  if (tripletDiv) for (const n of sorted) if (n.triplet && beatsOf(n) < 0.55) division.set(where(n.start).beat, tripletDiv);
  // Quarter-note triplets: three in the time of two beats (from beat 1 or 3).
  // Every onset in the two beats sits on the ⅔-beat grid, one of them on its
  // third slot (a swung "and" held over the beat is not one).
  const q3 = new Set<number>();
  const overlaps = (wb: number) => [...q3].some((w) => Math.abs(w - wb) < 2 - 1e-6);
  /** Every onset within two beats from `wb` sits on the ⅔-beat grid. */
  const fitsQ3 = (wb: number) => sorted.map((m) => (absBeat(m.start) - wb) * 1.5).filter((k) => k >= -0.15 && k < 2.85);
  const onGrid = (ks: number[]) => ks.every((k) => Math.abs(k - Math.round(k)) < 0.15);
  if (res === "auto" || res === "8t") {
    // Notes written as quarter (or half) triplets: their group starts on the beat, ⅔ or ⅓ before.
    for (const n of sorted) {
      if (!n.triplet || beatsOf(n) < 0.55) continue;
      const { i, f } = beatPos(n.start);
      const frac = f - Math.floor(f + 0.1);
      const idx = Math.floor(f + 0.1) - (Math.abs(frac - 1 / 3) < 0.1 ? 1 : 0);
      const wb = barStep[i] / S + idx;
      if (idx >= 0 && idx + 1 < bars[i].beats && !overlaps(wb) && onGrid(fitsQ3(wb))) q3.add(wb);
    }
    // Two beats from the beat a note starts in (any beat, within the bar), not overlapping.
    for (const n of sorted) {
      const { i, f } = beatPos(n.start);
      const idx = Math.floor(f + 0.1);
      const wb = barStep[i] / S + idx;
      if (overlaps(wb) || idx + 1 >= bars[i].beats) continue;
      const ks = fitsQ3(wb);
      if (onGrid(ks) && ks.some((k) => Math.round(k) === 2)) q3.add(wb);
    }
  }
  const q3At = (abs: number) => {
    for (const wb of q3) if (abs >= wb - 0.1 && abs < wb + 2 - 0.1) return wb;
    return null;
  };

  const quantise = (t: number, isEnd = false) => {
    const abs = absBeat(t);
    const wb = q3At(abs);
    if (wb !== null) return Math.round(wb * S) + 8 * Math.max(0, Math.min(3, Math.round((abs - wb) * 1.5)));
    const w = where(t);
    const d = division.get(w.beat) ?? divs[0];
    // Onsets and ends may land on the next beat (on a coarse grid, a late note does).
    const k = nearest([...d.fracs, 1], w.frac);
    if (!isEnd && k < d.steps.length) return w.beat * S + d.steps[k];
    return w.beat * S + (k === d.steps.length ? S : d.steps[k]);
  };
  /** The shortest value in the division of the beat a step falls in. */
  const minLen = (step: number) => {
    if (q3At(step / S) !== null) return 8;
    const d = division.get(Math.floor(step / S)) ?? divs[0];
    return d.steps.length > 1 ? d.steps[1] - d.steps[0] : S;
  };

  // Onsets → events; same-step onsets become chords; one voice.
  const events: Event[] = [];
  for (const n of sorted) {
    const s = quantise(n.start);
    const e = Math.max(s + minLen(s), quantise(n.end, true));
    const last = events[events.length - 1];
    if (last && last.s === s) {
      if (!last.pitches.includes(n.pitch)) last.pitches.push(n.pitch);
      last.e = Math.max(last.e, e);
      last.src.push(n);
      if (n.spell) last.prefer = { ...last.prefer, [n.pitch]: n.spell };
    } else events.push({ s, e, pitches: [n.pitch], src: [n], ...(n.spell && { prefer: { [n.pitch]: n.spell } }) });
  }
  events.forEach((ev, k) => {
    const next = events[k + 1];
    if (next && ev.e > next.s) ev.e = next.s;
    ev.pitches.sort((a, b) => a - b);
  });

  const firstBar = barOf(from);
  const lastStep = Math.max(events.length ? events[events.length - 1].e - 1 : 0, span ? quantise(span.to) - 1 : 0);
  let lastBar = firstBar;
  while (lastBar + 1 < bars.length && barStep[lastBar + 1] <= lastStep) lastBar++;

  const measures: Measure[] = [];
  for (let i = firstBar; i <= lastBar; i++) {
    const bar = bars[i];
    const b0 = barStep[i];
    const b1 = b0 + bar.beats * S;
    const stepSecs = bar.period / S;
    const sixPerStep = 16 / bar.unit / S;
    const values: NoteValue[] = [];

    // Pieces of notes and rests within the bar, in steps relative to b0.
    const pieces: { p0: number; p1: number; pitches: number[] | null; tieOut: boolean; src?: TimedNote[]; prefer?: Record<number, 1 | -1> }[] = [];
    let cursor = 0;
    for (const ev of events) {
      if (ev.e <= b0 || ev.s >= b1) continue;
      const p0 = Math.max(ev.s, b0) - b0;
      const p1 = Math.min(ev.e, b1) - b0;
      if (p0 > cursor) pieces.push({ p0: cursor, p1: p0, pitches: null, tieOut: false });
      pieces.push({ p0, p1, pitches: ev.pitches, tieOut: ev.e > b1, src: ev.s >= b0 ? ev.src : undefined, prefer: ev.prefer });
      cursor = p1;
    }
    if (cursor < b1 - b0) pieces.push({ p0: cursor, p1: b1 - b0, pitches: null, tieOut: false });

    // Quarter-triplet windows in this bar (steps from its start).
    const wins = [...q3].map((wb) => Math.round(wb * S) - b0).filter((w) => w >= 0 && w < b1 - b0);
    for (const pc of pieces) {
      const cuts = wins.flatMap((w) => [w, w + 2 * S]).filter((c) => c > pc.p0 && c < pc.p1);
      const pts = [pc.p0, ...cuts.sort((a, b) => a - b), pc.p1];
      const subs: { q0: number; q1: number; win: number | null }[] = [];
      for (let k = 0; k + 1 < pts.length; k++) {
        const [a, b] = [pts[k], pts[k + 1]];
        const win = wins.find((w) => a >= w && b <= w + 2 * S && (a - w) % 8 === 0 && (b - w) % 8 === 0) ?? null;
        if (win !== null) subs.push({ q0: a, q1: b, win });
        else for (const [q0, q1] of splitPiece(a, b, S, bar.beats)) subs.push({ q0, q1, win: null });
      }
      subs.forEach(({ q0, q1, win }, k) => {
        const lastPart = k === subs.length - 1;
        const tieAfter = pc.pitches !== null && (!lastPart || pc.tieOut);
        const len = q1 - q0;
        const pushValue = (dur: string, dots: number, quarters: number, t0: number, t1: number, tie: boolean, triplet: boolean) =>
          values.push({
            pitches: pc.pitches,
            duration: dur,
            dots,
            triplet,
            tieNext: tie,
            // The beat this value starts in (a tied note's later pieces are in later beats).
            // A quarter triplet groups by its window's first beat.
            beat: Math.floor((win ?? t0) / S),
            time: bar.start + t0 * stepSecs,
            end: bar.start + t1 * stepSecs,
            quarters,
            ...(pc.src && q0 === pc.p0 && { src: pc.src }),
            ...(pc.prefer && { prefer: pc.prefer }),
          });
        const beatQuarters = 4 / bar.unit;
        if (win !== null && len < 2 * S) {
          // A triplet quarter (one slot of three) or half (two).
          pushValue(len === 8 ? "q" : "h", 0, (len / S) * beatQuarters, q0, q1, tieAfter, true);
          return;
        }
        // Off the 16th grid: a triplet value (pieces are kept within a beat).
        if (q0 % 3 !== 0 || q1 % 3 !== 0) {
          // One or two triplet slots: a triplet eighth or quarter.
          pushValue(len <= 6 ? "8" : "q", 0, (len / S) * beatQuarters, q0, q1, tieAfter, true);
          return;
        }
        let at = q0;
        const chunks = decompose(len * sixPerStep);
        chunks.forEach(([dur, dots, six], j) => {
          const steps = six / sixPerStep;
          pushValue(dur, dots, six / 4, at, at + steps, tieAfter || (pc.pitches !== null && j < chunks.length - 1), false);
          at += steps;
        });
      });
    }
    measures.push({ bar: bar.bar, beats: bar.beats, unit: bar.unit, values });
  }
  return { measures, swing };
}

/**
 * Split `[p0, p1)` (steps within a bar) where a reader expects a tie: an
 * offbeat note crossing the next beat, a note ending on a triplet inside a
 * later beat (so triplets stay within their beat), and a note crossing the
 * middle of a 4/4 bar from beat 2 or 4.
 */
function splitPiece(p0: number, p1: number, S: number, beats: number): [number, number][] {
  const cuts = new Set<number>();
  if (p0 % S !== 0) {
    const next = (Math.floor(p0 / S) + 1) * S;
    if (next < p1) cuts.add(next);
  }
  if (p1 % 3 !== 0) {
    const last = Math.floor(p1 / S) * S;
    if (last > p0) cuts.add(last);
  }
  if (beats === 4) {
    const mid = 2 * S;
    const startsOnBeat1or3 = p0 % (2 * S) === 0;
    if (p0 < mid && p1 > mid && !startsOnBeat1or3) cuts.add(mid);
  }
  const pts = [p0, ...[...cuts].sort((a, b) => a - b), p1];
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < pts.length; k++) out.push([pts[k], pts[k + 1]]);
  return out;
}

// ---------- Pitch spelling ----------

/**
 * Spell a pitch in a key (default C, where chromatic notes take flats, as
 * jazz charts usually do). `prefer` asks for a sharp (1) or flat (−1) on a
 * black-key pitch, as chosen while editing.
 */
export function spell(pitch: number, fifths = 0, minor = false, prefer?: 1 | -1): { step: string; alter: number; octave: number } {
  const pc = ((pitch % 12) + 12) % 12;
  const WHITE = [0, 2, 4, 5, 7, 9, 11];
  if (prefer && !WHITE.includes(pc)) {
    const letterPc = (pc - prefer + 12) % 12;
    const step = "cdefgab"[WHITE.indexOf(letterPc)];
    return { step, alter: prefer, octave: Math.floor((pitch - prefer) / 12) - 1 };
  }
  return spellIn(pitch, fifths, minor);
}

/** VexFlow key, e.g. "bb/4" or "f#/5". */
export const vexKey = (pitch: number, fifths = 0, minor = false, prefer?: 1 | -1) => {
  const s = spell(pitch, fifths, minor, prefer);
  return `${s.step}${s.alter > 0 ? "#".repeat(s.alter) : "b".repeat(-s.alter)}/${s.octave}`;
};

// ---------- Piano scores ----------

export interface Staff {
  clef: "treble" | "bass";
  /** The upper voice (the melody, on a piano's right hand). */
  sheet: Sheet;
  /** Notes held under the melody, written as a second voice with stems down. */
  inner?: Sheet;
}

/** One staff, or two for a piano part: the bars line up across staves. */
export interface Score {
  staves: Staff[];
  swing: number | null;
}

/** Below this, a note goes to the left hand. */
const SPLIT = 60;

/** A hand reaches about a tenth. */
const HAND_SPAN = 15;

/**
 * Assign notes to hands the way a pianist would play them: notes struck
 * together are one grip, the left hand takes the bottom of it (as far as
 * a hand reaches, below the G above middle C), the right hand the rest. A
 * lone note goes by which side of middle C it's on.
 */
function assignHands(notes: TimedNote[]): { right: TimedNote[]; left: TimedNote[] } {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const right: TimedNote[] = [];
  const left: TimedNote[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && sorted[j].start - sorted[i].start < 0.05) j++;
    const grip = sorted.slice(i, j).sort((a, b) => a.pitch - b.pitch);
    const low = grip[0].pitch;
    for (const n of grip) {
      const inLeft = grip.length === 1 ? n.pitch < SPLIT : low < SPLIT && n.pitch - low <= HAND_SPAN && n.pitch < 67;
      (inLeft ? left : right).push(n);
    }
    i = j;
  }
  return { right, left };
}

/**
 * Split a take into right and left hand when it needs two staves: when it
 * spreads over both clefs (voicings under a melody, a bass line under
 * chords). A line that mostly stays on one side keeps one staff.
 */
export function splitHands(notes: TimedNote[]): { right: TimedNote[]; left: TimedNote[] } | null {
  if (notes.length < 2) return null;
  const lo = Math.min(...notes.map((n) => n.pitch));
  const hi = Math.max(...notes.map((n) => n.pitch));
  const hands = assignHands(notes);
  // Each hand needs a real share of the notes, and the spread must be wide.
  const share = Math.min(hands.left.length, hands.right.length) / notes.length;
  if (share < 0.15 || hi - lo < 19) return null;
  return hands;
}

/**
 * The right hand's melody (the top of each grip) and what it holds under
 * it. Only worth a second voice when the held notes outlast the melody's
 * next note; otherwise they stay as plain chords.
 */
export function splitMelody(notes: TimedNote[]): { melody: TimedNote[]; inner: TimedNote[] } {
  const sorted = [...notes].sort((a, b) => a.start - b.start || b.pitch - a.pitch);
  const grips: TimedNote[][] = [];
  for (const n of sorted) {
    const g = grips[grips.length - 1];
    if (g && n.start - g[0].start < 0.05) g.push(n);
    else grips.push([n]);
  }
  const melody: TimedNote[] = [];
  const inner: TimedNote[] = [];
  grips.forEach((g, i) => {
    const [topNote, ...rest] = g.sort((a, b) => b.pitch - a.pitch);
    melody.push(topNote);
    const next = grips[i + 1]?.[0].start ?? Infinity;
    for (const n of rest) (n.end > next + 0.05 ? inner : melody).push(n);
  });
  return { melody, inner };
}

/** Notation for a take: one staff, or a grand staff for two hands. */
export function buildScore(
  notes: TimedNote[],
  g: Grid,
  duration: number,
  feel: Feel,
  layout: "auto" | "single" | "piano" = "auto",
  res: Resolution = "auto",
  /** Bars to cover besides the notes' own (a blank sheet being written). */
  extra?: { from: number; to: number },
): Score {
  const hands = layout === "single" ? null : (splitHands(notes) ?? (layout === "piano" && notes.length ? assignHands(notes) : null));
  if (notes.length === 0) return { staves: [{ clef: "treble", sheet: buildSheet(notes, g, duration, feel, extra, res) }], swing: null };
  const span = {
    from: Math.min(...notes.map((n) => n.start), extra?.from ?? Infinity),
    to: Math.max(...notes.map((n) => n.end), extra?.to ?? -Infinity),
  };
  if (!hands) {
    const { melody, inner } = splitMelody(notes);
    const sheet = buildSheet(melody, g, duration, feel, span, res);
    const held = inner.length ? buildSheet(inner, g, duration, feel, span, res) : undefined;
    return { staves: [{ clef: chooseClef(notes), sheet, inner: held }], swing: sheet.swing };
  }
  const { melody, inner } = splitMelody(hands.right);
  const right = buildSheet(melody, g, duration, feel, span, res);
  const held = inner.length ? buildSheet(inner, g, duration, feel, span, res) : undefined;
  const left = buildSheet(hands.left, g, duration, feel, span, res);
  return {
    staves: [
      { clef: "treble", sheet: right, inner: held },
      { clef: "bass", sheet: left },
    ],
    swing: right.swing ?? left.swing,
  };
}

/** Treble unless the line sits low. */
export function chooseClef(notes: TimedNote[]): "treble" | "bass" {
  if (notes.length === 0) return "treble";
  const p = notes.map((n) => n.pitch).sort((a, b) => a - b);
  return p[Math.floor(p.length / 2)] < 57 ? "bass" : "treble";
}

// ---------- MusicXML ----------

const XML_TYPES: Record<string, string> = { w: "whole", h: "half", q: "quarter", "8": "eighth", "16": "16th", "32": "32nd" };
const DIVISIONS = 12; // per quarter: fits 16ths, 32nds (6 = 8th...) and triplets

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A MusicXML 4.0 score (one part, one or two staves). */
export function toMusicXml(
  score: Score | Sheet,
  title: string,
  clef: "treble" | "bass",
  opts: { fifths?: number; minor?: boolean; semitones?: number; partName?: string; chords?: { time: number; name: string }[] } = {},
): string {
  const staves: Staff[] = "staves" in score ? score.staves : [{ clef, sheet: score }];
  const two = staves.length > 1;
  const fifths = opts.fifths ?? 0;
  const transpose = xmlTranspose(opts.semitones ?? 0);
  const lines: string[] = [];
  const out = (s: string) => lines.push(s);
  out('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  out('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  out('<score-partwise version="4.0">');
  out(`  <work><work-title>${esc(title)}</work-title></work>`);
  out('  <identification><encoding><software>Shed</software></encoding></identification>');
  out(`  <part-list><score-part id="P1"><part-name>${esc(opts.partName ?? (two ? "Piano" : "Transcription"))}</part-name></score-part></part-list>`);
  out('  <part id="P1">');
  const clefXml = (c: "treble" | "bass", n: number) =>
    `<clef${two ? ` number="${n}"` : ""}>${c === "bass" ? "<sign>F</sign><line>4</line>" : "<sign>G</sign><line>2</line>"}</clef>`;
  let prevSig = "";
  // Every voice in order: staff 1's melody (voice 1) and held notes (2), staff 2 (voice 5, as notation apps number it).
  const voices = staves.flatMap((st, k) => [
    { staff: k + 1, voice: k * 4 + 1, sheet: st.sheet, hidden: false },
    ...(st.inner ? [{ staff: k + 1, voice: k * 4 + 2, sheet: st.inner, hidden: true }] : []),
  ]);
  const multiVoice = voices.length > staves.length;
  const tiedIn = voices.map(() => false);
  staves[0].sheet.measures.forEach((m, idx) => {
    out(`    <measure number="${idx + 1}">`);
    const sig = `${m.beats}/${m.unit}`;
    if (idx === 0 || sig !== prevSig) {
      out("      <attributes>");
      if (idx === 0) out(`        <divisions>${DIVISIONS}</divisions><key><fifths>${fifths}</fifths>${opts.minor ? "<mode>minor</mode>" : ""}</key>`);
      out(`        <time><beats>${m.beats}</beats><beat-type>${m.unit}</beat-type></time>`);
      if (idx === 0 && two) out("        <staves>2</staves>");
      if (idx === 0) staves.forEach((st, k) => out(`        ${clefXml(st.clef, k + 1)}`));
      if (idx === 0 && transpose) out(`        ${transpose}`);
      out("      </attributes>");
      prevSig = sig;
    }
    voices.forEach((vc, k) => {
      const bar = vc.sheet.measures[idx];
      if (!bar) return;
      if (k > 0) {
        // Back to the start of the bar for the next voice.
        const total = Math.round(bar.values.reduce((t, v) => t + v.quarters, 0) * DIVISIONS);
        out(`      <backup><duration>${total}</duration></backup>`);
      }
      const start = bar.values[0]?.time ?? 0;
      const end = bar.values[bar.values.length - 1]?.end ?? start;
      const inBar = k === 0 ? (opts.chords ?? []).filter((c) => c.time >= start - 1e-3 && c.time < end - 1e-3) : [];
      const beams = beamsOf(bar.values, m.unit, m.beats);
      for (const [vi, v] of bar.values.entries()) {
        // Chord symbols that start during this note go before it, offset into it.
        for (const c of inBar.filter((c) => c.time >= v.time - 1e-3 && c.time < v.end - 1e-3)) {
          const h = harmonyXml(c.name, v.end > v.time ? ((c.time - v.time) / (v.end - v.time)) * v.quarters * DIVISIONS : 0);
          if (h) out(`      ${h}`);
        }
        const dur = Math.round(v.quarters * DIVISIONS);
        const pitches = v.pitches ?? [null];
        pitches.forEach((p, j) => {
          out(p === null && vc.hidden ? '      <note print-object="no">' : "      <note>");
          if (j > 0) out("        <chord/>");
          if (p === null) out("        <rest/>");
          else {
            const s = spell(p, fifths, opts.minor, v.prefer?.[p]);
            out(`        <pitch><step>${s.step.toUpperCase()}</step>${s.alter ? `<alter>${s.alter}</alter>` : ""}<octave>${s.octave}</octave></pitch>`);
          }
          out(`        <duration>${dur}</duration>`);
          if (p !== null && tiedIn[k]) out('        <tie type="stop"/>');
          if (p !== null && v.tieNext) out('        <tie type="start"/>');
          if (multiVoice) out(`        <voice>${vc.voice}</voice>`);
          out(`        <type>${XML_TYPES[v.duration]}</type>`);
          for (let d = 0; d < v.dots; d++) out("        <dot/>");
          if (v.triplet) out("        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>");
          if (staves[vc.staff - 1].inner && p !== null) out(`        <stem>${vc.hidden ? "down" : "up"}</stem>`);
          if (two) out(`        <staff>${vc.staff}</staff>`);
          if (j === 0) beams[vi].forEach((b, level) => out(`        <beam number="${level + 1}">${b}</beam>`));
          const ties = [tiedIn[k] && p !== null ? '<tied type="stop"/>' : "", v.tieNext && p !== null ? '<tied type="start"/>' : ""].join("");
          if (ties) out(`        <notations>${ties}</notations>`);
          out("      </note>");
        });
        tiedIn[k] = v.pitches !== null && v.tieNext;
      }
    });
    out("    </measure>");
  });
  out("  </part>");
  out("</score-partwise>");
  return lines.join("\n") + "\n";
}

const FLAGS: Record<string, number> = { "8": 1, "16": 2, "32": 3 };

/**
 * Which beam group each of a bar's values belongs to. Eighths and shorter
 * beam within a beat (three eighths in compound time). In 2/4 and 4/4 a half
 * bar of four plain eighths is one group of four, the way charts write it,
 * but never across the middle of the bar; 16ths, triplets and rests keep
 * their beats apart.
 */
export function beamGroups(values: NoteValue[], beats: number, unit: number): number[] {
  if (unit === 8) return values.map((v) => Math.floor(v.beat / 3));
  const out = values.map((v) => v.beat);
  if (unit !== 4 || (beats !== 2 && beats !== 4)) return out;
  for (let half = 0; half < beats; half += 2) {
    const inHalf = values.filter((v) => v.beat === half || v.beat === half + 1);
    const fourEighths = inHalf.length === 4 && inHalf.every((v) => v.pitches && v.duration === "8" && !v.dots && !v.triplet);
    if (fourEighths) values.forEach((v, k) => v.beat === half + 1 && (out[k] = half));
  }
  return out;
}

/**
 * MusicXML beams for a bar's values, one list (by beam level) per value,
 * in the groups of `beamGroups`: rests break them, and a lone 16th next to
 * an eighth gets a hook.
 */
export function beamsOf(values: NoteValue[], unit: number, beats = 4): string[][] {
  const out: string[][] = values.map(() => []);
  const groups = beamGroups(values, beats, unit);
  const group = (v: NoteValue) => groups[values.indexOf(v)];
  let i = 0;
  while (i < values.length) {
    const flags = (v: NoteValue) => (v.pitches ? (FLAGS[v.duration] ?? 0) : 0);
    if (!flags(values[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < values.length && flags(values[j + 1]) && group(values[j + 1]) === group(values[i])) j++;
    if (j > i) {
      const run = values.slice(i, j + 1);
      const depth = Math.max(...run.map(flags));
      for (let level = 1; level <= depth; level++) {
        run.forEach((v, r) => {
          if (flags(v) < level) return;
          const prev = r > 0 && flags(run[r - 1]) >= level;
          const next = r < run.length - 1 && flags(run[r + 1]) >= level;
          const kind = level === 1 ? (r === 0 ? "begin" : r === run.length - 1 ? "end" : "continue") : prev && next ? "continue" : next ? "begin" : prev ? "end" : r === 0 ? "forward hook" : "backward hook";
          out[i + r][level - 1] = kind;
        });
      }
    }
    i = j + 1;
  }
  return out;
}

const KINDS: Record<string, string> = {
  "": "major",
  m: "minor",
  "7": "dominant",
  maj7: "major-seventh",
  m7: "minor-seventh",
  "m7♭5": "half-diminished",
  "°7": "diminished-seventh",
  "°": "diminished",
  "6": "major-sixth",
  m6: "minor-sixth",
  "7sus4": "suspended-fourth",
  "+": "augmented",
};

const stepAlter = (s: string) => {
  const r = parseRoot(s);
  if (!r) return null;
  const acc = s[1] === "♭" || s[1] === "b" ? -1 : s[1] === "♯" || s[1] === "#" ? 1 : 0;
  return { step: s[0], alter: acc, rest: s.slice(r[1]) };
};

/** A MusicXML <harmony> for a chord name like "B♭m7/F". */
export function harmonyXml(name: string, offsetDivs = 0): string | null {
  const slash = name.lastIndexOf("/");
  const main = slash > 0 ? name.slice(0, slash) : name;
  const r = stepAlter(main);
  if (!r) return null;
  const kind = KINDS[r.rest];
  const kindXml = kind ? `<kind text="${esc(r.rest)}">${kind}</kind>` : `<kind text="${esc(r.rest)}">other</kind>`;
  const b = slash > 0 ? stepAlter(name.slice(slash + 1)) : null;
  const bass = b ? `<bass><bass-step>${b.step}</bass-step>${b.alter ? `<bass-alter>${b.alter}</bass-alter>` : ""}</bass>` : "";
  const off = Math.round(offsetDivs) > 0 ? `<offset>${Math.round(offsetDivs)}</offset>` : "";
  return `<harmony><root><root-step>${r.step}</root-step>${r.alter ? `<root-alter>${r.alter}</root-alter>` : ""}</root>${kindXml}${bass}${off}</harmony>`;
}
