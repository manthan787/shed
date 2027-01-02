/**
 * Engraving a score with VexFlow: the lead sheet, its printed copy, and the
 * licks library all draw through here so they read the same.
 */

import { Accidental, Beam, Dot, Formatter, Fraction, GhostNote, Renderer, Stave, StaveConnector, StaveNote, StaveTie, Tuplet, Voice, type StemmableNote } from "vexflow/bravura";
import { beamGroups, vexKey, type NoteValue, type Score } from "./notation";
import { vexKeySpec } from "./keys";

/** Height of one line of music. */
export const LINE_H = 146;
/** Distance from one staff to the next in a piano score. */
export const STAFF_GAP = 96;
/** Room above each stave for chord symbols. */
export const CHORD_ROOM = 30;
export const MARGIN = 14;

/** Bravura and Academico are bundled; wait for them before engraving. */
export const fontsReady =
  typeof document !== "undefined"
    ? Promise.all([document.fonts.load("30px Bravura"), document.fonts.load("12px Academico")]).then(() => true)
    : Promise.resolve(true);

export interface EngraveOptions {
  score: Score;
  width: number;
  /** Key signature (written) in fifths, and whether it's minor (for spelling). */
  fifths: number;
  minor: boolean;
  ink: string;
  /** Each drawn note or rest (`vi`: its voice on the staff, 0 the top). */
  onValue?: (el: SVGElement, v: NoteValue, vi: number) => void;
}

