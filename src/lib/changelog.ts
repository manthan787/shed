/**
 * The changelog, bundled into the app, for "What's new" after an update.
 */

import raw from "../../CHANGELOG.md?raw";

export interface Release {
  version: string;
  title: string;
  /** The section's markdown, without its heading. */
  body: string;
}

/** Released versions, newest first, from `## v1.2.3: Title` headings (Unreleased is skipped). */
export function parseChangelog(md: string): Release[] {
  const out: Release[] = [];
  const parts = md.split(/^## /m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf("\n");
    const head = (nl < 0 ? part : part.slice(0, nl)).trim();
    const m = /^v?(\d+\.\d+\.\d+)(?::\s*(.*))?$/.exec(head);
    if (!m) continue;
    out.push({ version: m[1], title: m[2] ?? "", body: nl < 0 ? "" : part.slice(nl + 1).trim() });
  }
  return out;
}

/** −1, 0 or 1, comparing dotted version numbers. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

export const RELEASES = parseChangelog(raw);

/** What changed after `from` up to and including `to` (newest first). */
export const changesSince = (from: string, to: string, releases = RELEASES) =>
  releases.filter((r) => compareVersions(r.version, from) > 0 && compareVersions(r.version, to) <= 0);
