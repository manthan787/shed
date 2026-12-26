import { useEffect, useMemo, useRef, useState } from "react";
import { Accidental, Beam, Dot, Formatter, Fraction, GhostNote, Renderer, Stave, StaveConnector, StaveNote, StaveTie, Tuplet, Voice, type StemmableNote } from "vexflow/bravura";
import { engine, type TimedNote } from "../lib/engine";
import { DockBottomIcon, DockRightIcon, PauseIcon, PencilIcon, PlayIcon } from "./Icons";
import { menuOwnsUndo } from "../lib/platform";
import type { Grid } from "../lib/grid";
import { buildScore, FEELS, RESOLUTIONS, spell, toMusicXml, vexKey, type Feel, type NoteValue, type Resolution } from "../lib/notation";
import { anchorGrid, beatsBetween, guessGrid, segmentIndexAt } from "../lib/grid";
import { advance, clear, LENGTHS, letterPitch, pitchAtStaff, setLength, snapTime, writeNote, type LengthId } from "../lib/edit";
import { chordSpans } from "../lib/harmony";
import { hasVoicings, tidyChord, transposeChord, type ChordSymbol } from "../lib/harmony";
import { detectKey, instrument, INSTRUMENTS, keyName, transposeFifths, vexKeySpec } from "../lib/keys";

const MAJ = ["C♭", "G♭", "D♭", "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯"];
const MIN = ["A♭m", "E♭m", "B♭m", "Fm", "Cm", "Gm", "Dm", "Am", "Em", "Bm", "F♯m", "C♯m", "G♯m", "D♯m", "A♯m"];
/** Key choices: the twelve usual signatures, flats first. */
const KEY_CHOICES = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6];

interface Props {
  label: string | null;
  notes: TimedNote[];
  grid: Grid;
  /** Start of the cycle over these notes: bar 1 starts there (unless bars follow the song). */
  anchor: number | null;
  bars: "cycle" | "song";
  onBars: (b: "cycle" | "song") => void;
  duration: number;
  position: number;
  playing: boolean;
  feel: Feel;
  height: number;
  /** Below the track, or a column on the right (`width` wide). */
  dock: "bottom" | "right";
  width: number;
  onDock: (d: "bottom" | "right") => void;
  onFeel: (f: Feel) => void;
  resolution: Resolution;
  onResolution: (r: Resolution) => void;
  onSeek: (t: number) => void;
  /** Title for the export and the printed page. */
  title: string;
  /** Concert key as fifths, or null to detect it. */
  keyFifths: number | null;
  onKey: (fifths: number | null) => void;
  instrument: string;
  onInstrument: (id: string) => void;
  onExport: (xml: string, title: string) => void;
  /** Chord symbols for this song (concert pitch, recording time). */
  chords: ChordSymbol[];
  onChordsChange: (c: ChordSymbol[]) => void;
  /** Chord spans (two a bar) over the written bars; `sharps`: the key uses sharps. */
  onSuggestChords: (spans: [number, number][], sharps: boolean) => void;
  suggesting: boolean;
  /** One staff, a piano grand staff, or decide from the notes. */
  staves: "auto" | "single" | "piano";
  onStaves: (s: "auto" | "single" | "piano") => void;
  /** Name chords from the notes played (piano voicings) instead of the recording. */
  onChordsFromNotes: (spans: [number, number][], sharps: boolean) => void;
  /** No tempo set: find the beat in the recording around `from..to`. */
  onFindBeat: (from: number, to: number) => void;
  findingBeat: boolean;
  /** New height (docked below) or width (docked right). */
  onResize: (size: number) => void;
  onClose: () => void;
  /** Play just the written notes on Shed's piano (recording muted); again to stop. */
  onPlay: () => void;
  /** The notes are playing solo right now. */
  soloPlaying: boolean;
  /** Which take or lick this is (edits and undo belong to it). */
  clipId: string | null;
  /** The notes can be edited (a take or lick, not a recording in progress). */
  editable: boolean;
  editing: boolean;
  onEditing: (on: boolean) => void;
  /** Edited notes, concert pitch, in seconds of the recording. */
  onNotesChange: (notes: TimedNote[]) => void;
  /** Sound a pitch (concert) as it's written or changed. */
  onPreview: (pitch: number) => void;
  /** Bars to show for a blank sheet being written (before it has notes). */
  blankSpan: { from: number; to: number } | null;
  /** Start a blank sheet over the cycle (or the bars at the playhead). */
  onNewSheet: (() => void) | null;
  /** Change the bars shown (adding or dropping one while editing). */
  onSpan: (span: { from: number; to: number }) => void;
  /** Written from scratch (no detected key: C unless one is chosen). */
  writtenSheet?: boolean;
  /** Where the app sends notes played while editing (set by the sheet). */
  stepInput?: React.MutableRefObject<((pitch: number) => void) | null>;
}

const LINE_H = 146;
/** Distance from one staff to the next in a piano score. */
const STAFF_GAP = 96;
/** Room above each stave for chord symbols. */
const CHORD_ROOM = 30;
const MARGIN = 14;

/** Bravura and Academico are bundled; wait for them before engraving. */
const fontsReady =
  typeof document !== "undefined"
    ? Promise.all([document.fonts.load("30px Bravura"), document.fonts.load("12px Academico")]).then(() => true)
    : Promise.resolve(true);

/**
 * The transcription as a lead-sheet line, engraved with VexFlow. Follows
 * playback (the sounding note lights up) and seeks when a note is clicked.
 */
