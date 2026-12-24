import { describe, expect, it } from "vitest";
import { notesIn, Recorder, spanOf, takesFromHeard } from "./licks";

describe("Recorder", () => {
  it("collects notes into a take on finish", () => {
    const takes: number[][] = [];
    const r = new Recorder((notes) => takes.push(notes.map((n) => n.pitch)));
    r.noteOn(60, 90, 1.0);
    r.noteOff(60, 1.2);
    r.noteOn(62, 90, 1.3);
    r.noteOff(62, 1.5);
    r.finish();
    expect(takes).toEqual([[60, 62]]);
  });

  it("starts a new take when the cycle wraps", () => {
    const takes: number[][] = [];
    const r = new Recorder((notes) => takes.push(notes.map((n) => n.pitch)));
    r.setLoopEnd(4);
    r.noteOn(60, 90, 2.0);
    r.noteOff(60, 2.5);
    r.noteOn(64, 90, 3.8); // held across the loop boundary
    r.noteOn(67, 90, 2.05); // time jumped back: second pass
    r.noteOff(67, 2.4);
    r.finish();
    expect(takes).toEqual([[60, 64], [67]]);
  });
});

describe("helpers", () => {
  const n = (start: number, end: number) => ({ pitch: 60, start, end, velocity: 90 });
  it("clips notes to a region", () => {
    expect(notesIn([n(0, 1), n(1.5, 3), n(5, 6)], { start: 0.5, end: 2 })).toEqual([n(0.5, 1), n(1.5, 2)]);
  });
  it("finds the span", () => {
    expect(spanOf([n(1, 2), n(3, 4)], 0)).toEqual({ start: 1, end: 4 });
    expect(spanOf([])).toBeNull();
  });
});

describe("takes from the microphone", () => {
  it("makes one take per pass and marks unclear pitches", () => {
    const heard = [
      { start: 1, end: 1.2, pitch: 62, velocity: 90, pass: 0 },
      { start: 1.3, end: 1.5, pitch: null, velocity: 80, pass: 0 },
      { start: 1.02, end: 1.2, pitch: 62, velocity: 90, pass: 1 },
    ];
    const takes = takesFromHeard(heard);
    expect(takes).toHaveLength(2);
    expect(takes[0].notes[1]).toMatchObject({ pitch: 62, unpitched: true });
    expect(takes[1].notes[0].unpitched).toBeUndefined();
    expect(takes.map((t) => t.pass)).toEqual([0, 1]);
  });
});
