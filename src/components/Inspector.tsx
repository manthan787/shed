import { useRef } from "react";
import type { Track } from "../lib/engine";
import type { TrackMeta } from "../lib/session";
import type { Region } from "../lib/types";
import { formatTime } from "../lib/time";
import type { Lick, Take } from "../lib/licks";
import type { Assessment } from "../lib/assess";
import { Section, SectionFolds } from "./Section";

interface Props {
  track: Track;
  meta: TrackMeta | null;
  speed: number;
  semitones: number;
  cents: number;
  volume: number;
  loop: Region | null;
  loopEnabled: boolean;
  onSpeed: (v: number) => void;
  onSemitones: (v: number) => void;
  onCents: (v: number) => void;
  isolate: number;
  onIsolate: (v: number) => void;
  onVolume: (v: number) => void;
  onNudgeLoop: (edge: "start" | "end", delta: number) => void;
  onClearLoop: () => void;
  takes: Take[];
  selectedTake: string | null;
  selectedLick: Lick | null;
  recording: boolean;
  /** Hear the notes on Shed's piano with the recording, or solo with the recording muted. */
  notesMode: "off" | "with" | "solo";
  onSelectTake: (id: string) => void;
  onSaveTake: () => void;
  onClearTakes: () => void;
  onDeleteTake: (id: string) => void;
  /** Scores for takes recorded over a lick (shown in the list). */
  assessments: Map<string, { lick: Lick; result: Assessment }>;
  /** Pick a mode; picking the current one turns it off. */
  onNotesMode: (m: "with" | "solo") => void;
  /** Start a blank lead sheet to write notes on. */
  onNewSheet?: () => void;
  /** There's a tempo to write on. */
  canWrite: boolean;
  onExportLick: (l: Lick) => void;
  onCloseLick: () => void;
  /** The Tempo section, rendered after Cycle. */
  tempoPanel?: React.ReactNode;
  /** Folded sections and width, remembered in settings. */
  folded: string[];
  onToggleFold: (id: string) => void;
  width: number;
  onResize: (w: number) => void;
}

const SPEEDS = [0.5, 0.6, 0.75, 0.9, 1];
const NUDGE = 0.05;
const SOURCE: Record<string, string> = { youtube: "YouTube", spotify: "Spotify", file: "File" };
export const SIDEBAR_MIN = 210;
export const SIDEBAR_MAX = 420;

const ISOLATE = [
  { label: "Off", hint: "The whole band, unfiltered." },
  { label: "Bass", hint: "Only the low end: follow the bass line." },
  { label: "Melody", hint: "The middle of the range, where most lead lines sit." },
  { label: "No bass", hint: "Cuts the low end so voicings come through." },
  { label: "No centre", hint: "Cancels what’s panned to the middle, often the soloist." },
];

function pitchLabel(semitones: number, cents: number) {
  if (semitones === 0 && cents === 0) return "Original";
  const st = semitones === 0 ? "" : `${semitones > 0 ? "+" : "−"}${Math.abs(semitones)} st`;
  const ct = cents === 0 ? "" : `${cents > 0 ? "+" : "−"}${Math.abs(cents)}¢`;
  return [st, ct].filter(Boolean).join(" ");
}

/** A labelled slider row: label left, value right, slider underneath. */
function Field({ label, value, children }: { label: string; value?: string; children: React.ReactNode }) {
  return (
    <div className="ctl">
      <div className="ctl-head">
        <span>{label}</span>
        {value !== undefined && <span className="tnum">{value}</span>}
      </div>
      {children}
    </div>
  );
}

