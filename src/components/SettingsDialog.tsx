import { useEffect } from "react";
import type { Settings } from "../lib/session";
import { GRID_DIVISIONS, type GridDivision } from "../lib/grid";
import { FEELS, RESOLUTIONS, type Resolution } from "../lib/notation";
import { INSTRUMENTS } from "../lib/keys";

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  version: string;
  checking: boolean;
  onCheckUpdates: () => void;
  onShortcuts: () => void;
  onClose: () => void;
}

/**
 * App-wide settings in one place (⌘, or Shed › Settings…). Each also lives
 * where it's used; this is for finding them.
 */
export function SettingsDialog({ settings: s, onChange, version, checking, onCheckUpdates, onShortcuts, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog settings" role="dialog" aria-labelledby="set-title">
        <h2 id="set-title">Settings</h2>

        <section className="set-group">
          <h3>Playing</h3>
          <Row label="Play MIDI through Shed" hint="Hear your MIDI keyboard on Shed's piano. Turn off if your keyboard makes its own sound.">
            <input type="checkbox" checked={s.midiMonitor} onChange={(e) => onChange({ midiMonitor: e.target.checked })} />
          </Row>
          <Row label="Piano volume">
            <input type="range" min={0} max={1} step={0.01} value={s.synthVolume} onChange={(e) => onChange({ synthVolume: Number(e.target.value) })} />
          </Row>
          <Row label="Record from" hint="What R records: notes from a MIDI keyboard, or any instrument through the microphone.">
            <select value={s.recordFrom} onChange={(e) => onChange({ recordFrom: e.target.value as Settings["recordFrom"] })}>
              <option value="midi">MIDI keyboard</option>
              <option value="mic">Microphone</option>
            </select>
          </Row>
          <Row label="Metronome volume">
            <input type="range" min={0} max={1} step={0.01} value={s.clickVolume} onChange={(e) => onChange({ clickVolume: Number(e.target.value) })} />
          </Row>
          <Row label="Latency allowance" hint="Subtracted from your timing when Shed scores a take against a lick. Set it from a take in the Practice panel.">
            <span className="set-value tnum">{s.calibrationMs} ms</span>
            {s.calibrationMs !== 0 && (
              <button className="link-btn" onClick={() => onChange({ calibrationMs: 0 })}>
                Reset
              </button>
            )}
          </Row>
        </section>

        <section className="set-group">
          <h3>Track</h3>
          <Row label="Show the recording as">
            <select value={s.trackView ?? "wave"} onChange={(e) => onChange({ trackView: e.target.value as Settings["trackView"] })}>
              <option value="wave">Waveform</option>
              <option value="spectrum">Spectrogram</option>
            </select>
          </Row>
          <Row label="Grid" hint="Lines between the beats, to see where notes land. Auto adds 8ths and 16ths as you zoom in.">
            <select value={s.trackGrid ?? "auto"} onChange={(e) => onChange({ trackGrid: e.target.value as GridDivision })}>
              {GRID_DIVISIONS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Light up keys from the recording" hint="A rough guide for your ear on the on-screen keyboard, not note detection.">
            <input type="checkbox" checked={!!s.showHeard} onChange={(e) => onChange({ showHeard: e.target.checked })} />
          </Row>
        </section>

        <section className="set-group">
          <h3>Lead sheet</h3>
          <Row label="Show it">
            <select value={s.sheetDock ?? "bottom"} onChange={(e) => onChange({ sheetDock: e.target.value as Settings["sheetDock"] })}>
              <option value="bottom">Below the track</option>
              <option value="right">In a column on the right</option>
            </select>
          </Row>
          <Row label="Write for">
            <select value={s.instrument} onChange={(e) => onChange({ instrument: e.target.value })}>
              {INSTRUMENTS.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Eighths">
            <select value={s.feel} onChange={(e) => onChange({ feel: e.target.value as Settings["feel"] })}>
              {FEELS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Quantize" hint="The finest rhythm written. Auto picks 8ths, triplets or 16ths beat by beat.">
            <select value={s.sheetGrid ?? "auto"} onChange={(e) => onChange({ sheetGrid: e.target.value as Resolution })}>
              {RESOLUTIONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Bar 1" hint="Start the bars at the cycle, so a lick's first beat is beat 1, or follow the song's bars.">
            <select value={s.sheetBars ?? "cycle"} onChange={(e) => onChange({ sheetBars: e.target.value as Settings["sheetBars"] })}>
              <option value="cycle">At the cycle start</option>
              <option value="song">Song’s bars</option>
            </select>
          </Row>
        </section>

        <footer className="dialog-actions">
          <span className="sc-version">Shed {version}</span>
          <button onClick={onShortcuts}>Keyboard shortcuts</button>
          <button onClick={onCheckUpdates} disabled={checking}>
            {checking ? "Checking…" : "Check for updates"}
          </button>
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <span className="set-label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <span className="set-control">{children}</span>
    </div>
  );
}
