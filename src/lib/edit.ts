/**
 * Editing notes from the lead sheet: where a written value lands in the
 * recording's time, and what it does to the notes around it.
 *
 * Notes stay in seconds of the recording (like a played take), so an edited
 * or written-from-scratch line plays back, scores and exports like any other.
 * Positions are worked out in beats of the grid's segment; on a swing feel an
 * offbeat eighth sits at the swing ratio, as a player would put it.
 */

import type { TimedNote } from "./engine";
import { segmentIndexAt, type Grid } from "./grid";

/** Note lengths on the palette, in quarter notes. */
export const LENGTHS = [
  { id: "16", quarters: 0.25, key: "3", label: "16th note" },
  { id: "8", quarters: 0.5, key: "4", label: "8th note" },
  { id: "q", quarters: 1, key: "5", label: "Quarter note" },
  { id: "h", quarters: 2, key: "6", label: "Half note" },
  { id: "w", quarters: 4, key: "7", label: "Whole note" },
] as const;
export type LengthId = (typeof LENGTHS)[number]["id"];

const EPS = 1e-4;
/** Written notes end a touch early, so repeated pitches re-strike and read back at full length. */
/** Written notes stop just short of their full length (so repeated notes sound apart) without reading shorter. */
const shorten = (start: number, end: number) => end - Math.min(0.03, (end - start) * 0.06);

/** The segment holding `t`: seconds per beat and beats per quarter note. */
function seg(g: Grid, t: number) {
  const s = g[Math.max(0, segmentIndexAt(g, t))];
  const p = 60 / s.bpm;
  return { s, p, perQuarter: s.unit / 4 };
}

/** Beats since the segment start, swung offbeats read back as halfway. */
function straightBeats(k: number, swing: number | null): number {
  const whole = Math.floor(k + EPS);
  const f = k - whole;
  if (swing !== null && Math.abs(f - swing) < 0.04) return whole + 0.5;
  return k;
}
const swungBeats = (k: number, swing: number | null) => {
  const whole = Math.floor(k + EPS);
  return swing !== null && Math.abs(k - whole - 0.5) < EPS ? whole + swing : k;
};

/** Snap `t` to the nearest multiple of `quarters` (from the segment's downbeats), swung if `swing`. */
export function snapTime(g: Grid, t: number, quarters: number, swing: number | null): number {
  const { s, p, perQuarter } = seg(g, t);
  const step = quarters * perQuarter;
  const k = Math.max(0, Math.round(straightBeats((t - s.start) / p, swing) / step) * step);
  return s.start + swungBeats(k, swing) * p;
}

/**
 * The time `quarters` after `t` on the grid. Swing moves only eighths and
 * longer onto the late offbeat: 16ths stay even, so four of them land on
 * 0, ¼, ½ and ¾ of the beat, not on a swung ⅔.
 */
export function advance(g: Grid, t: number, quarters: number, swing: number | null): number {
  const { s, p, perQuarter } = seg(g, t);
  const step = quarters * perQuarter;
  const k = straightBeats((t - s.start) / p, swing) + step;
  return s.start + swungBeats(Math.round(k * 12) / 12, step < 0.5 - EPS ? null : swing) * p;
}

/** A swung offbeat moved back to halfway through its beat (where a 16th starts); other times unchanged. */
export function straighten(g: Grid, t: number, swing: number | null): number {
  const { s, p } = seg(g, t);
  return s.start + straightBeats((t - s.start) / p, swing) * p;
}

/**
 * Write a note over `start..end`: notes starting inside are replaced, one
 * sounding into it is cut short. With `chord`, add it to what's there.
 */
export function writeNote(notes: TimedNote[], start: number, end: number, pitch: number, chord = false, velocity = 90): { notes: TimedNote[]; note: TimedNote } {
  const note: TimedNote = { pitch, start, end: shorten(start, end), velocity };
  if (chord) {
    const rest = notes.filter((n) => !(Math.abs(n.start - start) < EPS && n.pitch === pitch));
    return { notes: sortNotes([...rest, note]), note };
  }
  return { notes: sortNotes([...clear(notes, start, end), note]), note };
}

/**
 * Tie `n` (and the rest of its chord) into the next value: a tie is one
 * longer note, which the sheet splits and ties at beats and bar lines.
 * Only the next value is touched:
 * - a note of the same pitch starting at `from` (where `n`'s value ends) is joined on;
 * - a note of another pitch there becomes the tied continuation (a tie joins one pitch), for its length;
 * - a rest or empty beat: `n` holds for the palette's length (to `to`), stopping at the next note.
 * Returns the longer note that was `n`, and where its value now ends (for the caret).
 */
