import { formatTime } from "../lib/time";
import { CycleIcon, FolderIcon, LibraryIcon, LinkIcon, PauseIcon, PlayIcon, RecordIcon, ToStartIcon } from "./Icons";

interface Props {
  hasTrack: boolean;
  playing: boolean;
  position: number;
  duration: number;
  speed: number;
  semitones: number;
  cents: number;
  loopEnabled: boolean;
  hasLoop: boolean;
  midiDevices: string[];
  recording: boolean;
  libraryOpen: boolean;
  onToggleRecord: () => void;
  onToggleLibrary: () => void;
  onOpen: () => void;
  onImport: () => void;
  onToStart: () => void;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onHelp: () => void;
}

function keyShift(semitones: number, cents: number) {
  if (semitones === 0 && cents === 0) return "Original";
  const st = semitones === 0 ? "" : `${semitones > 0 ? "+" : "−"}${Math.abs(semitones)} st`;
  const ct = cents === 0 ? "" : `${cents > 0 ? "+" : "−"}${Math.abs(cents)}¢`;
  return [st, ct].filter(Boolean).join(" ");
}

export function ControlBar(p: Props) {
  const midi = p.midiDevices.length > 0;
  return (
    <header className="control-bar" data-tauri-drag-region>
      <div className="cb-left">
        <button className="tool" onClick={p.onOpen} title="Open audio file (⌘O)">
          <FolderIcon /> Open
        </button>
        <button className="tool" onClick={p.onImport} title="Import from a YouTube or Spotify link (⌘L)">
          <LinkIcon /> Import link
        </button>
      </div>

      <div className="cb-center">
        <div className="transport">
          <button className="tbtn" onClick={p.onToStart} disabled={!p.hasTrack} title="Go to start (Return)">
            <ToStartIcon />
          </button>
          <button className={`tbtn play ${p.playing ? "on" : ""}`} onClick={p.onTogglePlay} disabled={!p.hasTrack} title="Play / pause (Space)">
            {p.playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button
            className={`tbtn rec ${p.recording ? "on" : ""}`}
            onClick={p.onToggleRecord}
            disabled={!p.hasTrack}
            title="Record what you play along (R)"
          >
            <RecordIcon />
          </button>
          <button
            className={`tbtn cycle ${p.loopEnabled ? "on" : ""}`}
            onClick={p.onToggleLoop}
            disabled={!p.hasLoop}
            title="Cycle (C)"
          >
            <CycleIcon />
          </button>
        </div>
        <div className="lcd">
          <div className="lcd-cell lcd-time">
            <span className="lcd-value">{formatTime(p.position)}</span>
            <span className="lcd-label">of {formatTime(p.duration, false)}</span>
          </div>
          <div className="lcd-cell">
            <span className="lcd-value">{Math.round(p.speed * 100)}%</span>
            <span className="lcd-label">Speed</span>
          </div>
          <div className="lcd-cell">
            <span className="lcd-value small">{keyShift(p.semitones, p.cents)}</span>
            <span className="lcd-label">Pitch</span>
          </div>
        </div>
      </div>

      <div className="cb-right">
        <span className={`midi-status ${midi ? "on" : ""}`} title={midi ? p.midiDevices.join(", ") : "No MIDI device connected"}>
          <span className="dot" />
          {midi ? p.midiDevices[0] : "No MIDI"}
        </span>
        <button className={`tool ${p.libraryOpen ? "on" : ""}`} onClick={p.onToggleLibrary} title="Lick library (⌘B)">
          <LibraryIcon /> Licks
        </button>
        <button className="tool icon-only" onClick={p.onHelp} title="Keyboard shortcuts (?)">
          ?
        </button>
      </div>
    </header>
  );
}
