import { useEffect, useMemo, useRef, useState } from "react";
import { Accidental, Beam, Dot, Formatter, Fraction, Renderer, Stave, StaveNote, StaveTie, Tuplet, Voice } from "vexflow/bravura";
import { engine, type TimedNote } from "../lib/engine";
import type { Grid } from "../lib/grid";
import { buildSheet, chooseClef, FEELS, toMusicXml, vexKey, type Feel, type NoteValue } from "../lib/notation";
import { detectKey, instrument, INSTRUMENTS, keyName, transposeFifths, vexKeySpec } from "../lib/keys";

const MAJ = ["C♭", "G♭", "D♭", "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯"];
const MIN = ["A♭m", "E♭m", "B♭m", "Fm", "Cm", "Gm", "Dm", "Am", "Em", "Bm", "F♯m", "C♯m", "G♯m", "D♯m", "A♯m"];
/** Key choices: the twelve usual signatures, flats first. */
const KEY_CHOICES = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6];

interface Props {
  label: string | null;
  notes: TimedNote[];
  grid: Grid;
  duration: number;
  position: number;
  playing: boolean;
  feel: Feel;
  height: number;
  onFeel: (f: Feel) => void;
  onSeek: (t: number) => void;
  /** Title for the export and the printed page. */
  title: string;
  /** Concert key as fifths, or null to detect it. */
  keyFifths: number | null;
  onKey: (fifths: number | null) => void;
  instrument: string;
  onInstrument: (id: string) => void;
  onExport: (xml: string, title: string) => void;
  onResize: (h: number) => void;
  onClose: () => void;
}

