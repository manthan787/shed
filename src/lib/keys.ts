/**
 * Keys: detection from notes, spelling in a key, and transposing instruments.
 * A key is its number of fifths: -7 (C♭) to 7 (C♯); 0 is C major / A minor.
 */
import type { TimedNote } from "./engine";

export interface Key {
  fifths: number;
  minor: boolean;
}

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
/** Major key tonic for each number of fifths, -7..7. */
const MAJOR_TONICS = ["C♭", "G♭", "D♭", "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯"];
const MINOR_TONICS = ["A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯", "G♯", "D♯", "A♯"];

export function keyName(k: Key): string {
  return k.minor ? `${MINOR_TONICS[k.fifths + 7]} minor` : `${MAJOR_TONICS[k.fifths + 7]} major`;
}

/** VexFlow key signature spec, e.g. "Bb" (majors; the signature is the same for the relative minor). */
export function vexKeySpec(fifths: number): string {
  return MAJOR_TONICS[fifths + 7].replace("♭", "b").replace("♯", "#");
}

/** The seven spellings of a major key's scale: [letter index, alteration] per degree. */
function scale(fifths: number): [number, number][] {
  // The tonic letter moves by a fifth (4 letters) per sharp.
  const tonicLetter = (((fifths * 4) % 7) + 7) % 7;
  const tonicPc = (((fifths * 7) % 12) + 12) % 12;
  const steps = [0, 2, 4, 5, 7, 9, 11];
  return steps.map((st, d) => {
    const li = (tonicLetter + d) % 7;
    const pc = (tonicPc + st) % 12;
    let alter = pc - LETTER_PC[li];
    if (alter > 6) alter -= 12;
    if (alter < -6) alter += 12;
    return [li, alter];
  });
}

export interface Spelled {
  /** Lower-case letter. */
  step: string;
  alter: number;
  octave: number;
}

/**
 * Spell a pitch in a key: scale notes as the key spells them. Others are
 * natural when they can be; black keys take sharps in sharp keys and flats
 * otherwise, except a minor key's leading tone, which is always raised.
 */
export function spellIn(pitch: number, fifths: number, minor = false): Spelled {
  const pc = ((pitch % 12) + 12) % 12;
  const sc = scale(fifths);
  const pcOf = ([li, a]: [number, number]) => (((LETTER_PC[li] + a) % 12) + 12) % 12;
  let found = sc.find((d) => pcOf(d) === pc);
  if (!found) {
    const white = LETTER_PC.indexOf(pc);
    const tonicPc = (((fifths * 7) % 12) + 12 + (minor ? 9 : 0)) % 12;
    const leading = minor && pc === (tonicPc + 11) % 12;
    if (white >= 0) found = [white, 0];
    else if (fifths > 0 || leading) found = [LETTER_PC.indexOf((pc + 11) % 12), 1];
    else found = [LETTER_PC.indexOf((pc + 1) % 12), -1];
  }
  const [li, alter] = found;
  // The octave follows the letter: B♯3 sounds as C4, C♭4 as B3.
  const octave = Math.floor((pitch - alter) / 12) - 1;
  return { step: LETTERS[li].toLowerCase(), alter, octave };
}

// Krumhansl–Kessler key profiles.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlate(a: number[], b: number[]): number {
  const ma = a.reduce((s, x) => s + x, 0) / 12;
  const mb = b.reduce((s, x) => s + x, 0) / 12;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < 12; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Fifths for a major tonic pitch class, preferring fewer accidentals (F♯ over G♭ is a tie: flats win). */
function fifthsOfTonic(pc: number): number {
  const f = (pc * 7) % 12; // 0..11 sharps
  return f > 5 ? f - 12 : f;
}

/** The most likely key for some notes, weighted by duration. Null with too little to go on. */
export function detectKey(notes: TimedNote[]): Key | null {
  if (notes.length < 4) return null;
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[n.pitch % 12] += Math.max(0.05, Math.min(2, n.end - n.start));
  let best: Key | null = null;
  let bestR = -Infinity;
  for (let t = 0; t < 12; t++) {
    const rot = (p: number[]) => p.map((_, i) => p[(i - t + 12) % 12]);
    const rMaj = correlate(hist, rot(MAJOR));
    const rMin = correlate(hist, rot(MINOR));
    if (rMaj > bestR) {
      bestR = rMaj;
      best = { fifths: fifthsOfTonic(t), minor: false };
    }
    if (rMin > bestR) {
      bestR = rMin;
      best = { fifths: fifthsOfTonic((t + 3) % 12), minor: true };
    }
  }
  return best;
}

/** Instruments and how far above concert pitch they read. */
export const INSTRUMENTS = [
  { id: "C", label: "Concert", short: "Concert", semitones: 0 },
  { id: "Bb", label: "B♭ (trumpet, clarinet, soprano)", short: "B♭", semitones: 2 },
  { id: "BbTenor", label: "B♭ tenor sax", short: "B♭ tenor", semitones: 14 },
  { id: "Eb", label: "E♭ (alto sax)", short: "E♭ alto", semitones: 9 },
  { id: "EbBari", label: "E♭ baritone sax", short: "E♭ bari", semitones: 21 },
  { id: "F", label: "F (horn)", short: "F horn", semitones: 7 },
] as const;
export type InstrumentId = (typeof INSTRUMENTS)[number]["id"];

export const instrument = (id: string) => INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0];

/** The key signature after transposing up some semitones, kept within six accidentals (flats at the tritone). */
export function transposeFifths(fifths: number, semitones: number): number {
  let f = fifths + ((((semitones % 12) + 12) % 12) * 7) % 12;
  while (f > 6) f -= 12;
  while (f < -6) f += 12;
  // Keep enharmonic keys readable: 6 sharps reads better as 6 flats.
  if (f === 6) f = -6;
  return f;
}

/** MusicXML <transpose> for an instrument: written = sounding + semitones. */
export function xmlTranspose(semitones: number): string | null {
  if (!semitones) return null;
  const octaves = Math.floor(semitones / 12);
  const within = semitones % 12;
  const diatonic = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6][within];
  return `<transpose><diatonic>${-diatonic}</diatonic><chromatic>${-within}</chromatic>${octaves ? `<octave-change>${-octaves}</octave-change>` : ""}</transpose>`;
}