/** Draw `score` into `host` (replacing what's there), `width` wide; returns where each bar landed. */
export function engraveScore(host: HTMLDivElement, { score, width, fifths, minor, ink, onValue }: EngraveOptions): BarLayout[] {
  const sheet = score.staves[0].sheet;
  host.querySelector("svg")?.remove();
  const bars: BarLayout[] = [];
  if (sheet.measures.length === 0) return bars;

  const grand = score.staves.length > 1;
  const lineH = grand ? LINE_H + STAFF_GAP : LINE_H;
  const perLine = width < 560 ? 2 : width < 1500 ? 4 : 6;
  const lines = Math.ceil(sheet.measures.length / perLine);
  const renderer = new Renderer(host, Renderer.Backends.SVG);
  renderer.resize(width, lines * lineH + CHORD_ROOM);
  const ctx = renderer.getContext();
  ctx.setFillStyle(ink);
  ctx.setStrokeStyle(ink);

  // Bars share a line by how busy they are (the first also holds the clef and key).
  const busy = sheet.measures.map((_, i) => 3 + Math.max(...score.staves.map((st) => st.sheet.measures[i]?.values.length ?? 0)));
  // Room each bar needs for its clef, key and time signature, measured on a stave as it will be drawn.
  const plain = new Stave(0, 0, 400);
  const base = plain.getNoteStartX();
  let sigBefore = "";
  const lead = sheet.measures.map((m, i) => {
    const sig = `${m.beats}/${m.unit}`;
    const newSig = i === 0 || sig !== sigBefore;
    sigBefore = sig;
    const first = i % perLine === 0;
    return Math.max(
      ...score.staves.map((st) => {
        const s = new Stave(0, 0, 400);
        if (first) {
          s.addClef(st.clef);
          if (fifths !== 0) s.addKeySignature(vexKeySpec(fifths));
        }
        if (newSig) s.addTimeSignature(sig);
        return s.getNoteStartX() - base;
      }),
    );
  });
  const geometry = sheet.measures.map((_, i) => {
    const line0 = Math.floor(i / perLine) * perLine;
    const row = busy.slice(line0, line0 + perLine);
    while (row.length < perLine) row.push(4);
    const leads = lead.slice(line0, line0 + perLine);
    const free = width - MARGIN * 2 - leads.reduce((a, b) => a + b, 0);
    const total = row.reduce((a, b) => a + b, 0);
    const col = i - line0;
    const x = MARGIN + leads.slice(0, col).reduce((a, b) => a + b, 0) + (free * row.slice(0, col).reduce((a, b) => a + b, 0)) / total;
    return { x, w: (free * row[col]) / total + leads[col] };
  });
  const ties: { first: StaveNote | null; last: StaveNote | null; n: number }[] = [];
  /** A tie waiting for its next note, by staff and voice. */
  const pending = new Map<string, { note: StaveNote; line: number; n: number }>();
  let prevSig = "";

  sheet.measures.forEach((m, i) => {
    const line = Math.floor(i / perLine);
    const col = i % perLine;
    const sig = `${m.beats}/${m.unit}`;
    const newSig = i === 0 || sig !== prevSig;
    prevSig = sig;

    // Staves for this bar, top to bottom.
    const parts = score.staves.map((st, k) => {
      const stave = new Stave(geometry[i].x, CHORD_ROOM + line * lineH + k * STAFF_GAP, geometry[i].w);
      if (col === 0) {
        stave.addClef(st.clef);
        if (fifths !== 0) stave.addKeySignature(vexKeySpec(fifths));
        if (k === 0) stave.setMeasure(m.bar);
      }
      if (newSig) stave.addTimeSignature(sig);
      return { st, stave, m: st.sheet.measures[i] };
    });
    // Notes start at the same x on every staff.
    const startX = Math.max(...parts.map((x) => x.stave.getNoteStartX()));
    parts.forEach(({ stave }) => {
      stave.setNoteStartX(startX);
      stave.setContext(ctx).draw();
    });
    if (grand) {
      const [top, bottom] = [parts[0].stave, parts[parts.length - 1].stave];
      if (col === 0) {
        new StaveConnector(top, bottom).setType("brace").setContext(ctx).draw();
        new StaveConnector(top, bottom).setType("singleLeft").setContext(ctx).draw();
      }
      new StaveConnector(top, bottom).setType("singleRight").setContext(ctx).draw();
    }

    // Each staff has one voice, or two (melody stems up, held notes stems down).
    const built = parts.map(({ st }) => {
      const sheets = [st.sheet, ...(st.inner ? [st.inner] : [])];
      const multi = sheets.length > 1;
      const voices = sheets.map((vs, vi) => {
        const values = vs.measures[i]?.values ?? [];
        const notes: StemmableNote[] = values.map((v) => {
          const rest = v.pitches === null;
          // The lower voice's rests would clutter the staff: keep the time, hide the rest.
          if (rest && vi > 0) return new GhostNote({ duration: v.duration, dots: v.dots });
          const note = new StaveNote({
            keys: rest ? [st.clef === "bass" ? "d/3" : "b/4"] : v.pitches!.map((pt) => vexKey(pt, fifths, minor, v.prefer?.[pt])),
            duration: `${v.duration}${rest ? "r" : ""}`,
            dots: v.dots,
            clef: st.clef,
            ...(multi ? { stemDirection: vi === 0 ? 1 : -1 } : { autoStem: true }),
          });
          if (v.dots) Dot.buildAndAttach([note], { all: true });
          return note;
        });
        const voice = new Voice({ numBeats: m.beats, beatValue: m.unit }).setMode(Voice.Mode.SOFT).addTickables(notes);

        // Triplets: consecutive triplet values within one beat form a group.
        const tuplets: Tuplet[] = [];
        let group: StemmableNote[] = [];
        let groupBeat = -1;
        const flush = () => {
          // Unbeamed triplets (quarters, halves, rests) need a bracket to read as a group.
          if (group.length) {
            // Tuplet moves rests towards the notes around them; keep them on the middle line.
            const restLines = group.map((n) => (n instanceof StaveNote && n.isRest() ? n.getKeyProps()[0].line : null));
            tuplets.push(new Tuplet(group, { numNotes: 3, notesOccupied: 2, bracketed: group.some((n) => n.isRest() || n.getDuration() !== "8") || vi > 0 }));
            group.forEach((n, k) => {
              const line = restLines[k];
              if (line !== null && n instanceof StaveNote) n.setKeyLine(0, line);
            });
          }
          group = [];
        };
        values.forEach((v, k) => {
          if (!v.triplet || v.beat !== groupBeat) flush();
          if (v.triplet) {
            group.push(notes[k]);
            groupBeat = v.beat;
          }
        });
        flush();
        // Beam each group on its own (a beat, or a half bar of four eighths): rests and longer notes still break them.
        const groupOf = beamGroups(values, m.beats, m.unit);
        const beams = [...new Set(groupOf)].flatMap((gid) => {
          const chunk = notes.filter((n, k): n is StaveNote => groupOf[k] === gid && n instanceof StaveNote);
          if (chunk.length < 2) return [];
          return Beam.generateBeams(chunk, {
            groups: [new Fraction(m.beats, m.unit)],
            ...(multi ? { stemDirection: vi === 0 ? 1 : -1, maintainStemDirections: true } : {}),
          });
        });
        // Gentle slopes: a wide leap shouldn't tilt the whole group.
        for (const b of beams) {
          b.renderOptions.maxSlope = 0.12;
          b.renderOptions.minSlope = -0.12;
        }
        return { values, notes, voice, tuplets, beams };
      });
      Accidental.applyAccidentals(
        voices.map((v) => v.voice),
        vexKeySpec(fifths),
      );
      return voices;
    });

    // Format all staves together so beats line up between the hands.
    const fmt = new Formatter();
    built.forEach((vs) => fmt.joinVoices(vs.map((v) => v.voice)));
    const stave0 = parts[0].stave;
    fmt.format(
      built.flatMap((vs) => vs.map((v) => v.voice)),
      Math.max(40, stave0.getNoteEndX() - stave0.getNoteStartX() - 8),
    );
    built.forEach((vs, k) => vs.forEach((v) => v.voice.draw(ctx, parts[k].stave)));

    const top = built[0][0];
    const start = top.values[0]?.time ?? 0;
    const end = top.values[top.values.length - 1]?.end ?? start;
    // The highest point in the bar (stems and beams), so chords clear it.
    const tops = top.notes.map((n) => n.getBoundingBox()?.getY() ?? Infinity);
    // Triplet brackets above the staff too (the 3 sits ~14px over the bracket line).
    for (const t of built[0].flatMap((v) => v.tuplets)) {
      const y = t.getYPosition();
      if (y < stave0.getYForLine(2)) tops.push(y - 16);
    }
    bars.push({
      line,
      top: Math.min(stave0.getYForLine(0) - 8, ...tops),
      y: stave0.getYForLine(0),
      start,
      end,
      x0: stave0.getX(),
      x1: stave0.getX() + stave0.getWidth(),
      points: [...top.values.map((v, k) => [v.time, top.notes[k].getAbsoluteX() - (top.notes[k].getMetrics?.().modLeftPx ?? 0)] as [number, number]), [end, stave0.getNoteEndX()]],
      staves: parts.map(({ stave, st }) => ({ top: stave.getYForLine(0), clef: st.clef })),
    });

    built.forEach((vs, si) =>
      vs.forEach((x, vi) => {
        x.beams.forEach((b) => b.setContext(ctx).draw());
        x.tuplets.forEach((t) => t.setContext(ctx).draw());
        const key = `${si}:${vi}`;
        x.values.forEach((v, k) => {
          const note = x.notes[k];
          if (!(note instanceof StaveNote)) return;
          const pend = pending.get(key);
          if (pend && v.pitches) {
            if (pend.line === line) ties.push({ first: pend.note, last: note, n: Math.min(pend.n, v.pitches.length) });
            else {
              // Across a line break: half a tie on each side.
              ties.push({ first: pend.note, last: null, n: pend.n });
              ties.push({ first: null, last: note, n: v.pitches.length });
            }
            pending.delete(key);
          }
          if (v.tieNext && v.pitches) pending.set(key, { note, line, n: v.pitches.length });
          const el = note.getSVGElement();
          if (el) onValue?.(el, v, vi);
        });
      }),
    );
  });

  for (const t of ties) {
    const idx = Array.from({ length: t.n }, (_, k) => k);
    new StaveTie({ firstNote: t.first, lastNote: t.last, firstIndexes: idx, lastIndexes: idx }).setContext(ctx).draw();
  }
  // One chord baseline per line, just above its highest note.
  for (const b of bars) b.chordY = Math.min(...bars.filter((x) => x.line === b.line).map((x) => x.top)) - 26;
  return bars;
}

