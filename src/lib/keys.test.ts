import { describe, expect, it } from "vitest";
import { detectKey, keyName, spellIn, transposeFifths, vexKeySpec, xmlTranspose } from "./keys";

const name = (p: number, f: number, minor = false) => {
  const s = spellIn(p, f, minor);
  return `${s.step.toUpperCase()}${s.alter > 0 ? "#".repeat(s.alter) : "b".repeat(-s.alter)}${s.octave}`;
};

describe("spelling in a key", () => {
  it("spells scale notes as the key does", () => {
    expect([66, 61].map((p) => name(p, 2))).toEqual(["F#4", "C#4"]); // D major
    expect([70, 63].map((p) => name(p, -3))).toEqual(["Bb4", "Eb4"]); // E♭ major
    expect(name(65, 6)).toBe("E#4"); // F♯ major
    expect(name(71, -6)).toBe("Cb5"); // G♭ major: C♭5 sounds as B4
  });

  it("spells chromatic notes with sharps in sharp keys and flats otherwise", () => {
    expect(name(63, 1)).toBe("D#4"); // G major
    expect(name(63, 0)).toBe("Eb4"); // C major
    expect(name(66, -1)).toBe("Gb4"); // F major
  });

  it("keeps notes natural when it can", () => {
    expect(name(71, -1)).toBe("B4"); // B♮ in F, not C♭
    expect(name(64, -4)).toBe("E4"); // E♮ in A♭
  });

  it("raises a minor key's leading tone", () => {
    expect(name(61, -1, true)).toBe("C#4"); // D minor
    expect(name(66, -2, true)).toBe("F#4"); // G minor
    expect(name(61, -1)).toBe("Db4"); // F major
  });
});

describe("key detection", () => {
  const n = (pitch: number, start: number, len = 0.5) => ({ pitch, start, end: start + len, velocity: 80 });
  const line = (ps: number[]) => ps.map((p, i) => n(p, i * 0.5));

  it("finds a major key from a scale", () => {
    expect(detectKey(line([65, 67, 69, 70, 72, 74, 76, 77, 72, 65]))).toEqual({ fifths: -1, minor: false });
  });

  it("finds a minor key", () => {
    const k = detectKey(line([62, 65, 69, 62, 64, 65, 67, 69, 61, 62, 65, 62]));
    expect(k && keyName(k)).toBe("D minor");
  });

  it("needs a few notes", () => {
    expect(detectKey(line([60, 62]))).toBeNull();
  });
});

describe("transposing instruments", () => {
  it("moves the key signature", () => {
    expect(transposeFifths(-1, 2)).toBe(1); // F concert → G for B♭ instruments
    expect(transposeFifths(-3, 9)).toBe(0); // E♭ concert → C for alto
    expect(transposeFifths(0, 14)).toBe(2); // C concert → D for tenor
    expect(transposeFifths(4, 2)).toBe(-6); // E concert → G♭, not F♯
  });

  it("names keys for VexFlow and writes MusicXML transpose", () => {
    expect(vexKeySpec(-2)).toBe("Bb");
    expect(xmlTranspose(2)).toBe("<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>");
    expect(xmlTranspose(14)).toContain("<octave-change>-1</octave-change>");
    expect(xmlTranspose(0)).toBeNull();
  });
});