export function SheetView(p: Props) {
  const body = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [ready, setReady] = useState(false);
  const drawn = useRef<{ el: SVGElement; v: NoteValue }[]>([]);
  /** The rests drawn (top voice of each staff), so the caret can land on one and it can be picked. */
  const restsDrawn = useRef<{ el: SVGElement; v: NoteValue }[]>([]);
  /** Where each bar landed, for placing chord symbols: time → x along its stave. */
  const [layout, setLayout] = useState<BarLayout[]>([]);
  const [chordEdit, setChordEdit] = useState<{ time: number; id?: string; x: number; y: number; value: string } | null>(null);
  const lit = useRef<SVGElement | null>(null);

  useEffect(() => void fontsReady.then(setReady), []);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Without a tempo, bars come from the take's own pulse until one is set.
  const guessed = p.grid.length === 0;
  // A lick read from the cycle's start: its first beat is beat 1, whatever the song's bars say.
  const anchored = !guessed && p.bars === "cycle" && p.anchor !== null && (p.notes.length > 0 || p.blankSpan !== null);
  const grid = useMemo(() => {
    if (!p.grid.length) return guessGrid(p.notes);
    if (!anchored) return p.grid;
    return anchorGrid(p.grid, p.anchor!, Math.min(...p.notes.map((n) => n.start), p.blankSpan?.from ?? Infinity), p.duration);
  }, [p.grid, p.notes, anchored, p.anchor, p.duration, p.blankSpan]);
  const inst = instrument(p.instrument);
  const voicings = useMemo(() => hasVoicings(p.notes), [p.notes]);
  const [chordMenu, setChordMenu] = useState(false);
  // A sheet being written keeps its key (detection from a few notes jumps around); one written from scratch starts in C.
  const detected = useMemo(() => (p.writtenSheet ? null : detectKey(p.notes)), [p.notes, p.writtenSheet]);
  const keyHeld = useRef<typeof detected>(null);
  if (!p.editing) keyHeld.current = detected;
  const autoKey = p.editing ? keyHeld.current : detected;
  const concertKey = p.keyFifths ?? autoKey?.fifths ?? 0;
  // The signature doesn't say major or minor: trust detection when it agrees.
  const minor = autoKey?.fifths === concertKey ? autoKey.minor : false;
  // Transposing instruments read up from concert pitch, always in treble clef.
  const fifths = inst.semitones ? transposeFifths(concertKey, inst.semitones) : concertKey;
  const written = useMemo(() => (inst.semitones ? p.notes.map((n) => ({ ...n, pitch: n.pitch + inst.semitones })) : p.notes), [p.notes, inst.semitones]);
  // Horns read one line; a piano take spread over both hands gets a grand staff.
  const score = useMemo(
    () => buildScore(written, grid, p.duration, p.feel, inst.semitones ? "single" : p.staves, p.resolution, p.blankSpan ?? undefined),
    [written, grid, p.duration, p.feel, inst.semitones, p.staves, p.resolution, p.blankSpan],
  );
  const sheet = score.staves[0].sheet;
  const clef = score.staves[0].clef;

  // ---------- Engrave ----------
  /** Draw the score into `host` at `width`; the on-screen copy also records its notes for editing and playback. */
  const engrave = (host: HTMLDivElement, width: number, print: boolean): BarLayout[] => {
    host.querySelector("svg")?.remove();
    if (!print) {
      drawn.current = [];
      restsDrawn.current = [];
      lit.current = null;
    }
    const bars: BarLayout[] = [];
    if (sheet.measures.length === 0) return bars;

    const grand = score.staves.length > 1;
    const lineH = grand ? LINE_H + STAFF_GAP : LINE_H;
    const perLine = width < 560 ? 2 : width < 1500 ? 4 : 6;
    const lines = Math.ceil(sheet.measures.length / perLine);
    const renderer = new Renderer(host, Renderer.Backends.SVG);
    renderer.resize(width, lines * lineH + CHORD_ROOM);
    const ctx = renderer.getContext();
    const ink = print ? "#000" : getComputedStyle(document.documentElement).getPropertyValue("--text").trim() || "#ecedf0";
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
          const beamGroup = m.unit === 8 ? new Fraction(3, 8) : new Fraction(1, m.unit);
          const real = notes.filter((n): n is StaveNote => n instanceof StaveNote);
          const beams = Beam.generateBeams(real, {
            groups: [beamGroup],
            ...(multi ? { stemDirection: vi === 0 ? 1 : -1, maintainStemDirections: true } : {}),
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
            if (print) {
              // The printed copy isn't interactive.
            } else if (el && v.pitches) {
              el.setAttribute("data-t", String(v.time));
              el.classList.add("sn");
              drawn.current.push({ el, v });
            } else if (el && vi === 0) {
              el.classList.add("sr");
              restsDrawn.current.push({ el, v });
            }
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
  };
  useEffect(() => {
    const host = body.current?.querySelector<HTMLDivElement>(".sheet-score");
    if (!host || !ready || width === 0) return;
    setLayout(engrave(host, width, false));
  }, [score, sheet, width, ready, fifths, minor]);
  // A copy at the page's width, for printing (the screen copy is as wide as the pane).
  useEffect(() => {
    const host = body.current?.querySelector<HTMLDivElement>(".sheet-print-score");
    if (!host || !ready) return;
    const bars = engrave(host, PRINT_WIDTH, true);
    const svg = host.querySelector("svg");
    if (!svg) return;
    for (const c of p.chords) {
      const bar = bars.find((b) => c.time >= b.start - 1e-3 && c.time < b.end - 1e-3);
      if (!bar) continue;
      const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("x", String(xAt(bar, c.time)));
      t.setAttribute("y", String((bar.chordY ?? bar.y - 26) + 16));
      t.setAttribute("fill", "#000");
      t.setAttribute("style", "font: 600 15px -apple-system, 'Segoe UI', sans-serif");
      t.textContent = inst.semitones ? transposeChord(c.name, inst.semitones, fifths > 0) : c.name;
      svg.appendChild(t);
    }
  }, [score, sheet, ready, fifths, minor, p.chords, inst.semitones]);

  // ---------- Chord symbols ----------
  const shown = useMemo(
    () =>
      p.chords.flatMap((c) => {
        const bar = layout.find((b) => c.time >= b.start - 1e-3 && c.time < b.end - 1e-3);
        if (!bar) return [];
        return [{ c, x: xAt(bar, c.time), y: bar.chordY ?? bar.y - 26, name: inst.semitones ? transposeChord(c.name, inst.semitones, fifths > 0) : c.name }];
      }),
    [p.chords, layout, inst.semitones, fifths],
  );
  const commitChord = () => {
    if (!chordEdit) return;
    // Typed names are in the instrument's key: store them at concert pitch.
    const typed = tidyChord(chordEdit.value);
    const name = typed && inst.semitones ? transposeChord(typed, -inst.semitones, concertKey > 0) : typed;
    const rest = p.chords.filter((c) => c.id !== chordEdit.id);
    if (name) p.onChordsChange([...rest, { id: chordEdit.id ?? crypto.randomUUID(), time: chordEdit.time, name }].sort((a, b) => a.time - b.time));
    else if (chordEdit.id) p.onChordsChange(rest);
    setChordEdit(null);
  };
  /** Click the band above a stave to add a chord on the nearest beat. */
  const addAt = (e: React.MouseEvent<HTMLDivElement>, bar: BarLayout) => {
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const t = timeAt(bar, x);
    const beats = beatsBetween(grid, bar.start, bar.end, p.duration).map((b) => b.time);
    const snapped = beats.length ? beats.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a)) : t;
    const existing = p.chords.find((c) => Math.abs(c.time - snapped) < 1e-3);
    setChordEdit({ time: snapped, id: existing?.id, x: xAt(bar, snapped), y: b0(bar), value: existing ? existing.name : "" });
  };

  // ---------- Editing ----------
  const editing = p.editing && p.editable && !guessed;
  const [len, setLen] = useState<LengthId>("8");
  const [dotted, setDotted] = useState(false);
  /** Triplets: three in the time of two (8ths, quarters or halves). */
  const [triplet, setTriplet] = useState(false);
  /** An accidental for the next note written (♯ 1, ♭ −1, ♮ 0), or none. */
  const [nextAcc, setNextAcc] = useState<1 | -1 | 0 | null>(null);
  /** The selected note (one of p.notes) and where the next typed note goes. */
  const [sel, setSel] = useState<TimedNote | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const history = useRef<TimedNote[][]>([]);
  const future = useRef<TimedNote[][]>([]);
  /** The notes as last written: MIDI chords arrive faster than the parent re-renders. */
  const latest = useRef(p.notes);
  latest.current = p.notes;
  /** The selection is the note just typed (length keys then set the next note, not this one). */
  const [justWrote, setJustWrote] = useState(false);
  /** The last note entered from MIDI, to gather a chord played together. */
  const lastStep = useRef<{ at: number; start: number; end: number } | null>(null);
  useEffect(() => {
    history.current = [];
    future.current = [];
    setSel(null);
    setCursor(null);
  }, [p.clipId]);
  useEffect(() => {
    if (!editing) setSel(null);
    else hasFocus.current = true;
  }, [editing]);
  /** The sheet has the keyboard: last clicked inside it (or editing just began). Elsewhere, keys go to the app. */
  const pane = useRef<HTMLElement>(null);
  const hasFocus = useRef(true);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      hasFocus.current = !!pane.current?.contains(e.target as Node);
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, []);
  const baseQuarters = LENGTHS.find((l) => l.id === len)!.quarters;
  const tripletOk = len === "8" || len === "q" || len === "h";
  const inTriplet = triplet && tripletOk;
  const lengthOf = (q: number) => q * (dotted ? 1.5 : 1) * (inTriplet ? 2 / 3 : 1);
  const quarters = lengthOf(baseQuarters);
  const swingRatio = p.feel === "swing8" ? (sheet.swing ?? 2 / 3) : null;
  /** Triplets are placed literally (a swung "and" would sit on the third triplet). */
  const tSwing = inTriplet ? null : swingRatio;
  /** The played note behind a written one (they differ when transposed for an instrument). */
  const original = (w: TimedNote) => {
    const i = written.indexOf(w);
    return i >= 0 ? p.notes[i] : (p.notes.find((n) => Math.abs(n.start - w.start) < 1e-6 && n.pitch === w.pitch - inst.semitones) ?? null);
  };
  const commit = (notes: TimedNote[], select: TimedNote | null, next: number | null) => {
    history.current.push(latest.current);
    if (history.current.length > 300) history.current.shift();
    future.current = [];
    latest.current = notes;
    p.onNotesChange(notes);
    setSel(select);
    setCursor(next);
  };
  const undo = () => {
    const prev = history.current.pop();
    if (!prev) return;
    future.current.push(latest.current);
    latest.current = prev;
    p.onNotesChange(prev);
    setSel(null);
  };
  const redo = () => {
    const next = future.current.pop();
    if (!next) return;
    history.current.push(latest.current);
    latest.current = next;
    p.onNotesChange(next);
    setSel(null);
  };
  /** Write `pitch` (concert) at `start` with the palette's length; `spell` keeps a chosen sharp or flat. */
  const place = (start: number, pitch: number, chord = false, spell?: 1 | -1) => {
    const end = advance(grid, start, quarters, tSwing);
    const res = writeNote(latest.current, start, end, pitch, chord);
    const note: TimedNote = { ...res.note, ...(spell && { spell }), ...(inTriplet && { triplet: true as const }) };
    commit(
      res.notes.map((n) => (n === res.note ? note : n)),
      note,
      end,
    );
    setJustWrote(true);
    setNextAcc(null);
    p.onPreview(pitch);
    return { start, end };
  };
  /** A written pitch with the pending accidental: from the natural note when one is chosen, else in the key. */
  const withNextAcc = (natural: number, inKey: number) => (nextAcc === null ? inKey : natural + nextAcc);
  const accSpell = (): 1 | -1 | undefined => (nextAcc === 1 || nextAcc === -1 ? nextAcc : undefined);
  const sheetStart = () => sheet.measures[0]?.values[0]?.time ?? p.blankSpan?.from ?? 0;
  /** Where typing goes next: the cursor, else after the selected note, else the first bar. */
  const insertAt = () => cursor ?? (sel ? advance(grid, snapTime(grid, sel.start, 0.25, swingRatio), noteQuarters(sel), swingRatio) : sheetStart());
  /** A note's written length in quarters, from its start to its end on the grid. */
  const noteQuarters = (n: TimedNote) => {
    for (const q of [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.25]) if (n.end >= advance(grid, n.start, q, swingRatio) - 0.02 - q * 0.03) return q;
    return 0.25;
  };
  /** Put a sharp, flat or natural on a note (from its natural letter), keeping that spelling. */
  const setAccidental = (n: TimedNote, acc: 1 | -1 | 0) => {
    const w = n.pitch + inst.semitones;
    const natural = w - spell(w, fifths, minor, n.spell).alter;
    const note: TimedNote = { ...n, pitch: natural + acc - inst.semitones };
    if (acc === 0) delete note.spell;
    else note.spell = acc;
    commit(
      latest.current.map((x) => (x === n ? note : x)),
      note,
      cursor,
    );
    p.onPreview(note.pitch);
  };
  /** ♯ ♭ ♮: on the selected note, or held for the next note written. */
  const accidental = (acc: 1 | -1 | 0) => {
    if (sel && !justWrote) setAccidental(sel, acc);
    else setNextAcc((cur) => (cur === acc ? null : acc));
  };

  /** A rest: the picked note (and its chord) becomes one, or one goes in at the caret. */
  const writeRest = () => {
    if (sel && !justWrote) {
      const at = sel.start;
      commit(
        latest.current.filter((n) => Math.abs(n.start - at) > 1e-3),
        null,
        advance(grid, at, noteQuarters(sel), swingRatio),
      );
      return;
    }
    const at = insertAt();
    const end = advance(grid, at, quarters, tSwing);
    commit(clear(latest.current, at, end), null, end);
  };
  /** Pick a note: it's selected, the caret goes after it, and the palette shows its length. */
  const pick = (n: TimedNote) => {
    setJustWrote(false);
    setSel(n);
    // A triplet length (⅓, ⅔ or 1⅓ quarters) shows as that length with the triplet on.
    // In swing a long eighth lasts as long as a quarter triplet: only notes written as triplets count there.
    const trip = (n.triplet || swingRatio === null) && (["8", "q", "h"] as const).find((id) => {
      const end = advance(grid, n.start, (LENGTHS.find((l) => l.id === id)!.quarters * 2) / 3, null);
      return Math.abs(n.end - end) < 0.045 && Math.abs(n.end - advance(grid, n.start, noteQuarters(n), swingRatio)) > 0.02;
    });
    if (trip) {
      setLen(trip);
      setDotted(false);
      setTriplet(true);
      setCursor(advance(grid, n.start, (LENGTHS.find((l) => l.id === trip)!.quarters * 2) / 3, null));
      p.onPreview(n.pitch);
      return;
    }
    const q = noteQuarters(n);
    setCursor(advance(grid, n.start, q, swingRatio));
    const base = LENGTHS.find((l) => Math.abs(l.quarters - q) < 1e-6) ?? LENGTHS.find((l) => Math.abs(l.quarters * 1.5 - q) < 1e-6);
    if (base) {
      setLen(base.id);
      setDotted(Math.abs(base.quarters - q) > 1e-6);
      setTriplet(false);
    }
    p.onPreview(n.pitch);
  };
  /** Land on a rest: the caret goes to its start and the palette takes its length, so typing replaces it. */
  const pickRest = (v: NoteValue) => {
    setJustWrote(false);
    setSel(null);
    // The sheet's times are straight; in swing an offbeat rest is filled on the swung "and".
    setCursor(snapTime(grid, v.time, 1 / 12, swingRatio));
    // An empty bar's whole rest keeps the length you were writing in.
    if (v.duration === "w") return;
    const q = v.triplet ? (v.quarters * 3) / 2 : v.quarters;
    const base = LENGTHS.find((l) => Math.abs(l.quarters - q) < 1e-6) ?? LENGTHS.find((l) => Math.abs(l.quarters * 1.5 - q) < 1e-6);
    if (base) {
      setLen(base.id);
      setDotted(Math.abs(base.quarters - q) > 1e-6);
      setTriplet(v.triplet && !(Math.abs(base.quarters - q) > 1e-6));
    }
  };
  /** The rest the caret sits on (it starts there or the caret is inside it). */
  const restAt = (t: number | null) => (t === null ? undefined : restsDrawn.current.find(({ v }) => t >= v.time - 1e-3 && t < v.end - 1e-3)?.v);
  /** Choose a length (palette or 3–7, and dotted): it applies to the picked note too. */
  const applyLength = (id: LengthId, dot: boolean, trip = triplet) => {
    setLen(id);
    setDotted(dot);
    if (dot) setTriplet(false);
    if (!sel || justWrote) return;
    const okTrip = id === "8" || id === "q" || id === "h";
    const q = LENGTHS.find((l) => l.id === id)!.quarters * (dot ? 1.5 : 1) * (trip && okTrip && !dot ? 2 / 3 : 1);
    const asTriplet = trip && okTrip && !dot;
    const end = advance(grid, sel.start, q, asTriplet ? null : swingRatio);
    const res = setLength(latest.current, sel, end);
    const note: TimedNote = { ...res.note };
    if (asTriplet) note.triplet = true;
    else delete note.triplet;
    commit(
      res.notes.map((n) => (n === res.note ? note : n)),
      note,
      end,
    );
  };
  /** Triplet on or off, for the next notes and the picked one. */
  const toggleTriplet = () => {
    const on = !(triplet && tripletOk);
    const id: LengthId = tripletOk ? len : "8";
    setTriplet(on);
    applyLength(id, false, on);
  };

  // Notes played on a MIDI keyboard (or musical typing) go in at the cursor; played together, a chord.
  const stepIn = (pitch: number) => {
    const now = performance.now();
    const last = lastStep.current;
    if (last && now - last.at < 90) {
      const res = writeNote(latest.current, last.start, last.end, pitch, true);
      const note: TimedNote = inTriplet ? { ...res.note, triplet: true } : res.note;
      commit(
        res.notes.map((n) => (n === res.note ? note : n)),
        note,
        last.end,
      );
      lastStep.current = { ...last, at: now };
      return;
    }
    const { start, end } = place(insertAt(), pitch);
    lastStep.current = { at: now, start, end };
  };
  useEffect(() => {
    if (!p.stepInput) return;
    p.stepInput.current = editing ? stepIn : null;
  });

  // Bars: add one after the last, or drop an empty last one.
  const lastMeasure = sheet.measures[sheet.measures.length - 1];
  const lastBarStart = lastMeasure?.values[0]?.time ?? null;
  const canDropBar = sheet.measures.length > 1 && lastBarStart !== null && !p.notes.some((n) => n.start >= lastBarStart - 1e-3);
  const addBar = () => {
    const [from, to] = range();
    const s0 = grid[Math.max(0, segmentIndexAt(grid, to - 1e-3))];
    const barLen = (60 / s0.bpm) * s0.beats;
    p.onSpan({ from: p.blankSpan?.from ?? from, to: to + barLen - 0.02 });
  };
  const dropBar = () => {
    if (!canDropBar || lastBarStart === null) return;
    p.onSpan({ from: p.blankSpan?.from ?? range()[0], to: lastBarStart - 0.02 });
  };

  // Clicking the staff: select a note, or write one where you click.
  // Clicking the staff selects: a note picks it, a rest or empty beat moves the caret there.
  // Double-click (or ⇧-click, adding to a chord) writes a note at the pitch clicked.
  const staffAt = (e: React.MouseEvent<HTMLDivElement>) => {
    const host = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - host.left;
    const y = e.clientY - host.top;
    const inBar = layout.filter((b) => x >= b.x0 && x <= b.x1);
    if (!inBar.length) return null;
    const bar = inBar.reduce((a, b) => (Math.abs(midY(b) - y) < Math.abs(midY(a) - y) ? b : a));
    const staff = bar.staves.reduce((a, st) => (Math.abs(st.top + 20 - y) < Math.abs(a.top + 20 - y) ? st : a));
    const halfSpaces = (y - staff.top) / 5;
    // Only on the staff or a few ledger lines off it (above is for chords).
    if (halfSpaces < -7 || halfSpaces > 15) return null;
    return { bar, staff, halfSpaces, x };
  };
  const writeAtClick = (e: React.MouseEvent<HTMLDivElement>, chord: boolean) => {
    const at = staffAt(e);
    if (!at) return;
    const { bar, staff, halfSpaces, x } = at;
    const writtenPitch = withNextAcc(pitchAtStaff(halfSpaces, staff.clef, 0), pitchAtStaff(halfSpaces, staff.clef, fifths));
    const start = snapTime(grid, timeAt(bar, x), inTriplet ? baseQuarters * (2 / 3) : baseQuarters, tSwing);
    place(start, writtenPitch - inst.semitones, chord, accSpell());
  };
  const editClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.detail > 1) return; // the double-click writes
    if (e.shiftKey) return writeAtClick(e, true);
    const noteOf = (v: NoteValue | undefined) => {
      const w = v?.src?.[0];
      return w ? original(w) : null;
    };
    const hit = (e.target as Element).closest(".sn");
    const hitNote = hit ? noteOf(drawn.current.find((x) => x.el === hit || x.el.contains(hit))?.v) : null;
    if (hitNote) return pick(hitNote);
    const at = staffAt(e);
    if (!at) {
      setSel(null);
      return;
    }
    // Whatever sits at that point of the bar (a little leeway left of a notehead).
    const t = timeAt(at.bar, at.x + 8);
    const under = (list: { v: NoteValue }[]) => list.find(({ v }) => t >= v.time - 1e-3 && t < v.end - 1e-3)?.v;
    const n = noteOf(under(drawn.current));
    if (n) return pick(n);
    const r = under(restsDrawn.current);
    const q = inTriplet ? baseQuarters * (2 / 3) : baseQuarters;
    const t0 = timeAt(at.bar, at.x);
    // The beat (of the palette's length) the click falls in.
    let c = snapTime(grid, t0 - (advance(grid, t0, q, null) - t0) / 2, q, tSwing);
    if (r) {
      const from = snapTime(grid, r.time, 1 / 12, swingRatio);
      if (c <= from + 1e-3) return pickRest(r);
      c = Math.min(c, r.end - 1e-3);
    }
    setJustWrote(false);
    setSel(null);
    setCursor(c);
  };

  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      // Clicked away (a clip on the track, say): Delete and the rest are the app's.
      if (!hasFocus.current) return;
      const k = e.key;
      const done = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === "z") {
        // On a Mac the menu bar's Undo sends its own event; leave the real keypress to it.
        if (menuOwnsUndo(e)) return;
        if (e.shiftKey) redo();
        else undo();
        return done();
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (k === "Escape") {
        if (sel) setSel(null);
        else p.onEditing(false);
        return done();
      }
      if (/^[a-g]$/i.test(k)) {
        const before = sel ?? [...latest.current].reverse().find((n) => n.start < insertAt() - 1e-3);
        const near = before ? before.pitch + inst.semitones : clef === "bass" ? 50 : 71;
        const w = withNextAcc(letterPitch(k, near, 0), letterPitch(k, near, fifths));
        place(insertAt(), w - inst.semitones, e.shiftKey, accSpell());
        return done();
      }
      const lengthKey = LENGTHS.find((l) => l.key === k);
      if (lengthKey) {
        applyLength(lengthKey.id, dotted);
        return done();
      }
      if (k === ".") {
        applyLength(len, !dotted);
        return done();
      }
      if (k === "0") {
        writeRest();
        return done();
      }
      if (k === "t" || k === "T") {
        toggleTriplet();
        return done();
      }
      if ((k === "ArrowUp" || k === "ArrowDown") && sel) {
        const up = k === "ArrowUp";
        const note: TimedNote = { ...sel, pitch: Math.max(21, Math.min(108, sel.pitch + (up ? 1 : -1) * (e.shiftKey ? 12 : 1))) };
        // Raised notes are spelled as sharps, lowered ones as flats (an octave keeps the spelling).
        if (!e.shiftKey) note.spell = up ? 1 : -1;
        commit(
          latest.current.map((n) => (n === sel ? note : n)),
          note,
          cursor,
        );
        setJustWrote(false);
        p.onPreview(note.pitch);
        return done();
      }
      if (k === "ArrowLeft" || k === "ArrowRight") {
        // One stop per note onset (a chord is one stop, its top note selected) and per rest.
        const tops = [...latest.current].sort((a, b) => a.start - b.start || b.pitch - a.pitch).filter((n, i, all) => i === 0 || Math.abs(n.start - all[i - 1].start) > 1e-3);
        type Stop = { t: number; note?: TimedNote; rest?: NoteValue };
        const stops: Stop[] = [...tops.map((n) => ({ t: n.start, note: n })), ...restsDrawn.current.filter(({ v }) => !tops.some((n) => Math.abs(n.start - v.time) < 1e-3)).map(({ v }) => ({ t: snapTime(grid, v.time, 1 / 12, swingRatio), rest: v }))]
          .sort((a, b) => a.t - b.t)
          .filter((x, i, all) => i === 0 || Math.abs(x.t - all[i - 1].t) > 1e-3);
        const right = k === "ArrowRight";
        const at = sel && !justWrote ? sel.start : insertAt();
        // On a picked note or at a stop, step from it; from a caret between stops (inside a rest), the next one on.
        const onStop = (sel && !justWrote) || stops.some((x) => Math.abs(x.t - at) < 1e-3);
        const next = right ? stops.find((x) => (onStop ? x.t > at + 1e-3 : x.t >= at - 1e-3)) : [...stops].reverse().find((x) => x.t < at - 1e-3);
        if (next?.note) {
          pick(next.note);
        } else if (next?.rest) {
          pickRest(next.rest);
        } else if (right) {
          // Past the last note: the caret moves on to the empty beats.
          setSel(null);
          setCursor(advance(grid, insertAt(), quarters, tSwing));
        }
        return done();
      }
      if (k === "Backspace" || k === "Delete") {
        const onsets = [...latest.current].sort((a, b) => a.start - b.start || b.pitch - a.pitch).filter((n, i, all) => i === 0 || Math.abs(n.start - all[i - 1].start) > 1e-3);
        if (sel && !justWrote) {
          // The picked note goes; Backspace then picks the note before it.
          const rest = latest.current.filter((n) => n !== sel);
          const prev = k === "Backspace" ? [...onsets].reverse().find((n) => n.start < sel.start - 1e-3) : undefined;
          commit(rest, null, sel.start);
          if (prev) pick(prev);
          return done();
        }
        // From the caret: Backspace takes the note (or chord) before it, Delete the one at it.
        const at = insertAt();
        const target = k === "Backspace" ? [...onsets].reverse().find((n) => n.start < at - 1e-3) : onsets.find((n) => Math.abs(n.start - at) < 1e-3);
        if (target) commit(latest.current.filter((n) => Math.abs(n.start - target.start) > 1e-3), null, target.start);
        return done();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  // Mark the selected note on the staff.
  useEffect(() => {
    const w = sel && !justWrote ? written[p.notes.indexOf(sel)] : undefined;
    for (const d of drawn.current) d.el.classList.toggle("sel", !!w && !!d.v.src?.includes(w));
    // The rest the caret is on lights up: typing replaces it.
    const r = editing && !(sel && !justWrote) ? restAt(cursor) : undefined;
    for (const d of restsDrawn.current) d.el.classList.toggle("sel", !!r && d.v === r);
  });
  // The caret shows where the next note goes (after a picked note, too).
  // On a rest the rest itself lights up instead.
  const caretShown = editing && cursor !== null && !(!(sel && !justWrote) && restAt(cursor));
  const lastBar = layout[layout.length - 1];
  const cursorBar = caretShown ? (layout.find((b) => cursor! >= b.start - 1e-3 && cursor! < b.end - 1e-3) ?? (lastBar && cursor! >= lastBar.end - 1e-3 ? lastBar : null)) : null;
  /** Past the last bar the caret waits at its end (the next note adds a bar). */
  /** The rest the caret is on, boxed so it reads as the slot the next note fills. */
  const litRest = editing && !(sel && !justWrote) ? restAt(cursor) : undefined;
  const litBar = litRest && cursor !== null ? layout.find((b) => cursor >= b.start - 1e-3 && cursor < b.end - 1e-3) : undefined;
  /** The box covers just what the next note fills: from the caret, for the palette's length. */
  const litFrom = litBar && cursor !== null ? xAt(litBar, cursor) : 0;
  const litTo = litBar && cursor !== null ? xAt(litBar, Math.min(advance(grid, cursor, quarters, tSwing), litBar.end)) : 0;
  const caretX = cursorBar && cursor !== null ? (cursor >= cursorBar.end - 1e-3 ? cursorBar.x1 - 12 : xAt(cursorBar, cursor) - 5) : 0;

  // ---------- Follow playback ----------
  useEffect(() => {
    const hit = drawn.current.find(({ v }) => p.position >= v.time - 1e-3 && p.position < v.end);
    const el = hit?.el ?? null;
    if (el === lit.current) return;
    lit.current?.classList.remove("now");
    el?.classList.add("now");
    lit.current = el;
    if (el && p.playing) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [p.position, p.playing, sheet]);

  // ---------- Resize from the top edge (or the left edge, docked right) ----------
  const startResize = (e: React.PointerEvent) => {
    const y0 = e.clientY;
    const x0 = e.clientX;
    const h0 = p.height;
    const w0 = p.width;
    const move = (ev: PointerEvent) =>
      p.dock === "right"
        ? p.onResize(Math.max(300, Math.min(window.innerWidth * 0.6, w0 + (x0 - ev.clientX))))
        : p.onResize(Math.max(140, Math.min(window.innerHeight * 0.7, h0 + (y0 - ev.clientY))));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** The span of the written bars. */
  const range = (): [number, number] => {
    const ms = sheet.measures;
    const from = ms[0]?.values[0]?.time ?? 0;
    const last = ms[ms.length - 1]?.values ?? [];
    return [from, last[last.length - 1]?.end ?? from];
  };
  const spans = () => chordSpans(grid, ...range(), p.duration);

  const empty =
    p.notes.length === 0 && !p.blankSpan
      ? "Record a take with R, or pick a lick, to see it written out. Or start a blank sheet and write the notes in."
      : sheet.measures.length === 0
        ? "Too few notes to find a pulse. Set a tempo (tap T along with the song, or Detect) to put them in bars."
        : null;

  return (
    <section ref={pane} className={`sheet-pane ${p.dock === "right" ? "dock-right" : ""} ${editing ? "with-tools" : ""}`} style={p.dock === "right" ? undefined : { height: p.height }} aria-label="Lead sheet">
      <div className="sheet-resize" onPointerDown={startResize} title="Drag to resize" />
      <header className="sheet-head">
        <button
          className={`tool sheet-play ${p.soloPlaying ? "on" : ""}`}
          disabled={p.notes.length === 0}
          onClick={p.onPlay}
          title={p.soloPlaying ? "Stop" : "Play the notes on their own, without the recording"}
          aria-label={p.soloPlaying ? "Stop playing the notes" : "Play the notes"}
        >
          {p.soloPlaying ? <PauseIcon /> : <PlayIcon />}
        </button>
        <span className="sheet-title">{p.label ?? "Lead sheet"}</span>
        {p.onNewSheet && !guessed && p.notes.length > 0 && (
          <button className="tool" onClick={p.onNewSheet} title="Start a blank sheet over the cycle (or four bars from the playhead)">
            New sheet
          </button>
        )}
        {p.editable && !guessed && (
          <button className={`sheet-edit ${editing ? "on" : ""}`} onClick={() => p.onEditing(!editing)} title={editing ? "Stop editing (Esc)" : "Change, add or delete notes right on the staff"}>
            {editing ? (
              "Done"
            ) : (
              <>
                <PencilIcon />
                Edit notes
              </>
            )}
          </button>
        )}
        <div className="segmented sheet-feel" role="radiogroup" aria-label="Rhythm">
          {FEELS.map((f) => (
            <button key={f.id} role="radio" aria-checked={p.feel === f.id} className={p.feel === f.id ? "on" : ""} onClick={() => p.onFeel(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        <label className="sheet-select" title="The finest rhythm to write, like a score quantize. Auto picks 8ths, triplets or 16ths beat by beat.">
          <span>Quantize</span>
          <select value={p.resolution} onChange={(e) => p.onResolution(e.target.value as Resolution)}>
            {RESOLUTIONS.map((r) => (
              <option key={r.id} value={r.id} title={r.title}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        {sheet.swing !== null && (
          <span className="insp-hint" title="Where the offbeat eighths land, as a share of the beat. 50% is straight, 67% is triplet swing.">
            Played at {Math.round(sheet.swing * 100)}% swing
          </span>
        )}
        <span className="sheet-spacer" />
        <div className="sheet-menu">
          <button
            className="tool"
            disabled={sheet.measures.length === 0 || p.suggesting}
            aria-haspopup="menu"
            aria-expanded={chordMenu}
            onClick={() => setChordMenu((o) => !o)}
            title="Fill in chord symbols, two a bar. Click a chord to change it, or above the staff to add one."
          >
            {p.suggesting ? "Listening…" : "Chords"} <span className="caret">▾</span>
          </button>
          {chordMenu && (
            <div className="sheet-menu-list" role="menu" onPointerLeave={() => setChordMenu(false)}>
              <button
                role="menuitem"
                disabled={!voicings}
                onClick={() => {
                  setChordMenu(false);
                  p.onChordsFromNotes(spans(), concertKey > 0);
                }}
              >
                <strong>Name the chords I played</strong>
                <span>{voicings ? "From the voicings in this take" : "Needs chords in the take (three or more notes together)"}</span>
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setChordMenu(false);
                  p.onSuggestChords(spans(), concertKey > 0);
                }}
              >
                <strong>Listen to the recording</strong>
                <span>Suggest the band’s chords under these bars</span>
              </button>
              {p.chords.some((c) => c.time >= range()[0] - 1e-3 && c.time < range()[1]) && (
                <button
                  role="menuitem"
                  className="danger"
                  onClick={() => {
                    setChordMenu(false);
                    const [a, b] = range();
                    p.onChordsChange(p.chords.filter((c) => c.time < a - 1e-3 || c.time >= b));
                  }}
                >
                  <strong>Clear chords here</strong>
                </button>
              )}
            </div>
          )}
        </div>
        {!guessed && p.anchor !== null && (
          <label className="sheet-select" title="Where bar 1 goes: at the start of the cycle, or wherever the song's bars fall">
            <span>Bars</span>
            <select value={p.bars} onChange={(e) => p.onBars(e.target.value as Props["bars"])}>
              <option value="cycle">From cycle</option>
              <option value="song">Song’s bars</option>
            </select>
          </label>
        )}
        {!inst.semitones && (
          <label className="sheet-select" title="One staff, or two for a piano part (right and left hand)">
            <span>Staff</span>
            <select value={p.staves} onChange={(e) => p.onStaves(e.target.value as Props["staves"])}>
              <option value="auto">{p.staves === "auto" ? (score.staves.length > 1 ? "Auto: piano" : "Auto: single") : "Auto"}</option>
              <option value="single">Single</option>
              <option value="piano">Piano</option>
            </select>
          </label>
        )}
        <label className="sheet-select" title="The key sets the signature and how sharps and flats are spelled">
          <span>Key</span>
          <select value={p.keyFifths === null ? "auto" : String(p.keyFifths)} onChange={(e) => p.onKey(e.target.value === "auto" ? null : Number(e.target.value))}>
            <option value="auto">{autoKey ? `Auto: ${keyName(autoKey)}` : "Auto"}</option>
            {KEY_CHOICES.map((f) => (
              <option key={f} value={f}>
                {MAJ[f + 7]} / {MIN[f + 7]}
              </option>
            ))}
          </select>
        </label>
        <label className="sheet-select" title="Write it out for a transposing instrument">
          <span>For</span>
          <select value={inst.id} onChange={(e) => p.onInstrument(e.target.value)}>
            {INSTRUMENTS.map((i) => (
              <option key={i.id} value={i.id} title={i.label}>
                {i.short}
              </option>
            ))}
          </select>
        </label>
        <button className="tool" disabled={sheet.measures.length === 0} onClick={() => void engine.print()} title="Print, or save as PDF from the print dialog">
          Print
        </button>
        <button
          className="tool"
          disabled={sheet.measures.length === 0}
          onClick={() => {
            const title = inst.semitones ? `${p.title} (${inst.id.startsWith("Bb") ? "B♭" : inst.id.startsWith("Eb") ? "E♭" : inst.id})` : p.title;
            p.onExport(toMusicXml(score, title, clef, { chords: p.chords.map((c) => ({ time: c.time, name: inst.semitones ? transposeChord(c.name, inst.semitones, fifths > 0) : c.name })), fifths, minor, semitones: inst.semitones, partName: inst.semitones ? inst.label : undefined }), title);
          }}
          title="Export as MusicXML, to open in MuseScore, Sibelius, Dorico or Finale"
        >
          Export
        </button>
        <button
          className="tool icon-only"
          onClick={() => p.onDock(p.dock === "right" ? "bottom" : "right")}
          title={p.dock === "right" ? "Move the lead sheet below the track" : "Move the lead sheet to a column on the right"}
          aria-label={p.dock === "right" ? "Dock lead sheet below" : "Dock lead sheet on the right"}
        >
          {p.dock === "right" ? <DockBottomIcon /> : <DockRightIcon />}
        </button>
        <button className="tool" onClick={p.onClose} title="Hide the lead sheet (N)" aria-label="Hide lead sheet">
          ×
        </button>
      </header>
      {editing && (
        <div className="sheet-tools" role="toolbar" aria-label="Note entry">
          <div className="note-lengths" role="radiogroup" aria-label="Note length">
            {LENGTHS.map((l) => (
              <button key={l.id} role="radio" aria-checked={len === l.id} className={len === l.id ? "on" : ""} onClick={() => applyLength(l.id, dotted)} title={`${l.label} (${l.key})`}>
                <span className={`glyph ${l.id === "w" ? "" : "stem"}`}>{GLYPHS[l.id]}</span>
              </button>
            ))}
            <button
              role="checkbox"
              aria-checked={dotted}
              className={dotted ? "on" : ""}
              onClick={() => applyLength(len, !dotted)}
              title="Dotted (.)"
            >
              <span className="glyph">{"\uE1E7"}</span>
            </button>
            <button role="checkbox" aria-checked={inTriplet} className={`triplet ${inTriplet ? "on" : ""}`} onClick={toggleTriplet} title="Triplet: three in the time of two (T)">
              <span className="glyph tuplet">{"\uE883"}</span>
            </button>
            <button className="rest" onClick={writeRest} title="Rest (0): at the caret, or in place of the selected note">
              <span className="glyph">{REST_GLYPHS[len]}</span>
            </button>
          </div>
          <div className="note-lengths" role="group" aria-label="Accidentals">
            {([1, -1, 0] as const).map((a) => (
              <button
                key={a}
                className={nextAcc === a ? "on" : ""}
                onClick={() => accidental(a)}
                title={`${a === 1 ? "Sharp" : a === -1 ? "Flat" : "Natural"}: on the selected note, or the next one you write`}
              >
                <span className={`glyph acc ${a === -1 ? "flat" : ""}`}>{a === 1 ? "\uE262" : a === -1 ? "\uE260" : "\uE261"}</span>
              </button>
            ))}
          </div>
          <div className="sheet-tool-group">
            <button className="tool" onClick={undo} disabled={history.current.length === 0} title="Undo (⌘Z)">
              Undo
            </button>
            <button className="tool" onClick={redo} disabled={future.current.length === 0} title="Redo (⇧⌘Z)">
              Redo
            </button>
          </div>
          <div className="sheet-tool-group">
            <button className="tool" onClick={addBar} title="Add a bar at the end">
              + Bar
            </button>
            <button className="tool" onClick={dropBar} disabled={!canDropBar} title={canDropBar ? "Remove the last bar" : "Only an empty last bar can be removed"}>
              − Bar
            </button>
          </div>
          <span className="insp-hint" title="Click a note to select it, or a beat to put the caret there · Double-click the staff to write a note (⇧-click adds to a chord) · A–G next note · ↑↓ pitch (↑ sharp, ↓ flat, ⇧ octave) · ←→ move · 3–7 length · . dotted · T triplet · 0 rest · ⌫ delete · ⌘Z undo · Esc done">
            Click to place the caret, double-click to write, or play MIDI / type A–G. ←→ move, ↑↓ pitch, 3–7 length, T triplet, 0 rest.
          </span>
        </div>
      )}
      <div
        className="sheet-body"
        ref={body}
        onClick={(e) => {
          if (editing) return;
          const g = (e.target as Element).closest("[data-t]");
          if (g) p.onSeek(Number(g.getAttribute("data-t")));
        }}
      >
        {empty ? (
          <div className="sheet-empty">
            <p>{empty}</p>
            {p.onNewSheet && p.notes.length === 0 && (
              <button className="primary" onClick={p.onNewSheet} disabled={guessed} title={guessed ? "Set a tempo first: notes are written on its beats" : "An empty sheet over the cycle (or the bars at the playhead)"}>
                New blank sheet
              </button>
            )}
          </div>
        ) : (
          <>
            <h1 className="sheet-print-title">
              {p.title}
              {inst.semitones ? <small> {inst.label}</small> : null}
            </h1>
            {guessed && (
              <p className="sheet-guess">
                <span>
                  Bars guessed from your playing at {Math.round(grid[0]?.bpm ?? 0)} BPM. The song has no tempo yet, so these may not match its bars.
                </span>
                <button className="tool" disabled={p.findingBeat} onClick={() => p.onFindBeat(...range())}>
                  {p.findingBeat ? "Listening…" : "Find the song’s beat"}
                </button>
              </p>
            )}
            <div className="sheet-print-score" aria-hidden />
            <div className={`sheet-score ${editing ? "editing" : ""}`} onClick={editing ? editClick : undefined} onDoubleClick={editing ? (e) => !e.shiftKey && writeAtClick(e, false) : undefined}>
              {cursorBar && cursor !== null && (
                <div ref={(el) => el?.scrollIntoView({ block: "nearest" })} className="sheet-cursor" style={{ left: caretX, top: cursorBar.y - 10, height: cursorBar.staves[cursorBar.staves.length - 1].top - cursorBar.y + 60 }} />
              )}
              {litRest && litBar && (
                <div
                  ref={(el) => el?.scrollIntoView({ block: "nearest" })}
                  className="sheet-restsel"
                  style={{
                    left: litFrom - 8,
                    width: Math.max(24, litTo - litFrom),
                    top: litBar.y - 8,
                    height: litBar.staves[litBar.staves.length - 1].top - litBar.y + 56,
                  }}
                />
              )}
              <div className="sheet-chords">
                {layout.map((b, i) => (
                  <div
                    key={i}
                    className="chord-lane"
                    style={{ left: b.x0, width: b.x1 - b.x0, top: b0(b) - 4 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      addAt(e, b);
                    }}
                    title="Click to add a chord"
                  />
                ))}
                {shown.map(({ c, x, y, name }) =>
                  chordEdit?.id === c.id ? null : (
                    <button
                      key={c.id}
                      className="chord-sym"
                      style={{ left: x, top: y }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setChordEdit({ time: c.time, id: c.id, x, y, value: name });
                      }}
                      title="Click to change; clear it to remove"
                    >
                      {name}
                    </button>
                  ),
                )}
                {chordEdit && (
                  <input
                    className="chord-edit"
                    style={{ left: chordEdit.x, top: chordEdit.y - 2 }}
                    autoFocus
                    value={chordEdit.value}
                    placeholder="Dm7"
                    onChange={(e) => setChordEdit({ ...chordEdit, value: e.target.value })}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") commitChord();
                      if (e.key === "Escape") setChordEdit(null);
                    }}
                    onBlur={commitChord}
                  />
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

interface BarLayout {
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
function xAt(b: BarLayout, t: number): number {
  const pts = b.points;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [t0, x0] = pts[i];
    const [t1, x1] = pts[i + 1];
    if (t <= t1 || i + 2 === pts.length) return t1 > t0 ? x0 + ((Math.max(t0, t) - t0) / (t1 - t0)) * (x1 - x0) : x0;
  }
  return pts[0]?.[1] ?? b.x0;
}

/** The inverse: time for an x within a bar. */
/** The printable width of a page (A4 or Letter, less the print margins), in CSS pixels. */
const PRINT_WIDTH = 680;

function timeAt(b: BarLayout, x: number): number {
  const pts = b.points;
  if (x <= pts[0][1]) return pts[0][0];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [t0, x0] = pts[i];
    const [t1, x1] = pts[i + 1];
    if (x <= x1) return x1 > x0 ? t0 + ((x - x0) / (x1 - x0)) * (t1 - t0) : t0;
  }
  return pts[pts.length - 1][0];
}

const b0 = (b: BarLayout) => b.chordY ?? b.y - 26;

/** Note-length glyphs in Bravura (SMuFL): 16th, 8th, quarter, half, whole. */
const GLYPHS: Record<LengthId, string> = { "16": "\uE1D9", "8": "\uE1D7", q: "\uE1D5", h: "\uE1D3", w: "\uE1D2" };
const REST_GLYPHS: Record<LengthId, string> = { "16": "\uE4E7", "8": "\uE4E6", q: "\uE4E5", h: "\uE4E4", w: "\uE4E3" };

/** The middle of a bar's staves, for picking the line a click is on. */
const midY = (b: BarLayout) => (b.staves[0].top + b.staves[b.staves.length - 1].top) / 2 + 20;
