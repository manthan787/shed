const SHORTCUTS: [string, string][] = [
  ["Space", "Play / pause"],
  ["← / →", "Back / forward 1s (⇧ for 5s)"],
  ["↑ / ↓", "Speed ±5%"],
  ["[ / ]", "Set loop in / out at playhead"],
  ["L", "Toggle loop"],
  ["Esc", "Turn loop off"],
  ["Enter", "Back to loop start (or song start)"],
  ["M", "Add section marker"],
  ["1 – 9", "Jump to section"],
  ["− / =", "Transpose down / up a semitone"],
  ["⌘O", "Open file"],
  ["⌘ + scroll / pinch", "Zoom waveform"],
  ["Scroll", "Pan waveform"],
  ["Drag on waveform", "Select loop"],
  ["Double-click a slider", "Reset it"],
];

export function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <header className="panel-header">
          <span className="label">Keyboard shortcuts</span>
          <button className="ghost icon" onClick={onClose}>
            ×
          </button>
        </header>
        <dl>
          {SHORTCUTS.map(([k, v]) => (
            <div key={k}>
              <dt>
                <kbd>{k}</kbd>
              </dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
