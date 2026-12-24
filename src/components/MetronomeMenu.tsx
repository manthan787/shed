import { useEffect, useRef } from "react";
import { PATTERNS, SUBDIVISIONS, type ClickSettings } from "../lib/metronome";

interface Props {
  on: boolean;
  hasGrid: boolean;
  volume: number;
  click: ClickSettings;
  onToggle: () => void;
  onVolume: (v: number) => void;
  onClick: (patch: Partial<ClickSettings>) => void;
  onClose: () => void;
}

/** Metronome settings, dropped down from the metronome button. */
export function MetronomeMenu(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !t.closest?.(".metro-split")) p.onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && p.onClose();
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [p]);

  return (
    <div className={`metro-menu ${p.on ? "on" : ""}`} ref={ref} role="dialog" aria-label="Metronome">
      <div className="metro-head">
        <label className="metro-toggle">
          <input type="checkbox" checked={p.on} disabled={!p.hasGrid} onChange={p.onToggle} />
          <span>Metronome</span>
          <kbd>K</kbd>
        </label>
      </div>
      {!p.hasGrid && <p className="insp-hint">Set the song's tempo first (Tempo, in the left panel), then the click follows it.</p>}
      <label className="metro-line">
        <span className="insp-hint">Volume</span>
        <input type="range" min={0} max={100} value={Math.round(p.volume * 100)} onChange={(e) => p.onVolume(Number(e.target.value) / 100)} aria-label="Click volume" />
        <span className="insp-hint num">{Math.round(p.volume * 100)}%</span>
      </label>
      <div className="segmented metro-sub" role="radiogroup" aria-label="Subdivision">
        {SUBDIVISIONS.map((d) => (
          <button key={d.id} role="radio" aria-checked={p.click.sub === d.id} className={p.click.sub === d.id ? "on" : ""} title={d.title} onClick={() => p.onClick({ sub: d.id })}>
            {d.label}
          </button>
        ))}
      </div>
      {p.click.sub === "swing8" && (
        <label className="metro-line" title="Where the offbeat lands: 50% is straight, 67% is triplet swing">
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
  );
}
