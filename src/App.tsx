import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ask, open, save } from "@tauri-apps/plugin-dialog";

import { engine, type MidiEvent, type PlaybackEvent, type TimedNote, type Track } from "./lib/engine";
import { isLick, notesIn, Recorder, relativeTo, spanOf, transposeNotes, type Lick, type Take } from "./lib/licks";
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
import { clamp, formatTime } from "./lib/time";
import { SECTION_COLORS, type Marker, type Region, type View } from "./lib/types";
import { Arrangement, type LaneHit, type MidiClip } from "./components/Arrangement";
import { LibraryPanel } from "./components/LibraryPanel";
import { SaveLickDialog, type LickDetails } from "./components/SaveLickDialog";
import { ContextMenu, type MenuItem } from "./components/ContextMenu";
import { ControlBar } from "./components/ControlBar";
import { ImportDialog, type ImportResult } from "./components/ImportDialog";
import { Inspector } from "./components/Inspector";
import { KeyboardPanel } from "./components/KeyboardPanel";
import { TYPING_KEYS } from "./components/Keyboard";
import { Overview } from "./components/Overview";
import { ZoomBar } from "./components/ZoomBar";
import { Shortcuts } from "./components/Shortcuts";
import { FolderIcon, LinkIcon } from "./components/Icons";

const AUDIO_EXTENSIONS = ["mp3", "m4a", "aac", "mp4", "wav", "aif", "aiff", "flac", "ogg", "oga", "opus", "caf", "alac"];
const NO_KEYS: number[] = new Array(88).fill(0);

const basename = (p: string) => (p.split(/[\\/]/).pop() ?? p).replace(/\.[^.]+$/, "");

/** Dev-only: initial UI state for browser previews (see main.tsx). */
interface Preview {
  library?: boolean;
  /** "start-end" in seconds. */
  view?: string;
  lick?: string;
}

