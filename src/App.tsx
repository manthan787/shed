import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";

import { engine, type MidiEvent, type PlaybackEvent, type Track } from "./lib/engine";
import {
  loadMeta,
  loadSession,
  loadSettings,
  pushRecent,
  recentFiles,
  saveMeta,
  saveSession,
  saveSettings,
  type TrackMeta,
} from "./lib/session";
import { clamp } from "./lib/time";
import { SECTION_COLORS, type Marker, type Region, type View } from "./lib/types";
import { Arrangement, type LaneHit } from "./components/Arrangement";
import { ContextMenu, type MenuItem } from "./components/ContextMenu";
import { ControlBar } from "./components/ControlBar";
import { ImportDialog, type ImportResult } from "./components/ImportDialog";
import { Inspector } from "./components/Inspector";
import { KeyboardPanel } from "./components/KeyboardPanel";
import { TYPING_KEYS } from "./components/Keyboard";
import { Overview } from "./components/Overview";
import { Shortcuts } from "./components/Shortcuts";
import { FolderIcon, LinkIcon } from "./components/Icons";

const AUDIO_EXTENSIONS = ["mp3", "m4a", "aac", "mp4", "wav", "aif", "aiff", "flac", "ogg", "oga", "opus", "caf", "alac"];
const NO_KEYS: number[] = new Array(88).fill(0);

const basename = (p: string) => (p.split(/[\\/]/).pop() ?? p).replace(/\.[^.]+$/, "");

