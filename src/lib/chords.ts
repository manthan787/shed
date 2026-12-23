/**
 * Note and chord naming for the keyboard display.
 *
 * Chord naming tries every held pitch class as the root, describes the other
 * notes as intervals (third, fifth, seventh, tensions), scores how plausible
 * that reading is, and keeps the best. Jazz spellings: flats for black keys,
 * "maj7", "m7♭5", "7(♭9)", "13", slash chords for inversions.
 */

const NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];

export const pitchClassName = (pc: number) => NAMES[((pc % 12) + 12) % 12];

/** MIDI note number to a name with octave, e.g. 60 → "C4". */
export const noteName = (note: number) => `${pitchClassName(note)}${Math.floor(note / 12) - 1}`;

export const isBlackKey = (note: number) => [1, 3, 6, 8, 10].includes(((note % 12) + 12) % 12);

const INTERVALS = ["unison", "m2", "M2", "m3", "M3", "P4", "tritone", "P5", "m6", "M6", "m7", "M7"];

interface Reading {
  name: string;
  score: number;
}

function readChord(root: number, pcs: Set<number>, bass: number): Reading | null {
  const has = (i: number) => pcs.has((root + i) % 12);
  const maj3 = has(4);
  const min3 = has(3) && !maj3;
  const sharp9 = has(3) && maj3;
  const p5 = has(7);
  const b5 = has(6) && !p5;
  const s5 = has(8) && !p5 && maj3;
  const b7 = has(10);
  const maj7 = has(11);
  const sus4 = has(5) && !maj3 && !min3;
  const sus2 = has(2) && !maj3 && !min3 && !sus4;
  const dim7 = min3 && b5 && has(9) && !b7 && !maj7;

  let quality: string;
  let score = 0;
  let usesSixth = false;
  let usesFifthAs: "p" | "b" | "s" | null = p5 ? "p" : null;

  if (dim7) {
    quality = "°7";
    usesSixth = true;
    usesFifthAs = "b";
    score += 4;
  } else if (min3 && b5 && b7) {
    quality = "m7♭5";
    usesFifthAs = "b";
    score += 4;
  } else if (min3 && b5 && !b7 && !maj7) {
    quality = "°";
    usesFifthAs = "b";
    score += 2;
  } else if (maj3 && s5 && !b7 && !maj7) {
    quality = "+";
    usesFifthAs = "s";
    score += 2;
  } else if (maj3 || min3) {
    const m = min3 ? "m" : "";
    if (maj7) quality = min3 ? "m(maj7)" : "maj7";
    else if (b7) quality = `${m}7`;
    else if (has(9)) {
      quality = `${m}6`;
      usesSixth = true;
    } else quality = m;
    score += 3 + (b7 || maj7 ? 2 : 0);
  } else if (sus4 || sus2) {
    quality = b7 ? (sus4 ? "7sus4" : "7sus2") : sus4 ? "sus4" : "sus2";
    score += 1 + (b7 ? 1 : 0);
  } else {
    return null;
  }

  // A tritone over a major/dominant chord reads as ♯11 (jazz convention),
  // so ♭5 is only used inside m7♭5 and diminished chords.
  if (s5 && usesFifthAs !== "s" && b7) usesFifthAs = "s";
  if (usesFifthAs) score += 1;

  // Tensions above a seventh chord.
  const seventh = b7 || maj7;
  const tensions: string[] = [];
  const alts: string[] = [];
  if (has(1)) alts.push("♭9");
  if (sharp9) alts.push("♯9");
  const nine = has(2) && !sus2;
  const eleven = has(5) && !sus4;
  const sharp11 = has(6) && usesFifthAs !== "b";
  const thirteen = has(9) && !usesSixth;
  const flat13 = has(8) && usesFifthAs !== "s";
  if (nine) tensions.push("9");
  if (eleven) tensions.push("11");
  if (sharp11) alts.push("♯11");
  if (thirteen) tensions.push("13");
  if (flat13) alts.push("♭13");
  if (usesFifthAs === "b" && quality !== "m7♭5" && quality !== "°7" && quality !== "°") alts.unshift("♭5");
  if (usesFifthAs === "s" && quality !== "+") alts.unshift("♯5");

  let name = quality;
  if (seventh && tensions.length > 0 && !quality.includes("sus")) {
    // Natural extensions stack: 7 + 9 + 13 → "13".
    const top = tensions[tensions.length - 1];
    const extra = tensions.slice(0, -1).filter((t) => !(top === "13" && t === "9") && !(top === "11" && t === "9"));
    name = quality.replace("7", top);
    if (extra.length) alts.unshift(...extra.map((t) => `add${t}`));
  } else if (!seventh && tensions.length > 0) {
    if (usesSixth && nine) name = `${quality}/9`;
    else alts.push(...tensions.map((t) => `add${t}`));
  }
  if (alts.length && alts.every((a) => a.startsWith("add"))) name += alts.join("");
  else if (alts.length) name += `(${alts.join(",")})`;

  // Alterations are normal on seventh chords, unusual on bare triads.
  score -= alts.length * (seventh ? 0.6 : 1.5);
  if (!seventh && !usesFifthAs && !usesSixth) score -= 1;
  if (root === bass) score += 2.5;

  const slash = root === bass ? "" : `/${pitchClassName(bass)}`;
  return { name: `${pitchClassName(root)}${name}${slash}`, score };
}

/**
 * Name the chord formed by MIDI `notes`. Returns a note name for one note, an
 * interval for two, and null when nothing sensible fits.
 */
export function nameChord(notes: number[]): string | null {
  if (notes.length === 0) return null;
  const sorted = [...new Set(notes)].sort((a, b) => a - b);
  const pcs = new Set(sorted.map((n) => n % 12));
  if (pcs.size === 1) return pitchClassName(sorted[0] % 12);
  const bass = sorted[0] % 12;
  if (pcs.size === 2) {
    const other = [...pcs].find((p) => p !== bass)!;
    const interval = (other - bass + 12) % 12;
    // Power chord / dyads read best as intervals.
    if (interval === 7) return `${pitchClassName(bass)}5`;
    return `${pitchClassName(bass)}–${pitchClassName(other)} (${INTERVALS[interval]})`;
  }
  let best: Reading | null = null;
  for (const root of pcs) {
    const r = readChord(root, pcs, bass);
    if (r && (!best || r.score > best.score)) best = r;
  }
  return best?.name ?? null;
}
