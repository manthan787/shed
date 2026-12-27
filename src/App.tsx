import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { isTauri } from "@tauri-apps/api/core";

import { engine, type MidiEvent, type PlaybackEvent, type TimedNote, type Track } from "./lib/engine";
import { isLick, notesIn, Recorder, relativeTo, spanOf, transposeNotes, type Lick, type Take } from "./lib/licks";
import {
  loadMeta,
  loadSession,
  loadSettings,
  saveMeta,
  saveSession,
  relinkSong,
  touchSong,
  saveSettings,
  type TrackMeta,
  type Session,
} from "./lib/session";
import { clamp, formatTime } from "./lib/time";
import { SECTION_COLORS, sectionEnd, type Marker, type Region, type View } from "./lib/types";
import { Home } from "./components/Home";
import { detectKey } from "./lib/keys";
import { pull, startSync } from "./lib/sync";
import { useDrive } from "./lib/useDrive";
import { DriveSetup } from "./components/DriveSetup";
import { takesFromHeard } from "./lib/licks";
import { clickTimes, defaultClick } from "./lib/metronome";
import { appVersion, checkForUpdate, type AvailableUpdate } from "./lib/updates";
import { changesSince, compareVersions, RELEASES, type Release } from "./lib/changelog";
import { WhatsNew } from "./components/WhatsNew";
import { chordsFromChroma, chordsFromNotes, replaceChords, transposeChord, type ChordSymbol } from "./lib/harmony";
import { nameChord } from "./lib/chords";
import { PracticePanel } from "./components/PracticePanel";
import { assess, referenceFor, type Assessment } from "./lib/assess";
import { keyPlan, keyStep, passesToNextStep, trainerSpeed, wrapped } from "./lib/trainer";
import { Arrangement, clipRegion, type LaneHit, type MidiClip } from "./components/Arrangement";
import { LicksPage } from "./components/LicksPage";
import { SaveLickDialog, type LickDetails } from "./components/SaveLickDialog";
import { ContextMenu, type MenuItem } from "./components/ContextMenu";
import { ControlBar } from "./components/ControlBar";
import { ImportDialog, type ImportResult } from "./components/ImportDialog";
import { SettingsDialog } from "./components/SettingsDialog";
import { menuOwnsUndo, NATIVE_MENU } from "./lib/platform";
import { Inspector } from "./components/Inspector";
import { KeyboardPanel } from "./components/KeyboardPanel";
import { TYPING_KEYS } from "./components/Keyboard";
import { Overview } from "./components/Overview";
import { ZoomBar } from "./components/ZoomBar";
import { TempoPanel, type DetectState } from "./components/TempoPanel";
// Notation (VexFlow and its fonts) loads the first time the sheet opens.
const SheetView = lazy(() => import("./components/SheetView").then((m) => ({ default: m.SheetView })));
import {
  fitTaps,
  makeDownbeat,
  positionAt,
  removeSegment,
  retime,
  segmentIndexAt,
  splitAt,
  splitSection,
  updateSegment,
  beatsBetween,
  divisionFits,
  GRID_DIVISIONS,
  type Grid,
  type GridDivision,
  anchorGrid,
  startBarAt,
} from "./lib/grid";
import { Shortcuts } from "./components/Shortcuts";

const AUDIO_EXTENSIONS = ["mp3", "m4a", "aac", "mp4", "wav", "aif", "aiff", "flac", "ogg", "oga", "opus", "caf", "alac"];
const NO_KEYS: number[] = new Array(88).fill(0);
type NotesMode = "off" | "with" | "solo";

/** Shed had been used before this launch (settings or songs saved), read before anything is written. */
const usedBefore = typeof localStorage !== "undefined" && (localStorage.getItem("shed:settings") !== null || localStorage.getItem("shed:songs") !== null);
const SEEN_VERSION = "shed:seenVersion";

const basename = (p: string) => (p.split(/[\\/]/).pop() ?? p).replace(/\.[^.]+$/, "");

/** Dev-only: initial UI state for browser previews (see main.tsx). */
interface Preview {
  library?: boolean;
  /** "start-end" in seconds. */
  view?: string;
  lick?: string;
  sheet?: boolean;
  /** Select the current take for editing (outlined). */
  clipActive?: boolean;
  practice?: boolean;
}

