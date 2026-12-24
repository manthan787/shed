import { describe, expect, it } from "vitest";
import { passesToNextStep, trainerSpeed, wrapped } from "./trainer";

const t = { from: 0.6, to: 0.75, step: 0.05, every: 2 };

describe("speed trainer", () => {
  it("steps up every N passes and stops at the target", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 9, 20].map((p) => trainerSpeed(t, p))).toEqual([0.6, 0.6, 0.65, 0.65, 0.7, 0.7, 0.75, 0.75, 0.75]);
  });

  it("counts passes to the next step", () => {
    expect(passesToNextStep(t, 0)).toBe(2);
    expect(passesToNextStep(t, 3)).toBe(1);
    expect(passesToNextStep(t, 6)).toBeNull();
  });

  it("doesn't overshoot an uneven step", () => {
    expect(trainerSpeed({ from: 0.5, to: 0.62, step: 0.05, every: 1 }, 3)).toBe(0.62);
  });

  it("can step down", () => {
    expect(trainerSpeed({ from: 1, to: 0.8, step: 0.1, every: 1 }, 1)).toBe(0.9);
  });

  it("spots a wrap around the cycle but not a seek", () => {
    const loop = { start: 10, end: 14 };
    expect(wrapped(13.95, 10.02, loop)).toBe(true);
    expect(wrapped(12, 10.02, loop)).toBe(false);
    expect(wrapped(13.95, 12, loop)).toBe(false);
  });
});
