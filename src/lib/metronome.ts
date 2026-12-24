/**
 * Metronome patterns: which beats click, what fills the space between
 * them, and how the downbeat sounds. Produces click times on the
 * recording's timeline for the engine to schedule.
 */
import { beatsBetween, segmentIndexAt, type Grid } from "./grid";

export type Subdivision = "beat" | "8" | "swing8" | "triplet" | "16";
export type ClickPattern = "all" | "backbeat" | "downbeat";

export interface ClickSettings {
  sub: Subdivision;
  /** Where the swung offbeat lands, as a share of the beat (0.5 straight, 0.67 triplet swing). */
  swing: number;
  pattern: ClickPattern;
  /** A higher click on the first beat of each bar. */
  accent: boolean;
}

export const defaultClick = (): ClickSettings => ({ sub: "beat", swing: 0.66, pattern: "all", accent: true });

export const SUBDIVISIONS: { id: Subdivision; label: string; title: string }[] = [
  { id: "beat", label: "♩", title: "Beats only" },
  { id: "8", label: "8ths", title: "Straight 8ths" },
  { id: "swing8", label: "Swing", title: "Swung 8ths" },
  { id: "triplet", label: "Trip", title: "Triplets" },
  { id: "16", label: "16ths", title: "16th notes" },
];

export const PATTERNS: { id: ClickPattern; label: string }[] = [
  { id: "all", label: "Every beat" },
  { id: "backbeat", label: "2 and 4" },
  { id: "downbeat", label: "Downbeats only" },
];

/** 2 downbeat, 1 beat, 0 subdivision: the engine's click levels. */
export interface Click {
  time: number;
  level: 0 | 1 | 2;
}

/** Fractions of a beat where subdivision clicks fall. */
function fractions(c: ClickSettings): number[] {
  switch (c.sub) {
    case "8":
      return [0.5];
    case "swing8":
      return [Math.min(0.8, Math.max(0.5, c.swing))];
    case "triplet":
      return [1 / 3, 2 / 3];
    case "16":
      return [0.25, 0.5, 0.75];
    default:
      return [];
  }
}

/** Every click over the song for this grid and pattern. */
export function clickTimes(grid: Grid, duration: number, c: ClickSettings): Click[] {
  if (!grid.length) return [];
  const beats = beatsBetween(grid, 0, duration, duration);
  const subs = fractions(c);
  const out: Click[] = [];
  beats.forEach((b, i) => {
    const sounds = c.pattern === "all" || (c.pattern === "backbeat" ? b.beat % 2 === 0 : b.beat === 1);
    if (sounds) out.push({ time: b.time, level: c.accent && b.beat === 1 && c.pattern !== "backbeat" ? 2 : 1 });
    if (!subs.length) return;
    const next = beats[i + 1];
    // The beat's length: up to the next beat, unless the next one starts a new tempo far away.
    const period = next && next.time - b.time < (60 / grid[segmentIndexAt(grid, b.time)].bpm) * 1.5 ? next.time - b.time : 60 / grid[segmentIndexAt(grid, b.time)].bpm;
    for (const f of subs) {
      const t = b.time + f * period;
      if (t < duration) out.push({ time: t, level: 0 });
    }
  });
  return out;
}
