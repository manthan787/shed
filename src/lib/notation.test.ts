import { describe, expect, it } from "vitest";
import { buildSheet, measureSwing, spell, toMusicXml, vexKey, type NoteValue } from "./notation";
import type { Grid } from "./grid";

// 4/4 at 120 BPM from 0 s: a beat is 0.5 s, a bar 2 s.
const grid: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
const n = (pitch: number, start: number, end: number) => ({ pitch, start, end, velocity: 90 });
const rhythm = (vs: NoteValue[]) => vs.map((v) => `${v.pitches ? "" : "r"}${v.duration}${".".repeat(v.dots)}${v.triplet ? "t" : ""}${v.tieNext ? "~" : ""}`).join(" ");

describe("notation", () => {
  it("writes swung eighths as plain eighths", () => {
    // Long-short pairs: onsets at 0 and 2/3 of each beat.
    const notes = [];
    for (let b = 0; b < 4; b++) {
      notes.push(n(60 + b, b * 0.5, b * 0.5 + 0.3));
      notes.push(n(62 + b, b * 0.5 + 0.333, b * 0.5 + 0.48));
    }
    const sheet = buildSheet(notes, grid, 100, "swing8");
    expect(sheet.measures).toHaveLength(1);
    expect(rhythm(sheet.measures[0].values)).toBe("8 8 8 8 8 8 8 8");
    expect(sheet.swing).toBeCloseTo(0.667, 1);
  });

  it("fills rests and ties a note across the bar line", () => {
    // Rest for beat 1, then a note from beat 2 to beat 2 of the next bar.
    const sheet = buildSheet([n(67, 0.5, 2.5)], grid, 100, "straight8");
    expect(sheet.measures).toHaveLength(2);
    // Beat 2 to the bar end crosses the middle of the bar: tied quarters.
    expect(rhythm(sheet.measures[0].values)).toBe("rq q~ h~");
    expect(rhythm(sheet.measures[1].values)).toBe("q rq rh");
  });

  it("ties an anticipation across the beat", () => {
    // "And" of 1 for a beat and a half: eighth tied to a quarter.
    const sheet = buildSheet([n(64, 0.25, 1.0)], grid, 100, "straight8");
    expect(rhythm(sheet.measures[0].values)).toBe("r8 8~ q rh");
  });

  it("groups triplets", () => {
    const notes = [0, 1, 2].map((k) => n(60 + k, k / 6, k / 6 + 0.15));
    const sheet = buildSheet(notes, grid, 100, "triplet");
    expect(rhythm(sheet.measures[0].values).startsWith("8t 8t 8t")).toBe(true);
  });

  it("merges simultaneous notes into a chord", () => {
    const sheet = buildSheet([n(60, 0, 0.5), n(64, 0.01, 0.5), n(67, 0, 0.5)], grid, 100, "straight8");
    expect(sheet.measures[0].values[0].pitches).toEqual([60, 64, 67]);
  });

  it("spells with flats", () => {
    expect(spell(70)).toEqual({ step: "b", alter: -1, octave: 4 });
    expect(vexKey(61)).toBe("db/4");
  });

  it("needs a few offbeats to measure swing", () => {
    expect(measureSwing([0, 1, 2])).toBeNull();
    expect(measureSwing([0.6, 1.6, 2.62, 3])).toBeCloseTo(0.6, 2);
  });

  it("exports MusicXML", () => {
    const sheet = buildSheet([n(67, 0.5, 2.5)], grid, 100, "straight8");
    const xml = toMusicXml(sheet, "Lick & riff", "treble");
    expect(xml).toContain("<score-partwise");
    expect(xml).toContain("Lick &amp; riff");
    expect((xml.match(/<measure /g) ?? []).length).toBe(2);
    expect(xml).toContain('<tie type="start"/>');
    expect((xml.match(/<note>/g) ?? []).length).toBe((xml.match(/<\/note>/g) ?? []).length);
  });
});
