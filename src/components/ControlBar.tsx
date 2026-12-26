import { useRef, useState } from "react";
import { formatTime } from "../lib/time";
import type { ClickSettings } from "../lib/metronome";
import { MetronomeMenu } from "./MetronomeMenu";
import { GRID_DIVISIONS, type GridDivision } from "../lib/grid";
import { CycleIcon, FolderIcon, GearIcon, LibraryIcon, LinkIcon, PauseIcon, PlayIcon, RecordIcon, MetronomeIcon, SheetIcon, SongsIcon, PracticeIcon, ToStartIcon } from "./Icons";

interface Props {
  hasTrack: boolean;
  onHome: () => void;
  playing: boolean;
  position: number;
  duration: number;
  speed: number;
  onSpeed: (v: number) => void;
  semitones: number;
  cents: number;
  loopEnabled: boolean;
  hasLoop: boolean;
  midiDevices: string[];
  /** What Record listens to. */
  recordFrom: "midi" | "mic";
  onRecordFrom: (r: "midi" | "mic") => void;
  /** The microphone's level while it listens, else null. */
  micLevel: number | null;
  recording: boolean;
  libraryOpen: boolean;
  practiceOpen: boolean;
  onTogglePractice: () => void;
  onToggleRecord: () => void;
  onToggleLibrary: () => void;
  onOpen: () => void;
  onImport: () => void;
  onToStart: () => void;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  metronome: boolean;
  hasGrid: boolean;
  onToggleMetronome: () => void;
  clickVolume: number;
  onClickVolume: (v: number) => void;
  click: ClickSettings;
  onClick: (patch: Partial<ClickSettings>) => void;
  /** "12.3" when there's a beat grid at the playhead. */
  barBeat: string | null;
  sheetOpen: boolean;
  onToggleSheet: () => void;
  onHelp: () => void;
  onSettings: () => void;
  division: GridDivision;
  onDivision: (d: GridDivision) => void;
}

function keyShift(semitones: number, cents: number) {
  if (semitones === 0 && cents === 0) return "Original";
  const st = semitones === 0 ? "" : `${semitones > 0 ? "+" : "−"}${Math.abs(semitones)} st`;
  const ct = cents === 0 ? "" : `${cents > 0 ? "+" : "−"}${Math.abs(cents)}¢`;
  return [st, ct].filter(Boolean).join(" ");
}