export function Inspector(p: Props) {
  const title = p.meta?.title ?? p.track.name;
  const drag = useRef<{ x: number; w: number } | null>(null);
  const facts = [
    SOURCE[p.meta?.source ?? "file"],
    formatTime(p.track.duration, false),
    `${(p.track.sourceSampleRate / 1000).toFixed(1)} kHz ${p.track.sourceChannels === 1 ? "mono" : "stereo"}`,
  ].join(", ");

  return (
    <SectionFolds.Provider value={{ folded: p.folded, toggle: p.onToggleFold }}>
      <aside className="inspector">
        <div className="insp-scroll">
          <header className="insp-track">
            <div className="insp-title" title={title}>
              {title}
            </div>
            {p.meta?.artist && <div className="insp-sub">{p.meta.artist}</div>}
            <div className="insp-facts">{facts}</div>
          </header>

          <Section id="playback" title="Playback" value={`${Math.round(p.speed * 100)}%`}>
            <Field label="Speed" value={`${Math.round(p.speed * 100)}%`}>
              <input type="range" min={25} max={150} value={Math.round(p.speed * 100)} onChange={(e) => p.onSpeed(Number(e.target.value) / 100)} onDoubleClick={() => p.onSpeed(1)} aria-label="Speed" />
              <div className="segmented">
                {SPEEDS.map((s) => (
                  <button key={s} className={Math.abs(p.speed - s) < 0.001 ? "on" : ""} onClick={() => p.onSpeed(s)}>
                    {Math.round(s * 100)}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Volume" value={`${Math.round(p.volume * 100)}%`}>
              <input type="range" min={0} max={150} value={Math.round(p.volume * 100)} onChange={(e) => p.onVolume(Number(e.target.value) / 100)} onDoubleClick={() => p.onVolume(1)} aria-label="Volume" />
            </Field>
          </Section>

          <Section id="pitch" title="Pitch" value={pitchLabel(p.semitones, p.cents)}>
            <Field label="Transpose" value={`${p.semitones > 0 ? "+" : ""}${p.semitones} st`}>
              <div className="stepper">
                <button onClick={() => p.onSemitones(Math.max(-12, p.semitones - 1))} title="Down a semitone (−)">
                  −
                </button>
                <input type="range" min={-12} max={12} value={p.semitones} onChange={(e) => p.onSemitones(Number(e.target.value))} onDoubleClick={() => p.onSemitones(0)} aria-label="Transpose" />
                <button onClick={() => p.onSemitones(Math.min(12, p.semitones + 1))} title="Up a semitone (=)">
                  +
                </button>
              </div>
            </Field>
            <Field label="Fine tune" value={`${p.cents > 0 ? "+" : ""}${p.cents}¢`}>
              <input type="range" min={-50} max={50} value={p.cents} onChange={(e) => p.onCents(Number(e.target.value))} onDoubleClick={() => p.onCents(0)} aria-label="Fine tune" title="For records that aren’t tuned to A440" />
            </Field>
          </Section>

          <Section id="isolate" title="Isolate" value={ISOLATE[p.isolate]?.label ?? "Off"}>
            <div className="segmented isolate">
              {ISOLATE.map((m, i) => (
                <button key={m.label} className={p.isolate === i ? "on" : ""} onClick={() => p.onIsolate(i)} title={m.hint}>
                  {m.label}
                </button>
              ))}
            </div>
            <p className="insp-hint">{ISOLATE[p.isolate]?.hint}</p>
          </Section>

          <Section id="cycle" title="Cycle" value={p.loop ? `${(p.loop.end - p.loop.start).toFixed(2)} s` : "None"}>
            {p.loop ? (
              <>
                {(["start", "end"] as const).map(
                  (edge) =>
                    p.loop && (
                      <div className="cycle-edge" key={edge}>
                        <span>{edge === "start" ? "Start" : "End"}</span>
                        <button onClick={() => p.onNudgeLoop(edge, -NUDGE)} title="Nudge 50 ms earlier">
                          ‹
                        </button>
                        <span className="tnum">{formatTime(p.loop[edge])}</span>
                        <button onClick={() => p.onNudgeLoop(edge, NUDGE)} title="Nudge 50 ms later">
                          ›
                        </button>
                      </div>
                    ),
                )}
                <button className="link-btn" onClick={p.onClearLoop}>
                  Remove cycle
                </button>
              </>
            ) : (
              <p className="insp-hint">Drag in the ruler or across the waveform, or press [ and ] while listening.</p>
            )}
          </Section>

          {p.tempoPanel}

          <NotesSection {...p} />
        </div>

        <div
          className="insp-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuemin={SIDEBAR_MIN}
          aria-valuemax={SIDEBAR_MAX}
          aria-valuenow={p.width}
          tabIndex={0}
          onPointerDown={(e) => {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, w: p.width };
          }}
          onPointerMove={(e) => {
            if (!drag.current) return;
            p.onResize(Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, drag.current.w + e.clientX - drag.current.x))));
          }}
          onPointerUp={() => (drag.current = null)}
          onDoubleClick={() => p.onResize(250)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") p.onResize(Math.max(SIDEBAR_MIN, p.width - 10));
            else if (e.key === "ArrowRight") p.onResize(Math.min(SIDEBAR_MAX, p.width + 10));
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        />
      </aside>
    </SectionFolds.Provider>
  );
}

