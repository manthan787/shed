import { describe, expect, it } from "vitest";
import {
  anchorGrid,
  divisionFits,
  divisionsBetween,
  divisionsPerBeat,
  beatsBetween,
  fitTaps,
  guessGrid,
  makeDownbeat,
  positionAt,
  retime,
  splitAt,
  splitSection,
  startBarAt,
  type Grid,
} from "./grid";

const seg = (start: number, bpm: number, beats = 4, unit = 4, id = `s${start}`) => ({ id, start, bpm, beats, unit });

describe("beat grid", () => {
  it("lists beats with bar numbers", () => {
    const g: Grid = [seg(1, 120)];
    const b = beatsBetween(g, 0, 3.1, 100);
    expect(b.map((x) => x.time)).toEqual([1, 1.5, 2, 2.5, 3]);
    expect(b.map((x) => `${x.bar}.${x.beat}`)).toEqual(["1.1", "1.2", "1.3", "1.4", "2.1"]);
  });

  it("continues bar numbers across a change of metre", () => {
    // Two bars of 4/4 at 120 (4 s), then 3/4 at 180.
    const g: Grid = [seg(0, 120), seg(4, 180, 3)];
    expect(positionAt(g, 4, 100)).toMatchObject({ bar: 3, beat: 1 });
    expect(positionAt(g, 4 + 3 * (60 / 180), 100)).toMatchObject({ bar: 4, beat: 1 });
    expect(positionAt(g, -1, 100)).toBeNull();
  });

  it("counts a partial bar before a change", () => {
    // 4/4 at 120, but the change comes after 1.5 bars.
    const g: Grid = [seg(0, 120), seg(3, 120)];
    expect(positionAt(g, 3, 100)).toMatchObject({ bar: 3, beat: 1 });
  });

  it("fits taps, tolerating a missed tap and a stray one", () => {
    const p = 60 / 168;
    const taps = [0, 1, 2, 4, 5, 6, 7].map((i) => 10 + i * p + (i % 2 ? 0.008 : -0.006));
    taps.splice(4, 0, 10 + 3.5 * p); // stray tap between beats
    const fit = fitTaps(taps)!;
    expect(60 / fit.period).toBeCloseTo(168, 0);
    expect(fit.first).toBeCloseTo(10, 1);
    expect(fitTaps([1, 2, 3])).toBeNull();
  });

  it("starts a grid with the tapped beat as a downbeat", () => {
    const g = retime([], 2.0, 0.5, 100);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ start: 2, bpm: 120, beats: 4 });
  });

  it("retiming keeps which beat of the bar the anchor was", () => {
    // 4/4 at 120 from 0: the beat at 11.5 s is bar 6 beat 4.
    const g: Grid = [seg(0, 120)];
    const out = retime(g, 11.5, 60 / 126, 100);
    expect(out[0].bpm).toBeCloseTo(126, 1);
    expect(positionAt(out, 11.5, 100)).toMatchObject({ beat: 4 });
  });

  it("retiming just before the grid moves the first segment instead of adding one", () => {
    const g: Grid = [seg(0.5, 270)];
    const out = retime(g, 0.08, 60 / 89, 100);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ start: 0.08, bpm: 89 });
  });

  it("gives a section its own tempo and restores it after", () => {
    const g: Grid = [seg(0, 120)];
    const { grid, id } = splitSection(g, 8, 16, 100);
    expect(grid.map((s) => s.start)).toEqual([0, 8, 16]);
    expect(grid.find((s) => s.id === id)!.start).toBe(8);
    // A section boundary slightly off the beat snaps to it.
    expect(splitAt(g, 8.1, 100).grid[1].start).toBe(8);
  });

  it("moves the downbeat", () => {
    const g: Grid = [seg(2, 120)];
    // Make 3.0 s (beat 3) a downbeat: the first segment grows backwards.
    const out = makeDownbeat(g, 3.0, 100);
    expect(positionAt(out, 3.0, 100)).toMatchObject({ beat: 1 });
    expect(out[0].start).toBeCloseTo(1, 6);
  });
});

describe("guessGrid", () => {
  it("finds the beat of a steady line", () => {
    // Eighths at 96 BPM from 3.2 s, with a little human jitter.
    const p = 60 / 96;
    const notes = Array.from({ length: 24 }, (_, i) => ({ start: 3.2 + (i * p) / 2 + (i % 3 === 0 ? 0.008 : -0.006) }));
    const g = guessGrid(notes);
    expect(g).toHaveLength(1);
    expect(g[0].bpm).toBeGreaterThan(93);
    expect(g[0].bpm).toBeLessThan(99);
    expect(Math.abs(g[0].start - 3.2)).toBeLessThan(0.03);
  });

  it("needs a few notes", () => {
    expect(guessGrid([{ start: 1 }, { start: 2 }])).toEqual([]);
  });
});

