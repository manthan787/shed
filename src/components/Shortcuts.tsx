const GROUPS: [string, [string, string][]][] = [
  ["Transport", [
    ["Space", "Play or pause"],
    ["Return", "Go to cycle start, or song start"],
    ["← →", "Back or forward 1 s (with ⇧, 5 s)"],
    ["↑ ↓", "Speed up or down 5%"],
    ["R", "Record what you play along (each cycle pass is a take)"],
    ["T", "Tap the tempo (Return sets it, Esc cancels)"],
    ["K", "Metronome click"],
  ]],
  ["Cycle and sections", [
    ["C", "Turn cycle on or off"],
    ["[ ]", "Set cycle start or end at the playhead"],
    ["M", "Add a section marker at the playhead"],
    ["Drag along the section strip", "Mark a new section"],
    ["Drag a section's left edge", "Move where it starts"],
    ["1 – 9", "Jump to section"],
    ["⇧1 – 9", "Cycle a section"],
    ["Click a section", "Go to it (moves the cycle if a section is cycling)"],
    ["⇧-click a section", "Cycle from the selected section through this one"],
    ["⌫", "Delete the selected section"],
    ["Double-click a section", "Rename it"],
    ["Right-click a section", "Colour, loop or delete"],
    ["⌥ while dragging", "Turn off snapping"],
  ]],
  ["Pitch and notes", [
    ["− =", "Transpose down or up a semitone"],
    ["⌘K", "Musical typing: A–' play notes, Z X change octave"],
  ]],
  ["Writing on the lead sheet (Edit)", [
    ["Click", "Select a note, or put the caret on that beat"],
    ["Double-click the staff", "Write a note there (⇧-click adds to a chord)"],
    ["A – G", "Write the next note (⇧ adds to a chord)"],
    ["↑ ↓", "Raise or lower the selected note (⇧ for an octave)"],
    ["← →", "Select the previous or next note"],
    ["3 – 7", "16th, 8th, quarter, half, whole"],
    [".", "Dotted"],
    ["T", "Triplet"],
    ["0", "A rest (or turn the selected note into one)"],
    ["⌫", "Delete the selected note"],
    ["⌘Z", "Undo"],
    ["Esc", "Deselect, then stop editing"],
  ]],
  ["View and files", [
    ["⌘ scroll or pinch", "Zoom"],
    ["Drag up/down in ruler", "Zoom around that point"],
    ["⌘= ⌘− ⌘0", "Zoom in, out, whole song"],
    ["Z", "Zoom to the cycle, selected section or take"],
    ["S", "Show the recording as a waveform or a spectrogram"],
    ["P", "Practice panel"],
    ["Double-click a MIDI clip", "Zoom to it"],
    ["Click a MIDI clip, then ⌫", "Delete the take"],
    ["⌘Z", "Undo a delete"],
    ["⌥ scroll", "Waveform height"],
    ["Scroll", "Move along the song"],
    ["⌘B", "Licks: every saved lick as sheet music"],
    ["N", "Show or hide the lead sheet"],
    ["⌘O", "Open a file"],
    ["⌘L", "Import from a link"],
    ["⌘,", "Settings"],
  ]],
];

export function Shortcuts({ onClose, version, onCheckUpdates, checking, onWhatsNew }: { onClose: () => void; version: string; onCheckUpdates: () => void; checking: boolean; onWhatsNew: () => void }) {
  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog shortcuts" role="dialog" aria-labelledby="sc-title">
        <h2 id="sc-title">Keyboard shortcuts</h2>
        <div className="sc-grid">
          {GROUPS.map(([title, rows]) => (
            <section key={title}>
              <h3>{title}</h3>
              <dl>
                {rows.map(([k, v]) => (
                  <div key={k}>
                    <dt><kbd>{k}</kbd></dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <footer className="dialog-actions">
          <span className="sc-version">Shed {version}</span>
          <button onClick={onWhatsNew}>What’s new</button>
          <button onClick={onCheckUpdates} disabled={checking}>
            {checking ? "Checking…" : "Check for updates"}
          </button>
          <button className="primary" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
