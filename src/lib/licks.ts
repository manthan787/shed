import type { TimedNote } from "./engine";
import type { Region } from "./types";

/** One pass of recording while playing along. Times are on the recording's timeline. */
export interface Take {
  id: string;
  index: number;
  notes: TimedNote[];
  /** Playback speed while recording (for display; timing is already normalised). */
  speed: number;
  /** Played on a MIDI keyboard (the default), heard through the microphone, or written on the lead sheet. */
  source?: "midi" | "mic" | "written";
  /** The bars a written take covers (it may have no notes yet). */
  region?: Region;
  /** How far the recording was transposed while it was played (the key you played it in). */
  semitones?: number;
}

/** A saved lick. Stored as JSON in the library folder; keep this schema stable. */
export interface Lick {
  schema: 1;
  id: string;
  title: string;
  collection: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  /** The recording the lick comes from. */
  song: { path: string; title: string; artist?: string; source: string; url?: string };
  /** Where in the recording (seconds). */
  region: Region;
  /** Notes in the recording's original key, on its timeline (seconds). */
  notes: TimedNote[];
  recordedSpeed: number;
}

export const isLick = (v: unknown): v is Lick =>
  typeof v === "object" && v !== null && (v as Lick).schema === 1 && Array.isArray((v as Lick).notes);

/** Notes that overlap a region, clipped to it. */
export function notesIn(notes: TimedNote[], region: Region): TimedNote[] {
  return notes
    .filter((n) => n.end > region.start && n.start < region.end)
    .map((n) => ({ ...n, start: Math.max(n.start, region.start), end: Math.min(n.end, region.end) }));
}

/** Shift notes so the region starts at 0 (for export). */
export const relativeTo = (notes: TimedNote[], start: number): TimedNote[] =>
  notes.map((n) => ({ ...n, start: n.start - start, end: n.end - start }));

/** Move notes between the transposed key you heard and the recording's key. */
export const transposeNotes = (notes: TimedNote[], semitones: number): TimedNote[] =>
  semitones === 0 ? notes : notes.map((n) => ({ ...n, pitch: Math.min(127, Math.max(0, n.pitch + semitones)) }));

/** Region spanned by a set of notes, padded slightly. */
export function spanOf(notes: TimedNote[], pad = 0.15): Region | null {
  if (notes.length === 0) return null;
  const start = Math.min(...notes.map((n) => n.start));
  const end = Math.max(...notes.map((n) => n.end));
  return { start: Math.max(0, start - pad), end: end + pad };
}

/**
 * Builds takes from a stream of timed note events. A new take starts
 * whenever time jumps backwards (the cycle wrapped) or on `finish()`.
 */
export class Recorder {
  private active = new Map<number, { start: number; velocity: number }>();
  private notes: TimedNote[] = [];
  private lastTime = -Infinity;
  private loopEnd: number | null = null;

  /** `context` is read at each pass's first note (e.g. the transposition then) and handed to `onTake`. */
  private passContext: number | undefined;

  constructor(
    private onTake: (notes: TimedNote[], context?: number) => void,
    private context?: () => number,
  ) {}

  setLoopEnd(end: number | null) {
    this.loopEnd = end;
  }

  noteOn(pitch: number, velocity: number, time: number) {
    this.checkWrap(time);
    if (this.notes.length === 0 && this.active.size === 0) this.passContext = this.context?.();
    this.active.set(pitch, { start: time, velocity });
  }

  noteOff(pitch: number, time: number) {
    this.checkWrap(time);
    const a = this.active.get(pitch);
    if (!a) return;
    this.active.delete(pitch);
    this.notes.push({ pitch, start: a.start, end: Math.max(time, a.start + 0.02), velocity: a.velocity });
  }

  /** Notes recorded so far in the current pass, including held ones. */
  snapshot(): TimedNote[] {
    const held = [...this.active].map(([pitch, a]) => ({ pitch, start: a.start, end: Math.max(this.lastTime, a.start + 0.05), velocity: a.velocity }));
    return [...this.notes, ...held];
  }

  /** End the current take (e.g. playback stopped). */
  finish() {
    this.closeActive(this.lastTime);
    if (this.notes.length) this.onTake(this.notes.sort((a, b) => a.start - b.start), this.passContext);
    this.notes = [];
    this.lastTime = -Infinity;
  }

  private checkWrap(time: number) {
    if (time < this.lastTime - 0.25) {
      // Held notes end at the loop boundary of the pass they belong to.
      this.closeActive(this.loopEnd ?? this.lastTime);
      if (this.notes.length) this.onTake(this.notes.sort((a, b) => a.start - b.start), this.passContext);
      this.notes = [];
    }
    this.lastTime = time;
  }

  private closeActive(end: number) {
    for (const [pitch, a] of this.active) {
      this.notes.push({ pitch, start: a.start, end: Math.max(end, a.start + 0.02), velocity: a.velocity });
    }
    this.active.clear();
  }
}

/**
 * Takes from notes heard through the microphone: one per pass of the cycle.
 * A note without a clear pitch borrows its neighbour's, so it can be drawn,
 * and is marked to count for timing only.
 */
export function takesFromHeard(heard: { start: number; end: number; pitch: number | null; velocity: number; pass: number }[]): { pass: number; notes: TimedNote[] }[] {
  const passes = new Map<number, TimedNote[]>();
  let last = 60;
  for (const h of [...heard].sort((a, b) => a.pass - b.pass || a.start - b.start)) {
    if (h.pitch !== null) last = h.pitch;
    const note: TimedNote = { pitch: h.pitch ?? last, start: h.start, end: h.end, velocity: h.velocity, ...(h.pitch === null && { unpitched: true }) };
    passes.set(h.pass, [...(passes.get(h.pass) ?? []), note]);
  }
  return [...passes.entries()].filter(([, notes]) => notes.length > 0).map(([pass, notes]) => ({ pass, notes }));
}