describe("anchorGrid", () => {
  // 120 BPM 4/4 from 1 s: beats every 0.5 s, bars every 2 s.
  const g: Grid = [seg(1, 120)];

  it("starts bar 1 on the song's beat nearest the cycle's start, keeping the tempo", () => {
    // 4.2 s is off the song's beat (beats at 4.0, 4.5): the take was played on the song's beat, so bar 1 is at 4.0.
    const a = anchorGrid(g, 4.2, 4.25, 60);
    expect(a).toHaveLength(1);
    expect(a[0].start).toBeCloseTo(4);
    expect(a[0].bpm).toBe(120);
    expect(positionAt(a, 4, 60)).toMatchObject({ bar: 1, beat: 1 });
    expect(positionAt(a, 4.5, 60)).toMatchObject({ bar: 1, beat: 2 });
  });

  it("starts exactly at a bar pinned in the tempo map at the cycle's start (a new sheet)", () => {
    const pinned = startBarAt(g, 4.2);
    const a = anchorGrid(pinned, 4.2, 4.2, 60);
    expect(a[0].start).toBeCloseTo(4.2);
    expect(positionAt(a, 4.2, 60)).toMatchObject({ bar: 1, beat: 1 });
  });

  it("puts whole bars in front for notes before the cycle", () => {
    const a = anchorGrid(g, 4, 3.4, 60);
    expect(a[0].start).toBeCloseTo(2);
    expect(positionAt(a, 4, 60)).toMatchObject({ bar: 2, beat: 1 });
  });

  it("keeps later tempo changes and drops earlier ones", () => {
    const a = anchorGrid([seg(0, 100), seg(1, 120), seg(20, 90)], 4, 4, 60);
    expect(a.map((s) => s.start)).toEqual([4, 20]);
  });

  it("leaves the grid alone outside it", () => {
    expect(anchorGrid(g, 0.2, 0.2, 60)).toBe(g);
  });
});

describe("grid divisions", () => {
  it("reads the note value against the beat unit", () => {
    expect(divisionsPerBeat("1/16", 4, 200)).toBe(4);
    expect(divisionsPerBeat("1/8t", 4, 200)).toBe(3);
    expect(divisionsPerBeat("1/16t", 4, 200)).toBe(6);
    expect(divisionsPerBeat("1/4", 4, 200)).toBe(1);
    expect(divisionsPerBeat("1/16", 8, 200)).toBe(2);
  });

  it("divides as finely as there's room for on auto", () => {
    expect(divisionsPerBeat("auto", 4, 80)).toBe(4);
    expect(divisionsPerBeat("auto", 4, 40)).toBe(2);
    expect(divisionsPerBeat("auto", 4, 20)).toBe(1);
  });

  it("steps a crowded division down instead of dropping it", () => {
    expect(divisionsPerBeat("1/16", 4, 12)).toBe(2);
    expect(divisionsPerBeat("1/16", 4, 6)).toBe(1);
    expect(divisionsPerBeat("1/16t", 4, 20)).toBe(3);
    expect(divisionFits("1/16", 4, 12)).toBe(false);
    expect(divisionFits("1/16", 4, 40)).toBe(true);
  });

  it("puts lines between the beats, including the first partial beat", () => {
    // 120 BPM from 0: beats every 0.5 s; 1/8 adds the offbeats.
    const lines = divisionsBetween([seg(0, 120)], 0.6, 2, 60, "1/8", 400);
    expect(lines.map((t) => +t.toFixed(3))).toEqual([0.75, 1.25, 1.75]);
  });
});

describe("startBarAt", () => {
  const g: Grid = [seg(1, 120)];
  it("starts a bar exactly at an off-beat time, keeping the tempo", () => {
    const a = startBarAt(g, 4.2);
    expect(a.map((s) => s.start)).toEqual([1, 4.2]);
    expect(a[1].bpm).toBe(120);
    expect(positionAt(a, 4.2, 60)).toMatchObject({ beat: 1 });
    expect(positionAt(a, 4.7, 60)).toMatchObject({ beat: 2 });
  });
  it("leaves the grid alone before it or where a segment starts", () => {
    expect(startBarAt(g, 0.5)).toBe(g);
    expect(startBarAt(g, 1.01)[0]).toMatchObject({ start: 1, pinned: true });
  });
  it("keeps that bar's start when the tempo is tapped", () => {
    const a = startBarAt(g, 4.2);
    // Taps a little off the bar start, at 100 BPM.
    const r = retime(a, 4.35, 0.6, 60);
    expect(r[1].start).toBe(4.2);
    expect(r[1].bpm).toBe(100);
    // The first tap a little before the bar still retimes that bar.
    const e = retime(a, 4.1, 0.6, 60);
    expect(e[1]).toMatchObject({ start: 4.2, bpm: 100 });
    expect(e[0].bpm).toBe(120);
  });
});
