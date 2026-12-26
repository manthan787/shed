import { useEffect, useMemo, useRef, useState } from "react";
import type { Lick } from "../lib/licks";
import { formatTime } from "../lib/time";
import { loadSession } from "../lib/session";
import { anchorGrid, guessGrid } from "../lib/grid";
import { buildScore, type Feel, type NoteValue, type Resolution } from "../lib/notation";
import { detectKey } from "../lib/keys";
import { drawChordText, engraveScore, fontsReady } from "../lib/engrave";
import { PauseIcon, PlayIcon } from "./Icons";

interface Props {
  licks: Lick[];
  location: string;
  /** The recording loaded now, and whether it's playing (and where). */
  currentSong: string | null;
  playing: boolean;
  position: number;
  /** The lick whose recording is loading, to play. */
  loadingId: string | null;
  /** The lick last played or opened. */
  activeId: string | null;
  feel: Feel;
  resolution: Resolution;
  bars: "cycle" | "song";
  speed: number;
  onSpeed: (s: number) => void;
  /** Loop the lick's slice of its recording (loading it if needed); again to pause. */
  onPlay: (lick: Lick) => void;
  /** Go to the lick in its recording, to revise it there. */
  onOpen: (lick: Lick) => void;
  onExport: (lick: Lick) => void;
  onDelete: (lick: Lick) => void;
  onClose: () => void;
}

const SPEEDS = [0.5, 0.75, 1];

/** Every saved lick, from every recording, as sheet music you can play against the recording. */
export function LicksPage(p: Props) {
  const [query, setQuery] = useState("");
  const [song, setSong] = useState<string>("all");

  const songs = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of p.licks) m.set(l.song.path, l.song.title);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [p.licks]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = p.licks
      .filter((l) => song === "all" || l.song.path === song)
      .filter(
        (l) =>
          !q ||
          l.title.toLowerCase().includes(q) ||
          l.song.title.toLowerCase().includes(q) ||
          (l.song.artist ?? "").toLowerCase().includes(q) ||
          l.collection.toLowerCase().includes(q) ||
          l.tags.some((t) => t.toLowerCase().includes(q)),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const map = new Map<string, Lick[]>();
    for (const l of shown) map.set(l.collection || "Unsorted", [...(map.get(l.collection || "Unsorted") ?? []), l]);
    return [...map.entries()].sort(([a], [b]) => (a === "Unsorted" ? 1 : b === "Unsorted" ? -1 : a.localeCompare(b)));
  }, [p.licks, query, song]);

  return (
    <div className="licks-page">
      <div className="licks-inner">
        <header className="licks-head">
          <div>
            <h1>Licks</h1>
            <p>
              {p.licks.length} {p.licks.length === 1 ? "lick" : "licks"} from {songs.length} {songs.length === 1 ? "recording" : "recordings"}. Play one to loop it against its recording.
            </p>
          </div>
          <button className="tool" onClick={p.onClose} title="Back (⌘B)">
            Done
          </button>
        </header>
        {p.licks.length > 0 && (
          <div className="licks-filters">
            <input className="lib-search" placeholder="Search titles, songs, collections, tags" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            <select value={song} onChange={(e) => setSong(e.target.value)} aria-label="Recording">
              <option value="all">All recordings</option>
              {songs.map(([path, title]) => (
                <option key={path} value={path}>
                  {title}
                </option>
              ))}
            </select>
            <div className="segmented" role="radiogroup" aria-label="Speed">
              {SPEEDS.map((s) => (
                <button key={s} role="radio" aria-checked={Math.abs(p.speed - s) < 1e-3} className={Math.abs(p.speed - s) < 1e-3 ? "on" : ""} onClick={() => p.onSpeed(s)}>
                  {Math.round(s * 100)}%
                </button>
              ))}
            </div>
          </div>
        )}
        {p.licks.length === 0 ? (
          <p className="insp-hint lib-empty">
            No licks yet. In a recording, transcribe a phrase (record yourself or write it on the lead sheet), then choose <strong>Save as lick</strong>. Licks are saved as files in{" "}
            <span className="path">{p.location}</span>.
          </p>
        ) : groups.length === 0 ? (
          <p className="insp-hint lib-empty">No licks match.</p>
        ) : (
          groups.map(([collection, items]) => (
            <section key={collection} className="licks-group">
              <h2>
                {collection} <span className="count">{items.length}</span>
              </h2>
              {items.map((l) => {
                const here = p.currentSong === l.song.path;
                const sounding = here && p.playing && p.position >= l.region.start - 0.05 && p.position <= l.region.end + 0.05;
                return (
                  <article key={l.id} className={`lick-card ${l.id === p.activeId ? "on" : ""}`}>
                    <div className="lick-card-head">
                      <button className={`lick-play ${sounding ? "playing" : ""}`} onClick={() => p.onPlay(l)} disabled={p.loadingId === l.id} title={sounding ? "Pause" : "Loop this lick against its recording"}>
                        {p.loadingId === l.id ? <span className="spinner" /> : sounding ? <PauseIcon /> : <PlayIcon />}
                      </button>
                      <div className="lick-card-title">
                        <h3>{l.title}</h3>
                        <span className="lick-sub">
                          {l.song.title}
                          {l.song.artist ? `, ${l.song.artist}` : ""} · {formatTime(l.region.start, false)}–{formatTime(l.region.end, false)}
                        </span>
                        {l.tags.length > 0 && (
                          <span className="tags">
                            {l.tags.map((t) => (
                              <span key={t} className="tag">
                                {t}
                              </span>
                            ))}
                          </span>
                        )}
                      </div>
                      <div className="lick-actions">
                        <button className="tool" onClick={() => p.onOpen(l)} title="Open in its recording to revise it">
                          Open
                        </button>
                        <button className="tool" onClick={() => p.onExport(l)} title="Export as a MIDI file">
                          MIDI
                        </button>
                        <button className="tool danger" onClick={() => p.onDelete(l)} title="Delete lick">
                          Delete
                        </button>
                      </div>
                    </div>
                    <LickSheet lick={l} feel={p.feel} resolution={p.resolution} bars={p.bars} position={here ? p.position : -1} />
                  </article>
                );
              })}
            </section>
          ))
        )}
      </div>
    </div>
  );
}

