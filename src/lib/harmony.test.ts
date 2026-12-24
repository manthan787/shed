import { describe, expect, it } from "vitest";
import { chordSpans, chordsFromChroma, chordsFromNotes, guessChord, hasVoicings, replaceChords, tidyChord, transposeChord } from "./harmony";
import { nameChord } from "./chords";
import { harmonyXml } from "./notation";
import type { Grid } from "./grid";

const frame = (pcs: number[], bass: number[] = [], w: Record<number, number> = {}) => ({
  treble: Array.from({ length: 12 }, (_, i) => (pcs.includes(i) ? (w[i] ?? 1) : 0.08)),
  bass: Array.from({ length: 12 }, (_, i) => (bass.includes(i) ? 1 : 0.05)),
});

describe("guessChord", () => {
  it("names common jazz chords", () => {
    expect(guessChord(frame([2, 5, 9, 0], [2]))?.name).toBe("Dm7");
    expect(guessChord(frame([7, 11, 2, 5], [7]))?.name).toBe("G7");
    expect(guessChord(frame([0, 4, 7, 11], [0]))?.name).toBe("Cmaj7");
    expect(guessChord(frame([11, 2, 5, 9], [11]))?.name).toBe("Bm7♭5");
  });

  it("uses the bass to choose between readings that share notes", () => {
    // A C E G: Am7 with A in the bass, C6 with C in the bass.
    expect(guessChord(frame([9, 0, 4, 7], [9]))?.name).toBe("Am7");
    expect(guessChord(frame([0, 4, 7, 9], [0]))?.name).toBe("C6");
  });

  it("writes slash chords when the bass is on another chord tone", () => {
    expect(guessChord(frame([0, 4, 7], [7]))?.name).toBe("C/G");
  });

  it("gives up on silence or noise", () => {
    expect(guessChord({ treble: new Array(12).fill(0), bass: new Array(12).fill(0) })).toBeNull();
    expect(guessChord({ treble: new Array(12).fill(1), bass: new Array(12).fill(1) })).toBeNull();
  });
});

describe("spans and merging", () => {
  const grid: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
  it("splits 4/4 into half bars", () => {
    expect(chordSpans(grid, 0, 4, 10)).toEqual([[0, 1], [1, 2], [2, 3], [3, 4]]);
  });
  it("merges repeats", () => {
    const f = frame([2, 5, 9, 0], [2]);
    const out = chordsFromChroma([[0, 1], [1, 2], [2, 3]], [f, f, frame([7, 11, 2, 5], [7])]);
    expect(out.map((c) => [c.time, c.name])).toEqual([[0, "Dm7"], [2, "G7"]]);
  });
  it("replaces only inside the range", () => {
    const keep = { id: "k", time: 10, name: "F" };
    const out = replaceChords([{ id: "x", time: 1, name: "C" }, keep], 0, 5, [{ id: "n", time: 2, name: "D" }]);
    expect(out.map((c) => c.name)).toEqual(["D", "F"]);
  });
});

describe("tidyChord", () => {
  it("turns typed names into chart spellings", () => {
    expect(tidyChord("bb7")).toBe("B♭7");
    expect(tidyChord("F#m7b5")).toBe("F♯m7♭5");
    expect(tidyChord("Cdim7")).toBe("C°7");
    expect(tidyChord("Eb-7")).toBe("E♭m7");
    expect(tidyChord("C7b9/Bb")).toBe("C7♭9/B♭");
    expect(tidyChord("  ")).toBe("");
  });
});

describe("transposing and exporting chords", () => {
  it("moves roots and slash basses", () => {
    expect(transposeChord("B♭7", 2, false)).toBe("C7");
    expect(transposeChord("E♭maj7/G", 9, true)).toBe("Cmaj7/E");
    expect(transposeChord("Dm7♭5", 2, true)).toBe("Em7♭5");
  });
  it("writes MusicXML harmony", () => {
    expect(harmonyXml("B♭m7/F")).toBe('<harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind text="m7">minor-seventh</kind><bass><bass-step>F</bass-step></bass></harmony>');
    expect(harmonyXml("C7♭9")).toContain('<kind text="7♭9">other</kind>');
    expect(harmonyXml("nope")).toBeNull();
  });
});

describe("chords from played notes", () => {
  const n = (pitch: number, start: number, end: number) => ({ pitch, start, end });
  it("names each span's voicing and merges repeats", () => {
    const notes = [
      // Dm7 (rootless: F A C E over D), then G7, then G7 again, then a lone melody note
      n(38, 0, 1.9), n(53, 0, 1.9), n(57, 0, 1.9), n(60, 0, 1.9), n(64, 0.5, 0.7),
      n(43, 2, 3.9), n(53, 2, 3.9), n(59, 2, 3.9), n(64, 2, 3.9),
      n(43, 4, 5.9), n(53, 4, 5.9), n(59, 4, 5.9), n(64, 4, 5.9),
      n(72, 6, 7.9),
    ];
    const spans: [number, number][] = [[0, 2], [2, 4], [4, 6], [6, 8]];
    const got = chordsFromNotes(spans, notes, nameChord).map((c) => [c.time, c.name]);
    expect(got[0]).toEqual([0, "Dm7"]);
    expect(got[1][0]).toBe(2);
    expect(got[1][1]).toMatch(/^G/);
    expect(got).toHaveLength(2);
  });

  it("tells voicings from a single line", () => {
    expect(hasVoicings([n(60, 0, 0.4), n(62, 0.5, 0.9), n(64, 1, 1.4)])).toBe(false);
    expect(hasVoicings([n(50, 0, 1), n(53, 0, 1), n(57, 0, 1), n(43, 1, 2), n(47, 1, 2), n(53, 1, 2)])).toBe(true);
  });
});
