/**
 * Playback assessment: compare what you played with a reference (a saved
 * lick), note by note.
 *
 * Both are on the recording's timeline. Notes pair up by pitch and nearest
 * onset inside a window; leftovers inside the window with the wrong pitch
 * count as wrong notes, the rest as missed (reference) or extra (played).
 */
import type { TimedNote } from "./engine";
import { type Grid, period, segmentIndexAt } from "./grid";
import { measureSwing } from "./notation";

export type Verdict = "good" | "close" | "off" | "wrong" | "missed";

export interface NoteResult {
  /** Index into the reference notes. */
  ref: number;
  /** Index into the played notes, if one was paired. */
  played: number | null;
  verdict: Verdict;
  /** Played minus reference onset, in ms as you felt it (at the take's speed). */
  offsetMs: number | null;
}

export interface Assessment {
  results: NoteResult[];
  /** Played notes that pair with nothing. */
  extras: number[];
  /** Verdict per played note, for colouring the take. */
  playedVerdicts: (Verdict | "extra")[];
  hits: number;
  wrong: number;
  missed: number;
  /** Mean offset in ms: positive is late (dragging), negative early (rushing). */
  meanMs: number | null;
  /** Standard deviation of the offsets in ms: lower is steadier. */
  spreadMs: number | null;
  /** Swing as the offbeat's place in the beat (0.5 straight, 0.67 triplet). */
  swing: number | null;
  refSwing: number | null;
}

export interface AssessOptions {
  /** The right note in another octave counts (pitch tracking from a microphone can slip an octave). */
  octaveFree?: boolean;
  /** The take's playback speed: converts recording time to felt time. */
  speed: number;
  /** Latency calibration, subtracted from every offset (ms). */
  calibrationMs?: number;
  /** Pairing window either side of a reference onset, in recording seconds. */
  window?: number;
  /** Felt-ms thresholds for "good" and "close". */
  goodMs?: number;
  closeMs?: number;
  grid?: Grid;
}

/** Window from the tempo: a third of a beat, clamped. */
export function windowFor(grid: Grid, t: number): number {
  const i = segmentIndexAt(grid, t);
  if (i < 0) return 0.15;
  return Math.min(0.25, Math.max(0.07, period(grid[i]) * 0.34));
}

function swingOf(notes: TimedNote[], grid: Grid): number | null {
  if (!grid.length) return null;
  const beats: number[] = [];
  for (const n of notes) {
    const i = segmentIndexAt(grid, n.start);
    if (i >= 0) beats.push((n.start - grid[i].start) / period(grid[i]));
  }
  return measureSwing(beats);
}

export function assess(reference: TimedNote[], played: TimedNote[], o: AssessOptions): Assessment {
  const window = o.window ?? (o.grid && reference[0] ? windowFor(o.grid, reference[0].start) : 0.15);
  const goodMs = o.goodMs ?? 30;
  const closeMs = o.closeMs ?? 70;
  const felt = (dt: number) => (dt / Math.max(0.05, o.speed)) * 1000 - (o.calibrationMs ?? 0);

  const refTaken: (number | null)[] = reference.map(() => null);
  const playTaken = played.map(() => false);
  const verdicts: (Verdict | null)[] = reference.map(() => null);

  // Pair greedily, closest first: same pitch, then any pitch (wrong notes).
  for (const samePitch of [true, false]) {
    const pairs: [number, number, number][] = [];
    reference.forEach((r, i) => {
      if (refTaken[i] !== null) return;
      played.forEach((p, j) => {
        const match = p.unpitched || p.pitch === r.pitch || (o.octaveFree && (p.pitch - r.pitch) % 12 === 0);
        if (playTaken[j] || (samePitch ? !match : match)) return;
        const d = Math.abs(p.start - r.start);
        if (d <= window) pairs.push([d, i, j]);
      });
    });
    pairs.sort((a, b) => a[0] - b[0]);
    for (const [, i, j] of pairs) {
      if (refTaken[i] !== null || playTaken[j]) continue;
      refTaken[i] = j;
      playTaken[j] = true;
      if (!samePitch) verdicts[i] = "wrong";
    }
  }

  const results: NoteResult[] = reference.map((r, i) => {
    const j = refTaken[i];
    if (j === null) return { ref: i, played: null, verdict: "missed", offsetMs: null };
    const offsetMs = Math.round(felt(played[j].start - r.start));
    const a = Math.abs(offsetMs);
    const verdict: Verdict = verdicts[i] === "wrong" ? "wrong" : a <= goodMs ? "good" : a <= closeMs ? "close" : "off";
    return { ref: i, played: j, verdict, offsetMs };
  });

  const playedVerdicts: (Verdict | "extra")[] = played.map(() => "extra");
  for (const r of results) if (r.played !== null) playedVerdicts[r.played] = r.verdict;

  // Timing statistics over correctly pitched notes only.
  const offs = results.filter((r) => r.verdict !== "wrong" && r.offsetMs !== null).map((r) => r.offsetMs!);
  const mean = offs.length ? offs.reduce((a, b) => a + b, 0) / offs.length : null;
  const spread = offs.length > 1 && mean !== null ? Math.sqrt(offs.reduce((a, b) => a + (b - mean) ** 2, 0) / (offs.length - 1)) : null;

  return {
    results,
    extras: played.map((_, j) => j).filter((j) => !playTaken[j]),
    playedVerdicts,
    hits: results.filter((r) => r.verdict !== "missed" && r.verdict !== "wrong").length,
    wrong: results.filter((r) => r.verdict === "wrong").length,
    missed: results.filter((r) => r.verdict === "missed").length,
    meanMs: mean === null ? null : Math.round(mean),
    spreadMs: spread === null ? null : Math.round(spread),
    swing: o.grid ? swingOf(played, o.grid) : null,
    refSwing: o.grid ? swingOf(reference, o.grid) : null,
  };
}

/** The reference a take should be judged against: the lick it overlaps most (at least half of the take). */
export function referenceFor<T extends { notes: TimedNote[]; region: { start: number; end: number } }>(take: TimedNote[], licks: T[]): T | null {
  if (!take.length) return null;
  const s = Math.min(...take.map((n) => n.start));
  const e = Math.max(...take.map((n) => n.end));
  let best: T | null = null;
  let bestOverlap = 0;
  for (const l of licks) {
    const ov = Math.min(e, l.region.end) - Math.max(s, l.region.start);
    if (ov > bestOverlap) {
      bestOverlap = ov;
      best = l;
    }
  }
  return best && bestOverlap >= Math.min(e - s, best.region.end - best.region.start) * 0.5 ? best : null;
}

/** One line on your timing, in words. */
export function timingSummary(a: Assessment): string {
  if (a.meanMs === null) return "No notes to time.";
  const m = a.meanMs;
  const lean = Math.abs(m) < 10 ? "Right on it" : m > 0 ? `${m} ms behind` : `${-m} ms ahead`;
  const steady = a.spreadMs === null ? "" : a.spreadMs < 20 ? ", very steady" : a.spreadMs < 40 ? ", fairly steady" : ", uneven";
  return `${lean}${steady}.`;
}
