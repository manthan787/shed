import { describe, expect, it } from "vitest";
import { sectionEnd, type Marker } from "./types";

describe("sectionEnd", () => {
  const ms: Marker[] = [
    { id: "a", time: 0, label: "Intro" },
    { id: "b", time: 10, label: "Head", end: 20 },
    { id: "c", time: 40, label: "Solo", end: 90 },
  ];
  it("runs to the next section without an end of its own", () => expect(sectionEnd(ms, 0, 100)).toBe(10));
  it("stops at its own end, leaving the rest unmarked", () => expect(sectionEnd(ms, 1, 100)).toBe(20));
  it("is cut short by a later section", () => expect(sectionEnd([{ ...ms[1], end: 60 }, ms[2]], 0, 100)).toBe(40));
  it("the last runs to the end of the track", () => expect(sectionEnd([ms[0]], 0, 100)).toBe(100));
});