export default function App({ initialPath, preview }: { initialPath?: string; preview?: Preview }) {
  const [track, setTrack] = useState<Track | null>(null);
  const [meta, setMeta] = useState<TrackMeta | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A short, self-dismissing hint (not an error). */
  const [notice, setNotice] = useState<string | null>(null);
  // ---------- Updates ----------
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [updateHidden, setUpdateHidden] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<number | null | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  const [version, setVersion] = useState("");
  /** Release notes to show: after an update (what changed since the last version you ran), or for one on offer. */
  const [whatsNew, setWhatsNew] = useState<{ heading: string; releases: Release[]; offer?: boolean } | null>(null);
  useEffect(() => {
    void appVersion().then((v) => {
      setVersion(v);
      // In the browser preview, act as the newest version in the changelog.
      const current = v === "dev" ? RELEASES[0]?.version : v;
      if (!current) return;
      const seen = localStorage.getItem(SEEN_VERSION);
      localStorage.setItem(SEEN_VERSION, current);
      // Updated: everything since the version last run. Copies from before this existed: just this version. New installs: nothing.
      const since = seen ?? (usedBefore ? RELEASES[1]?.version : null);
      if (!since || compareVersions(current, since) <= 0) return;
      const releases = changesSince(since, current);
      if (releases.length) setWhatsNew({ heading: `What’s new in Shed ${current}`, releases });
    });
    const run = () => void checkForUpdate().then((u) => u && setUpdate(u)).catch(() => {});
    const first = window.setTimeout(run, 4000);
    const every = window.setInterval(run, 6 * 3600 * 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);
  const checkNow = useCallback(async () => {
    setChecking(true);
    try {
      const u = await checkForUpdate();
      if (u) {
        setUpdate(u);
        setUpdateHidden(false);
      } else setNotice(import.meta.env.DEV ? "Update checks run in installed copies." : "Shed is up to date.");
    } catch (e) {
      setError(`Couldn’t check for updates: ${e}`);
    } finally {
      setChecking(false);
    }
  }, []);
  const installUpdate = useCallback(async () => {
    if (!update) return;
    setUpdateProgress(null);
    try {
      await update.install(setUpdateProgress);
    } catch (e) {
      setUpdateProgress(undefined);
      setError(`Couldn’t install the update: ${e}`);
    }
  }, [update]);

  // Menu bar commands (macOS).
  const menuRef = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    if (!NATIVE_MENU) return;
    let off: (() => void) | undefined;
    let gone = false;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<string>("menu", (e) => menuRef.current(e.payload)).then((u) => (gone ? u() : (off = u))),
    );
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  /** The last delete, offered back for a few seconds (toast button or ⌘Z). */
  const [undo, setUndo] = useState<{ text: string; restore: () => void } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(id);
  }, [undo]);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(id);
  }, [notice]);
  const [dialog, setDialog] = useState<"help" | "import" | "settings" | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [heard, setHeard] = useState<number[]>(NO_KEYS);
  const [view, setView] = useState<View>({ start: 0, end: 1 });
  const [ampZoom, setAmpZoom] = useState(1);
  const [grid, setGrid] = useState<Grid>([]);
  const gridRef = useRef(grid);
  gridRef.current = grid;
  const [selectedSegment, setSelectedSegment] = useState<string | null>(null);
  const [detect, setDetect] = useState<DetectState>({ kind: "idle" });
  const [tapInfo, setTapInfo] = useState<{ count: number; bpm: number | null } | null>(null);
  const taps = useRef<{ list: number[]; lastRaw: number; offset: number; timer: number }>({ list: [], lastRaw: 0, offset: 0, timer: 0 });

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
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [typing, setTyping] = useState(false);
  const [typingOctave, setTypingOctave] = useState(60);

  // Recording, takes and the lick library.
  const [recording, setRecording] = useState(false);
  const recordingRef = useRef(false);
  recordingRef.current = recording;
  const [takes, setTakes] = useState<Take[]>([]);
  const [selectedTake, setSelectedTake] = useState<string | null>(null);
  /** The selected MIDI clip is selected for editing: outlined, and Delete removes it. */
  const [clipActive, setClipActive] = useState(false);
  const [liveTick, setLiveTick] = useState(0);
  const [licks, setLicks] = useState<Lick[]>([]);
  const [selectedLickId, setSelectedLickId] = useState<string | null>(null);
  const [panel, setPanel] = useState<"practice" | null>(null);
  /** The licks page: every saved lick as sheet music, over the whole window. */
  const [libraryOpen, setLibraryOpen] = useState(false);
  /** The lick whose recording is loading, to play it. */
  const [lickLoading, setLickLoading] = useState<string | null>(null);
  const pendingPlay = useRef(false);
  const practiceOpen = panel === "practice";
  const togglePractice = useCallback(() => setPanel((cur) => (cur === "practice" ? null : "practice")), []);
  const [libraryLocation, setLibraryLocation] = useState("");
  /** Hear the take's or lick's notes on Shed's piano: with the recording, or solo (recording muted). */
  const [notesMode, setNotesMode] = useState<NotesMode>("off");
  /** Writing notes on the lead sheet. */
  const [sheetEditing, setSheetEditing] = useState(false);
  /** Notes played while editing the lead sheet go here (the sheet sets it). */
  const stepInput = useRef<((pitch: number) => void) | null>(null);
  const guideOn = notesMode !== "off";
  const [saving, setSaving] = useState<TimedNote[] | null>(null);
  const semitonesRef = useRef(0);
  const recorder = useRef<Recorder | null>(null);
  if (!recorder.current) {
    recorder.current = new Recorder(
      (notes, shift = semitonesRef.current) => {
        // Store notes in the recording's key, whatever transposition you heard
        // (as it was when the pass began: a routine may have moved on since).
        const normalised = transposeNotes(notes, -shift);
        const id = crypto.randomUUID();
        setTakes((ts) => [...ts, { id, index: Math.max(0, ...ts.map((t) => t.index)) + 1, notes: normalised, speed: speedRef.current, semitones: shift }]);
        setSelectedTake(id);
      },
      () => semitonesRef.current,
    );
  }

  /** Listening to the microphone for the current recording. */
  const micOn = useRef(false);
  /** The transposition at the start of each pass while the microphone listens. */
  const micKeys = useRef<number[]>([]);
  const [micLevel, setMicLevel] = useState<number | null>(null);
  /** End a recording: MIDI takes close at once, microphone takes once the audio is analysed. */
  const finishRecording = useCallback(() => {
    recorder.current!.finish();
    setRecording(false);
    if (!micOn.current) return;
    micOn.current = false;
    setMicLevel(null);
    void engine
      .stopListening()
      .then((heard) => {
        const passes = takesFromHeard(heard);
        const keys = micKeys.current;
        if (!passes.length) {
          setNotice("Didn’t hear any notes. Check the microphone is close and the level moves when you play.");
          return;
        }
        let lastId = "";
        setTakes((ts) => {
          let index = Math.max(0, ...ts.map((t) => t.index));
          const fresh = passes.map(({ pass, notes }) => {
            lastId = crypto.randomUUID();
            const shift = keys[Math.min(pass, keys.length - 1)] ?? semitonesRef.current;
            return { id: lastId, index: ++index, notes: transposeNotes(notes, -shift), speed: speedRef.current, source: "mic" as const, semitones: shift };
          });
          return [...ts, ...fresh];
        });
        window.setTimeout(() => setSelectedTake(lastId));
      })
      .catch((e) => setError(`Couldn’t read the microphone take: ${e}`));
  }, []);
  /** Start a recording from the chosen input. False if the microphone couldn't be opened. */
  const beginRecording = useCallback(async (): Promise<boolean> => {
    if (settingsRef.current.recordFrom === "mic") {
      try {
        await engine.startListening();
        micOn.current = true;
        micKeys.current = [semitonesRef.current];
        setMicLevel(0);
      } catch (e) {
        setError(`Couldn’t use the microphone: ${e}. If you said no to Shed earlier, allow it in System Settings › Privacy & Security › Microphone.`);
        return false;
      }
    }
    setRecording(true);
    return true;
  }, []);

  const duration = track?.duration ?? 0;
  // The microphone's level while it listens, for the meter by Record.
  useEffect(() => {
    if (!recording || micLevel === null) return;
    const id = window.setInterval(() => void engine.listeningLevel().then((l) => l !== null && setMicLevel(l)), 80);
    return () => window.clearInterval(id);
  }, [recording, micLevel === null]);

  // ---------- Playhead: engine events at ~30 Hz, interpolated per frame ----------
  const last = useRef({ pos: 0, at: 0, playing: false });
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const loopRef = useRef<{ loop: Region | null; enabled: boolean }>({ loop: null, enabled: false });
  loopRef.current = { loop, enabled: loopEnabled };

  // Speed trainer: counts passes of the cycle and steps the speed up.
  const [isolate, setIsolate] = useState(0);
  /** The lead sheet's concert key for this song, or null to detect it. */
  const [sheetKey, setSheetKey] = useState<number | null>(null);
  const [sheetStaves, setSheetStaves] = useState<Session["sheetStaves"]>("auto");
  const [tempoChecked, setTempoChecked] = useState(false);
  const [findingBeat, setFindingBeat] = useState(false);
  /** The song on screen, so slow work for an earlier song can tell it's stale. */
  const currentPath = useRef<string | null>(null);
  const [chords, setChords] = useState<ChordSymbol[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [trainerOn, setTrainerOn] = useState(false);
  const [passes, setPasses] = useState(0);
  const trainerOnRef = useRef(false);
  trainerOnRef.current = trainerOn;

  useEffect(() => {
    const unlisten = listen<PlaybackEvent>("playback", ({ payload }) => {
      const { loop: lp, enabled } = loopRef.current;
      const wrap = enabled && lp && payload.playing && last.current.playing && wrapped(last.current.pos, payload.position, lp);
      if (wrap && micOn.current) micKeys.current.push(semitonesRef.current);
      if (wrap && trainerOnRef.current) setPasses((n) => n + 1);
      last.current = { pos: payload.position, at: performance.now(), playing: payload.playing };
      setPlaying(payload.playing);
      // Stopping playback ends a recording.
      if (!payload.playing && recordingRef.current) {
        finishRecording();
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
    // Writing on the lead sheet: the note goes in at the cursor (in the recording's key).
    if (stepInput.current && !recordingRef.current) stepInput.current(note - semitonesRef.current);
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
    engine.setKeyAnalysis(!!settings.showHeard);
  }, [settings]);

  // ---------- Loading ----------
  /**
   * Find the tempo of a newly opened song in the background, so the ruler
   * shows bars and takes can be written out without tapping first.
   */
  const autoTempo = useCallback(async (path: string, duration: number) => {
    try {
      const est = await engine.detectTempo(0, duration);
      if (currentPath.current !== path || !est || est.beats.length < 8 || est.confidence < 0.05) return;
      if (gridRef.current.length) return; // set by hand meanwhile
      setGrid(retime([], est.beats[0], 60 / est.bpm, duration));
      setDetect({ kind: "found", bpm: est.bpm, confidence: est.confidence });
      setNotice(`Found a tempo of ${Math.round(est.bpm)} BPM. If it feels half or double, change it in Tempo with ÷2 or ×2.`);
    } catch {
      // No tempo is fine: tap or Detect later.
    }
  }, []);

  const loadPath = useCallback(async (path: string, newMeta?: TrackMeta) => {
    // A take in progress belongs to the song it was recorded over.
    if (recordingRef.current) {
      finishRecording();
    }
    setLoading(newMeta?.title ?? basename(path));
    setError(null);
    try {
      const t = await engine.load(path);
      if (newMeta) saveMeta(path, newMeta);
      const s = loadSession(path);
      currentPath.current = path;
      setTrack(t);
      setMeta(newMeta ?? loadMeta(path));
      setView({ start: 0, end: t.duration });
      setMarkers(s.markers);
      setSelectedMarker(null);
      const takes = s.takes ?? [];
      setTakes(takes);
      setSelectedTake(takes.some((t) => t.id === s.selectedTake) ? s.selectedTake : null);
      setClipActive(false);
      setUndo(null);
      setTrainerOn(false);
      setAmpZoom(1);
      setNotesMode("off");
      setLoop(s.loop);
      setLoopEnabled(s.loopEnabled && !!s.loop);
      setSpeed(s.speed);
      setSemitones(s.semitones);
      setCents(s.cents);
      setGrid(s.grid ?? []);
      setIsolate(s.isolate ?? 0);
      setSheetKey(s.sheetKey ?? null);
      setChords(s.chords ?? []);
      setSheetStaves(s.sheetStaves ?? "auto");
      const needsTempo = !(s.grid ?? []).length && !s.tempoChecked;
      setTempoChecked(true);
      await engine.setIsolate(s.isolate ?? 0);
      setSelectedSegment(null);
      setDetect({ kind: "idle" });
      last.current = { pos: 0, at: performance.now(), playing: false };
      // Push explicitly: effects won't fire if values equal the previous track's.
      await engine.setSpeed(s.speed);
      await engine.setPitch(s.semitones + s.cents / 100);
      await engine.setLoop(s.loopEnabled && s.loop ? [s.loop.start, s.loop.end] : null);
      touchSong(path, t.duration);
      if (needsTempo) void autoTempo(path, t.duration);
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

  /** A synced song being downloaded again: its work moves to the new file. */
  const relinkFrom = useRef<string | null>(null);
  const [importUrl, setImportUrl] = useState<string | undefined>(undefined);
  const onImported = useCallback(
    (r: ImportResult) => {
      setDialog(null);
      if (relinkFrom.current) relinkSong(relinkFrom.current, r.path);
      relinkFrom.current = null;
      setImportUrl(undefined);
      loadPath(r.path, { title: r.title, artist: r.artist, source: r.source, url: r.url });
    },
    [loadPath],
  );

  // ---------- Sync: songs in the Shed folder ----------
  const [syncVersion, setSyncVersion] = useState(0);
  const [dataFolder, setDataFolder] = useState("");
  const refreshLicks = useCallback(() => {
    engine.libraryList().then((items) => setLicks(items.filter(isLick))).catch(() => {});
    engine.libraryLocation().then(setLibraryLocation).catch(() => {});
  }, []);
  useEffect(() => {
    const stop = startSync();
    if (!isTauri()) return stop;
    engine.dataLocation().then(setDataFolder).catch(() => {});
    const syncNow = () =>
      void pull(currentPath.current)
        .then((n) => {
          if (n) setSyncVersion((v) => v + 1);
        })
        .catch(() => {});
    syncNow();
    // Coming back to the window: pick up what changed on another computer, licks included.
    const onFocus = () => {
      syncNow();
      refreshLicks();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      stop();
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshLicks]);
  // Google Drive: files that came in are read into the app like the folder's.
  const drive = useDrive(() => {
    void pull(currentPath.current).then(() => setSyncVersion((v) => v + 1));
    refreshLicks();
  });
  const [driveSetup, setDriveSetup] = useState(false);
  const connectDrive = useCallback(() => {
    if (!drive.status?.configured) setDriveSetup(true);
    else void drive.connect();
  }, [drive]);

  const changeFolder = useCallback(async () => {
    const folder = await open({ directory: true, multiple: false, title: "Choose a folder for your songs and licks" });
    if (typeof folder !== "string") return;
    try {
      const root = await engine.setDataLocation(folder);
      setDataFolder(root);
      refreshLicks();
      await pull(currentPath.current);
      setSyncVersion((v) => v + 1);
      setNotice(`Your songs and licks are now saved in ${root}.`);
    } catch (e) {
      setError(`Couldn’t use that folder: ${e}`);
    }
  }, [refreshLicks]);
  /** A synced song's audio isn't on this computer: download it again, or find the file. */
  const relocate = useCallback(
    async (path: string, meta: TrackMeta | null) => {
      if (meta?.url) {
        relinkFrom.current = path;
        setImportUrl(meta.url);
        setDialog("import");
        return;
      }
      const found = await open({ multiple: false, directory: false, title: `Find ${meta?.title ?? path.split(/[\\/]/).pop()}`, filters: [{ name: "Audio", extensions: AUDIO_EXTENSIONS }] });
      if (typeof found !== "string") return;
      relinkSong(path, found);
      loadPath(found);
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

  /** Speed set by hand (sidebar or the LCD): ends a speed ladder; the keys routine doesn't mind. */
  const changeSpeed = useCallback((v: number) => {
    setSpeed(v);
    if (!keyRun.current) setTrainerOn(false);
  }, []);

  // ---------- Routines: speed ladder, all 12 keys ----------
  /** All 12 keys: the transposition you started from and the order of keys this run. */
  const keyRun = useRef<{ base: number; plan: number[] } | null>(null);
  const startTrainer = useCallback(() => {
    if (!loop) return;
    setPasses(0);
    setLoopEnabled(true);
    if ((settings.trainer.mode ?? "speed") === "keys") {
      keyRun.current = { base: semitonesRef.current, plan: keyPlan(settings.trainer.keyOrder ?? "fourths", Date.now()) };
    } else {
      keyRun.current = null;
      setSpeed(settings.trainer.from);
    }
    setTrainerOn(true);
  }, [loop, settings.trainer]);
  const stopTrainer = useCallback(() => {
    setTrainerOn(false);
    // Back to the key you started in.
    if (keyRun.current) setSemitones(keyRun.current.base);
    keyRun.current = null;
  }, []);
  useEffect(() => {
    if (!trainerOn) return;
    const run = keyRun.current;
    if (run) {
      const step = keyStep(settings.trainer, passes);
      if (step === null) {
        setNotice("All 12 keys done. Back to the original key.");
        stopTrainer();
      } else setSemitones(run.base + run.plan[step]);
      return;
    }
    const next = trainerSpeed(settings.trainer, passes);
    setSpeed(next);
    if (passes > 0 && passesToNextStep(settings.trainer, passes) === null && passesToNextStep(settings.trainer, passes - 1) !== null)
      setNotice(`Speed trainer reached ${Math.round(next * 100)}%.`);
  }, [trainerOn, passes, settings.trainer, stopTrainer]);
  // The microphone's takes are split by pass later: remember each pass's key now.
  useEffect(() => {
    if (micOn.current && micKeys.current.length) micKeys.current[micKeys.current.length - 1] = semitones;
  }, [semitones]);
  // No cycle, no trainer.
  useEffect(() => {
    if (!loop || !loopEnabled) stopTrainer();
  }, [loop, loopEnabled]);

  // ---------- Engine sync & persistence ----------
  useEffect(() => void engine.setSpeed(speed), [speed]);
  useEffect(() => void engine.setPitch(semitones + cents / 100), [semitones, cents]);
  // Soloing the notes mutes the recording (the piano and click are mixed after it).
  const soloNotes = notesMode === "solo" && !recording;
  useEffect(() => void engine.setVolume(soloNotes ? 0 : volume), [volume, soloNotes]);
  useEffect(() => {
    if (track) engine.setLoop(loopEnabled && loop ? [loop.start, loop.end] : null);
  }, [track, loop, loopEnabled]);
  useEffect(() => {
    if (track) saveSession(track.path, { markers, loop, loopEnabled, speed, semitones, cents, grid, takes, selectedTake, isolate, sheetKey, chords, sheetStaves, tempoChecked });
  }, [track, markers, loop, loopEnabled, speed, semitones, cents, grid, takes, selectedTake, isolate, sheetKey, chords, sheetStaves, tempoChecked]);
  useEffect(() => void engine.setIsolate(isolate), [isolate]);

  // Metronome: one click per beat of the grid, accented on downbeats.
  useEffect(() => {
    if (!track) return;
    if (!settings.metronome || grid.length === 0) void engine.setClicks(null);
    else void engine.setClicks(clickTimes(grid, duration, settings.click ?? defaultClick()));
  }, [track, grid, settings.metronome, settings.click, duration]);
  useEffect(() => void engine.setClickVolume(settings.clickVolume), [settings.clickVolume]);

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

  /** Back to the song list. Everything is already saved. */
  const goHome = useCallback(() => {
    if (recordingRef.current) {
      finishRecording();
    }
    engine.pause();
    setLibraryOpen(false);
    if (track) touchSong(track.path, track.duration);
    // Let the finished take land in the session before the track goes away.
    setTimeout(() => setTrack(null), 0);
  }, [track]);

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
      const end = sectionEnd(markers, i, duration);
      setLoop({ start, end });
      setLoopEnabled(true);
      seek(start);
    },
    [markers, duration, seek],
  );

  /** Cycle from one section through another (either order). */
  const loopSections = useCallback(
    (a: string, b: string) => {
      const ia = markers.findIndex((m) => m.id === a);
      const ib = markers.findIndex((m) => m.id === b);
      if (ia < 0 || ib < 0) return;
      const [i0, i1] = ia <= ib ? [ia, ib] : [ib, ia];
      const start = markers[i0].time;
      setLoop({ start, end: sectionEnd(markers, i1, duration) });
      setLoopEnabled(true);
      seek(start);
    },
    [markers, duration, seek],
  );

  /**
   * Clicking a section: Shift extends the cycle across sections; while a
   * section is cycling, clicking another moves the cycle to it.
   */
  const clickSection = useCallback(
    (id: string, shift: boolean) => {
      const anchor = selectedMarker;
      if (shift && anchor && anchor !== id) {
        loopSections(anchor, id);
        return;
      }
      setSelectedMarker(id);
      const i = markers.findIndex((m) => m.id === id);
      const onBoundary = (t: number) =>
        markers.some((m, j) => Math.abs(m.time - t) < 0.02 || Math.abs(sectionEnd(markers, j, duration) - t) < 0.02) || Math.abs(duration - t) < 0.02;
      const cyclingASection = !!loop && loopEnabled && onBoundary(loop.start) && onBoundary(loop.end);
      if (cyclingASection && i >= 0) loopSection(id);
      else if (i >= 0) seek(markers[i].time);
    },
    [selectedMarker, markers, loop, loopEnabled, duration, loopSection, loopSections, seek],
  );

  /**
   * Make a section from a range: just that span, the rest of the track left
   * as it was. Drawn inside a section, it splits it: the part after keeps the
   * old section's name and colour.
   */
  const sectionFromRange = useCallback(
    (start: number, end: number) => {
      if (!track || end - start < 0.05) return;
      let i = -1;
      markers.forEach((m, j) => {
        if (m.time <= start + 0.05) i = j;
      });
      const host = i >= 0 && sectionEnd(markers, i, duration) > start + 0.05 ? markers[i] : null;
      const hostEnd = host ? sectionEnd(markers, i, duration) : 0;
      const reuse = host && Math.abs(host.time - start) < 0.05 ? host : null;
      const id = reuse?.id ?? crypto.randomUUID();
      setMarkers((ms) => {
        let next = ms.map((m) => (m.id === id ? { ...m, end } : m));
        if (!reuse) next.push({ id, time: start, label: "", end });
        // The rest of a split section carries on after the new one.
        if (host && hostEnd > end + 0.05 && !ms.some((m) => Math.abs(m.time - end) < 0.05)) {
          next.push({ id: crypto.randomUUID(), time: end, label: host.label, ...(host.color !== undefined ? { color: host.color } : {}), ...(host.end !== undefined ? { end: host.end } : {}) });
        }
        next = next.sort((a, b) => a.time - b.time);
        return next;
      });
      setSelectedMarker(id);
      setEditingMarker(id);
    },
    [track, markers, duration],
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
  useEffect(() => refreshLicks(), [refreshLicks]);

  const selectedLick = licks.find((l) => l.id === selectedLickId) ?? null;
  const take = takes.find((t) => t.id === selectedTake) ?? null;
  const lickHere = selectedLick && selectedLick.song.path === track?.path ? selectedLick : null;

  const toggleRecord = useCallback(() => {
    if (!track) return;
    if (recordingRef.current) {
      finishRecording();
      return;
    }
    recorder.current!.setLoopEnd(loopEnabled && loop ? loop.end : null);
    setSelectedLickId(null);
    void beginRecording().then((ok) => {
      if (ok && !playing) void engine.play();
    });
  }, [track, loop, loopEnabled, playing, beginRecording, finishRecording]);

  useEffect(() => {
    recorder.current!.setLoopEnd(loopEnabled && loop ? loop.end : null);
  }, [loop, loopEnabled]);

  // The notes shown on the MIDI track and played by "Hear notes".
  // Assessment: each take against the lick it overlaps.
  const songLicks = useMemo(() => (track ? licks.filter((l) => l.song.path === track.path) : []), [licks, track]);
  /** The song's key, from its licks, for naming keys in routines. */
  const homeKey = useMemo(() => detectKey(songLicks.flatMap((l) => l.notes)), [songLicks]);
  const assessments = useMemo(() => {
    const out = new Map<string, { lick: Lick; result: Assessment }>();
    for (const t of takes) {
      // A sheet written by hand isn't a performance to score.
      if (t.source === "written") continue;
      const lick = referenceFor(t.notes, songLicks);
      if (lick) out.set(t.id, { lick, result: assess(lick.notes, t.notes, { speed: t.speed, calibrationMs: settings.calibrationMs, grid, octaveFree: t.source === "mic" }) });
    }
    return out;
  }, [takes, songLicks, settings.calibrationMs, grid]);

  const takeClips: MidiClip[] = takes.map((t) => {
    const a = assessments.get(t.id);
    return {
      id: t.id,
      kind: "take",
      label: a ? `Take ${t.index}: ${a.result.hits}/${a.lick.notes.length}` : t.source === "written" ? `Sheet ${t.index}` : `Take ${t.index}`,
      notes: t.notes,
      // A written take keeps its bars on the track, even before it has notes.
      ...(t.region && { region: { start: Math.min(t.region.start, ...t.notes.map((n) => n.start)), end: Math.max(t.region.end, ...t.notes.map((n) => n.end)) } }),
      ...(a && {
        ghost: a.lick.notes,
        verdicts: a.result.playedVerdicts,
        missed: a.result.results.map((r) => r.verdict === "missed"),
        region: { start: Math.min(a.lick.region.start, ...t.notes.map((n) => n.start)), end: Math.max(a.lick.region.end, ...t.notes.map((n) => n.end)) },
      }),
    };
  });
  // While recording over a lick's cycle, show the lick to play against.
  const liveGhost = recording && loop ? (songLicks.find((l) => Math.min(loop.end, l.region.end) - Math.max(loop.start, l.region.start) > (l.region.end - l.region.start) * 0.5) ?? null) : null;
  const clip: MidiClip | null = recording
    ? { id: "live", kind: "live", label: liveGhost ? `Recording over ${liveGhost.title}` : "Recording", notes: transposeNotes(recorder.current!.snapshot(), -semitones), ...(liveGhost && { ghost: liveGhost.notes, region: liveGhost.region }) }
    : lickHere
      ? { id: lickHere.id, kind: "lick", label: lickHere.title, notes: lickHere.notes, region: lickHere.region }
      : (takeClips.find((k) => k.id === take?.id) ?? null);
  // Bar 1 of the lead sheet: a lick's cycle, or the cycle the take was played over.
  const sheetAnchor = (() => {
    if (!clip) return null;
    if (clip.kind === "take" && take?.region) return take.region.start;
    if (clip.notes.length === 0) return null;
    if (clip.kind === "lick" && clip.region) return clip.region.start;
    if (clip.kind === "take" && take?.region) return take.region.start;
    if (!loop) return null;
    const first = Math.min(...clip.notes.map((n) => n.start));
    const last = Math.max(...clip.notes.map((n) => n.end));
    return first < loop.end && last > loop.start ? loop.start : null;
  })();
  // Every take is on the track; a lick or a recording in progress joins them on top.
  // With bars read from the cycle, the sheet's clip shows its own bar lines: bar 1 at the cycle's start.
  const sheetGrid =
    clip && sheetAnchor !== null && grid.length > 0 && (settings.sheetBars ?? "cycle") === "cycle"
      ? anchorGrid(grid, sheetAnchor, Math.min(sheetAnchor, ...clip.notes.map((n) => n.start)), duration)
      : null;
  const clips: MidiClip[] = (clip && clip.kind !== "take" ? [...takeClips, clip] : takeClips).map((k) =>
    sheetGrid && k.id === clip?.id ? { ...k, grid: sheetGrid } : k,
  );
  void liveTick;

  useEffect(() => {
    const notes = guideOn && !recording ? (lickHere?.notes ?? take?.notes ?? null) : null;
    // Play the guide in the key you're hearing.
    engine.setGuide(notes ? transposeNotes(notes, semitones) : null);
  }, [guideOn, recording, lickHere, take, semitones]);

  /** Play the written notes alone (recording muted) from the sheet's first note; again to stop. */
  const playSheet = useCallback(() => {
    const notes = lickHere?.notes ?? take?.notes;
    if (!track || !notes?.length) return;
    if (playing && notesMode === "solo") {
      engine.pause();
      return;
    }
    setNotesMode("solo");
    const first = Math.min(...notes.map((n) => n.start));
    const end = Math.max(...notes.map((n) => n.end));
    const pos = last.current.pos;
    if (!playing && (pos < first - 0.3 || pos >= end)) seek(Math.max(0, first - 0.25));
    if (!playing) void engine.play();
  }, [track, lickHere, take, playing, notesMode, seek]);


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

  /** Cycle a lick and record over it: every pass becomes a take scored against it. */
  const practiseLick = useCallback(
    (l: Lick) => {
      if (!track || recordingRef.current) return;
      setSelectedLickId(null);
      setNotesMode("off");
      setLoop(l.region);
      setLoopEnabled(true);
      const pad = Math.max(1, (l.region.end - l.region.start) * 0.4);
      setView({ start: Math.max(0, l.region.start - pad), end: Math.min(duration, l.region.end + pad) });
      recorder.current!.setLoopEnd(l.region.end);
      void engine.setLoop([l.region.start, l.region.end]);
      void engine.seek(l.region.start);
      void beginRecording().then((ok) => ok && void engine.play());
    },
    [track, duration, beginRecording],
  );

  const deleteTakes = useCallback(
    (ids: string[]) => {
      const before = takes;
      const prevSelected = selectedTake;
      const gone = before.filter((t) => ids.includes(t.id));
      if (gone.length === 0) return;
      const rest = before.filter((t) => !ids.includes(t.id));
      setTakes(rest);
      if (prevSelected && ids.includes(prevSelected)) {
        // Select the neighbour, as a DAW does after deleting a region.
        const i = before.findIndex((t) => t.id === prevSelected);
        setSelectedTake((rest[Math.min(i, rest.length - 1)] ?? null)?.id ?? null);
      }
      setClipActive(false);
      setUndo({
        text: gone.length === 1 ? `Deleted ${gone[0].source === "written" ? "Sheet" : "Take"} ${gone[0].index}.` : `Deleted ${gone.length} takes.`,
        restore: () => {
          setTakes(before);
          setSelectedTake(prevSelected);
        },
      });
    },
    [takes, selectedTake],
  );

  /** Delete the selected clip: a take goes (undoably); a lick asks first. */
  const deleteClip = useCallback(
    (id: string) => {
      if (takes.some((t) => t.id === id)) deleteTakes([id]);
      else {
        const l = licks.find((x) => x.id === id);
        if (l) void deleteLick(l);
      }
    },
    [takes, licks, deleteTakes, deleteLick],
  );

  const selectClip = useCallback(
    (id: string | null) => {
      if (!id) return setClipActive(false);
      if (takes.some((t) => t.id === id)) {
        setSelectedTake(id);
        setSelectedLickId(null);
      }
      setSelectedMarker(null);
      setClipActive(true);
    },
    [takes],
  );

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

  /** From the licks page: loop the lick against its recording (loading it first), or pause it. */
  const playLick = useCallback(
    async (l: Lick) => {
      setSelectedLickId(l.id);
      if (track?.path === l.song.path) {
        const inside = last.current.pos >= l.region.start - 0.05 && last.current.pos <= l.region.end + 0.05;
        if (playing && inside) {
          engine.pause();
          return;
        }
        focusLick(l);
        seek(l.region.start);
        engine.play();
        return;
      }
      pendingLick.current = l;
      pendingPlay.current = true;
      setLickLoading(l.id);
      try {
        await loadPath(l.song.path);
      } finally {
        setLickLoading(null);
      }
    },
    [track, playing, focusLick, seek, loadPath],
  );

  // After loading a lick's recording, focus the lick.
  useEffect(() => {
    const l = pendingLick.current;
    if (l && track?.path === l.song.path) {
      pendingLick.current = null;
      focusLick(l);
      engine.seek(l.region.start);
      if (pendingPlay.current) engine.play();
      pendingPlay.current = false;
    }
  }, [track, focusLick]);

  // Dev previews: open panels / set the view once a track is loaded.
  const previewApplied = useRef(false);
  useEffect(() => {
    if (!preview || !track || previewApplied.current || licks.length === 0) return;
    previewApplied.current = true;
    if (preview.library) setLibraryOpen(true);
    if (preview.sheet) setSettings((st) => ({ ...st, sheetOpen: true }));
    if (preview.clipActive) setClipActive(true);
    if (preview.practice) setPanel("practice");
    const l = licks.find((x) => x.id === preview.lick);
    if (l) focusLick(l);
    if (preview.view) {
      const [a, b] = preview.view.split("-").map(Number);
      if (b > a) setView({ start: a, end: b });
    }
  }, [preview, track, licks, focusLick]);

  // ---------- Lead sheet ----------
  const toggleSheet = useCallback(() => setSettings((s) => ({ ...s, sheetOpen: !s.sheetOpen })), []);
  const exportSheet = useCallback(async (xml: string, title: string) => {
    const path = await save({
      title: "Export MusicXML",
      defaultPath: `${title.replace(/[\\/:*?"<>|]/g, "-")}.musicxml`,
      filters: [{ name: "MusicXML", extensions: ["musicxml"] }],
    });
    if (!path) return;
    try {
      await engine.saveTextFile(path, xml);
      setNotice("Exported MusicXML.");
    } catch (e) {
      setError(String(e));
    }
  }, []);
  const suggestChords = useCallback(
    async (spans: [number, number][], sharps: boolean) => {
      if (!spans.length) return;
      const [from, to] = [spans[0][0], spans[spans.length - 1][1]];
      setSuggesting(true);
      try {
        const frames = await engine.chroma(spans);
        const fresh = chordsFromChroma(spans, frames).map((c) => (sharps ? { ...c, name: transposeChord(c.name, 0, true) } : c));
        setChords((c) => replaceChords(c, from, to, fresh));
        setNotice(fresh.length ? `Suggested ${fresh.length} ${fresh.length === 1 ? "chord" : "chords"}. Click one to change it.` : "Couldn’t hear clear chords under these bars.");
      } catch (e) {
        setError(`Couldn’t suggest chords: ${e}`);
      } finally {
        setSuggesting(false);
      }
    },
    [],
  );
  /** Name chords from what was played: the take's own voicings. */
  const chordsFromPlaying = useCallback(
    (spans: [number, number][], notes: TimedNote[], sharps: boolean) => {
      if (!spans.length) return;
      const [from, to] = [spans[0][0], spans[spans.length - 1][1]];
      const fresh = chordsFromNotes(spans, notes, nameChord).map((c) => (sharps ? { ...c, name: transposeChord(c.name, 0, true) } : c));
      setChords((c) => replaceChords(c, from, to, fresh));
      setNotice(fresh.length ? `Named ${fresh.length} ${fresh.length === 1 ? "chord" : "chords"} from your playing. Click one to change it.` : "Couldn’t find chords in what you played: try two-handed voicings.");
    },
    [],
  );
  /** No tempo yet: find the beat in the recording around a take. */
  const findBeat = useCallback(
    async (from: number, to: number) => {
      setFindingBeat(true);
      try {
        const est = await engine.detectTempo(Math.max(0, from - 10), Math.min(duration, to + 10));
        if (!est || est.beats.length < 4) {
          setNotice("Couldn’t find a steady beat here. Tap T along with the song to set the tempo.");
          return;
        }
        setGrid((g) => retime(g, est.beats[0], 60 / est.bpm, duration));
        setDetect({ kind: "found", bpm: est.bpm, confidence: est.confidence });
        setNotice(`Found ${Math.round(est.bpm)} BPM. If it feels half or double, change it in Tempo with ÷2 or ×2.`);
      } catch (e) {
        setNotice(`Couldn’t detect the tempo: ${e}`);
      } finally {
        setFindingBeat(false);
      }
    },
    [duration],
  );
  const sheetTitle = clip ? (clip.kind === "lick" ? clip.label : `${meta?.title ?? track?.name ?? ""} (transcription)`) : "";

  // ---------- Tempo ----------
  const toggleMetronome = useCallback(() => setSettings((s) => ({ ...s, metronome: !s.metronome })), []);

  /** The tempo segment the panel edits: the selected one, else the one at the playhead. */
  const activeSegment = useMemo(() => {
    const sel = grid.find((g) => g.id === selectedSegment);
    if (sel) return sel;
    const i = segmentIndexAt(grid, position);
    return grid[i >= 0 ? i : 0] ?? null;
  }, [grid, selectedSegment, position]);

  const finishTaps = useCallback(
    (commit: boolean) => {
      const t = taps.current;
      window.clearTimeout(t.timer);
      const list = t.list;
      t.list = [];
      t.offset = 0;
      setTapInfo(null);
      if (!commit) return;
      const fit = fitTaps(list);
      if (!fit) {
        setNotice("Tap at least four beats to set the tempo.");
        return;
      }
      setGrid((g) => {
        const next = retime(g, fit.first, fit.period, duration);
        const seg = next[segmentIndexAt(next, fit.first)];
        if (seg) setSelectedSegment(seg.id);
        return next;
      });
      setDetect({ kind: "idle" });
    },
    [duration],
  );

  /** One tap: timestamped on the recording's timeline, at any speed. */
  const tap = useCallback(async () => {
    if (!track) return;
    if (!last.current.playing) {
      togglePlay();
      setNotice("Tap T on each beat.");
      return;
    }
    const raw = await engine.sourceTime();
    const t = taps.current;
    // Looping: the clock jumps back at the loop end. Keep counting forwards.
    if (t.list.length && raw < t.lastRaw - 0.05 && loop && loopEnabled) t.offset += loop.end - loop.start;
    t.lastRaw = raw;
    t.list.push(raw + t.offset);
    const fit = fitTaps(t.list);
    setTapInfo({ count: t.list.length, bpm: fit ? 60 / fit.period : null });
    window.clearTimeout(t.timer);
    t.timer = window.setTimeout(() => finishTaps(true), 2500);
  }, [track, togglePlay, loop, loopEnabled, finishTaps]);

  /** What Detect analyses: the cycle, the selected section, or the whole song. */
  const detectRange = useMemo(() => {
    if (loop) return { start: loop.start, end: loop.end, label: "the cycle" };
    const i = markers.findIndex((m) => m.id === selectedMarker);
    if (i >= 0) return { start: markers[i].time, end: sectionEnd(markers, i, duration), label: markers[i].label || `section ${i + 1}` };
    return { start: 0, end: duration, label: "the whole song" };
  }, [loop, markers, selectedMarker, duration]);

  const detectTempo = useCallback(async () => {
    const r = detectRange;
    setDetect({ kind: "busy" });
    try {
      const est = await engine.detectTempo(r.start, r.end);
      if (!est || est.beats.length < 4) {
        setDetect({ kind: "none" });
        return;
      }
      setGrid((g) => {
        const next = retime(g, est.beats[0], 60 / est.bpm, duration);
        const seg = next[segmentIndexAt(next, est.beats[0])];
        if (seg) setSelectedSegment(seg.id);
        return next;
      });
      setDetect({ kind: "found", bpm: est.bpm, confidence: est.confidence });
    } catch (e) {
      setDetect({ kind: "none" });
      setNotice(`Couldn’t detect the tempo: ${e}`);
    }
  }, [detectRange, duration]);

  const sectionTempo = useCallback(
    (markerId: string) => {
      const i = markers.findIndex((m) => m.id === markerId);
      if (i < 0) return;
      const { grid: next, id } = splitSection(grid, markers[i].time, sectionEnd(markers, i, duration), duration);
      setGrid(next);
      setSelectedSegment(id);
      setSelectedMarker(markerId);
    },
    [markers, grid, duration],
  );

  const addTempoChange = useCallback(
    (t: number) => {
      const { grid: next, id } = splitAt(grid, t, duration);
      setGrid(next);
      setSelectedSegment(id);
    },
    [grid, duration],
  );

  const editSegment = useCallback((id: string) => {
    setSelectedSegment(id);
    window.setTimeout(() => {
      const el = document.getElementById("tempo-bpm") as HTMLInputElement | null;
      el?.focus();
      el?.select();
    }, 0);
  }, []);

  const barBeat = useMemo(() => {
    const pos = positionAt(grid, position, duration);
    return pos ? `${pos.bar}.${pos.beat}` : null;
  }, [grid, position, duration]);

  const segmentBar = useMemo(() => (activeSegment ? positionAt(grid, activeSegment.start + 1e-4, duration)?.bar ?? null : null), [grid, activeSegment, duration]);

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
  const zoomToRegion = useCallback(
    (r: { start: number; end: number }) => {
      const pad = Math.max(0.05, (r.end - r.start) * 0.08);
      setView({ start: Math.max(0, r.start - pad), end: Math.min(duration, r.end + pad) });
    },
    [duration],
  );
  const zoomFit = useCallback(() => setView({ start: 0, end: duration }), [duration]);
  const zoomToCycle = useCallback(() => {
    const r = loop ?? (selectedMarker ? (() => {
      const i = markers.findIndex((m) => m.id === selectedMarker);
      return i >= 0 ? { start: markers[i].time, end: sectionEnd(markers, i, duration) } : null;
    })() : null);
    if (r) zoomToRegion(r);
    else if (clip && clip.notes.length) zoomToRegion(clipRegion(clip));
  }, [loop, selectedMarker, markers, duration, clip, zoomToRegion]);

  const openLaneMenu = useCallback(
    (x: number, y: number, hit: LaneHit) => {
      if (hit.kind === "lane") {
        setMenu({ x, y, items: [{ label: "Add section here", onSelect: () => addMarker(hit.time) }] });
        return;
      }
      if (hit.kind === "tempo") {
        const seg = hit.segment;
        setMenu({
          x,
          y,
          items: [
            { label: "Add tempo change here", onSelect: () => addTempoChange(hit.time) },
            ...(seg
              ? (["separator", { label: grid.length > 1 ? "Remove tempo change" : "Remove tempo", danger: true, onSelect: () => setGrid((g) => removeSegment(g, seg.id)) }] as MenuItem[])
              : []),
          ],
        });
        return;
      }
      if (hit.kind === "clip") {
        const t = takes.find((x) => x.id === hit.id);
        const r = clips.find((k) => k.id === hit.id);
        setMenu({
          x,
          y,
          items: [
            ...(t ? [{ label: "Save as lick…", onSelect: startSaveTake }] : []),
            ...(r && r.notes.length ? [{ label: t ? "Zoom to take" : "Zoom to lick", shortcut: "Z", onSelect: () => zoomToRegion(clipRegion(r)) }] : []),
            "separator",
            { label: t ? "Delete take" : "Delete lick…", shortcut: "⌫", danger: true, onSelect: () => deleteClip(hit.id) },
          ].filter(Boolean) as MenuItem[],
        });
        return;
      }
      if (hit.kind === "beat") {
        setMenu({
          x,
          y,
          items: [
            { label: "Make this beat a downbeat", onSelect: () => setGrid((g) => makeDownbeat(g, hit.time, duration)) },
            { label: "Add tempo change here", onSelect: () => addTempoChange(hit.time) },
          ],
        });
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
          { label: "Set tempo for this section", onSelect: () => sectionTempo(m.id) },
          { label: "Go to section", shortcut: index < 9 ? String(index + 1) : undefined, onSelect: () => seek(m.time) },
          "separator",
          { swatches: SECTION_COLORS, selected: (m.color ?? index) % SECTION_COLORS.length, onSelect: (c) => updateMarker(m.id, { color: c }) },
          "separator",
          { label: "Delete section", shortcut: "⌫", danger: true, onSelect: () => deleteMarker(m.id) },
        ],
      });
    },
    [markers, addMarker, loopSection, seek, updateMarker, deleteMarker, addTempoChange, sectionTempo, grid.length, duration, takes, clips, startSaveTake, zoomToRegion, deleteClip],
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
        // On a Mac these are in the menu bar, which handles the keys.
        if (NATIVE_MENU && (key === "o" || key === "l" || key === "," || key === "/")) return;
        if (key === "o") openFile();
        else if (key === "l") setDialog("import");
        else if (key === ",") setDialog("settings");
        else if (key === "k") setTyping((t) => !t);
        else if (key === "b") setLibraryOpen((o) => !o);
        else if (key === "=" || key === "+") zoomBy(0.5);
        else if (key === "-") zoomBy(2);
        else if (key === "0") zoomFit();
        else if (key === "z" && !e.shiftKey && undo && !menuOwnsUndo(e)) {
          undo.restore();
          setUndo(null);
        } else return;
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
      if (tapInfo && (e.key === "Enter" || e.key === "Escape")) {
        e.preventDefault();
        finishTaps(e.key === "Enter");
        return;
      }
      const p = last.current.pos;
      let handled = true;
      switch (e.key) {
        case "t":
        case "T":
          if (!e.repeat) void tap();
          break;
        case "n":
        case "N":
          toggleSheet();
          break;
        case "k":
        case "K":
          if (grid.length) toggleMetronome();
          break;
        case "p":
        case "P":
          togglePractice();
          break;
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
        case "s":
        case "S":
          setSettings((st) => ({ ...st, trackView: (st.trackView ?? "wave") === "wave" ? "spectrum" : "wave" }));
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
          if (clipActive && clip && clip.kind !== "live") deleteClip(clip.id);
          else if (selectedMarker) deleteMarker(selectedMarker);
          else handled = false;
          break;
        case "Escape":
          setSelectedMarker(null);
          setClipActive(false);
          break;
        default: {
          // 1–9 jumps to a section; Shift+1–9 cycles it.
          const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
          const m = digit ? markers[Number(digit) - 1] : undefined;
          if (m && e.shiftKey) {
            loopSection(m.id);
            setSelectedMarker(m.id);
          } else if (m) {
            seek(m.time);
            setSelectedMarker(m.id);
          } else handled = false;
        }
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
  }, [track, dialog, saving, toggleSheet, tapInfo, finishTaps, tap, grid.length, toggleMetronome, toggleRecord, zoomBy, zoomFit, zoomToCycle, view, duration, typing, typingOctave, togglePlay, seek, setLoopEdge, toggleLoop, addMarker, loopSection, openFile, markers, loop, loopEnabled, selectedMarker, deleteMarker, pressNote, releaseNote, clipActive, clip, deleteClip, undo, togglePractice]);
  /** Change the track grid; say so when the zoom is too wide to show all of its lines. */
  const setTrackGrid = (trackGrid: GridDivision) => {
    setSettings((st) => ({ ...st, trackGrid }));
    const seg = grid[Math.max(0, segmentIndexAt(grid, (view.start + view.end) / 2))];
    if (!seg) return;
    const width = document.querySelector(".arr-wrap")?.clientWidth ?? window.innerWidth;
    const beatPx = (60 / seg.bpm) * (width / Math.max(1e-6, view.end - view.start));
    if (!divisionFits(trackGrid, seg.unit, beatPx)) {
      const label = GRID_DIVISIONS.find((d) => d.id === trackGrid)?.label;
      setNotice(`Zoom in to see the ${label} grid: its lines are too close together at this zoom (⌘= zooms in).`);
    }
  };
  menuRef.current = (id) => {
    if (id === "open") void openFile();
    else if (id === "import") setDialog("import");
    else if (id === "settings") setDialog("settings");
    else if (id === "shortcuts") setDialog("help");
    else if (id === "updates") void checkNow();
    else if (id === "undo" || id === "redo") {
      // A text field undoes its own typing; otherwise Shed's undo (sheet edits, a deleted take).
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) document.execCommand(id);
      else window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, shiftKey: id === "redo", bubbles: true, cancelable: true }));
    }
  };

  // Leaving musical typing releases any notes still down.
  useEffect(() => {
    if (typing) return;
    typingDown.current.forEach((note) => releaseNote(note));
    typingDown.current.clear();
  }, [typing, releaseNote]);

  // ---------- Render ----------
  /** Notes edited on the lead sheet go back into the take or lick they came from. */
  const editNotes = (notes: TimedNote[]) => {
    if (clip?.kind === "take") {
      setTakes((ts) => ts.map((t) => (t.id === clip.id ? { ...t, notes } : t)));
    } else if (clip?.kind === "lick" && lickHere) {
      const span = notes.length ? { start: Math.min(...notes.map((n) => n.start)), end: Math.max(...notes.map((n) => n.end)) } : null;
      const region = span ? { start: Math.min(lickHere.region.start, span.start), end: Math.max(lickHere.region.end, span.end) } : lickHere.region;
      const next: Lick = { ...lickHere, notes, region, updatedAt: new Date().toISOString() };
      setLicks((ls) => ls.map((l) => (l.id === next.id ? next : l)));
      engine.librarySave(next).catch((e) => setError(`Couldn’t save the lick: ${e}`));
    }
  };
  /** Sound a written note in the key you're hearing. */
  const previewNote = (pitch: number) => {
    const note = Math.max(0, Math.min(127, pitch + semitones));
    void engine.noteOn(note, 88);
    window.setTimeout(() => void engine.noteOff(note), 320);
  };
  /** A blank sheet: an empty take over the cycle, or four bars from the bar at the playhead. */
  const newSheet = () => {
    if (!track || grid.length === 0) return;
    let region = loop;
    if (!region) {
      const beats = beatsBetween(grid, Math.max(0, position - 8), Math.min(duration, position + 40), duration);
      const downbeats = beats.filter((b) => b.beat === 1);
      const first = [...downbeats].reverse().find((b) => b.time <= position + 1e-3) ?? downbeats[0];
      if (!first) return;
      const after = downbeats.filter((b) => b.time > first.time);
      region = { start: first.time, end: after[3]?.time ?? Math.min(duration, first.time + 8) };
    }
    // The cycle's start is bar 1: the song's bar lines (on the waveform and the ruler) are redrawn from there too.
    if (loop && (settings.sheetBars ?? "cycle") === "cycle") setGrid((g) => startBarAt(g, loop.start));
    const id = crypto.randomUUID();
    setTakes((ts) => [...ts, { id, index: Math.max(0, ...ts.map((t) => t.index)) + 1, notes: [], speed, source: "written", region: region! }]);
    setSelectedTake(id);
    setSelectedLickId(null);
    setSettings((st) => ({ ...st, sheetOpen: true }));
    setSheetEditing(true);
  };

  /** Slide a take along the track: its notes and its bars move together. */
  const moveTake = (id: string, delta: number) =>
    setTakes((ts) =>
      ts.map((t) =>
        t.id === id
          ? {
              ...t,
              notes: t.notes.map((n) => ({ ...n, start: n.start + delta, end: n.end + delta })),
              ...(t.region && { region: { start: t.region.start + delta, end: t.region.end + delta } }),
            }
          : t,
      ),
    );

  /** Extra bars the sheet covers: a written take's region, or a lick's cycle while editing. */
  const sheetSpan =
    clip?.kind === "take" && take?.region
      ? { from: take.region.start, to: take.region.end }
      : clip?.kind === "lick" && lickHere && sheetEditing && lickHere.region
        ? { from: lickHere.region.start, to: lickHere.region.end }
        : null;
  const setSheetSpan = (span: { from: number; to: number }) => {
    const region = { start: span.from, end: span.to };
    if (clip?.kind === "take") setTakes((ts) => ts.map((t) => (t.id === clip.id ? { ...t, region } : t)));
    else if (clip?.kind === "lick" && lickHere) {
      const next: Lick = { ...lickHere, region, updatedAt: new Date().toISOString() };
      setLicks((ls) => ls.map((l) => (l.id === next.id ? next : l)));
      engine.librarySave(next).catch((e) => setError(`Couldn’t save the lick: ${e}`));
    }
  };

  const sheetDock = settings.sheetDock ?? "bottom";
  const sheetWidth = settings.sheetWidth ?? 460;
  const sheetPane = settings.sheetOpen ? (
    <Suspense fallback={<div className="sheet-pane" style={sheetDock === "bottom" ? { height: settings.sheetHeight } : undefined} />}>
                <SheetView
                  label={clip?.label ?? null}
                  notes={clip?.notes ?? []}
                  grid={grid}
                  anchor={sheetAnchor}
                  bars={settings.sheetBars ?? "cycle"}
                  onBars={(sheetBars) => setSettings((st) => ({ ...st, sheetBars }))}
                  duration={duration}
                  position={position}
                  playing={playing}
                  feel={settings.feel}
                  height={settings.sheetHeight}
                  dock={sheetDock}
                  width={sheetWidth}
                  onDock={(sheetDock) => setSettings((st) => ({ ...st, sheetDock }))}
                  onFeel={(feel) => setSettings((st) => ({ ...st, feel }))}
                  resolution={settings.sheetGrid ?? "auto"}
                  onResolution={(sheetGrid) => setSettings((st) => ({ ...st, sheetGrid }))}
                  onSeek={seek}
                  title={sheetTitle}
                  keyFifths={sheetKey}
                  onKey={setSheetKey}
                  instrument={settings.instrument}
                  onInstrument={(instrument) => setSettings((st) => ({ ...st, instrument }))}
                  onExport={(xml, title) => void exportSheet(xml, title)}
                  chords={chords}
                  onChordsChange={setChords}
                  onSuggestChords={(spans, sharps) => void suggestChords(spans, sharps)}
                  onChordsFromNotes={(spans, sharps) => chordsFromPlaying(spans, clip?.notes ?? [], sharps)}
                  staves={sheetStaves}
                  onStaves={setSheetStaves}
                  onFindBeat={(a, b) => void findBeat(a, b)}
                  findingBeat={findingBeat}
                  suggesting={suggesting}
                  onResize={(size) => setSettings((st) => (sheetDock === "right" ? { ...st, sheetWidth: Math.round(size) } : { ...st, sheetHeight: size }))}
                  onPlay={playSheet}
                  clipId={clip?.id ?? null}
                  editable={!!clip && clip.kind !== "live" && !recording}
                  editing={sheetEditing}
                  onEditing={setSheetEditing}
                  onNotesChange={editNotes}
                  onPreview={previewNote}
                  blankSpan={sheetSpan}
                  onSpan={setSheetSpan}
                  stepInput={stepInput}
                  writtenSheet={clip?.kind === "take" && take?.source === "written"}
                  onNewSheet={track && !recording ? newSheet : null}
                  soloPlaying={playing && notesMode === "solo"}
                  onClose={toggleSheet}
                />
                </Suspense>
  ) : null;
  const rightCols = [sheetDock === "right" && sheetPane && track ? `${sheetWidth}px` : "", panel && track ? "300px" : ""].filter(Boolean).join(" ");

  return (
    <div className="app">
      <ControlBar
        onHome={goHome}
        hasTrack={!!track}
        playing={playing}
        position={position}
        duration={duration}
        speed={speed}
        onSpeed={changeSpeed}
        semitones={semitones}
        cents={cents}
        loopEnabled={loopEnabled}
        hasLoop={!!loop}
        midiDevices={midiDevices}
        recordFrom={settings.recordFrom ?? "midi"}
        onRecordFrom={(recordFrom) => setSettings((st) => ({ ...st, recordFrom }))}
        micLevel={micLevel}
        onOpen={openFile}
        onImport={() => setDialog("import")}
        onToStart={() => seek(loopEnabled && loop ? loop.start : 0)}
        onTogglePlay={togglePlay}
        onToggleLoop={toggleLoop}
        metronome={settings.metronome && grid.length > 0}
        hasGrid={grid.length > 0}
        onToggleMetronome={toggleMetronome}
        clickVolume={settings.clickVolume}
        onClickVolume={(v) => setSettings((st) => ({ ...st, clickVolume: v }))}
        click={settings.click ?? defaultClick()}
        onClick={(patch) => setSettings((st) => ({ ...st, click: { ...(st.click ?? defaultClick()), ...patch } }))}
        barBeat={barBeat}
        sheetOpen={settings.sheetOpen}
        onToggleSheet={toggleSheet}
        onHelp={() => setDialog("help")}
        onSettings={() => setDialog("settings")}
        division={settings.trackGrid ?? "auto"}
        onDivision={setTrackGrid}
        recording={recording}
        libraryOpen={libraryOpen}
        practiceOpen={practiceOpen}
        onTogglePractice={togglePractice}
        onToggleRecord={toggleRecord}
        onToggleLibrary={() => setLibraryOpen((o) => !o)}
      />

      {error && (
        <div className="toast" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}
      {undo && !error && (
        <div className="toast info undo" role="status">
          {undo.text}
          <button
            onClick={() => {
              undo.restore();
              setUndo(null);
            }}
          >
            Undo <kbd>⌘Z</kbd>
          </button>
        </div>
      )}
      {notice && !error && !undo && (
        <div className="toast info" role="status" onClick={() => setNotice(null)}>
          {notice}
        </div>
      )}

      <div className="main" style={{ "--sidebar-w": `${settings.sidebarWidth}px`, "--right-cols": rightCols } as React.CSSProperties}>
        {libraryOpen ? (
          <LicksPage
            licks={licks}
            location={libraryLocation}
            currentSong={track?.path ?? null}
            playing={playing}
            position={position}
            loadingId={lickLoading}
            activeId={selectedLickId}
            feel={settings.feel}
            resolution={settings.sheetGrid ?? "auto"}
            bars={settings.sheetBars ?? "cycle"}
            speed={speed}
            onSpeed={setSpeed}
            onPlay={(l) => void playLick(l)}
            onOpen={(l) => {
              setLibraryOpen(false);
              void openLick(l);
            }}
            onExport={exportLick}
            onDelete={deleteLick}
            onClose={() => setLibraryOpen(false)}
          />
        ) : track ? (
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
              onSpeed={changeSpeed}
              onSemitones={(v) => {
                setSemitones(v);
                // Choosing a key yourself ends the keys routine (and keeps your choice).
                if (keyRun.current) {
                  keyRun.current = null;
                  setTrainerOn(false);
                }
              }}
              onCents={setCents}
              isolate={isolate}
              onIsolate={setIsolate}
              onVolume={setVolume}
              onNudgeLoop={nudgeLoop}
              takes={takes}
              selectedTake={selectedTake}
              selectedLick={lickHere}
              recording={recording}
              notesMode={notesMode}
              onNewSheet={newSheet}
              canWrite={grid.length > 0}
              onSelectTake={(id) => {
                setSelectedTake(id);
                setSelectedLickId(null);
              }}
              onSaveTake={startSaveTake}
              onClearTakes={() => deleteTakes(takes.map((t) => t.id))}
              onDeleteTake={(id) => deleteTakes([id])}
              assessments={assessments}
              folded={settings.folded}
              onToggleFold={(id) => setSettings((st) => ({ ...st, folded: st.folded.includes(id) ? st.folded.filter((x) => x !== id) : [...st.folded, id] }))}
              width={settings.sidebarWidth}
              onResize={(sidebarWidth) => setSettings((st) => ({ ...st, sidebarWidth }))}
              onNotesMode={(m) => setNotesMode((cur) => (cur === m ? "off" : m))}
              onExportLick={exportLick}
              onCloseLick={() => setSelectedLickId(null)}
              tempoPanel={
                <TempoPanel
                  grid={grid}
                  segment={activeSegment}
                  segmentBar={segmentBar}
                  detectScope={detectRange.label}
                  detect={detect}
                  onTap={() => void tap()}
                  onDetect={() => void detectTempo()}
                  onChange={(id, patch) => setGrid((g) => updateSegment(g, id, patch))}
                  onRemove={(id) => {
                    setGrid((g) => removeSegment(g, id));
                    setSelectedSegment(null);
                  }}
                />
              }
              onClearLoop={() => {
                setLoop(null);
                setLoopEnabled(false);
              }}
            />
            <div className="editor">
              <div className="arr-wrap">
              {tapInfo && (
                <div className="tap-hud" role="status">
                  <span className="tap-bpm tnum">{tapInfo.bpm ? Math.round(tapInfo.bpm) : "–"}</span>
                  <span className="tap-unit">BPM</span>
                  <span className="tap-help">
                    {tapInfo.count < 4 ? `Keep tapping (${tapInfo.count})` : `${tapInfo.count} taps. Return sets it, Esc cancels.`}
                  </span>
                </div>
              )}
              <Arrangement
                name={meta?.title ?? track.name}
                onAddMarker={() => addMarker()}
                display={settings.trackView ?? "wave"}
                division={settings.trackGrid ?? "auto"}
                muted={soloNotes}
                onSectionFromRange={sectionFromRange}
                onSectionClick={clickSection}
                onLoopSection={loopSection}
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
                onMarkerEnd={(id, end) => updateMarker(id, { end })}
                onMarkerSelect={setSelectedMarker}
                onMarkerRename={(id, label) => updateMarker(id, { label })}
                onEditMarker={setEditingMarker}
                onContextMenu={openLaneMenu}
                grid={grid}
                selectedSegment={selectedSegment}
                onSelectSegment={setSelectedSegment}
                onEditSegment={editSegment}
                onSegmentMove={(id, start) => setGrid((g) => updateSegment(g, id, { start }))}
                onZoomTo={zoomToRegion}
                onClipMove={moveTake}
                clips={clips}
                selectedClip={clip?.id ?? null}
                clipActive={clipActive}
                onSelectClip={selectClip}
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
                canCycle={!!loop || !!selectedMarker || !!clip?.notes.length}
                onZoomIn={() => zoomBy(0.5)}
                onZoomOut={() => zoomBy(2)}
                onFit={zoomFit}
                onCycle={zoomToCycle}
                onAmpZoom={setAmpZoom}
                display={settings.trackView ?? "wave"}
                onDisplay={(trackView) => setSettings((st) => ({ ...st, trackView }))}
              />
              </div>
              <Overview peaks={track.peaks} duration={duration} position={position} view={view} loop={loop} onViewChange={setView} />
              {sheetDock === "bottom" && sheetPane}
            </div>
            {sheetDock === "right" && sheetPane}
            {practiceOpen && (
              <PracticePanel
                licks={songLicks}
                takes={takes}
                selectedTake={selectedTake}
                assessments={assessments}
                recording={recording}
                onPractise={practiseLick}
                onStopPractice={() => recording && toggleRecord()}
                onSelectTake={(id) => {
                  setSelectedTake(id);
                  setSelectedLickId(null);
                }}
                calibrationMs={settings.calibrationMs}
                onCalibrate={(ms) => setSettings((st) => ({ ...st, calibrationMs: ms }))}
                trainer={settings.trainer}
                trainerOn={trainerOn}
                trainerPasses={passes}
                hasCycle={!!loop}
                onTrainerChange={(t) => setSettings((st) => ({ ...st, trainer: t }))}
                onTrainerToggle={() => (trainerOn ? stopTrainer() : startTrainer())}
                routineKey={trainerOn && keyRun.current ? semitones - keyRun.current.base : null}
                homeKey={homeKey}
                keyStepIndex={trainerOn && keyRun.current ? keyStep(settings.trainer, passes) : null}
                onClose={() => setPanel(null)}
              />
            )}
          </>
        ) : (
          <Home
            loading={loading}
            licks={licks}
            onOpen={openFile}
            onImport={() => setDialog("import")}
            onOpenSong={(p) => loadPath(p)}
            version={syncVersion}
            folder={dataFolder}
            onChangeFolder={() => void changeFolder()}
            onRelocate={(p, m) => void relocate(p, m)}
            drive={{
              status: drive.status,
              syncing: drive.syncing,
              error: drive.error,
              onConnect: connectDrive,
              onSyncNow: () => void drive.syncNow(),
              onDisconnect: () => void drive.disconnect(),
            }}
          />
        )}
      </div>

      <KeyboardPanel
        heard={track && settings.showHeard ? heard : NO_KEYS}
        showHeard={!!settings.showHeard}
        onShowHeard={(on) => setSettings((s) => ({ ...s, showHeard: on }))}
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
      {dialog === "settings" && (
        <SettingsDialog
          settings={settings}
          onChange={(patch) => {
            if (patch.trackGrid) setTrackGrid(patch.trackGrid);
            else setSettings((st) => ({ ...st, ...patch }));
          }}
          version={version}
          checking={checking}
          onCheckUpdates={() => void checkNow()}
          onShortcuts={() => setDialog("help")}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "help" && (
        <Shortcuts
          onClose={() => setDialog(null)}
          version={version}
          onCheckUpdates={() => void checkNow()}
          checking={checking}
          onWhatsNew={() => {
            setDialog(null);
            setWhatsNew({ heading: "What’s new", releases: RELEASES.slice(0, 5) });
          }}
        />
      )}
      {whatsNew && (
        <WhatsNew
          heading={whatsNew.heading}
          releases={whatsNew.releases}
          onClose={() => setWhatsNew(null)}
          action={
            whatsNew.offer && update && updateProgress === undefined ? (
              <button
                onClick={() => {
                  setWhatsNew(null);
                  void installUpdate();
                }}
                disabled={recording}
              >
                Update and restart
              </button>
            ) : undefined
          }
        />
      )}
      {update && !updateHidden && (
        <div className="update-card" role="status">
          <div>
            <strong>Shed {update.version} is available</strong>
            <span className="insp-hint">
              {updateProgress === undefined
                ? "Your songs, takes and licks stay as they are."
                : updateProgress === null
                  ? "Downloading…"
                  : updateProgress < 1
                    ? `Downloading… ${Math.round(updateProgress * 100)}%`
                    : "Installing, then restarting…"}
            </span>
          </div>
          <div className="update-actions">
            {updateProgress === undefined && update.notes.trim() && (
              <button onClick={() => setWhatsNew({ heading: `What’s new in Shed ${update.version}`, releases: [{ version: update.version, title: "", body: update.notes }], offer: true })}>What’s new</button>
            )}
            {updateProgress === undefined && <button onClick={() => setUpdateHidden(true)}>Later</button>}
            <button className="primary" onClick={() => void installUpdate()} disabled={updateProgress !== undefined || recording}>
              {recording ? "Stop recording first" : "Update and restart"}
            </button>
          </div>
        </div>
      )}
      {driveSetup && (
        <DriveSetup
          onClose={() => setDriveSetup(false)}
          onSave={async (id, secret) => {
            await drive.setClient(id, secret);
            setDriveSetup(false);
            await drive.connect();
          }}
        />
      )}
      {dialog === "import" && (
        <ImportDialog
          initialUrl={importUrl}
          onClose={() => {
            setDialog(null);
            relinkFrom.current = null;
            setImportUrl(undefined);
          }}
          onImported={onImported}
        />
      )}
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

