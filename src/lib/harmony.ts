/**
 * Chord suggestions from chroma: match each span's pitch-class energy
 * against chord templates, prefer readings whose root is in the bass, and
 * merge repeats. Meant as a starting point you correct, not an answer.
 */
import { pitchClassName } from "./chords";
import { type Grid, beatsBetween } from "./grid";

export interface ChordSymbol {
  id: string;
  /** Seconds on the recording's timeline. */
  time: number;
  name: string;
}

export interface ChromaFrame {
  treble: number[];
  bass: number[];
}

const TEMPLATES: { suffix: string; iv: number[] }[] = [
  { suffix: "maj7", iv: [0, 4, 7, 11] },
  { suffix: "7", iv: [0, 4, 7, 10] },
  { suffix: "m7", iv: [0, 3, 7, 10] },
  { suffix: "m7♭5", iv: [0, 3, 6, 10] },
  { suffix: "°7", iv: [0, 3, 6, 9] },
  { suffix: "6", iv: [0, 4, 7, 9] },
  { suffix: "m6", iv: [0, 3, 7, 9] },
  { suffix: "7sus4", iv: [0, 5, 7, 10] },
  { suffix: "", iv: [0, 4, 7] },
  { suffix: "m", iv: [0, 3, 7] },
  { suffix: "+", iv: [0, 4, 8] },
];

function cosine(a: number[], b: number[]): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < 12; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

export interface Guess {
  name: string;
  root: number;
  score: number;
}

/** The likeliest chord for one span, or null when there's nothing clear. */
export function guessChord(c: ChromaFrame): Guess | null {
  const max = Math.max(...c.treble);
  if (max < 1e-3) return null;
  // Everything equally loud (noise, drums, a dense cluster): no clear chord.
  if (c.treble.reduce((a, b) => a + b, 0) / 12 / max > 0.62) return null;
  let best: Guess | null = null;
  for (let root = 0; root < 12; root++) {
    for (const t of TEMPLATES) {
      const v = new Array(12).fill(0);
      t.iv.forEach((iv, k) => (v[(root + iv) % 12] = k === 0 ? 1 : 0.85));
      let score = cosine(c.treble, v);
      // The root in the bass is strong evidence; sevenths are the jazz default.
      score += 0.22 * (c.bass[root] ?? 0);
      if (t.iv.length === 4 && c.treble[(root + t.iv[3]) % 12] > 0.45) score += 0.03;
      if (!best || score > best.score) best = { name: pitchClassName(root) + t.suffix, root, score };
    }
  }
  if (!best || best.score < 0.6) return null;
  // Slash chord: a strong bass note on another chord tone, the root weak below.
  const bassTop = c.bass.indexOf(Math.max(...c.bass));
  if (bassTop !== best.root && c.bass[bassTop] > 0.8 && c.bass[best.root] < 0.45) {
    const tone = (bassTop - best.root + 12) % 12;
    if ([3, 4, 7, 10, 11].includes(tone)) best = { ...best, name: `${best.name}/${pitchClassName(bassTop)}` };
  }
  return best;
}

/** Half-bar spans (a whole bar in odd metres) covering `from..to`. */
export function chordSpans(grid: Grid, from: number, to: number, duration: number): [number, number][] {
  const beats = beatsBetween(grid, from, to, duration);
  const spans: [number, number][] = [];
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const seg = grid.find((g, k) => g.start <= b.time + 1e-6 && (grid[k + 1]?.start ?? Infinity) > b.time + 1e-6);
    const per = seg && seg.beats % 2 === 0 ? seg.beats / 2 : (seg?.beats ?? 4);
    if ((b.beat - 1) % per !== 0) continue;
    const next = beats.slice(i + 1).find((x) => (x.beat - 1) % per === 0);
    const end = next?.time ?? Math.min(to, b.time + (beats[1] ? (beats[1].time - beats[0].time) * per : 2));
    if (end > b.time) spans.push([b.time, end]);
  }
  return spans;
}