/** A lick's notes on a staff, with its song's tempo, key and chords; the sounding note lights up. */
function LickSheet({ lick, feel, resolution, bars, position }: { lick: Lick; feel: Feel; resolution: Resolution; bars: "cycle" | "song"; position: number }) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [ready, setReady] = useState(false);
  const drawn = useRef<{ el: SVGElement; v: NoteValue }[]>([]);
  const lit = useRef<SVGElement | null>(null);

  useEffect(() => void fontsReady.then(setReady), []);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const data = useMemo(() => {
    const s = loadSession(lick.song.path);
    const notes = lick.notes;
    const first = Math.min(...notes.map((n) => n.start), lick.region.start);
    const end = lick.region.end + 4;
    const base = s.grid?.length ? s.grid : guessGrid(notes);
    // Bar 1 starts with the lick (as on its lead sheet), unless bars follow the song.
    const grid = s.grid?.length && bars === "cycle" ? anchorGrid(base, lick.region.start, first, end) : base;
    const detected = detectKey(notes);
    const fifths = s.sheetKey ?? detected?.fifths ?? 0;
    const minor = detected?.fifths === fifths ? detected.minor : false;
    const score = buildScore(notes, grid, end, feel, s.sheetStaves ?? "auto", resolution);
    const chords = (s.chords ?? []).filter((c) => c.time >= lick.region.start - 0.05 && c.time < lick.region.end);
    return { score, fifths, minor, chords };
  }, [lick, feel, resolution, bars]);

  useEffect(() => {
    const el = host.current;
    if (!el || !ready || width === 0) return;
    drawn.current = [];
    lit.current = null;
    const ink = getComputedStyle(document.documentElement).getPropertyValue("--text").trim() || "#e8e9ec";
    const layout = engraveScore(el, {
      score: data.score,
      width,
      fifths: data.fifths,
      minor: data.minor,
      ink,
      onValue: (svg, v) => {
        if (v.pitches) {
          svg.classList.add("sn");
          drawn.current.push({ el: svg, v });
        }
      },
    });
    drawChordText(el, layout, data.chords, ink);
  }, [data, width, ready]);

  // Follow playback.
  useEffect(() => {
    const hit = position < 0 ? undefined : drawn.current.find(({ v }) => position >= v.time - 1e-3 && position < v.end);
    const el = hit?.el ?? null;
    if (el === lit.current) return;
    lit.current?.classList.remove("now");
    el?.classList.add("now");
    lit.current = el;
  }, [position]);

  return <div ref={host} className="lick-sheet" />;
}
