import { describe, expect, it } from "vitest";
import { advance, clear, keyAccidental, letterPitch, pitchAtStaff, setLength, snapTime, straighten, tieNote, writeNote } from "./edit";
import { beamGroups, buildScore } from "./notation";
import type { TimedNote } from "./engine";
import type { Grid } from "./grid";

// 4/4 at 120 BPM from 1 s: a beat (quarter) is 0.5 s.
const g: Grid = [{ id: "a", start: 1, bpm: 120, beats: 4, unit: 4 }];
const n = (pitch: number, start: number, end: number) => ({ pitch, start, end, velocity: 90 });

describe("placing notes", () => {
  it("snaps to the chosen length from the downbeats", () => {
    expect(snapTime(g, 1.6, 1, null)).toBeCloseTo(1.5);
    expect(snapTime(g, 1.3, 0.5, null)).toBeCloseTo(1.25);
    expect(snapTime(g, 1.13, 0.25, null)).toBeCloseTo(1.125);
  });

  it("puts offbeat eighths at the swing ratio", () => {
    // Halfway through beat 1 (1.25 s) swings to 2/3 of the beat.
    expect(snapTime(g, 1.27, 0.5, 2 / 3)).toBeCloseTo(1 + 0.5 * (2 / 3));
    // A swung offbeat plus an eighth is the next beat.
    expect(advance(g, 1 + 0.5 * (2 / 3), 0.5, 2 / 3)).toBeCloseTo(1.5);
    expect(advance(g, 1, 0.5, 2 / 3)).toBeCloseTo(1 + 0.5 * (2 / 3));
  });

  it("counts quarters in beat units (6/8: a quarter is two eighth beats)", () => {
    const g68: Grid = [{ id: "b", start: 0, bpm: 240, beats: 6, unit: 8 }];
    expect(advance(g68, 0, 1, null)).toBeCloseTo(0.5);
  });
});

describe("writing over notes", () => {
  const line = [n(60, 1, 1.45), n(62, 1.5, 1.95), n(64, 2, 2.45)];

  it("replaces a note starting under the new one", () => {
    const { notes, note } = writeNote(line, 1.5, 2, 65);
    expect(notes.map((x) => x.pitch)).toEqual([60, 65, 64]);
    expect(note.end).toBeLessThan(2);
    expect(note.end).toBeGreaterThan(1.9);
  });

  it("cuts short a note sounding into it", () => {
    const { notes } = writeNote([n(60, 1, 2)], 1.5, 2, 67);
    expect(notes[0].end).toBeLessThanOrEqual(1.5);
    expect(notes[1].pitch).toBe(67);
  });

  it("adds to a chord", () => {
    const { notes } = writeNote(line, 1.5, 2, 66, true);
    expect(notes.filter((x) => x.start === 1.5).map((x) => x.pitch)).toEqual([62, 66]);
  });

  it("rests clear what starts inside", () => {
    expect(clear(line, 1.5, 2.5).map((x) => x.pitch)).toEqual([60]);
  });

  it("lengthening overwrites what follows but keeps chord notes", () => {
    const chord = [n(60, 1, 1.45), n(64, 1, 1.45), n(62, 1.5, 1.95)];
    const { notes } = setLength(chord, chord[0], 2);
    expect(notes.map((x) => x.pitch)).toEqual([60, 64]);
    expect(notes[0].end).toBeGreaterThan(1.9);
  });
});

describe("pitch from the staff", () => {
  it("reads lines and spaces in each clef", () => {
    expect(pitchAtStaff(0, "treble", 0)).toBe(77); // F5, top line
    expect(pitchAtStaff(8, "treble", 0)).toBe(64); // E4, bottom line
    expect(pitchAtStaff(10, "treble", 0)).toBe(60); // middle C, ledger line below
    expect(pitchAtStaff(0, "bass", 0)).toBe(57); // A3
    expect(pitchAtStaff(8, "bass", 0)).toBe(43); // G2
  });

  it("applies the key signature", () => {
    expect(keyAccidental(3, 1)).toBe(1); // F♯ in G
    expect(keyAccidental(6, -2)).toBe(-1); // B♭ in B♭
    expect(keyAccidental(2, -2)).toBe(-1); // E♭ in B♭
    expect(pitchAtStaff(0, "treble", 1)).toBe(78); // F♯5 in G
    expect(pitchAtStaff(4, "treble", -1)).toBe(70); // B♭4 in F
  });

  it("types letters in the octave nearest the last note", () => {
    expect(letterPitch("c", 62, 0)).toBe(60);
    expect(letterPitch("a", 62, 0)).toBe(57);
    expect(letterPitch("b", 67, -1)).toBe(70);
  });
});

describe("writing 16ths in swing", () => {
  // 120 BPM 4/4 from 0: a beat is 0.5 s. Swing 2:1.
  const g: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
  const sw = 2 / 3;
  /** Write a run of lengths (in quarters) from `t`, the way the sheet does: each note starts where the last ended. */
  const run = (t: number, lengths: number[]) => {
    let notes: TimedNote[] = [];
    let pitch = 60;
    for (const q of lengths) {
      const start = q < 0.5 ? straighten(g, t, sw) : t;
      const end = advance(g, start, q, sw);
      notes = writeNote(notes, start, end, pitch++).notes;
      t = end;
    }
    return notes;
  };
  const read = (notes: TimedNote[]) =>
    buildScore(notes, g, 60, "swing8", "single", "auto")
      .staves[0].sheet.measures[0].values.filter((v) => v.pitches)
      .map((v) => `${v.duration}${v.dots ? "." : ""}${v.triplet ? "t" : ""}`);

  it("four 16ths land evenly and read as four 16ths", () => {
    const notes = run(0, [0.25, 0.25, 0.25, 0.25]);
    expect(notes.map((n) => n.start / 0.5)).toEqual([0, 0.25, 0.5, 0.75].map((x) => expect.closeTo(x, 5)));
    expect(read(notes)).toEqual(["16", "16", "16", "16"]);
  });
  it("an eighth then two 16ths reads that way", () => {
    expect(read(run(0, [0.5, 0.25, 0.25]))).toEqual(["8", "16", "16"]);
  });
  it("swung eighths still swing", () => {
    const notes = run(0, [0.5, 0.5, 0.5, 0.5]);
    expect(notes[1].start / 0.5).toBeCloseTo(sw);
    expect(read(notes)).toEqual(["8", "8", "8", "8"]);
  });
});