/** Guesses for consecutive spans, with repeats merged into one symbol. */
export function chordsFromChroma(spans: [number, number][], frames: ChromaFrame[]): ChordSymbol[] {
  const out: ChordSymbol[] = [];
  spans.forEach(([start], i) => {
    const g = frames[i] ? guessChord(frames[i]) : null;
    if (!g) return;
    if (out.length && out[out.length - 1].name === g.name) return;
    out.push({ id: crypto.randomUUID(), time: start, name: g.name });
  });
  return out;
}

/** Played notes with at least three pitch classes sounding together: voicings, not a single line. */
export function hasVoicings(notes: { start: number; end: number; pitch: number }[]): boolean {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  let groups = 0;
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i].start;
    const together = new Set(sorted.filter((n) => n.start <= t + 0.06 && n.end > t + 0.06).map((n) => n.pitch % 12));
    if (together.size >= 3) groups++;
  }
  return groups >= 2;
}

/**
 * Name the chord in each span from the notes played there: every note that
 * sounds in the span counts, weighted by how long it sounds, and the lowest
 * as the bass. Quick passing tones (under a fifth of the span) are left out.
 */
export function chordsFromNotes(spans: [number, number][], notes: { start: number; end: number; pitch: number }[], name: (pitches: number[]) => string | null): ChordSymbol[] {
  const out: ChordSymbol[] = [];
  for (const [a, b] of spans) {
    const len = b - a;
    const sounding = notes.filter((n) => n.start < b - 0.02 && n.end > a + 0.02);
    const kept = sounding.filter((n) => Math.min(n.end, b) - Math.max(n.start, a) >= len * 0.2);
    const pcs = new Set(kept.map((n) => n.pitch % 12));
    if (pcs.size < 3) continue;
    const n = name(kept.map((x) => x.pitch));
    if (!n || n.includes("(") && n.includes("–")) continue;
    if (out.length && out[out.length - 1].name === n) continue;
    out.push({ id: crypto.randomUUID(), time: a, name: n });
  }
  return out;
}

/** Replace the chords inside `from..to`, keeping the ones outside. */
export function replaceChords(existing: ChordSymbol[], from: number, to: number, fresh: ChordSymbol[]): ChordSymbol[] {
  return [...existing.filter((c) => c.time < from - 1e-6 || c.time >= to - 1e-6), ...fresh].sort((a, b) => a.time - b.time);
}

/** Tidy a typed chord name: "Bb7" → "B♭7", "F#m7b5" → "F♯m7♭5", "dim7" → "°7". */
export function tidyChord(raw: string): string {
  let s = raw.trim();
  if (!s) return "";
  s = s.replace(/^([A-Ga-g])(b|#)?/, (_, l: string, acc?: string) => l.toUpperCase() + (acc === "b" ? "♭" : acc === "#" ? "♯" : ""));
  s = s.replace(/(\d)b/g, "$1♭").replace(/b(\d)/g, "♭$1").replace(/#(\d)/g, "♯$1");
  s = s.replace(/\/([A-Ga-g])(b|#)?/, (_, l: string, acc?: string) => "/" + l.toUpperCase() + (acc === "b" ? "♭" : acc === "#" ? "♯" : ""));
  s = s.replace(/dim7/g, "°7").replace(/dim$/, "°").replace(/M7|Δ7?/g, "maj7").replace(/-7/g, "m7").replace(/ø7?/g, "m7♭5");
  return s;
}

const SHARP_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Parse a root like "B♭" at the start of a string: [pitch class, length], or null. */
export function parseRoot(s: string): [number, number] | null {
  const m = /^([A-G])([♭♯b#]?)/.exec(s);
  if (!m) return null;
  const acc = m[2] === "♭" || m[2] === "b" ? -1 : m[2] === "♯" || m[2] === "#" ? 1 : 0;
  return [(LETTER_PC[m[1]] + acc + 12) % 12, m[0].length];
}

/** Move a chord name by some semitones, naming roots with sharps or flats. */
export function transposeChord(name: string, semitones: number, sharps: boolean): string {
  const names = sharps ? SHARP_NAMES : ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
  const move = (s: string) => {
    const r = parseRoot(s);
    return r ? names[(((r[0] + semitones) % 12) + 12) % 12] + s.slice(r[1]) : s;
  };
  const slash = name.lastIndexOf("/");
  return slash > 0 ? `${move(name.slice(0, slash))}/${move(name.slice(slash + 1))}` : move(name);
}
