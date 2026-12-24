/** Speed trainer: start slow and step the speed up every few passes of the cycle. */
export interface TrainerSettings {
  /** Speeds as fractions of the original (0.6 = 60%). */
  from: number;
  to: number;
  step: number;
  /** Passes of the cycle at each speed. */
  every: number;
}

export const defaultTrainer = (): TrainerSettings => ({ from: 0.6, to: 1, step: 0.05, every: 2 });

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
