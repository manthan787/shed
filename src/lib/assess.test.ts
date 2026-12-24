import { describe, expect, it } from "vitest";
import { assess, referenceFor, timingSummary } from "./assess";
import type { Grid } from "./grid";

const n = (pitch: number, start: number, len = 0.2) => ({ pitch, start, end: start + len, velocity: 90 });

describe("assess", () => {
  const ref = [n(60, 1), n(62, 1.5), n(64, 2), n(65, 2.5)];

  it("scores a perfect take", () => {
    const a = assess(ref, ref, { speed: 1 });
    expect(a.hits).toBe(4);
    expect(a.meanMs).toBe(0);
    expect(a.results.every((r) => r.verdict === "good")).toBe(true);
  });

  it("reports late, early, wrong, missed and extra notes", () => {
    const played = [n(60, 1.02), n(62, 1.41), n(63, 2.01), n(70, 3)];
    const a = assess(ref, played, { speed: 1, window: 0.15 });
    expect(a.results.map((r) => r.verdict)).toEqual(["good", "off", "wrong", "missed"]);
    expect(a.results[0].offsetMs).toBe(20);
    expect(a.results[1].offsetMs).toBe(-90);
    expect(a.extras).toEqual([3]);
    expect(a.playedVerdicts).toEqual(["good", "off", "wrong", "extra"]);
    expect(a.hits).toBe(2);
  });

  it("converts to felt time at a slower speed and applies calibration", () => {
    const a = assess([n(60, 1)], [n(60, 1.03)], { speed: 0.5, calibrationMs: 10 });
    expect(a.results[0].offsetMs).toBe(50);
  });

  it("pairs chords note for note", () => {
    const chord = [n(60, 1), n(64, 1), n(67, 1)];
    const a = assess(chord, [n(67, 1.01), n(60, 1.0), n(64, 1.02)], { speed: 1 });
    expect(a.hits).toBe(3);
  });

  it("measures your swing against the record's", () => {
    const grid: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
    const at = (beats: number[], r: number) => beats.flatMap((b) => [n(60, b * 0.5), n(62, (b + r) * 0.5)]);
    const a = assess(at([0, 1, 2, 3], 0.66), at([0, 1, 2, 3], 0.58), { speed: 1, grid, window: 0.2 });
    expect(a.refSwing).toBeCloseTo(0.66, 2);
    expect(a.swing).toBeCloseTo(0.58, 2);
  });

  it("describes timing in words", () => {
    const a = assess(ref, ref.map((x) => ({ ...x, start: x.start + 0.025 })), { speed: 1 });
    expect(timingSummary(a)).toBe("25 ms behind, very steady.");
  });
});

describe("referenceFor", () => {
  const lick = (id: string, start: number, end: number) => ({ id, notes: [], region: { start, end } });
  it("picks the lick the take overlaps most", () => {
    const take = [n(60, 10), n(62, 13)];
    expect(referenceFor(take, [lick("a", 0, 9), lick("b", 9.5, 14), lick("c", 12.9, 20)])?.id).toBe("b");
    expect(referenceFor(take, [lick("a", 0, 9)])).toBeNull();
  });
});

describe("microphone takes", () => {
  const ref = [60, 62, 64].map((pitch, i) => ({ pitch, start: i * 0.5, end: i * 0.5 + 0.4, velocity: 80 }));
  it("counts an unclear pitch for timing, and an octave slip as right with octaveFree", () => {
    const played = [
      { ...ref[0], pitch: 72 }, // an octave up
      { ...ref[1], start: 0.52, unpitched: true },
      { ...ref[2], pitch: 65 }, // really wrong
    ];
    const a = assess(ref, played, { speed: 1, octaveFree: true });
    expect(a.results.map((r) => r.verdict)).toEqual(["good", "good", "wrong"]);
    expect(assess(ref, played, { speed: 1 }).results[0].verdict).toBe("wrong");
  });
});
