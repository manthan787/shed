import { describe, expect, it } from "vitest";
import { advance, clear, keyAccidental, letterPitch, pitchAtStaff, setLength, snapTime, writeNote } from "./edit";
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