export function ControlBar(p: Props) {
  const [metroOpen, setMetroOpen] = useState(false);
  const midi = p.midiDevices.length > 0;
  return (
    <header className="control-bar" data-tauri-drag-region>
      <div className="cb-left">
        {p.hasTrack && (
          <button className="tool" onClick={p.onHome} title="All your songs">
            <SongsIcon /> Songs
          </button>
        )}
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
          <div className={`metro-split ${metroOpen ? "open" : ""}`}>
            <button
              className={`tbtn click ${p.metronome ? "on" : ""}`}
              onClick={p.onToggleMetronome}
              onContextMenu={(e) => {
                e.preventDefault();
                setMetroOpen(true);
              }}
              disabled={!p.hasTrack || !p.hasGrid}
              title={p.hasGrid ? "Metronome click (K). Right-click for settings" : "Set a tempo to use the click"}
            >
              <MetronomeIcon />
            </button>
            <button className="tbtn metro-more" onClick={() => setMetroOpen((o) => !o)} disabled={!p.hasTrack} title="Metronome settings" aria-label="Metronome settings" aria-expanded={metroOpen}>
              <svg viewBox="0 0 8 8" width="8" height="8" aria-hidden>
                <path d="M1.5 3 4 5.5 6.5 3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {metroOpen && (
              <MetronomeMenu
                on={p.metronome}
                hasGrid={p.hasGrid}
                volume={p.clickVolume}
                click={p.click}
                onToggle={p.onToggleMetronome}
                onVolume={p.onClickVolume}
                onClick={p.onClick}
                onClose={() => setMetroOpen(false)}
              />
            )}
          </div>
        </div>
        <div className="lcd">
          <div className="lcd-cell lcd-time">
            <span className="lcd-value">{formatTime(p.position)}</span>
            <span className="lcd-label">{p.barBeat ? `Bar ${p.barBeat}` : `of ${formatTime(p.duration, false)}`}</span>
          </div>
          <SpeedCell speed={p.speed} onSpeed={p.onSpeed} disabled={!p.hasTrack} />
          <div className="lcd-cell">
            <span className="lcd-value small">{keyShift(p.semitones, p.cents)}</span>
            <span className="lcd-label">Pitch</span>
          </div>
          <label
            className={`lcd-cell lcd-grid ${p.hasTrack && p.hasGrid ? "live" : ""}`}
            title={p.hasGrid ? "Grid: lines between the beats on the track, to see where notes land" : "Set a tempo first: the grid divides its beats"}
          >
            <span className="lcd-value small">{GRID_DIVISIONS.find((d) => d.id === p.division)?.label ?? "Auto"}</span>
            <span className="lcd-label">Grid</span>
            <select value={p.division} disabled={!p.hasTrack || !p.hasGrid} onChange={(e) => p.onDivision(e.target.value as GridDivision)} aria-label="Grid">
              {GRID_DIVISIONS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="cb-right">
        <label
          className={`midi-status input-select ${p.recordFrom === "mic" || midi ? "on" : ""}`}
          title={p.recordFrom === "mic" ? "Record listens to the microphone" : midi ? `Record listens to ${p.midiDevices.join(", ")}` : "No MIDI device connected"}
        >
          <span className="dot" />
          <select value={p.recordFrom} onChange={(e) => p.onRecordFrom(e.target.value as "midi" | "mic")} aria-label="Record from">
            <option value="midi">{midi ? p.midiDevices[0] : "No MIDI"}</option>
            <option value="mic">Microphone</option>
          </select>
          {p.micLevel !== null && (
            <span className="mic-meter" aria-hidden>
              <span style={{ width: `${Math.min(100, Math.sqrt(p.micLevel) * 100)}%` }} />
            </span>
          )}
        </label>
        <button className={`tool ${p.sheetOpen ? "on" : ""}`} onClick={p.onToggleSheet} disabled={!p.hasTrack} title="Lead sheet (N)">
          <SheetIcon /> Sheet
        </button>
        <button className={`tool ${p.practiceOpen ? "on" : ""}`} onClick={p.onTogglePractice} disabled={!p.hasTrack} title="Practice: score your takes, speed trainer (P)">
          <PracticeIcon /> Practice
        </button>
        <button className={`tool ${p.libraryOpen ? "on" : ""}`} onClick={p.onToggleLibrary} title="Licks: every saved lick as sheet music (⌘B)">
          <LibraryIcon /> Licks
        </button>
        <button className="tool icon-only" onClick={p.onSettings} title="Settings (⌘,)" aria-label="Settings">
          <GearIcon />
        </button>
        <button className="tool icon-only" onClick={p.onHelp} title="Keyboard shortcuts (?)">
          ?
        </button>
      </div>
    </header>
  );
}

const MIN_SPEED = 25;
const MAX_SPEED = 150;

/**
 * The LCD's speed: drag up or down, or scroll/swipe over it, to change it a
 * percent at a time. Double-click for 100%.
 */
function SpeedCell({ speed, onSpeed, disabled }: { speed: number; onSpeed: (v: number) => void; disabled: boolean }) {
  const drag = useRef<{ y: number; x: number; from: number } | null>(null);
  /** Scroll travel not yet turned into a whole percent. */
  const wheel = useRef(0);
  const pct = Math.round(speed * 100);
  // The latest value, for scroll events that arrive faster than renders.
  const live = useRef(pct);
  live.current = pct;
  const set = (v: number) => {
    const next = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(v)));
    if (next === live.current) return;
    live.current = next;
    onSpeed(next / 100);
  };
  return (
    <div
      className={`lcd-cell lcd-speed ${disabled ? "" : "live"}`}
      title="Speed: drag up or down, or scroll over it. Double-click for 100%."
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, x: e.clientX, from: pct };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        // Up or right is faster: a percent every 3 px.
        set(d.from + Math.round((d.y - e.clientY + (e.clientX - d.x)) / 3));
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={() => !disabled && onSpeed(1)}
      onWheel={(e) => {
        if (disabled) return;
        // Trackpads send many small deltas, wheels a few big ones.
        wheel.current += -e.deltaY + e.deltaX;
        const steps = Math.trunc(wheel.current / 8);
        if (steps === 0) return;
        wheel.current -= steps * 8;
        set(live.current + steps);
      }}
    >
      <span className="lcd-value">{pct}%</span>
      <span className="lcd-label">Speed</span>
    </div>
  );
}
