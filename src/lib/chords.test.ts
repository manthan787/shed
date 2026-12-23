import { describe, expect, it } from "vitest";
import { nameChord, noteName } from "./chords";

// MIDI helpers: C4 = 60.
const C = 60, Db = 61, D = 62, Eb = 63, E = 64, F = 65, Gb = 66, G = 67, Ab = 68, A = 69, Bb = 70, B = 71;
const up = (n: number) => n + 12;
const down = (n: number) => n - 12;

describe("noteName", () => {
  it("names notes with octave", () => {
    expect(noteName(60)).toBe("C4");
    expect(noteName(70)).toBe("B♭4");
    expect(noteName(21)).toBe("A0");
  });
});

describe("nameChord", () => {
  const cases: [string, number[]][] = [
    ["C", [C, E, G]],
    ["Cm", [C, Eb, G]],
    ["Cmaj7", [C, E, G, B]],
    ["C7", [C, E, G, Bb]],
    ["Cm7", [C, Eb, G, Bb]],
    ["Cm7♭5", [C, Eb, Gb, Bb]],
    ["C°7", [C, Eb, Gb, A]],
    ["C6", [C, E, G, A]],
    ["Cmaj9", [C, E, G, B, up(D)]],
    ["Dm9", [D, F, A, up(C), up(E)]],
    ["G13", [down(G), B, up(F), up(A), up(E)]],
    ["C7(♭9)", [C, E, G, Bb, up(Db)]],
    ["C7(♯9)", [C, E, Bb, up(Eb)]],
    ["C7sus4", [C, F, G, Bb]],
    ["C/E", [down(E), G, up(C)]],
    ["C+", [C, E, Ab]],
    ["C5", [C, G]],
  ];
  for (const [name, notes] of cases) {
    it(name, () => expect(nameChord(notes)).toBe(name));
  }

  it("handles single notes and empty input", () => {
    expect(nameChord([])).toBeNull();
    expect(nameChord([A, up(A)])).toBe("A");
  });

  it("names dyads as intervals", () => {
    expect(nameChord([C, E])).toBe("C–E (M3)");
  });
});

describe("more voicings", () => {
  it.each([
    ["C6/9", [C, E, G, A, up(D)]],
    ["Cadd9", [C, E, G, up(D)]],
    ["Am7/G", [down(G), A, up(C), up(E)]],
    ["E♭maj7", [Eb, G, Bb, up(D)]],
    ["F7(♯11)", [down(F), A, up(Eb), up(B)]],
  ])("%s", (name, notes) => expect(nameChord(notes as number[])).toBe(name));
});
