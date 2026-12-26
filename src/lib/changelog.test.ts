import { describe, expect, it } from "vitest";
import { changesSince, compareVersions, parseChangelog, RELEASES } from "./changelog";

const md = `# Changelog

## Unreleased

- not yet

## v0.6.6: Big one

**Section**
- a

## v0.6.5: Smaller

- b

## v0.6.4

- c
`;

describe("changelog", () => {
  it("parses released versions, newest first, skipping Unreleased", () => {
    const r = parseChangelog(md);
    expect(r.map((x) => [x.version, x.title])).toEqual([
      ["0.6.6", "Big one"],
      ["0.6.5", "Smaller"],
      ["0.6.4", ""],
    ]);
    expect(r[0].body).toBe("**Section**\n- a");
  });
  it("picks the versions after the one you had", () => {
    const r = parseChangelog(md);
    expect(changesSince("0.6.4", "0.6.6", r).map((x) => x.version)).toEqual(["0.6.6", "0.6.5"]);
    expect(changesSince("0.6.6", "0.6.6", r)).toEqual([]);
  });
  it("compares versions numerically", () => {
    expect(compareVersions("0.6.10", "0.6.9")).toBe(1);
    expect(compareVersions("0.6.5", "0.6.5")).toBe(0);
    expect(compareVersions("0.5.9", "0.6.0")).toBe(-1);
  });
  it("bundles the real changelog", () => {
    expect(RELEASES.length).toBeGreaterThan(5);
    expect(RELEASES[0].version).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
