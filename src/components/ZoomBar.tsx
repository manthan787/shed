import { GRID_DIVISIONS, type GridDivision } from "../lib/grid";

interface Props {
  span: number;
  duration: number;
  ampZoom: number;
  canCycle: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onCycle: () => void;
  onAmpZoom: (z: number) => void;
  display: "wave" | "spectrum";
  onDisplay: (d: "wave" | "spectrum") => void;
  division: GridDivision;
  onDivision: (d: GridDivision) => void;
  /** No tempo yet: there's no beat grid to divide. */
  hasGrid: boolean;
}

/** Human-readable visible span: "4:12", "8.3 s", "120 ms". */
function spanLabel(s: number) {
  if (s >= 60) return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
  if (s >= 1) return `${s.toFixed(1)} s`;
  return `${Math.max(1, Math.round(s * 1000))} ms`;
}

export function ZoomBar(p: Props) {
  return (
    <div className="zoombar" role="toolbar" aria-label="Zoom">
      <button onClick={p.onZoomOut} title="Zoom out (⌘−)" disabled={p.span >= p.duration * 0.999}>−</button>
      <span className="zoom-span tnum" title="Visible length">{spanLabel(p.span)}</span>
      <button onClick={p.onZoomIn} title="Zoom in (⌘=)">+</button>
      <span className="zb-sep" />
      <button onClick={p.onFit} title="Whole song (⌘0)">Fit</button>
      <button onClick={p.onCycle} disabled={!p.canCycle} title="Zoom to the cycle, the selected section or the take (Z)">Cycle</button>
      <span className="zb-sep" />
      <div className="zb-view" role="radiogroup" aria-label="Show the recording as">
        <button role="radio" aria-checked={p.display === "wave"} className={p.display === "wave" ? "on" : ""} onClick={() => p.onDisplay("wave")} title="Waveform (S)">
          Wave
        </button>
        <button role="radio" aria-checked={p.display === "spectrum"} className={p.display === "spectrum" ? "on" : ""} onClick={() => p.onDisplay("spectrum")} title="Spectrogram: the notes sounding, by pitch (S)">
          Notes
        </button>
      </div>
      <span className="zb-sep" />
      <label className="zb-grid" title={p.hasGrid ? "Grid lines between the beats, to see where notes land (drags snap to them)" : "Set a tempo first: the grid divides its beats"}>
        <span>Grid</span>
        <select value={p.division} disabled={!p.hasGrid} onChange={(e) => p.onDivision(e.target.value as GridDivision)}>
          {GRID_DIVISIONS.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      <span className="zb-sep" />
      <label className="amp" title={p.display === "wave" ? "Waveform height (⌥ + scroll)" : "Spectrogram brightness (⌥ + scroll)"}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M1 6h1.5M3.5 3v6M6 1v10M8.5 3.5v5M11 6H10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
        <input type="range" min={0} max={100} value={Math.round((Math.log(p.ampZoom) / Math.log(16)) * 100)} onChange={(e) => p.onAmpZoom(Math.pow(16, Number(e.target.value) / 100))} onDoubleClick={() => p.onAmpZoom(1)} />
      </label>
    </div>
  );
}
