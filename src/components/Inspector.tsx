import type { Track } from "../lib/engine";
import type { TrackMeta } from "../lib/session";
import type { Region } from "../lib/types";
import { formatTime } from "../lib/time";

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

      <Row label="Volume" value={`${Math.round(p.volume * 100)}%`}>
        <input type="range" min={0} max={150} value={Math.round(p.volume * 100)} onChange={(e) => p.onVolume(Number(e.target.value) / 100)} onDoubleClick={() => p.onVolume(1)} />
      </Row>
    </aside>
  );
}
