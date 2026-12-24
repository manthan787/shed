import { describe, expect, it } from "vitest";
import { clickTimes, defaultClick } from "./metronome";
import type { Grid } from "./grid";

const g: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
const at = (cs: { time: number; level: number }[]) => cs.map((c) => [Math.round(c.time * 1000) / 1000, c.level]);

describe("metronome", () => {
  it("clicks every beat with an accented downbeat", () => {
    expect(at(clickTimes(g, 2, defaultClick()))).toEqual([
      [0, 2],
      [0.5, 1],
      [1, 1],
      [1.5, 1],
    ]);
  });

  it("swings the offbeat eighths", () => {
    const cs = clickTimes(g, 1, { ...defaultClick(), sub: "swing8", swing: 0.66 });
    expect(at(cs)).toEqual([
      [0, 2],
      [0.33, 0],
      [0.5, 1],
      [0.83, 0],
    ]);
  });

  it("plays 16ths and triplets between the beats", () => {
    expect(clickTimes(g, 0.5, { ...defaultClick(), sub: "16" }).filter((c) => c.level === 0)).toHaveLength(3);
    expect(clickTimes(g, 0.5, { ...defaultClick(), sub: "triplet" }).filter((c) => c.level === 0)).toHaveLength(2);
  });

  it("clicks only on 2 and 4, unaccented", () => {
    expect(at(clickTimes(g, 2, { ...defaultClick(), pattern: "backbeat" }))).toEqual([
      [0.5, 1],
      [1.5, 1],
    ]);
  });

  it("clicks only downbeats", () => {
    expect(at(clickTimes(g, 4, { ...defaultClick(), pattern: "downbeat" }))).toEqual([
      [0, 2],
      [2, 2],
    ]);
  });
});
