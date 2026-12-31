import { anchorGrid } from "./grid";
import { describe, expect, it } from "vitest";
import { beamsOf, buildScore, buildSheet, measureSwing, spell, splitHands, toMusicXml, vexKey, type NoteValue } from "./notation";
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
    const sheet = buildSheet(notes, grid, 100, "swing8");
    expect(rhythm(sheet.measures[0].values).startsWith("8t 8t 8t")).toBe(true);
  });

  it("writes quarter-note triplets across two beats", () => {
    // Three notes in beats 1–2, each 2/3 of a beat (beat = 0.5 s).
    const q = 1 / 3;
    const notes = [0, 1, 2].map((k) => n(60 + k, k * q, k * q + q - 0.03));
    for (const feel of ["straight8", "swing8"] as const) {
      const sheet = buildSheet(notes, grid, 100, feel);
      expect(rhythm(sheet.measures[0].values)).toBe("qt qt qt rh");
      expect(new Set(sheet.measures[0].values.slice(0, 3).map((v) => v.beat)).size).toBe(1);
    }
  });

  it("shows a note written as a triplet as one before its group is complete", () => {
    const q = 1 / 3;
    const quarter = { ...n(60, 0, q - 0.03), triplet: true as const };
    // Alone, a ⅔-beat note would read as a swung eighth.
    expect(rhythm(buildSheet([{ ...quarter, triplet: undefined }], grid, 100, "swing8").measures[0].values)).toBe("8 r8 rq rh");
    expect(rhythm(buildSheet([quarter], grid, 100, "swing8").measures[0].values)).toBe("qt rht rh");
    const eighth = { ...n(60, 0, q / 2 - 0.02), triplet: true as const };
    expect(rhythm(buildSheet([eighth], grid, 100, "straight8").measures[0].values)).toBe("8t rqt rq rh");
  });

  it("starts a quarter triplet on beat 2 after eighths", () => {
    const q = 1 / 3;
    const notes = [n(60, 0, 0.2), n(62, 0.25, 0.45), ...[0, 1, 2].map((k) => n(64 + k, 0.5 + k * q, 0.5 + k * q + q - 0.03))];
    const sheet = buildSheet(notes, grid, 100, "straight8");
    expect(rhythm(sheet.measures[0].values)).toBe("8 8 qt qt qt rq");
  });

  it("keeps a swung anticipation held over the beat as eighths, not a quarter triplet", () => {
    // Beat 1, then the swung "and" held to beat 3.
    const notes = [n(60, 0, 0.3), n(62, 1 / 3, 0.97)];
    const sheet = buildSheet(notes, grid, 100, "swing8");
    expect(rhythm(sheet.measures[0].values)).toBe("8 8~ q rh");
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

  it("measures swing from eighth pairs only, not 16ths", () => {
    // Two 16ths and an eighth on every beat: no swung offbeats at all.
    expect(measureSwing([0, 0.25, 0.5, 1, 1.25, 1.5, 2, 2.25, 2.5])).toBeNull();
    // Swung pairs among 16ths: the 16ths don't pull the ratio down.
    expect(measureSwing([0, 0.66, 1, 1.25, 1.5, 2, 2.66, 3, 3.25, 3.5, 4, 4.68])).toBeCloseTo(0.66, 2);
  });

  it("keeps swung eighths plain in a line full of 16ths", () => {
    // Bebop-ish: 16th pairs then an eighth, with two swung pairs among them.
    const at = [0, 0.25, 0.5, 1, 1.25, 1.5, 2, 2.68, 3, 3.25, 3.5, 4, 4.25, 4.5, 5, 5.68, 6];
    const notes = at.map((b, i) => n(60 + (i % 7), b * 0.5, ((at[i + 1] ?? b + 1) - 0.05) * 0.5));
    const sheet = buildSheet(notes, grid, 100, "swing8");
    expect(sheet.measures.flatMap((m) => m.values).some((v) => v.triplet)).toBe(false);
    expect(rhythm(sheet.measures[0].values)).toBe("16 16 8 16 16 8 8 8 16 16 8");
  });

  it("writes to a fixed grid resolution", () => {
    // Four 16ths, then a swung eighth pair, then a quarter.
    const at = [0, 0.25, 0.5, 0.75, 1, 1.66, 2];
    const notes = at.map((b, i) => n(60 + i, b * 0.5, ((at[i + 1] ?? b + 1) - 0.03) * 0.5));
    const rh = (res: "auto" | "4" | "8" | "8t" | "16") => rhythm(buildSheet(notes, grid, 100, "swing8", undefined, res).measures[0].values);
    expect(rh("auto")).toBe("16 16 16 16 8 8 q rq");
    expect(rh("16")).toBe("16 16 16 16 8 8 q rq");
    // On 8ths the 16ths collapse into eighths (chords where two land together).
    expect(rh("8")).toBe("8 8 8 8 q rq");
    expect(rh("8t").split(" ").every((v) => v.includes("t") || v.startsWith("r") || v === "q")).toBe(true);
    // On quarters a late offbeat goes to the next beat.
    expect(rh("4")).toBe("q q q rq");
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

describe("piano scores", () => {
  const g: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
  // Half-note shell voicings in the left hand under a quarter-note melody.
  const lh = [
    [50, 53, 57],
    [43, 47, 53],
  ].flatMap((ps, i) => ps.map((pitch) => ({ start: i * 1, end: i * 1 + 0.95, pitch, velocity: 70 })));
  const rh = [74, 72, 71, 69].map((pitch, i) => ({ start: i * 0.5, end: i * 0.5 + 0.45, pitch, velocity: 90 }));

  it("splits two hands onto a grand staff with aligned bars", () => {
    const score = buildScore([...lh, ...rh], g, 30, "straight8");
    expect(score.staves.map((s) => s.clef)).toEqual(["treble", "bass"]);
    const [r, l] = score.staves.map((s) => s.sheet);
    expect(r.measures.length).toBe(l.measures.length);
    expect(l.measures[0].values[0].pitches).toEqual([50, 53, 57]);
    expect(l.measures[0].values[0].duration).toBe("h");
  });

  it("keeps a single line on one staff", () => {
    expect(buildScore(rh, g, 30, "straight8").staves).toHaveLength(1);
    expect(splitHands(rh)).toBeNull();
  });

  it("writes two staves to MusicXML with a backup between them", () => {
    const xml = toMusicXml(buildScore([...lh, ...rh], g, 30, "straight8"), "Voicings", "treble");
    expect(xml).toContain("<staves>2</staves>");
    expect(xml).toContain('<clef number="2"><sign>F</sign>');
    expect(xml).toContain("<backup><duration>48</duration></backup>");
    expect(xml).toContain("<staff>2</staff>");
  });
});

describe("held notes under a melody", () => {
  const g: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
  // Right hand holds A–C–E for a whole bar while the melody moves in quarters; the left hand plays D.
  const notes = [
    ...[57, 60, 64].map((pitch) => ({ pitch, start: 0, end: 1.95, velocity: 60 })),
    ...[38, 45].map((pitch) => ({ pitch, start: 0, end: 1.95, velocity: 60 })),
    ...[77, 76, 74, 72].map((pitch, i) => ({ pitch, start: i * 0.5, end: i * 0.5 + 0.45, velocity: 90 })),
  ];

  it("writes the held chord as a second voice instead of cutting it short", () => {
    const right = buildScore(notes, g, 30, "straight8").staves[0];
    expect(right.sheet.measures[0].values.map((v) => v.pitches)).toEqual([[77], [76], [74], [72]]);
    expect(right.inner?.measures[0].values[0]).toMatchObject({ pitches: [57, 60, 64], duration: "w" });
  });

  it("exports the second voice with its own number and stems", () => {
    const xml = toMusicXml(buildScore(notes, g, 30, "straight8"), "Held", "treble");
    expect(xml).toContain("<voice>2</voice>");
    expect(xml).toContain("<voice>5</voice>");
    expect(xml).toContain("<stem>down</stem>");
  });
});

describe("rhythm found from the notes", () => {
  const g: Grid = [{ id: "a", start: 0, bpm: 60, beats: 4, unit: 4 }]; // one beat per second
  const at = (t: number, len = 0.2, pitch = 60) => ({ pitch, start: t, end: t + len, velocity: 80 });
  const rhythm = (vs: NoteValue[]) => vs.map((v) => `${v.pitches ? "" : "r"}${v.duration}${v.triplet ? "t" : ""}${v.dots ? "." : ""}`).join(" ");

  it("reads 8ths, 16ths and triplets beat by beat in one bar", () => {
    const notes = [
      at(0, 0.45), at(0.5, 0.45), // beat 1: two 8ths
      at(1, 0.22), at(1.25, 0.22), at(1.5, 0.22), at(1.75, 0.22), // beat 2: four 16ths
      at(2, 0.3), at(2.333, 0.3), at(2.667, 0.3), // beat 3: a triplet
      at(3, 0.95), // beat 4: a quarter
    ];
    const m = buildSheet(notes, g, 10, "straight8").measures[0];
    expect(rhythm(m.values)).toBe("8 8 16 16 16 16 8t 8t 8t q");
  });

  it("keeps swung 8ths as 8ths, not triplets", () => {
    const notes = [0, 0.66, 1, 1.66, 2, 2.66, 3, 3.66].map((t) => at(t, 0.3));
    const m = buildSheet(notes, g, 10, "swing8").measures[0];
    expect(m.values.every((v) => !v.triplet)).toBe(true);
    expect(m.values.filter((v) => v.pitches).length).toBe(8);
  });

  it("doesn't call a slightly late downbeat a 16th", () => {
    const m = buildSheet([at(0.04, 0.9), at(1.03, 0.9)], g, 10, "straight8").measures[0];
    expect(rhythm(m.values)).toBe("q q rh");
  });
});

describe("beams in MusicXML", () => {
  const v = (duration: string, beat: number, rest = false) => ({ pitches: rest ? null : [60], duration, dots: 0, triplet: false, tieNext: false, beat, time: 0, end: 0, quarters: 0 }) as NoteValue;
  it("beams eighths within a beat, broken by rests and beats", () => {
    expect(beamsOf([v("8", 0), v("8", 0), v("8", 1), v("8", 1, true), v("q", 2), v("8", 3)], 4)).toEqual([["begin"], ["end"], [], [], [], []]);
  });
  it("adds a second beam for 16ths, with a hook for a lone one", () => {
    expect(beamsOf([v("8", 0), v("16", 0), v("16", 0)], 4)).toEqual([["begin"], ["continue", "begin"], ["end", "end"]]);
    expect(beamsOf([v("8", 0), v("16", 0)], 4).map((b) => b.filter(Boolean))).toEqual([["begin"], ["end", "backward hook"]]);
  });
  it("writes beam elements", () => {
    const g: Grid = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
    const xml = toMusicXml(buildSheet([0, 0.25, 0.5, 0.75].map((t, i) => ({ pitch: 60 + i, start: t, end: t + 0.24, velocity: 90 })), g, 4, "straight8"), "x", "treble");
    expect(xml).toContain('<beam number="1">begin</beam>');
    expect(xml).toContain('<beam number="1">end</beam>');
  });
});

describe("takes over a cycle set by ear", () => {
  // Straight eighths played on the record's beat (120 BPM); the cycle starts 0.17 s after a beat.
  const g = [{ id: "a", start: 0, bpm: 120, beats: 4, unit: 4 }];
  const notes = Array.from({ length: 16 }, (_, i) => ({ start: 8 + i * 0.25, end: 8 + i * 0.25 + 0.22, pitch: 60 + (i % 5), velocity: 90 }));
  for (const feel of ["straight8", "swing8"] as const) {
    it(`stay eighths, not triplets (${feel})`, () => {
      const s = buildScore(notes, anchorGrid(g, 8.17, 8, 60), 60, feel, "single", "auto");
      const values = s.staves[0].sheet.measures.flatMap((m) => m.values).filter((v) => v.pitches);
      expect(values.some((v) => v.triplet)).toBe(false);
    });
  }
});
