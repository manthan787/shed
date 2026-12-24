import { describe, expect, it } from "vitest";
import { openedLabel } from "./Home";

describe("openedLabel", () => {
  const now = new Date(2026, 11, 23, 15, 0).getTime();
  it("says today, yesterday and days ago, then a date", () => {
    expect(openedLabel(new Date(2026, 11, 23, 0, 5).getTime(), now)).toBe("Today");
    expect(openedLabel(new Date(2026, 11, 22, 23, 50).getTime(), now)).toBe("Yesterday");
    expect(openedLabel(new Date(2026, 11, 19, 12).getTime(), now)).toBe("4 days ago");
    expect(openedLabel(new Date(2026, 10, 2).getTime(), now)).toMatch(/Nov/);
  });
});