export default function App({ initialPath }: { initialPath?: string }) {
  const [track, setTrack] = useState<Track | null>(null);
  const [meta, setMeta] = useState<TrackMeta | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"help" | "import" | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [heard, setHeard] = useState<number[]>(NO_KEYS);
  const [view, setView] = useState<View>({ start: 0, end: 1 });

  const [speed, setSpeed] = useState(1);
  const [semitones, setSemitones] = useState(0);
  const [cents, setCents] = useState(0);
  const [volume, setVolume] = useState(1);
  const [loop, setLoop] = useState<Region | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [selectedMarker, setSelectedMarker] = useState<string | null>(null);
  const [editingMarker, setEditingMarker] = useState<string | null>(null);

  // Notes and MIDI.
  const [held, setHeld] = useState<Set<number>>(new Set());
  const [sustained, setSustained] = useState<Set<number>>(new Set());
  const sustainOn = useRef(false);
  const [midiDevices, setMidiDevices] = useState<string[]>([]);
  const [settings, setSettings] = useState(loadSettings);
  const [typing, setTyping] = useState(false);
  const [typingOctave, setTypingOctave] = useState(60);

  const duration = track?.duration ?? 0;

  // ---------- Playhead: engine events at ~30 Hz, interpolated per frame ----------
  const last = useRef({ pos: 0, at: 0, playing: false });
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const loopRef = useRef<{ loop: Region | null; enabled: boolean }>({ loop: null, enabled: false });
  loopRef.current = { loop, enabled: loopEnabled };

  useEffect(() => {
    const unlisten = listen<PlaybackEvent>("playback", ({ payload }) => {
      last.current = { pos: payload.position, at: performance.now(), playing: payload.playing };
      setPlaying(payload.playing);
      setHeard(payload.keys.length === 88 ? payload.keys : NO_KEYS);
    });
    let raf = 0;
    const tick = () => {
      const l = last.current;
      let p = l.pos;
      if (l.playing) {
        p += ((performance.now() - l.at) / 1000) * speedRef.current;
        const { loop, enabled } = loopRef.current;
        if (enabled && loop && l.pos <= loop.end) p = Math.min(p, loop.end);
      }
      setPosition(p);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      unlisten.then((f) => f());
    };
  }, []);

  // ---------- Notes ----------
  const pressNote = useCallback((note: number, velocity = 96, sound = true) => {
    if (sound) engine.noteOn(note, velocity);
    setHeld((h) => new Set(h).add(note));
    setSustained((s) => {
      if (!s.has(note)) return s;
      const n = new Set(s);
      n.delete(note);
      return n;
    });
  }, []);

  const releaseNote = useCallback((note: number, sound = true) => {
    if (sound) engine.noteOff(note);
    setHeld((h) => {
      const n = new Set(h);
      n.delete(note);
      return n;
    });
    if (sustainOn.current) setSustained((s) => new Set(s).add(note));
  }, []);

  useEffect(() => {
    engine.midiDevices().then(setMidiDevices).catch(() => {});
    const offDevices = listen<string[]>("midi-devices", ({ payload }) => setMidiDevices(payload));
    // Hardware MIDI: the backend already sends notes to the synth when
    // "Play MIDI through Shed" is on, so only update the display here.
    const offMidi = listen<MidiEvent>("midi", ({ payload: e }) => {
      if (e.kind === "noteOn") pressNote(e.note, e.velocity, false);
      else if (e.kind === "noteOff") releaseNote(e.note, false);
      else if (e.kind === "sustain") {
        sustainOn.current = e.on;
        if (!e.on) setSustained(new Set());
      } else {
        setHeld(new Set());
        setSustained(new Set());
      }
    });
    return () => {
      offDevices.then((f) => f());
      offMidi.then((f) => f());
    };
  }, [pressNote, releaseNote]);

  useEffect(() => {
    saveSettings(settings);
    engine.setMidiMonitor(settings.midiMonitor);
    engine.setSynthVolume(settings.synthVolume);
  }, [settings]);

  // ---------- Loading ----------
  const loadPath = useCallback(async (path: string, newMeta?: TrackMeta) => {
    setLoading(newMeta?.title ?? basename(path));
    setError(null);
    try {
      const t = await engine.load(path);
      if (newMeta) saveMeta(path, newMeta);
      const s = loadSession(path);
      setTrack(t);
      setMeta(newMeta ?? loadMeta(path));
      setView({ start: 0, end: t.duration });
      setMarkers(s.markers);
      setSelectedMarker(null);
      setLoop(s.loop);
      setLoopEnabled(s.loopEnabled && !!s.loop);
      setSpeed(s.speed);
      setSemitones(s.semitones);
      setCents(s.cents);
      last.current = { pos: 0, at: performance.now(), playing: false };
      // Push explicitly: effects won't fire if values equal the previous track's.
      await engine.setSpeed(s.speed);
      await engine.setPitch(s.semitones + s.cents / 100);
      await engine.setLoop(s.loopEnabled && s.loop ? [s.loop.start, s.loop.end] : null);
      pushRecent(path);
    } catch (e) {
      setError(`Couldn’t open ${basename(path)}: ${e}`);
    } finally {
      setLoading(null);
    }
  }, []);

  useEffect(() => {
    if (initialPath) loadPath(initialPath);
  }, [initialPath, loadPath]);

  const openFile = useCallback(async () => {
    const path = await open({ multiple: false, directory: false, filters: [{ name: "Audio", extensions: AUDIO_EXTENSIONS }] });
    if (typeof path === "string") loadPath(path);
  }, [loadPath]);

  const onImported = useCallback(
    (r: ImportResult) => {
      setDialog(null);
      loadPath(r.path, { title: r.title, artist: r.artist, source: r.source, url: r.url });
    },
    [loadPath],
  );

  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "drop" && e.payload.paths.length > 0) loadPath(e.payload.paths[0]);
    });
    return () => {
      un.then((f) => f());
    };
  }, [loadPath]);

  // ---------- Engine sync & persistence ----------
  useEffect(() => void engine.setSpeed(speed), [speed]);
  useEffect(() => void engine.setPitch(semitones + cents / 100), [semitones, cents]);
  useEffect(() => void engine.setVolume(volume), [volume]);
  useEffect(() => {
    if (track) engine.setLoop(loopEnabled && loop ? [loop.start, loop.end] : null);
  }, [track, loop, loopEnabled]);
  useEffect(() => {
    if (track) saveSession(track.path, { markers, loop, loopEnabled, speed, semitones, cents });
  }, [track, markers, loop, loopEnabled, speed, semitones, cents]);

  // Keep the playhead in view while playing.
  useEffect(() => {
    if (!playing || !track) return;
    const span = view.end - view.start;
    if (span >= duration) return;
    if (position > view.end || position < view.start) {
      const start = clamp(position - span * 0.1, 0, duration - span);
      setView({ start, end: start + span });
    }
  }, [position, playing, view, duration, track]);

  // ---------- Actions ----------
  const seek = useCallback(
    (t: number) => {
      const target = clamp(t, 0, duration);
      last.current = { ...last.current, pos: target, at: performance.now() };
      setPosition(target);
      engine.seek(target);
    },
    [duration],
  );

  const togglePlay = useCallback(() => {
    if (!track) return;
    if (playing) engine.pause();
    else engine.play();
  }, [track, playing]);

  const addMarker = useCallback(
    (time = last.current.pos) => {
      if (!track) return;
      const id = crypto.randomUUID();
      setMarkers((ms) => [...ms, { id, time, label: "" }].sort((a, b) => a.time - b.time));
      setSelectedMarker(id);
    },
    [track],
  );

  const updateMarker = useCallback((id: string, patch: Partial<Marker>) => {
    setMarkers((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)).sort((a, b) => a.time - b.time));
  }, []);

  const deleteMarker = useCallback((id: string) => {
    setMarkers((ms) => ms.filter((m) => m.id !== id));
    setSelectedMarker((s) => (s === id ? null : s));
  }, []);

  const loopSection = useCallback(
    (id: string) => {
      const i = markers.findIndex((m) => m.id === id);
      if (i < 0) return;
      const start = markers[i].time;
      const end = markers[i + 1]?.time ?? duration;
      setLoop({ start, end });
      setLoopEnabled(true);
      seek(start);
    },
    [markers, duration, seek],
  );

  const toggleLoop = useCallback(() => {
    if (!loop) return;
    const enabling = !loopEnabled;
    setLoopEnabled(enabling);
    const p = last.current.pos;
    if (enabling && (p < loop.start || p > loop.end)) seek(loop.start);
  }, [loop, loopEnabled, seek]);

  const setLoopEdge = useCallback(
    (edge: "start" | "end", t: number) => {
      const base = loop ?? (edge === "start" ? { start: t, end: duration } : { start: 0, end: t });
      const next = edge === "start" ? { start: t, end: base.end } : { start: base.start, end: t };
      if (next.end - next.start < 0.05) return;
      setLoop(next);
      setLoopEnabled(true);
    },
    [loop, duration],
  );

  const nudgeLoop = useCallback(
    (edge: "start" | "end", delta: number) => {
      if (loop) setLoopEdge(edge, clamp(loop[edge] + delta, 0, duration));
    },
    [loop, setLoopEdge, duration],
  );

  const openLaneMenu = useCallback(
    (x: number, y: number, hit: LaneHit) => {
      if (hit.kind === "lane") {
        setMenu({ x, y, items: [{ label: "Add section here", onSelect: () => addMarker(hit.time) }] });
        return;
      }
      const m = hit.marker;
      const index = markers.findIndex((mm) => mm.id === m.id);
      setMenu({
        x,
        y,
        items: [
          { label: "Rename", onSelect: () => setEditingMarker(m.id) },
          { label: "Cycle this section", onSelect: () => loopSection(m.id) },
          { label: "Go to section", shortcut: index < 9 ? String(index + 1) : undefined, onSelect: () => seek(m.time) },
          "separator",
          { swatches: SECTION_COLORS, selected: (m.color ?? index) % SECTION_COLORS.length, onSelect: (c) => updateMarker(m.id, { color: c }) },
          "separator",
          { label: "Delete section", shortcut: "⌫", danger: true, onSelect: () => deleteMarker(m.id) },
        ],
      });
    },
    [markers, addMarker, loopSection, seek, updateMarker, deleteMarker],
  );

  // ---------- Keyboard ----------
  const typingDown = useRef(new Map<string, number>());
  const typingVelocity = useRef(96);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target instanceof HTMLInputElement && target.type !== "range" && target.type !== "checkbox") return;
      if (target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();

      if (e.metaKey) {
        if (key === "o") openFile();
        else if (key === "l") setDialog("import");
        else if (key === "k") setTyping((t) => !t);
        else return;
        e.preventDefault();
        return;
      }
      if (e.ctrlKey || dialog) return;

      // Musical typing takes over the letter keys.
      if (typing) {
        if (key in TYPING_KEYS) {
          e.preventDefault();
          if (e.repeat || typingDown.current.has(key)) return;
          const note = typingOctave + TYPING_KEYS[key];
          typingDown.current.set(key, note);
          pressNote(note, typingVelocity.current);
          return;
        }
        if (key === "z" || key === "x") {
          e.preventDefault();
          setTypingOctave((o) => clamp(o + (key === "z" ? -12 : 12), 24, 96));
          return;
        }
        if (key === "c" || key === "v") {
          e.preventDefault();
          typingVelocity.current = clamp(typingVelocity.current + (key === "c" ? -16 : 16), 16, 127);
          return;
        }
      }

      if (e.key === "?") {
        setDialog("help");
        return;
      }
      if (!track) return;
      const p = last.current.pos;
      let handled = true;
      switch (e.key) {
        case " ":
          togglePlay();
          break;
        case "ArrowLeft":
          seek(p - (e.shiftKey ? 5 : 1));
          break;
        case "ArrowRight":
          seek(p + (e.shiftKey ? 5 : 1));
          break;
        case "ArrowUp":
          setSpeed((s) => clamp(Math.round((s + 0.05) * 100) / 100, 0.25, 1.5));
          break;
        case "ArrowDown":
          setSpeed((s) => clamp(Math.round((s - 0.05) * 100) / 100, 0.25, 1.5));
          break;
        case "[":
          setLoopEdge("start", p);
          break;
        case "]":
          setLoopEdge("end", p);
          break;
        case "c":
        case "C":
        case "l":
        case "L":
          toggleLoop();
          break;
        case "m":
        case "M":
          addMarker();
          break;
        case "-":
          setSemitones((s) => Math.max(-12, s - 1));
          break;
        case "=":
        case "+":
          setSemitones((s) => Math.min(12, s + 1));
          break;
        case "Enter":
        case "Home":
          seek(loopEnabled && loop ? loop.start : 0);
          break;
        case "Backspace":
        case "Delete":
          if (selectedMarker) deleteMarker(selectedMarker);
          else handled = false;
          break;
        case "Escape":
          setSelectedMarker(null);
          break;
        default:
          if (/^[1-9]$/.test(e.key) && markers[Number(e.key) - 1]) {
            seek(markers[Number(e.key) - 1].time);
            setSelectedMarker(markers[Number(e.key) - 1].id);
          } else handled = false;
      }
      if (handled) {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const note = typingDown.current.get(e.key.toLowerCase());
      if (note !== undefined) {
        typingDown.current.delete(e.key.toLowerCase());
        releaseNote(note);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [track, dialog, typing, typingOctave, togglePlay, seek, setLoopEdge, toggleLoop, addMarker, openFile, markers, loop, loopEnabled, selectedMarker, deleteMarker, pressNote, releaseNote]);

  // Leaving musical typing releases any notes still down.
  useEffect(() => {
    if (typing) return;
    typingDown.current.forEach((note) => releaseNote(note));
    typingDown.current.clear();
  }, [typing, releaseNote]);

  // ---------- Render ----------
  return (
    <div className="app">
      <ControlBar
        hasTrack={!!track}
        playing={playing}
        position={position}
        duration={duration}
        speed={speed}
        semitones={semitones}
        cents={cents}
        loopEnabled={loopEnabled}
        hasLoop={!!loop}
        midiDevices={midiDevices}
        onOpen={openFile}
        onImport={() => setDialog("import")}
        onToStart={() => seek(loopEnabled && loop ? loop.start : 0)}
        onTogglePlay={togglePlay}
        onToggleLoop={toggleLoop}
        onHelp={() => setDialog("help")}
      />

      {error && (
        <div className="toast" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}

      <div className="main">
        {track ? (
          <>
            <Inspector
              track={track}
              meta={meta}
              speed={speed}
              semitones={semitones}
              cents={cents}
              volume={volume}
              loop={loop}
              loopEnabled={loopEnabled}
              onSpeed={setSpeed}
              onSemitones={setSemitones}
              onCents={setCents}
              onVolume={setVolume}
              onNudgeLoop={nudgeLoop}
              onClearLoop={() => {
                setLoop(null);
                setLoopEnabled(false);
              }}
            />
            <div className="editor">
              <Arrangement
                name={meta?.title ?? track.name}
                peaks={track.peaks}
                peaksPerSecond={track.peaksPerSecond}
                duration={duration}
                position={position}
                view={view}
                loop={loop}
                loopEnabled={loopEnabled}
                markers={markers}
                selectedMarker={selectedMarker}
                editingMarker={editingMarker}
                onSeek={seek}
                onViewChange={setView}
                onLoopChange={(r) => {
                  setLoop(r);
                  setLoopEnabled(true);
                }}
                onMarkerMove={(id, time) => updateMarker(id, { time })}
                onMarkerSelect={setSelectedMarker}
                onMarkerRename={(id, label) => updateMarker(id, { label })}
                onEditMarker={setEditingMarker}
                onContextMenu={openLaneMenu}
              />
              <Overview peaks={track.peaks} duration={duration} position={position} view={view} loop={loop} onViewChange={setView} />
            </div>
          </>
        ) : (
          <EmptyState loading={loading} onOpen={openFile} onImport={() => setDialog("import")} onRecent={(p) => loadPath(p)} />
        )}
      </div>

      <KeyboardPanel
        heard={track ? heard : NO_KEYS}
        held={held}
        sustained={sustained}
        typing={typing}
        typingOctave={typingOctave}
        midiDevices={midiDevices}
        midiMonitor={settings.midiMonitor}
        synthVolume={settings.synthVolume}
        onToggleTyping={() => setTyping((t) => !t)}
        onMidiMonitor={(on) => setSettings((s) => ({ ...s, midiMonitor: on }))}
        onSynthVolume={(v) => setSettings((s) => ({ ...s, synthVolume: v }))}
        onNoteOn={(n) => pressNote(n, 96)}
        onNoteOff={(n) => releaseNote(n)}
      />

      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {dialog === "help" && <Shortcuts onClose={() => setDialog(null)} />}
      {dialog === "import" && <ImportDialog onClose={() => setDialog(null)} onImported={onImported} />}
    </div>
  );
}

function EmptyState(props: { loading: string | null; onOpen: () => void; onImport: () => void; onRecent: (p: string) => void }) {
  const recents = recentFiles();
  if (props.loading)
    return (
      <div className="empty">
        <div className="status-line">
          <span className="spinner" /> Opening {props.loading}…
        </div>
      </div>
    );
  return (
    <div className="empty">
      <div className="empty-card">
        <h1>What are you transcribing?</h1>
        <p>Drop an audio file here, or bring in a track from YouTube or Spotify.</p>
        <div className="empty-actions">
          <button className="primary large" onClick={props.onOpen}>
            <FolderIcon /> Open file…
          </button>
          <button className="large" onClick={props.onImport}>
            <LinkIcon /> Import from link…
          </button>
        </div>
        {recents.length > 0 && (
          <div className="recents">
            <h2>Recent</h2>
            <ul>
              {recents.map((p) => (
                <li key={p}>
                  <button onClick={() => props.onRecent(p)} title={p}>
                    {loadMeta(p)?.title ?? basename(p)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
