/**
 * Practice routines over the cycle, advancing every few passes:
 * - speed: start slow and step the speed up;
 * - keys: move the recording through all 12 keys.
 */
export type RoutineMode = "speed" | "keys";
export type KeyOrder = "fourths" | "chromatic" | "random";

export interface TrainerSettings {
  mode?: RoutineMode;
  /** Keys mode: the order to visit the keys in, and passes in each. */
  keyOrder?: KeyOrder;
  keyEvery?: number;
  /** Speeds as fractions of the original (0.6 = 60%). */
  from: number;
  to: number;
  step: number;
  /** Passes of the cycle at each speed. */
  every: number;
}

export const defaultTrainer = (): TrainerSettings => ({ mode: "speed", from: 0.6, to: 1, step: 0.05, every: 2, keyOrder: "fourths", keyEvery: 2 });

/** The speed after a number of completed passes. Steps up or down toward `to`. */
export function trainerSpeed(t: TrainerSettings, passes: number): number {
  const steps = Math.floor(passes / Math.max(1, t.every));
  const dir = t.to >= t.from ? 1 : -1;
  const s = t.from + dir * steps * Math.abs(t.step);
  const v = dir > 0 ? Math.min(t.to, s) : Math.max(t.to, s);
  return Math.round(v * 1000) / 1000;
}

/** Passes until the next step, or null once the target is reached. */
export function passesToNextStep(t: TrainerSettings, passes: number): number | null {
  if (trainerSpeed(t, passes) === Math.round(t.to * 1000) / 1000) return null;
  const every = Math.max(1, t.every);
  return every - (passes % every);
}

/**
 * Did playback wrap around the cycle between two position reports? A wrap is a
 * jump from near the cycle's end back toward its start (a seek elsewhere isn't).
 */
export function wrapped(prev: number, next: number, loop: { start: number; end: number }): boolean {
  const len = loop.end - loop.start;
  if (len <= 0) return false;
  const nearEnd = prev >= loop.end - Math.min(0.35, len * 0.25);
  const nearStart = next <= loop.start + Math.min(0.35, len * 0.25);
  return nearEnd && nearStart && next < prev;
}

// ---------- All 12 keys ----------

/** Semitone offsets from the original key, nearest first so the record stretches as little as possible. */
const near = (n: number) => (((n % 12) + 12) % 12 > 6 ? (((n % 12) + 12) % 12) - 12 : ((n % 12) + 12) % 12);

/**
 * The 12 keys as offsets from the original, starting there: up in fourths
 * (C F B♭ E♭…, as jazz players practise), up by half steps, or shuffled
 * (`seed` makes the shuffle repeatable for one run).
 */
export function keyPlan(order: KeyOrder, seed = 1): number[] {
  if (order === "chromatic") return Array.from({ length: 12 }, (_, i) => near(i));
  if (order === "fourths") return Array.from({ length: 12 }, (_, i) => near(i * 5));
  const rest = Array.from({ length: 11 }, (_, i) => near(i + 1));
  let x = seed >>> 0 || 1;
  for (let i = rest.length - 1; i > 0; i--) {
    x = (x * 1103515245 + 12345) >>> 0;
    const j = x % (i + 1);
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [0, ...rest];
}

/** Which key (index into the plan) after a number of passes, or null once all 12 are done. */
export function keyStep(t: TrainerSettings, passes: number): number | null {
  const i = Math.floor(passes / Math.max(1, t.keyEvery ?? 2));
  return i < 12 ? i : null;
}

/** Passes left in the current key, or null once all 12 are done. */
export function passesToNextKey(t: TrainerSettings, passes: number): number | null {
  if (keyStep(t, passes) === null) return null;
  const every = Math.max(1, t.keyEvery ?? 2);
  return every - (passes % every);
}