/** Chord symbols written into the engraving itself (for copies that aren't edited: print, the library). */
export function drawChordText(host: HTMLElement, bars: BarLayout[], chords: { time: number; name: string }[], ink: string, size = 15) {
  const svg = host.querySelector("svg");
  if (!svg) return;
  for (const c of chords) {
    const bar = bars.find((b) => c.time >= b.start - 1e-3 && c.time < b.end - 1e-3);
    if (!bar) continue;
    const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
    t.setAttribute("x", String(xAt(bar, c.time)));
    t.setAttribute("y", String((bar.chordY ?? bar.y - 26) + 16));
    t.setAttribute("fill", ink);
    t.setAttribute("style", `font: 600 ${size}px -apple-system, 'Segoe UI', sans-serif`);
    t.textContent = c.name;
    svg.appendChild(t);
  }
}

export interface BarLayout {
  line: number;
  /** Top staff line, the highest note, and where chord symbols sit. */
  y: number;
  top: number;
  chordY?: number;
  start: number;
  end: number;
  x0: number;
  x1: number;
  /** [time, x] for each note and the bar's end. */
  points: [number, number][];
  /** Each staff's top line and clef, top to bottom. */
  staves: { top: number; clef: "treble" | "bass" }[];
}

/** X for a time within a bar, between the notes either side. */
export function xAt(b: BarLayout, t: number): number {
  const pts = b.points;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [t0, x0] = pts[i];
    const [t1, x1] = pts[i + 1];
    if (t <= t1 || i + 2 === pts.length) return t1 > t0 ? x0 + ((Math.max(t0, t) - t0) / (t1 - t0)) * (x1 - x0) : x0;
  }
  return pts[0]?.[1] ?? b.x0;
}

/** The inverse: time for an x within a bar. */
export function timeAt(b: BarLayout, x: number): number {
  const pts = b.points;
  if (x <= pts[0][1]) return pts[0][0];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [t0, x0] = pts[i];
    const [t1, x1] = pts[i + 1];
    if (x <= x1) return x1 > x0 ? t0 + ((x - x0) / (x1 - x0)) * (t1 - t0) : t0;
  }
  return pts[pts.length - 1][0];
}