describe("ties", () => {
  // From 0 at 120 BPM: a beat is 0.5 s; 16ths every 0.125 s.
  const q = (pitch: number, start: number, end: number) => ({ pitch, start, end, velocity: 90 });
  const g: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
  const read = (notes: TimedNote[]) =>
    buildScore(notes, g, 60, "swing8", "single", "auto").staves[0].sheet.measures[0].values.filter((v) => v.pitches).map((v) => `${v.pitches![0]}:${v.duration}${v.tieNext ? "~" : ""}`);
  // A quarter on beat 1, four 16ths on beat 2.
  const line = (first16: number) => [q(70, 0, 0.48), q(first16, 0.5, 0.615), q(73, 0.625, 0.74), q(71, 0.75, 0.865), q(67, 0.875, 0.99)];

  it("joins the next note when it's the same pitch", () => {
    const notes = line(70);
    const r = tieNote(notes, notes[0], 0.5, 1); // palette: a quarter
    expect(r.notes).toHaveLength(4);
    expect(r.note).toMatchObject({ pitch: 70, start: 0 });
    expect(r.end).toBeCloseTo(0.625);
    expect(read(r.notes)).toEqual(["70:q~", "70:16", "73:16", "71:16", "67:16"]);
  });
  it("turns a next note of another pitch into the tied continuation, leaving the rest alone", () => {
    // B♭ quarter, then B♮ 16th: the palette is a quarter (from picking it), yet only the first 16th is taken.
    const notes = line(71);
    const r = tieNote(notes, notes[0], 0.5, 1);
    expect(read(r.notes)).toEqual(["70:q~", "70:16", "73:16", "71:16", "67:16"]);
    expect(r.end).toBeCloseTo(0.625);
  });
  it("over a rest holds for the palette's length, stopping at the next note", () => {
    const notes = [q(70, 0, 0.48), q(65, 0.75, 0.98)];
    expect(tieNote(notes, notes[0], 0.5, 1).end).toBeCloseTo(0.75);
    expect(tieNote(notes, notes[0], 0.5, 0.625).end).toBeCloseTo(0.625);
    expect(tieNote(notes, notes[0], 0.5, 1).notes).toHaveLength(2);
  });
  it("ties a whole chord", () => {
    const notes = [q(60, 0, 0.48), q(64, 0, 0.48), q(60, 0.5, 0.98), q(64, 0.5, 0.98)];
    const r = tieNote(notes, notes[1], 0.5, 1);
    expect(r.notes).toHaveLength(2);
    expect(r.notes.every((n) => n.end === 0.98)).toBe(true);
  });
});

describe("beam groups", () => {
  const g: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
  const eighths = (starts: number[]) => starts.map((s, i) => ({ pitch: 60 + i, start: s * 0.5, end: s * 0.5 + 0.2, velocity: 90 }));
  const groups = (notes: TimedNote[]) => {
    const vals = buildScore(notes, g, 60, "straight8", "single", "auto").staves[0].sheet.measures[0].values;
    return beamGroups(vals, 4, 4).filter((_, k) => vals[k].pitches);
  };
  it("four eighths in a half bar are one group", () => {
    expect(groups(eighths([0, 0.5, 1, 1.5]))).toEqual([0, 0, 0, 0]);
  });
  it("never across the middle of the bar", () => {
    expect(groups(eighths([1, 1.5, 2, 2.5]))).toEqual([1, 1, 2, 2]);
  });
  it("eight eighths make two groups of four", () => {
    expect(groups(eighths([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]))).toEqual([0, 0, 0, 0, 2, 2, 2, 2]);
  });
  it("a tied note's 16th beams with the 16ths of its beat", () => {
    // A quarter tied to a 16th (one note over 1¼ beats), then three 16ths on beat 2.
    const notes = [{ pitch: 70, start: 0, end: 0.615, velocity: 90 }, ...[0.625, 0.75, 0.875].map((s, i) => ({ pitch: 68 - i, start: s, end: s + 0.11, velocity: 90 }))];
    const vals = buildScore(notes, g, 60, "swing8", "single", "auto").staves[0].sheet.measures[0].values.filter((v) => v.pitches);
    expect(vals.map((v) => `${v.duration}@${v.beat}`)).toEqual(["q@0", "16@1", "16@1", "16@1", "16@1"]);
    expect(groups(notes)).toEqual([0, 1, 1, 1, 1]);
  });
  it("16ths keep to their beat", () => {
    const notes = [...eighths([0, 0.5]), ...[1, 1.25, 1.5, 1.75].map((s, i) => ({ pitch: 70 + i, start: s * 0.5, end: s * 0.5 + 0.1, velocity: 90 }))];
    expect(groups(notes)).toEqual([0, 0, 1, 1, 1, 1]);
  });
});