const LINE_H = 128;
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
  const lit = useRef<SVGElement | null>(null);

  useEffect(() => void fontsReady.then(setReady), []);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const inst = instrument(p.instrument);
  const autoKey = useMemo(() => detectKey(p.notes), [p.notes]);
  const concertKey = p.keyFifths ?? autoKey?.fifths ?? 0;
  // The signature doesn't say major or minor: trust detection when it agrees.
  const minor = autoKey?.fifths === concertKey ? autoKey.minor : false;
  // Transposing instruments read up from concert pitch, always in treble clef.
  const fifths = inst.semitones ? transposeFifths(concertKey, inst.semitones) : concertKey;
  const written = useMemo(() => (inst.semitones ? p.notes.map((n) => ({ ...n, pitch: n.pitch + inst.semitones })) : p.notes), [p.notes, inst.semitones]);
  const clef = useMemo(() => (inst.semitones ? "treble" : chooseClef(p.notes)), [p.notes, inst.semitones]);
  const sheet = useMemo(() => buildSheet(written, p.grid, p.duration, p.feel), [written, p.grid, p.duration, p.feel]);

  // ---------- Engrave ----------
  useEffect(() => {
    const host = body.current?.querySelector<HTMLDivElement>(".sheet-score");
    if (!host || !ready || width === 0) return;
    host.innerHTML = "";
    drawn.current = [];
    lit.current = null;
    if (sheet.measures.length === 0) return;

    const perLine = width < 560 ? 2 : width < 1500 ? 4 : 6;
    const lines = Math.ceil(sheet.measures.length / perLine);
    const renderer = new Renderer(host, Renderer.Backends.SVG);
    renderer.resize(width, lines * LINE_H + 20);
    const ctx = renderer.getContext();
    const ink = getComputedStyle(document.documentElement).getPropertyValue("--text").trim() || "#ecedf0";
    ctx.setFillStyle(ink);
    ctx.setStrokeStyle(ink);

    const staveW = (width - MARGIN * 2) / perLine;
    const ties: { first: StaveNote | null; last: StaveNote | null; n: number }[] = [];
    let pending: { note: StaveNote; line: number; n: number } | null = null;
    let prevSig = "";

    sheet.measures.forEach((m, i) => {
      const line = Math.floor(i / perLine);
      const col = i % perLine;
      const stave = new Stave(MARGIN + col * staveW, 10 + line * LINE_H, staveW);
      const sig = `${m.beats}/${m.unit}`;
      if (col === 0) {
        stave.addClef(clef);
        if (fifths !== 0) stave.addKeySignature(vexKeySpec(fifths));
        stave.setMeasure(m.bar);
      }
      if (i === 0 || sig !== prevSig) stave.addTimeSignature(sig);
      prevSig = sig;
      stave.setContext(ctx).draw();

      const notes = m.values.map((v) => {
        const rest = v.pitches === null;
        const note = new StaveNote({
          keys: rest ? [clef === "bass" ? "d/3" : "b/4"] : v.pitches!.map((pt) => vexKey(pt, fifths, minor)),
          duration: `${v.duration}${rest ? "r" : ""}`,
          dots: v.dots,
          clef,
          autoStem: true,
        });
        if (v.dots) Dot.buildAndAttach([note], { all: true });
        return note;
      });
      const voice = new Voice({ numBeats: m.beats, beatValue: m.unit }).setMode(Voice.Mode.SOFT).addTickables(notes);
      Accidental.applyAccidentals([voice], vexKeySpec(fifths));

      // Triplets: consecutive triplet values within one beat form a group.
      const tuplets: Tuplet[] = [];
      let group: StaveNote[] = [];
      let groupBeat = -1;
      const flush = () => {
        if (group.length) tuplets.push(new Tuplet(group, { numNotes: 3, notesOccupied: 2, bracketed: group.some((n) => n.isRest()) }));
        group = [];
      };
      m.values.forEach((v, k) => {
        if (!v.triplet || v.beat !== groupBeat) flush();
        if (v.triplet) {
          group.push(notes[k]);
          groupBeat = v.beat;
        }
      });
      flush();

      const beamGroup = m.unit === 8 ? new Fraction(3, 8) : new Fraction(1, m.unit);
      const beams = Beam.generateBeams(notes, { groups: [beamGroup] });
      new Formatter().joinVoices([voice]).format([voice], Math.max(40, stave.getNoteEndX() - stave.getNoteStartX() - 8));
      voice.draw(ctx, stave);
      beams.forEach((b) => b.setContext(ctx).draw());
      tuplets.forEach((t) => t.setContext(ctx).draw());

      m.values.forEach((v, k) => {
        const note = notes[k];
        if (pending && v.pitches) {
          if (pending.line === line) ties.push({ first: pending.note, last: note, n: v.pitches.length });
          else {
            // Across a line break: half a tie on each side.
            ties.push({ first: pending.note, last: null, n: pending.n });
            ties.push({ first: null, last: note, n: v.pitches.length });
          }
          pending = null;
        }
        if (v.tieNext && v.pitches) pending = { note, line, n: v.pitches.length };
        const el = note.getSVGElement();
        if (el && v.pitches) {
          el.setAttribute("data-t", String(v.time));
          el.classList.add("sn");
          drawn.current.push({ el, v });
        }
      });
    });

    for (const t of ties) {
      const idx = Array.from({ length: t.n }, (_, k) => k);
      new StaveTie({ firstNote: t.first, lastNote: t.last, firstIndexes: idx, lastIndexes: idx }).setContext(ctx).draw();
    }
  }, [sheet, clef, width, ready, fifths, minor]);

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

  // ---------- Resize from the top edge ----------
  const startResize = (e: React.PointerEvent) => {
    const y0 = e.clientY;
    const h0 = p.height;
    const move = (ev: PointerEvent) => p.onResize(Math.max(140, Math.min(window.innerHeight * 0.7, h0 + (y0 - ev.clientY))));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const empty =
    p.grid.length === 0
      ? "Set a tempo first: tap T along with the song, or use Detect. Then notes can be placed in bars."
      : p.notes.length === 0
        ? "Record a take with R, or pick a lick, to see it written out."
        : null;

  return (
    <section className="sheet-pane" style={{ height: p.height }} aria-label="Lead sheet">
      <div className="sheet-resize" onPointerDown={startResize} title="Drag to resize" />
      <header className="sheet-head">
        <span className="sheet-title">{p.label ?? "Lead sheet"}</span>
        <div className="segmented sheet-feel" role="radiogroup" aria-label="Rhythm">
          {FEELS.map((f) => (
            <button key={f.id} role="radio" aria-checked={p.feel === f.id} className={p.feel === f.id ? "on" : ""} onClick={() => p.onFeel(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        {sheet.swing !== null && (
          <span className="insp-hint" title="Where the offbeat eighths land, as a share of the beat. 50% is straight, 67% is triplet swing.">
            Played at {Math.round(sheet.swing * 100)}% swing
          </span>
        )}
        <span className="sheet-spacer" />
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
              <option key={i.id} value={i.id}>
                {i.label}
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
            p.onExport(toMusicXml(sheet, title, clef, { fifths, minor, semitones: inst.semitones, partName: inst.semitones ? inst.label : "Transcription" }), title);
          }}
          title="Open in MuseScore, Sibelius, Dorico or Finale"
        >
          Export MusicXML
        </button>
        <button className="tool" onClick={p.onClose} title="Hide the lead sheet (N)" aria-label="Hide lead sheet">
          ×
        </button>
      </header>
      <div
        className="sheet-body"
        ref={body}
        onClick={(e) => {
          const g = (e.target as Element).closest("[data-t]");
          if (g) p.onSeek(Number(g.getAttribute("data-t")));
        }}
      >
        {empty ? (
          <p className="sheet-empty">{empty}</p>
        ) : (
          <>
            <h1 className="sheet-print-title">
              {p.title}
              {inst.semitones ? <small> {inst.label}</small> : null}
            </h1>
            <div className="sheet-score" />
          </>
        )}
      </div>
    </section>
  );
}
