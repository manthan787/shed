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

export type Feel = "swing8" | "straight8" | "sixteenth" | "triplet";

export const FEELS: { id: Feel; label: string }[] = [
  { id: "swing8", label: "Swing 8ths" },
  { id: "straight8", label: "Straight 8ths" },
  { id: "sixteenth", label: "16ths" },
  { id: "triplet", label: "Triplets" },
];

/** Quantisation steps per beat. */
const STEPS: Record<Feel, number> = { swing8: 2, straight8: 2, sixteenth: 4, triplet: 3 };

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

/** Median of the offbeat positions within the beat: the swing ratio. */
export function measureSwing(onsetBeats: number[]): number | null {
  const offs = onsetBeats.map((f) => f - Math.floor(f)).filter((f) => f > 0.38 && f < 0.88);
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
}

/** Build notation for `notes` against the grid. */
export function buildSheet(notes: TimedNote[], g: Grid, duration: number, feel: Feel): Sheet {
  if (g.length === 0 || notes.length === 0) return { measures: [], swing: null };
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const from = sorted[0].start;
  const to = Math.max(...sorted.map((n) => n.end));
  const bars = barsBetween(g, from - 1e-3, to + 1e-3, duration);
  if (bars.length === 0) return { measures: [], swing: null };
  const S = STEPS[feel];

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

  const swing = measureSwing(sorted.map((n) => beatPos(n.start).f));
  const r = feel === "swing8" ? swing ?? 2 / 3 : 0.5;
  const quantise = (t: number) => {
    const { i, f } = beatPos(t);
    const beat = Math.floor(f);
    const frac = f - beat;
    let sub: number;
    if (feel === "swing8") sub = frac < r / 2 ? 0 : frac < (r + 1) / 2 ? 1 : 2;
    else sub = Math.round(frac * S);
    return barStep[i] + beat * S + sub;
  };

  // Onsets → events; same-step onsets become chords; one voice.
  const events: Event[] = [];
  for (const n of sorted) {
    const s = quantise(n.start);
    const e = Math.max(s + 1, quantise(n.end));
    const last = events[events.length - 1];
    if (last && last.s === s) {
      if (!last.pitches.includes(n.pitch)) last.pitches.push(n.pitch);
      last.e = Math.max(last.e, e);
    } else events.push({ s, e, pitches: [n.pitch] });
  }
  events.forEach((ev, k) => {
    const next = events[k + 1];
    if (next && ev.e > next.s) ev.e = next.s;
    ev.pitches.sort((a, b) => a - b);
  });

  const firstBar = barOf(from);
  const lastStep = events[events.length - 1].e - 1;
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
    const pieces: { p0: number; p1: number; pitches: number[] | null; tieOut: boolean }[] = [];
    let cursor = 0;
    for (const ev of events) {
      if (ev.e <= b0 || ev.s >= b1) continue;
      const p0 = Math.max(ev.s, b0) - b0;
      const p1 = Math.min(ev.e, b1) - b0;
      if (p0 > cursor) pieces.push({ p0: cursor, p1: p0, pitches: null, tieOut: false });
      pieces.push({ p0, p1, pitches: ev.pitches, tieOut: ev.e > b1 });
      cursor = p1;
    }
    if (cursor < b1 - b0) pieces.push({ p0: cursor, p1: b1 - b0, pitches: null, tieOut: false });

    for (const pc of pieces) {
      const parts = splitPiece(pc.p0, pc.p1, S, bar.beats, feel === "triplet");
      parts.forEach(([q0, q1], k) => {
        const lastPart = k === parts.length - 1;
        const tieAfter = pc.pitches !== null && (!lastPart || pc.tieOut);
        const len = q1 - q0;
        const tripletPart = feel === "triplet" && (q0 % S !== 0 || len % S !== 0);
        const pushValue = (dur: string, dots: number, quarters: number, t0: number, t1: number, tie: boolean, triplet: boolean) =>
          values.push({
            pitches: pc.pitches,
            duration: dur,
            dots,
            triplet,
            tieNext: tie,
            beat: Math.floor(q0 / S),
            time: bar.start + t0 * stepSecs,
            end: bar.start + t1 * stepSecs,
            quarters,
          });
        if (tripletPart) {
          // One or two triplet slots: a triplet eighth or quarter.
          const beatQuarters = 4 / bar.unit;
          pushValue(len === 1 ? "8" : "q", 0, (len / S) * beatQuarters, q0, q1, tieAfter, true);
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
  return { measures, swing: feel === "swing8" || feel === "straight8" ? swing : null };
}

/**
 * Split `[p0, p1)` (steps within a bar) where a reader expects a tie:
 * an offbeat note crossing the next beat, a note crossing the middle of a
 * 4/4 bar from beat 2 or 4, and (in triplets) anything crossing a beat
 * that isn't whole beats.
 */
function splitPiece(p0: number, p1: number, S: number, beats: number, triplet: boolean): [number, number][] {
  const cuts = new Set<number>();
  if (triplet) {
    if (p0 % S !== 0 || p1 % S !== 0) for (let b = Math.floor(p0 / S) + 1; b * S < p1; b++) cuts.add(b * S);
  } else if (p0 % S !== 0) {
    const next = (Math.floor(p0 / S) + 1) * S;
    if (next < p1) cuts.add(next);
  }
  if (beats === 4) {
    const mid = 2 * S;
    const startsOnBeat1or3 = p0 % (2 * S) === 0;
    if (p0 < mid && p1 > mid && !startsOnBeat1or3) cuts.add(mid);
  }
  // Offbeat starts after a cut are handled by re-splitting the remainder.
  const pts = [p0, ...[...cuts].sort((a, b) => a - b), p1];
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < pts.length; k++) out.push([pts[k], pts[k + 1]]);
  return out;
}

// ---------- Pitch spelling ----------

/** Spell a pitch in a key (default C, where chromatic notes take flats, as jazz charts usually do). */
export function spell(pitch: number, fifths = 0, minor = false): { step: string; alter: number; octave: number } {
  return spellIn(pitch, fifths, minor);
}

/** VexFlow key, e.g. "bb/4" or "f#/5". */
export const vexKey = (pitch: number, fifths = 0, minor = false) => {
  const s = spellIn(pitch, fifths, minor);
  return `${s.step}${s.alter > 0 ? "#".repeat(s.alter) : "b".repeat(-s.alter)}/${s.octave}`;
};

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

/** A MusicXML 4.0 score (one part) for the sheet. */
export function toMusicXml(
  sheet: Sheet,
  title: string,
  clef: "treble" | "bass",
  opts: { fifths?: number; minor?: boolean; semitones?: number; partName?: string; chords?: { time: number; name: string }[] } = {},
): string {
  const fifths = opts.fifths ?? 0;
  const transpose = xmlTranspose(opts.semitones ?? 0);
  const lines: string[] = [];
  const out = (s: string) => lines.push(s);
  out('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  out('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  out('<score-partwise version="4.0">');
  out(`  <work><work-title>${esc(title)}</work-title></work>`);
  out('  <identification><encoding><software>Shed</software></encoding></identification>');
  out('  <part-list><score-part id="P1"><part-name>${esc(opts.partName ?? "Transcription")}</part-name></score-part></part-list>');
  out('  <part id="P1">');
  let prevSig = "";
  let tiedIn = false;
  sheet.measures.forEach((m, idx) => {
    out(`    <measure number="${idx + 1}">`);
    const sig = `${m.beats}/${m.unit}`;
    if (idx === 0 || sig !== prevSig) {
      out("      <attributes>");
      if (idx === 0) out(`        <divisions>${DIVISIONS}</divisions><key><fifths>${fifths}</fifths>${opts.minor ? "<mode>minor</mode>" : ""}</key>`);
      out(`        <time><beats>${m.beats}</beats><beat-type>${m.unit}</beat-type></time>`);
      if (idx === 0) out(clef === "bass" ? "        <clef><sign>F</sign><line>4</line></clef>" : "        <clef><sign>G</sign><line>2</line></clef>");
      if (idx === 0 && transpose) out(`        ${transpose}`);
      out("      </attributes>");
      prevSig = sig;
    }
    const start = m.values[0]?.time ?? 0;
    const end = m.values[m.values.length - 1]?.end ?? start;
    const inBar = (opts.chords ?? []).filter((c) => c.time >= start - 1e-3 && c.time < end - 1e-3);
    for (const v of m.values) {
      // Chord symbols that start during this note go before it, offset into it.
      for (const c of inBar.filter((c) => c.time >= v.time - 1e-3 && c.time < v.end - 1e-3)) {
        const h = harmonyXml(c.name, v.end > v.time ? ((c.time - v.time) / (v.end - v.time)) * v.quarters * DIVISIONS : 0);
        if (h) out(`      ${h}`);
      }
      const dur = Math.round(v.quarters * DIVISIONS);
      const pitches = v.pitches ?? [null];
      pitches.forEach((p, k) => {
        out("      <note>");
        if (k > 0) out("        <chord/>");
        if (p === null) out("        <rest/>");
        else {
          const s = spell(p, fifths, opts.minor);
          out(`        <pitch><step>${s.step.toUpperCase()}</step>${s.alter ? `<alter>${s.alter}</alter>` : ""}<octave>${s.octave}</octave></pitch>`);
        }
        out(`        <duration>${dur}</duration>`);
        if (p !== null && tiedIn) out('        <tie type="stop"/>');
        if (p !== null && v.tieNext) out('        <tie type="start"/>');
        out(`        <type>${XML_TYPES[v.duration]}</type>`);
        for (let d = 0; d < v.dots; d++) out("        <dot/>");
        if (v.triplet) out("        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>");
        const ties = [tiedIn && p !== null ? '<tied type="stop"/>' : "", v.tieNext && p !== null ? '<tied type="start"/>' : ""].join("");
        if (ties) out(`        <notations>${ties}</notations>`);
        out("      </note>");
      });
      tiedIn = v.pitches !== null && v.tieNext;
    }
    out("    </measure>");
  });
  out("  </part>");
  out("</score-partwise>");
  return lines.join("\n") + "\n";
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
