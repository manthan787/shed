import { nameChord, noteName } from "../lib/chords";
import { Keyboard } from "./Keyboard";
import { KeysIcon } from "./Icons";

interface Props {
  heard: number[];
  held: Set<number>;
  sustained: Set<number>;
  typing: boolean;
  typingOctave: number;
  midiDevices: string[];
  midiMonitor: boolean;
  synthVolume: number;
  onToggleTyping: () => void;
  onMidiMonitor: (on: boolean) => void;
  onSynthVolume: (v: number) => void;
  onNoteOn: (n: number) => void;
  onNoteOff: (n: number) => void;
}

export function KeyboardPanel(p: Props) {
  const sounding = [...new Set([...p.held, ...p.sustained])].sort((a, b) => a - b);
  const chord = nameChord(sounding);
  return (
    <section className="keyboard-panel">
      <div className="kp-bar">
        <div className="kp-chord">
          <span className={`chord-name ${chord ? "" : "idle"}`}>{chord ?? "Play a chord"}</span>
          <span className="chord-notes">{sounding.map(noteName).join("  ")}</span>
        </div>
        <div className="kp-legend">
          <span className="legend heard">In the recording</span>
          <span className="legend played">You’re playing</span>
        </div>
        <div className="kp-tools">
          <button className={`tool ${p.typing ? "on" : ""}`} onClick={p.onToggleTyping} title="Play notes with your computer keyboard (⌘K)">
            <KeysIcon /> Musical typing{p.typing ? `, C${p.typingOctave / 12 - 1}` : ""}
          </button>
          {p.midiDevices.length > 0 && (
            <label className="check" title="Your digital piano makes its own sound; turn this on for controllers that don’t">
              <input type="checkbox" checked={p.midiMonitor} onChange={(e) => p.onMidiMonitor(e.target.checked)} />
              Play MIDI through Shed
            </label>
          )}
          <label className="mini-slider" title="Volume of Shed’s piano sound">
            Piano
            <input type="range" min={0} max={150} value={Math.round(p.synthVolume * 100)} onChange={(e) => p.onSynthVolume(Number(e.target.value) / 100)} />
          </label>
        </div>
      </div>
      <Keyboard
        heard={p.heard}
        held={p.held}
        sustained={p.sustained}
        typingOctave={p.typing ? p.typingOctave : null}
        onNoteOn={p.onNoteOn}
        onNoteOff={p.onNoteOff}
      />
    </section>
  );
}
