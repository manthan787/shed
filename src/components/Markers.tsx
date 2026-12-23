import type { Marker } from "../lib/types";
import { formatTime } from "../lib/time";

interface Props {
  markers: Marker[];
  duration: number;
  position: number;
  onJump: (t: number) => void;
  onRename: (id: string, label: string) => void;
  onDelete: (id: string) => void;
  onLoopSection: (start: number, end: number) => void;
  onAdd: () => void;
}

/**
 * Markers split the tune into sections (Intro, A1, A2, B, Solo ch. 1, ...).
 * Each section can be looped with one click: from its marker to the next.
 */
export function Markers({ markers, duration, position, onJump, onRename, onDelete, onLoopSection, onAdd }: Props) {
  const current = markers.reduce<string | null>((acc, m) => (m.time <= position ? m.id : acc), null);
  return (
    <div className="markers">
      <header className="panel-header">
        <span className="label">Sections</span>
        <button className="ghost small" onClick={onAdd} title="Add marker at playhead (M)">
          + Marker
        </button>
      </header>
      {markers.length === 0 ? (
        <p className="empty">
          Press <kbd>M</kbd> while listening to mark sections: the head, each chorus, the bridge…
        </p>
      ) : (
        <ol>
          {markers.map((m, i) => {
            const end = markers[i + 1]?.time ?? duration;
            return (
              <li key={m.id} className={m.id === current ? "current" : ""}>
                <span className="index">{i < 9 ? i + 1 : ""}</span>
                <input
                  className="name"
                  value={m.label}
                  placeholder={`Section ${i + 1}`}
                  onChange={(e) => onRename(m.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur();
                  }}
                />
                <button className="time" onClick={() => onJump(m.time)} title="Jump here">
                  {formatTime(m.time)}
                </button>
                <button className="ghost icon" onClick={() => onLoopSection(m.time, end)} title="Loop this section">
                  ⟲
                </button>
                <button className="ghost icon danger" onClick={() => onDelete(m.id)} title="Delete marker">
                  ×
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