function NotesSection(p: Props) {
  if (p.selectedLick) {
    const l = p.selectedLick;
    return (
      <Section id="notes" title="Lick" value={`${l.notes.length} notes`}>
        <div className="lick-card">
          <div className="lick-title">{l.title}</div>
          {l.collection && <div className="insp-hint">{l.collection}</div>}
        </div>
        <div className="btn-row">
          <NotesButtons mode={p.notesMode} onMode={p.onNotesMode} what="lick" />
        </div>
        <div className="btn-row">
          <button onClick={() => p.onExportLick(l)}>Export MIDI</button>
        </div>
        <button className="link-btn" onClick={p.onCloseLick}>
          Back to takes
        </button>
      </Section>
    );
  }
  return (
    <Section id="notes" title="Takes" value={p.takes.length ? String(p.takes.length) : "None"}>
      {p.takes.length === 0 ? (
        <>
          <p className="insp-hint">
            {p.recording
              ? "Recording. Each pass of the cycle becomes a take."
              : "Press R and play along: each pass of the cycle becomes a take. Or write the notes yourself on a blank sheet."}
          </p>
          {!p.recording && p.onNewSheet && (
            <div className="btn-row">
              <button onClick={p.onNewSheet} disabled={!p.canWrite} title={p.canWrite ? "A blank lead sheet over the cycle (or four bars from the playhead)" : "Set a tempo first: notes are written on its beats"}>
                Write notes
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <ul className="takes">
            {p.takes.map((t) => {
              const a = p.assessments.get(t.id);
              const written = t.source === "written";
              const name = `${written ? "Sheet" : "Take"} ${t.index}`;
              return (
                <li key={t.id}>
                  <label className={t.id === p.selectedTake ? "on" : ""}>
                    <input type="radio" name="take" checked={t.id === p.selectedTake} onChange={() => p.onSelectTake(t.id)} />
                    <span>{name}</span>
                    <span className="insp-hint">
                      {a ? `${a.result.hits}/${a.lick.notes.length}` : `${t.notes.length} notes`}
                      {!written && t.speed !== 1 ? `, ${Math.round(t.speed * 100)}%` : ""}
                      {written ? ", written" : ""}
                    </span>
                  </label>
                  <button className="take-delete" onClick={() => p.onDeleteTake(t.id)} title={`Delete ${name}`} aria-label={`Delete ${name}`}>
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="btn-row">
            <button className="primary" onClick={p.onSaveTake} disabled={!p.selectedTake}>
              Save as lick
            </button>
          </div>
          <div className="btn-row">
            <NotesButtons mode={p.notesMode} onMode={p.onNotesMode} what="take" disabled={!p.selectedTake} />
          </div>
          {p.onNewSheet && !p.recording && (
            <div className="btn-row">
              <button onClick={p.onNewSheet} disabled={!p.canWrite} title={p.canWrite ? "A blank lead sheet over the cycle (or four bars from the playhead)" : "Set a tempo first: notes are written on its beats"}>
                Write notes
              </button>
            </div>
          )}
          <button className="link-btn" onClick={p.onClearTakes}>
            Clear takes
          </button>
        </>
      )}
    </Section>
  );
}

/** Hear a take's or lick's notes on Shed's piano: along with the recording, or solo. */
function NotesButtons({ mode, onMode, what, disabled }: { mode: "off" | "with" | "solo"; onMode: (m: "with" | "solo") => void; what: string; disabled?: boolean }) {
  return (
    <>
      <button className={mode === "with" ? "on" : ""} onClick={() => onMode("with")} disabled={disabled} title={`Play the ${what}'s notes on Shed's piano along with the recording`}>
        Hear notes
      </button>
      <button className={mode === "solo" ? "on" : ""} onClick={() => onMode("solo")} disabled={disabled} title={`Play only the ${what}'s notes: the recording is muted`}>
        Solo notes
      </button>
    </>
  );
}
