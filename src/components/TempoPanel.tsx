import { Section } from "./Section";
import { sigLabel, type Grid, type TempoSegment } from "../lib/grid";
import { formatTime } from "../lib/time";
import { PATTERNS, SUBDIVISIONS, type ClickSettings } from "../lib/metronome";

export type DetectState =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "found"; bpm: number; confidence: number }
  | { kind: "none" };

interface Props {
  grid: Grid;
  /** The segment being edited: the selected one, or the one at the playhead. */
  segment: TempoSegment | null;
  /** Bar number where `segment` starts. */
  segmentBar: number | null;
  /** "the cycle", "Head", "the whole song": what Detect will analyse. */
  detectScope: string;
  detect: DetectState;
  metronome: boolean;
  clickVolume: number;
  onTap: () => void;
  onDetect: () => void;
  onChange: (id: string, patch: Partial<Omit<TempoSegment, "id">>) => void;
  onRemove: (id: string) => void;
  onClickVolume: (v: number) => void;
  click: ClickSettings;
  onClick: (patch: Partial<ClickSettings>) => void;
  onToggleMetronome: () => void;
}

const BEATS = [2, 3, 4, 5, 6, 7, 9, 12];
const UNITS = [2, 4, 8];
/** Below this, detection is a guess: suggest tapping instead. */
const CONFIDENT = 0.12;

export function TempoPanel(p: Props) {
  const s = p.segment;
  return (
    <Section id="tempo" title="Tempo" value={s ? `${Math.round(s.bpm * 10) / 10} BPM, ${sigLabel(s)}` : "Not set"} className="tempo">

      {!s && (
        <p className="insp-hint">
          Play the song and tap <kbd>T</kbd> on each beat, or let Shed find the beat in {p.detectScope}.
        </p>
      )}

      {s && (
        <>
          <div className="tempo-from insp-hint">
            {p.grid.length > 1 ? `From bar ${p.segmentBar ?? 1} (${formatTime(s.start, false)})` : `From ${formatTime(s.start, false)}`}
          </div>
          <div className="bpm-row">
            <button className="step" onClick={() => p.onChange(s.id, { bpm: Math.max(20, Math.round(s.bpm) - 1) })} aria-label="Slower">
              −
            </button>
            <label className="bpm">
              <input
                id="tempo-bpm"
                key={`${s.id}:${s.bpm}`}
                type="number"
                min={20}
                max={400}
                step={0.1}
                defaultValue={Math.round(s.bpm * 10) / 10}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const v = Number(e.currentTarget.value);
                  if (v >= 20 && v <= 400 && v !== s.bpm) p.onChange(s.id, { bpm: v });
                }}
              />
              <span>BPM</span>
            </label>
            <button className="step" onClick={() => p.onChange(s.id, { bpm: Math.min(400, Math.round(s.bpm) + 1) })} aria-label="Faster">
              +
            </button>
            <button className="step wide" onClick={() => p.onChange(s.id, { bpm: s.bpm / 2 })} title="Half time">
              ÷2
            </button>
            <button className="step wide" onClick={() => p.onChange(s.id, { bpm: s.bpm * 2 })} title="Double time">
              ×2
            </button>
          </div>
          <div className="sig-row">
            <span className="insp-hint">Time signature</span>
            <select value={s.beats} onChange={(e) => p.onChange(s.id, { beats: Number(e.target.value) })} aria-label="Beats per bar">
              {BEATS.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
            <span className="slash">/</span>
            <select value={s.unit} onChange={(e) => p.onChange(s.id, { unit: Number(e.target.value) })} aria-label="Beat unit">
              {UNITS.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </div>
        </>
      )}

      <div className="btn-row">
        <button onClick={p.onTap} title="Tap on each beat while the song plays">
          Tap <kbd>T</kbd>
        </button>
        <button onClick={p.onDetect} disabled={p.detect.kind === "busy"} title={`Find the beat in ${p.detectScope}`}>
          {p.detect.kind === "busy" ? "Listening…" : "Detect"}
        </button>
      </div>
      {p.detect.kind === "found" && (
        <p className="insp-hint detect-result">
          {p.detect.confidence >= CONFIDENT
            ? `Found ${Math.round(p.detect.bpm)} BPM in ${p.detectScope}. If it feels half or double, use ÷2 or ×2.`
            : `Not sure about ${p.detectScope}: the beat isn't steady enough. Tap along to set it.`}
        </p>
      )}
      {p.detect.kind === "none" && <p className="insp-hint detect-result">No steady beat found in {p.detectScope}. Tap along to set it.</p>}

      {s && (
        <div className={`metro ${p.metronome ? "on" : ""}`}>
          <div className="metro-head">
            <label className="metro-toggle">
              <input type="checkbox" checked={p.metronome} onChange={p.onToggleMetronome} />
              <span>Metronome</span>
              <kbd>K</kbd>
            </label>
            <input
              className="metro-vol"
              type="range"
              min={0}
              max={100}
              value={Math.round(p.clickVolume * 100)}
              onChange={(e) => p.onClickVolume(Number(e.target.value) / 100)}
              aria-label="Click volume"
              title="Click volume"
            />
          </div>
          <div className="segmented metro-sub" role="radiogroup" aria-label="Subdivision">
            {SUBDIVISIONS.map((d) => (
              <button key={d.id} role="radio" aria-checked={p.click.sub === d.id} className={p.click.sub === d.id ? "on" : ""} title={d.title} onClick={() => p.onClick({ sub: d.id })}>
                {d.label}
              </button>
            ))}
          </div>
          {p.click.sub === "swing8" && (
            <label className="metro-swing" title="Where the offbeat lands: 50% is straight, 67% is triplet swing">
              <span className="insp-hint">Swing</span>
              <input type="range" min={50} max={75} value={Math.round(p.click.swing * 100)} onChange={(e) => p.onClick({ swing: Number(e.target.value) / 100 })} />
              <span className="insp-hint num">{Math.round(p.click.swing * 100)}%</span>
            </label>
          )}
          <div className="metro-row">
            <select value={p.click.pattern} onChange={(e) => p.onClick({ pattern: e.target.value as ClickSettings["pattern"] })} aria-label="Which beats click">
              {PATTERNS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
            <label className="metro-accent" title="A higher click on beat 1">
              <input type="checkbox" checked={p.click.accent} disabled={p.click.pattern === "backbeat"} onChange={(e) => p.onClick({ accent: e.target.checked })} />
              <span>Accent beat 1</span>
            </label>
          </div>
        </div>
      )}

      {s && (
        <div className="tempo-foot">
          <button className="link danger" onClick={() => p.onRemove(s.id)}>
            {p.grid.length > 1 ? "Remove tempo change" : "Remove tempo"}
          </button>
        </div>
      )}
    </Section>
  );
}
