import type { Track } from "../lib/engine";
import type { TrackMeta } from "../lib/session";
import type { Region } from "../lib/types";
import { formatTime } from "../lib/time";
import type { Lick, Take } from "../lib/licks";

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
  onVolume: (v: number) => void;
  onNudgeLoop: (edge: "start" | "end", delta: number) => void;
  onClearLoop: () => void;
  takes: Take[];
  selectedTake: string | null;
  selectedLick: Lick | null;
  recording: boolean;
  guideOn: boolean;
  onSelectTake: (id: string) => void;
  onSaveTake: () => void;
  onClearTakes: () => void;
  onDeleteTake: (id: string) => void;
  onToggleGuide: () => void;
  onExportLick: (l: Lick) => void;
  onCloseLick: () => void;
  /** The Tempo section, rendered after Cycle. */
  tempoPanel?: React.ReactNode;
}

const SPEEDS = [0.5, 0.6, 0.75, 0.9, 1];
const NUDGE = 0.05;
const SOURCE: Record<string, string> = { youtube: "YouTube", spotify: "Spotify (matched on YouTube)", file: "File" };

function Row({ label, value, children }: { label: string; value?: string; children: React.ReactNode }) {
  return (
    <section className="insp-row">
      <div className="insp-head">
        <span className="insp-label">{label}</span>
        {value !== undefined && <span className="insp-value">{value}</span>}
      </div>
      {children}
    </section>
  );
}

export function Inspector(p: Props) {
  const title = p.meta?.title ?? p.track.name;
  return (
    <aside className="inspector">
      <div className="insp-track">
        <div className="insp-title" title={title}>{title}</div>
        {p.meta?.artist && <div className="insp-sub">{p.meta.artist}</div>}
        <dl className="insp-facts">
          <dt>Source</dt>
          <dd>{SOURCE[p.meta?.source ?? "file"]}</dd>
          <dt>Length</dt>
          <dd>{formatTime(p.track.duration, false)}</dd>
          <dt>Format</dt>
          <dd>
            {(p.track.sourceSampleRate / 1000).toFixed(1)} kHz, {p.track.sourceChannels === 1 ? "mono" : "stereo"}
          </dd>
        </dl>
      </div>

      <Row label="Speed" value={`${Math.round(p.speed * 100)}%`}>
        <input type="range" min={25} max={150} value={Math.round(p.speed * 100)} onChange={(e) => p.onSpeed(Number(e.target.value) / 100)} onDoubleClick={() => p.onSpeed(1)} />
        <div className="segmented">
          {SPEEDS.map((s) => (
            <button key={s} className={Math.abs(p.speed - s) < 0.001 ? "on" : ""} onClick={() => p.onSpeed(s)}>
              {Math.round(s * 100)}
            </button>
          ))}
        </div>
      </Row>

      <Row label="Transpose" value={`${p.semitones > 0 ? "+" : ""}${p.semitones} st`}>
        <div className="stepper">
          <button onClick={() => p.onSemitones(Math.max(-12, p.semitones - 1))} title="Down a semitone (−)">−</button>
          <input type="range" min={-12} max={12} value={p.semitones} onChange={(e) => p.onSemitones(Number(e.target.value))} onDoubleClick={() => p.onSemitones(0)} />
          <button onClick={() => p.onSemitones(Math.min(12, p.semitones + 1))} title="Up a semitone (=)">+</button>
        </div>
      </Row>

      <Row label="Fine tune" value={`${p.cents > 0 ? "+" : ""}${p.cents}¢`}>
        <input type="range" min={-50} max={50} value={p.cents} onChange={(e) => p.onCents(Number(e.target.value))} onDoubleClick={() => p.onCents(0)} />
        <p className="insp-hint">For records that aren’t tuned to A440.</p>
      </Row>

      <Row label="Cycle" value={p.loop ? `${(p.loop.end - p.loop.start).toFixed(2)} s` : undefined}>
        {p.loop ? (
          <>
            {(["start", "end"] as const).map((edge) => p.loop && (
              <div className="cycle-edge" key={edge}>
                <span>{edge === "start" ? "Start" : "End"}</span>
                <button onClick={() => p.onNudgeLoop(edge, -NUDGE)} title="Nudge 50 ms earlier">‹</button>
                <span className="tnum">{formatTime(p.loop[edge])}</span>
                <button onClick={() => p.onNudgeLoop(edge, NUDGE)} title="Nudge 50 ms later">›</button>
              </div>
            ))}
            <button className="link-btn" onClick={p.onClearLoop}>Remove cycle</button>
          </>
        ) : (
          <p className="insp-hint">Drag in the ruler or across the waveform, or press [ and ] while listening.</p>
        )}
      </Row>

      {p.tempoPanel}

      <NotesSection {...p} />

      <Row label="Volume" value={`${Math.round(p.volume * 100)}%`}>
        <input type="range" min={0} max={150} value={Math.round(p.volume * 100)} onChange={(e) => p.onVolume(Number(e.target.value) / 100)} onDoubleClick={() => p.onVolume(1)} />
      </Row>
    </aside>
  );
}

function NotesSection(p: Props) {
  if (p.selectedLick) {
    const l = p.selectedLick;
    return (
      <Row label="Lick" value={`${l.notes.length} notes`}>
        <div className="lick-card">
          <div className="lick-title">{l.title}</div>
          {l.collection && <div className="insp-hint">{l.collection}</div>}
        </div>
        <div className="btn-row">
          <button className={p.guideOn ? "on" : ""} onClick={p.onToggleGuide} title="Play the lick's notes with the record">
            {p.guideOn ? "Notes on" : "Hear notes"}
          </button>
          <button onClick={() => p.onExportLick(l)}>Export MIDI</button>
        </div>
        <button className="link-btn" onClick={p.onCloseLick}>Back to takes</button>
      </Row>
    );
  }
  return (
    <Row label="Takes" value={p.takes.length ? String(p.takes.length) : undefined}>
      {p.takes.length === 0 ? (
        <p className="insp-hint">
          {p.recording
            ? "Recording. Each pass of the cycle becomes a take."
            : "Press R and play along. Each pass of the cycle becomes a take you can keep as a lick."}
        </p>
      ) : (
        <>
          <ul className="takes">
            {p.takes.map((t) => (
              <li key={t.id}>
                <label className={t.id === p.selectedTake ? "on" : ""}>
                  <input type="radio" name="take" checked={t.id === p.selectedTake} onChange={() => p.onSelectTake(t.id)} />
                  <span>Take {t.index}</span>
                  <span className="insp-hint">
                    {t.notes.length} notes{t.speed !== 1 ? `, ${Math.round(t.speed * 100)}%` : ""}
                  </span>
                </label>
                <button className="take-delete" onClick={() => p.onDeleteTake(t.id)} title={`Delete Take ${t.index}`} aria-label={`Delete Take ${t.index}`}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div className="btn-row">
            <button className="primary" onClick={p.onSaveTake} disabled={!p.selectedTake}>
              Save as lick
            </button>
            <button className={p.guideOn ? "on" : ""} onClick={p.onToggleGuide} disabled={!p.selectedTake} title="Play the take's notes with the record">
              {p.guideOn ? "Notes on" : "Hear notes"}
            </button>
          </div>
          <button className="link-btn" onClick={p.onClearTakes}>Clear takes</button>
        </>
      )}
    </Row>
  );
}