export function tieNote(notes: TimedNote[], n: TimedNote, from: number, to: number): { notes: TimedNote[]; note: TimedNote; end: number } {
  const chord = notes.filter((x) => Math.abs(x.start - n.start) < EPS);
  const rest = notes.filter((x) => !chord.includes(x));
  const atFrom = rest.filter((x) => Math.abs(x.start - from) < 0.02);
  const nextOnset = Math.min(...rest.filter((x) => x.start > from + 0.02).map((x) => x.start));
  let holdTo: number;
  let end: number;
  if (atFrom.length) {
    // The next value, up to the note after it (or its own end if it's the last).
    const own = Math.max(...atFrom.map((x) => x.end));
    holdTo = Number.isFinite(nextOnset) ? Math.min(nextOnset, own + 0.031) : own;
    end = Number.isFinite(nextOnset) && holdTo === nextOnset ? shorten(from, nextOnset) : own;
  } else {
    holdTo = Math.min(to, nextOnset);
    end = shorten(from, holdTo);
  }
  let note = n;
  const out = clear(notes, from, holdTo).map((x) => {
    if (!chord.includes(x)) return x;
    const longer = { ...x, end };
    if (x === n) note = longer;
    return longer;
  });
  return { notes: sortNotes(out), note, end: holdTo };
}

/** Silence over `start..end` (a rest): notes starting inside go, one sounding into it is cut short. */
export function clear(notes: TimedNote[], start: number, end: number): TimedNote[] {
  return notes.flatMap((n) => {
    if (n.start >= start - EPS && n.start < end - EPS) return [];
    if (n.start < start - EPS && n.end > start) return [{ ...n, end: Math.max(n.start + 0.01, shorten(n.start, start)) }];
    return [n];
  });
}

/** Change a note's length, overwriting what follows it. */
export function setLength(notes: TimedNote[], n: TimedNote, end: number): { notes: TimedNote[]; note: TimedNote } {
  const note = { ...n, end: shorten(n.start, end) };
  // Notes starting under the new length go; chord notes on the same start stay.
  const kept = notes.filter((x) => x !== n && !(x.start > n.start + EPS && x.start < end - EPS));
  return { notes: sortNotes([...kept, note]), note };
}

export const sortNotes = (ns: TimedNote[]) => [...ns].sort((a, b) => a.start - b.start || a.pitch - b.pitch);

// ---------- Pitch from the staff ----------

const STEP_SEMIS = [0, 2, 4, 5, 7, 9, 11];
const SHARPS = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B as letter indices (C = 0)
const FLATS = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

/** The key signature's accidental on a letter (C = 0 … B = 6): +1, −1 or 0. */
export function keyAccidental(letter: number, fifths: number): number {
  if (fifths > 0) return SHARPS.slice(0, fifths).includes(letter) ? 1 : 0;
  if (fifths < 0) return FLATS.slice(0, -fifths).includes(letter) ? -1 : 0;
  return 0;
}

/** Diatonic number (octave × 7 + letter) of each clef's top line: F5 and A3. */
const TOP_LINE = { treble: 5 * 7 + 3, bass: 3 * 7 + 5 } as const;

const midiOf = (diatonic: number, fifths: number) => {
  const octave = Math.floor(diatonic / 7);
  const letter = diatonic - octave * 7;
  return 12 * (octave + 1) + STEP_SEMIS[letter] + keyAccidental(letter, fifths);
};

/**
 * The pitch at a staff position, in the key: `halfSpaces` below the top line
 * (each line and each space is one), so 0 is the top line and 8 the bottom.
 */
export function pitchAtStaff(halfSpaces: number, clef: "treble" | "bass", fifths: number): number {
  return midiOf(TOP_LINE[clef] - Math.round(halfSpaces), fifths);
}

/** A typed letter (a–g) as a pitch in the key, in the octave nearest `near`. */
export function letterPitch(letter: string, near: number, fifths: number): number {
  const idx = "cdefgab".indexOf(letter.toLowerCase());
  let best = midiOf(idx, fifths);
  for (let octave = 1; octave <= 8; octave++) {
    const m = midiOf(octave * 7 + idx, fifths);
    if (Math.abs(m - near) < Math.abs(best - near)) best = m;
  }
  return best;
}