export default function App({ initialPath, preview }: { initialPath?: string; preview?: Preview }) {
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
  const [ampZoom, setAmpZoom] = useState(1);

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

  // Recording, takes and the lick library.
  const [recording, setRecording] = useState(false);
  const recordingRef = useRef(false);
  recordingRef.current = recording;
  const [takes, setTakes] = useState<Take[]>([]);
  const [selectedTake, setSelectedTake] = useState<string | null>(null);
  const [liveTick, setLiveTick] = useState(0);
  const [licks, setLicks] = useState<Lick[]>([]);
  const [selectedLickId, setSelectedLickId] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryLocation, setLibraryLocation] = useState("");
  const [guideOn, setGuideOn] = useState(false);
  const [saving, setSaving] = useState<TimedNote[] | null>(null);
  const semitonesRef = useRef(0);
  const recorder = useRef<Recorder | null>(null);
  if (!recorder.current) {
    recorder.current = new Recorder((notes) => {
      // Store notes in the recording's key, whatever transposition you heard.
      const normalised = transposeNotes(notes, -semitonesRef.current);
      const id = crypto.randomUUID();
      setTakes((ts) => [...ts, { id, index: ts.length + 1, notes: normalised, speed: speedRef.current }]);
      setSelectedTake(id);
    });
  }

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
      // Stopping playback ends a recording.
      if (!payload.playing && recordingRef.current) {
        recorder.current!.finish();
        setRecording(false);
      }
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
  const pressNote = useCallback((note: number, velocity = 96, sound = true, time?: number) => {
    const record = (t: number) => {
      if (recordingRef.current) {
        recorder.current!.noteOn(note, velocity, t);
        setLiveTick((n) => n + 1);
      }
    };
    if (sound) engine.noteOn(note, velocity).then(record);
    else if (time !== undefined) record(time);
    setHeld((h) => new Set(h).add(note));
    setSustained((s) => {
      if (!s.has(note)) return s;
      const n = new Set(s);
      n.delete(note);
      return n;
    });
  }, []);

  const releaseNote = useCallback((note: number, sound = true, time?: number) => {
    const record = (t: number) => {
      if (recordingRef.current) {
        recorder.current!.noteOff(note, t);
        setLiveTick((n) => n + 1);
      }
    };
    if (sound) engine.noteOff(note).then(record);
    else if (time !== undefined) record(time);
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
      if (e.kind === "noteOn") pressNote(e.note, e.velocity, false, e.time);
      else if (e.kind === "noteOff") releaseNote(e.note, false, e.time);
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
      setTakes([]);
      setSelectedTake(null);
      setAmpZoom(1);
      setGuideOn(false);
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

  // ---------- Recording, takes, licks ----------
  semitonesRef.current = semitones;
  useEffect(() => {
    engine.libraryList().then((items) => setLicks(items.filter(isLick))).catch(() => {});
    engine.libraryLocation().then(setLibraryLocation).catch(() => {});
  }, []);

  const selectedLick = licks.find((l) => l.id === selectedLickId) ?? null;
  const take = takes.find((t) => t.id === selectedTake) ?? null;
  const lickHere = selectedLick && selectedLick.song.path === track?.path ? selectedLick : null;

  const toggleRecord = useCallback(() => {
    if (!track) return;
    if (recordingRef.current) {
      recorder.current!.finish();
      setRecording(false);
      return;
    }
    recorder.current!.setLoopEnd(loopEnabled && loop ? loop.end : null);
    setSelectedLickId(null);
    setRecording(true);
    if (!playing) engine.play();
  }, [track, loop, loopEnabled, playing]);

  useEffect(() => {
    recorder.current!.setLoopEnd(loopEnabled && loop ? loop.end : null);
  }, [loop, loopEnabled]);

  // The notes shown on the MIDI track and played by "Hear notes".
  const clip: MidiClip | null = recording
    ? { kind: "live", label: "Recording", notes: transposeNotes(recorder.current!.snapshot(), -semitones) }
    : lickHere
      ? { kind: "lick", label: lickHere.title, notes: lickHere.notes, region: lickHere.region }
      : take
        ? { kind: "take", label: `Take ${take.index}`, notes: take.notes }
        : null;
  void liveTick;

  useEffect(() => {
    const notes = guideOn && !recording ? (lickHere?.notes ?? take?.notes ?? null) : null;
    // Play the guide in the key you're hearing.
    engine.setGuide(notes ? transposeNotes(notes, semitones) : null);
  }, [guideOn, recording, lickHere, take, semitones]);

  const lickBoxes = licks
    .filter((l) => track && l.song.path === track.path && l.id !== lickHere?.id)
    .map((l) => ({ id: l.id, title: l.title, region: l.region }));

  const startSaveTake = useCallback(() => {
    if (!take) return;
    const region = loopEnabled && loop ? loop : spanOf(take.notes);
    if (!region) return;
    const notes = notesIn(take.notes, region);
    if (notes.length) setSaving(notes);
  }, [take, loop, loopEnabled]);

  const saveLick = useCallback(
    async (d: LickDetails) => {
      if (!saving || !track) return;
      const now = new Date().toISOString();
      const region = spanOf(saving, 0.05)!;
      const lick: Lick = {
        schema: 1,
        id: crypto.randomUUID(),
        title: d.title,
        collection: d.collection,
        tags: d.tags,
        createdAt: now,
        updatedAt: now,
        song: { path: track.path, title: meta?.title ?? track.name, artist: meta?.artist, source: meta?.source ?? "file", url: meta?.url },
        region: loopEnabled && loop ? loop : region,
        notes: saving,
        recordedSpeed: take?.speed ?? speed,
      };
      try {
        await engine.librarySave(lick);
        setLicks((ls) => [...ls, lick]);
        setSelectedLickId(lick.id);
        setSaving(null);
      } catch (e) {
        setError(`Couldn’t save the lick: ${e}`);
      }
    },
    [saving, track, meta, loop, loopEnabled, take, speed],
  );

  const exportLick = useCallback(async (l: Lick) => {
    const path = await save({ defaultPath: `${l.title.replace(/[\\/:*?"<>|]/g, "-")}.mid`, filters: [{ name: "MIDI", extensions: ["mid"] }] });
    if (!path) return;
    try {
      await engine.exportMidi(path, relativeTo(l.notes, l.region.start), l.title);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const deleteLick = useCallback(async (l: Lick) => {
    if (!(await ask(`Delete “${l.title}”? This removes its file from your library.`, { title: "Delete lick", kind: "warning", okLabel: "Delete" }))) return;
    await engine.libraryDelete(l.id);
    setLicks((ls) => ls.filter((x) => x.id !== l.id));
    setSelectedLickId((s) => (s === l.id ? null : s));
  }, []);

  const pendingLick = useRef<Lick | null>(null);
  const focusLick = useCallback((l: Lick) => {
    setSelectedLickId(l.id);
    setLoop(l.region);
    setLoopEnabled(true);
    const pad = Math.max(1, (l.region.end - l.region.start) * 0.4);
    setView({ start: Math.max(0, l.region.start - pad), end: l.region.end + pad });
  }, []);

  const openLick = useCallback(
    async (l: Lick) => {
      if (track?.path === l.song.path) {
        focusLick(l);
        seek(l.region.start);
        return;
      }
      pendingLick.current = l;
      await loadPath(l.song.path);
    },
    [track, focusLick, seek, loadPath],
  );

  // After loading a lick's recording, focus the lick.
  useEffect(() => {
    const l = pendingLick.current;
    if (l && track?.path === l.song.path) {
      pendingLick.current = null;
      focusLick(l);
      engine.seek(l.region.start);
    }
  }, [track, focusLick]);

  // Dev previews: open panels / set the view once a track is loaded.
  const previewApplied = useRef(false);
  useEffect(() => {
    if (!preview || !track || previewApplied.current || licks.length === 0) return;
    previewApplied.current = true;
    if (preview.library) setLibraryOpen(true);
    const l = licks.find((x) => x.id === preview.lick);
    if (l) focusLick(l);
    if (preview.view) {
      const [a, b] = preview.view.split("-").map(Number);
      if (b > a) setView({ start: a, end: b });
    }
  }, [preview, track, licks, focusLick]);

  // ---------- Zoom ----------
  const zoomBy = useCallback(
    (factor: number) => {
      if (!track) return;
      const span = view.end - view.start;
      const newSpan = clamp(span * factor, 0.004, duration);
      // Keep the playhead in place if it's on screen, else zoom around the centre.
      const p = last.current.pos;
      const anchor = p >= view.start && p <= view.end ? p : view.start + span / 2;
      const frac = (anchor - view.start) / span;
      const start = clamp(anchor - frac * newSpan, 0, duration - newSpan);
      setView({ start, end: start + newSpan });
    },
    [track, view, duration],
  );
  const zoomFit = useCallback(() => setView({ start: 0, end: duration }), [duration]);
  const zoomToCycle = useCallback(() => {
    const r = loop ?? (selectedMarker ? (() => {
      const i = markers.findIndex((m) => m.id === selectedMarker);
      return i >= 0 ? { start: markers[i].time, end: markers[i + 1]?.time ?? duration } : null;
    })() : null);
    if (!r) return;
    const pad = (r.end - r.start) * 0.08;
    setView({ start: Math.max(0, r.start - pad), end: Math.min(duration, r.end + pad) });
  }, [loop, selectedMarker, markers, duration]);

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
        else if (key === "b") setLibraryOpen((o) => !o);
        else if (key === "=" || key === "+") zoomBy(0.5);
        else if (key === "-") zoomBy(2);
        else if (key === "0") zoomFit();
        else return;
        e.preventDefault();
        return;
      }
      if (e.ctrlKey || dialog || saving) return;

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
        case "z":
        case "Z":
          if (view.end - view.start < duration * 0.98 && !loop && !selectedMarker) zoomFit();
          else zoomToCycle();
          break;
        case "r":
        case "R":
          toggleRecord();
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
  }, [track, dialog, saving, toggleRecord, zoomBy, zoomFit, zoomToCycle, view, duration, typing, typingOctave, togglePlay, seek, setLoopEdge, toggleLoop, addMarker, openFile, markers, loop, loopEnabled, selectedMarker, deleteMarker, pressNote, releaseNote]);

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
        recording={recording}
        libraryOpen={libraryOpen}
        onToggleRecord={toggleRecord}
        onToggleLibrary={() => setLibraryOpen((o) => !o)}
      />

      {error && (
        <div className="toast" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}

      <div className={`main ${libraryOpen && track ? "with-library" : ""}`}>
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
              takes={takes}
              selectedTake={selectedTake}
              selectedLick={lickHere}
              recording={recording}
              guideOn={guideOn}
              onSelectTake={(id) => {
                setSelectedTake(id);
                setSelectedLickId(null);
              }}
              onSaveTake={startSaveTake}
              onClearTakes={() => {
                setTakes([]);
                setSelectedTake(null);
              }}
              onToggleGuide={() => setGuideOn((g) => !g)}
              onExportLick={exportLick}
              onCloseLick={() => setSelectedLickId(null)}
              onClearLoop={() => {
                setLoop(null);
                setLoopEnabled(false);
              }}
            />
            <div className="editor">
              <Arrangement
                name={meta?.title ?? track.name}
                peaks={track.peaks}
                rms={track.rms}
                ampZoom={ampZoom}
                onAmpZoom={setAmpZoom}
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
                clip={clip}
                lickBoxes={lickBoxes}
                recording={recording}
                onSelectLick={(id) => {
                  const l = licks.find((x) => x.id === id);
                  if (l) focusLick(l);
                }}
              />
              <ZoomBar
                span={view.end - view.start}
                duration={duration}
                ampZoom={ampZoom}
                canCycle={!!loop || !!selectedMarker}
                onZoomIn={() => zoomBy(0.5)}
                onZoomOut={() => zoomBy(2)}
                onFit={zoomFit}
                onCycle={zoomToCycle}
                onAmpZoom={setAmpZoom}
              />
              <Overview peaks={track.peaks} duration={duration} position={position} view={view} loop={loop} onViewChange={setView} />
            </div>
            {libraryOpen && (
              <LibraryPanel
                licks={licks}
                selected={selectedLickId}
                location={libraryLocation}
                currentSong={track.path}
                onOpen={openLick}
                onExport={exportLick}
                onDelete={deleteLick}
                onClose={() => setLibraryOpen(false)}
              />
            )}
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
      {saving && (
        <SaveLickDialog
          notes={saving}
          defaultTitle={`${meta?.title ?? track?.name ?? "Lick"} at ${formatTime(saving[0]?.start ?? 0, false)}`}
          collections={[...new Set(licks.map((l) => l.collection).filter(Boolean))]}
          onSave={saveLick}
          onCancel={() => setSaving(null)}
        />
      )}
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
