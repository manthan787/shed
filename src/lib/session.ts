import { defaultClick, type ClickSettings } from "./metronome";
import type { Marker, Region } from "./types";
import type { Grid } from "./grid";
import type { Take } from "./licks";
import type { ChordSymbol } from "./harmony";
import { defaultTrainer, type TrainerSettings } from "./trainer";

/** Per-track practice state, remembered between launches. */
export interface Session {
  markers: Marker[];
  loop: Region | null;
  loopEnabled: boolean;
  speed: number;
  semitones: number;
  cents: number;
  /** Tempo and time signature by segment. */
  grid: Grid;
  /** Everything you've recorded over this track, and the take you had open. */
  takes: Take[];
  selectedTake: string | null;
  /** Isolate filter: 0 off, 1 bass, 2 melody, 3 no bass, 4 no centre. */
  isolate: number;
  /** Lead sheet key in fifths, or null to detect it. */
  sheetKey: number | null;
  /** Chord symbols, at concert pitch on the recording's timeline. */
  chords: ChordSymbol[];
  /** The lead sheet's staves: one, piano, or decided from the notes. */
  sheetStaves: "auto" | "single" | "piano";
  /** Tempo detection ran when the song was first opened (so it isn't redone after you remove a tempo). */
  tempoChecked: boolean;
}

/** Where a track came from, for imported audio. */
export interface TrackMeta {
  title: string;
  source: "file" | "youtube" | "spotify";
  url?: string;
  artist?: string;
}

/** App-wide preferences. */
export interface Settings {
  midiMonitor: boolean;
  synthVolume: number;
  metronome: boolean;
  clickVolume: number;
  /** Metronome pattern: subdivision, swing, which beats click. */
  click: ClickSettings;
  /** What Record listens to: the MIDI keyboard or the microphone. */
  recordFrom: "midi" | "mic";
  /** Lead sheet pane: shown, its height, and how rhythms are written. */
  sheetOpen: boolean;
  sheetHeight: number;
  /** Swing or straight 8ths on the lead sheet (16ths and triplets are found automatically). */
  feel: "swing8" | "straight8";
  trainer: TrainerSettings;
  /** Latency calibration for assessment, in ms (subtracted from offsets). */
  calibrationMs: number;
  /** Sidebar width in px and its folded sections. */
  sidebarWidth: number;
  folded: string[];
  /** Transposing instrument the lead sheet is written for. */
  instrument: string;
  /** The audio track as a waveform or a spectrogram. */
  trackView?: "wave" | "spectrum";
  /** Grid lines between the beats on the track. */
  trackGrid?: "auto" | "1/4" | "1/8" | "1/8t" | "1/16" | "1/16t";
  /** Light keys on the on-screen keyboard from the recording (rough; off by default). */
  showHeard?: boolean;
  /** Lead sheet bars: count from the cycle's start (default) or follow the song's bars. */
  sheetBars?: "cycle" | "song";
  /** Lead sheet rhythm grid (finest value written), like a DAW's score quantize. */
  sheetGrid?: "auto" | "4" | "8" | "8t" | "16";
  /** Lead sheet below the track (default) or in a column on the right, and that column's width. */
  sheetDock?: "bottom" | "right";
  sheetWidth?: number;
}

export const defaultSession = (): Session => ({
  markers: [],
  loop: null,
  loopEnabled: false,
  speed: 1,
  semitones: 0,
  cents: 0,
  grid: [],
  takes: [],
  selectedTake: null,
  isolate: 0,
  sheetKey: null,
  chords: [],
  sheetStaves: "auto",
  tempoChecked: false,
});

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return { ...fallback, ...JSON.parse(raw) };
  } catch {
    // Corrupt entry: fall back to defaults.
  }
  return fallback;
}

const sessionKey = (path: string) => `shed:session:${path}`;
export const loadSession = (path: string) => read<Session>(sessionKey(path), defaultSession());
/** Called with a song's path whenever its saved work changes (sync listens). */
export const songChanged = new Set<(path: string) => void>();
const notify = (path: string) => songChanged.forEach((f) => f(path));

/** When a song's work last changed here, in ms (0 if never). */
export function sessionUpdatedAt(path: string): number {
  try {
    return (JSON.parse(localStorage.getItem(sessionKey(path)) ?? "{}") as { updatedAt?: number }).updatedAt ?? 0;
  } catch {
    return 0;
  }
}

/** Save a song's work. Its change time moves only when something really changed. */
export function saveSession(path: string, s: Session) {
  const prevRaw = localStorage.getItem(sessionKey(path));
  const { updatedAt: prevAt, ...prev } = prevRaw ? (JSON.parse(prevRaw) as Session & { updatedAt?: number }) : ({} as Session & { updatedAt?: number });
  const { updatedAt: _ignored, ...next } = s as Session & { updatedAt?: number };
  void _ignored;
  const changed = JSON.stringify(prev) !== JSON.stringify(next);
  localStorage.setItem(sessionKey(path), JSON.stringify({ ...next, updatedAt: changed ? Date.now() : (prevAt ?? Date.now()) }));
  if (changed) notify(path);
}

/** Write a session that came from the Shed folder, keeping its change time. */
export function storeSyncedSession(path: string, s: Session, updatedAt: number) {
  localStorage.setItem(sessionKey(path), JSON.stringify({ ...s, updatedAt }));
}

const metaKey = (path: string) => `shed:meta:${path}`;
export function loadMeta(path: string): TrackMeta | null {
  const raw = localStorage.getItem(metaKey(path));
  return raw ? (JSON.parse(raw) as TrackMeta) : null;
}
export const saveMeta = (path: string, m: TrackMeta) => {
  localStorage.setItem(metaKey(path), JSON.stringify(m));
  notify(path);
};

export const loadSettings = (): Settings => {
  const st = read<Settings>("shed:settings", { midiMonitor: false, synthVolume: 0.8, metronome: false, clickVolume: 0.7, click: defaultClick(), recordFrom: "midi", sheetOpen: false, sheetHeight: 260, feel: "swing8", trainer: defaultTrainer(), calibrationMs: 0, sidebarWidth: 250, folded: [], instrument: "C" });
  // 16ths and triplets used to be chosen by hand; now only swing or straight is.
  const feel = st.feel as string;
  if (feel !== "swing8" && feel !== "straight8") st.feel = feel === "sixteenth" ? "straight8" : "swing8";
  return st;
};
export const saveSettings = (s: Settings) => localStorage.setItem("shed:settings", JSON.stringify(s));

/** A song you've opened: the home screen lists these. */
export interface SongEntry {
  path: string;
  /** Milliseconds since the epoch. */
  addedAt: number;
  openedAt: number;
  /** Seconds, once the file has been opened. */
  duration?: number;
}

const SONGS = "shed:songs";
const RECENTS = "shed:recent";

export function listSongs(): SongEntry[] {
  try {
    const raw = localStorage.getItem(SONGS);
    if (raw) return JSON.parse(raw) as SongEntry[];
    // First run with the song list: bring over the old recents, newest first.
    const recent: string[] = JSON.parse(localStorage.getItem(RECENTS) ?? "[]");
    const now = Date.now();
    const songs = recent.map((path, i) => ({ path, addedAt: now - i * 1000, openedAt: now - i * 1000 }));
    localStorage.setItem(SONGS, JSON.stringify(songs));
    return songs;
  } catch {
    return [];
  }
}

/** Record that a song was opened (adding it if it's new). */
export function touchSong(path: string, duration: number) {
  const songs = listSongs();
  const now = Date.now();
  const prev = songs.find((s) => s.path === path);
  const entry: SongEntry = { path, addedAt: prev?.addedAt ?? now, openedAt: now, duration };
  localStorage.setItem(SONGS, JSON.stringify([entry, ...songs.filter((s) => s.path !== path)]));
  notify(path);
}

/** Add or update a song list entry without marking it opened now (for synced songs). */
export function upsertSong(entry: SongEntry) {
  const songs = listSongs();
  const prev = songs.find((s) => s.path === entry.path);
  const merged: SongEntry = prev
    ? { ...prev, addedAt: Math.min(prev.addedAt, entry.addedAt), openedAt: Math.max(prev.openedAt, entry.openedAt), duration: entry.duration ?? prev.duration }
    : entry;
  const rest = songs.filter((s) => s.path !== entry.path);
  localStorage.setItem(SONGS, JSON.stringify([...rest, merged].sort((a, b) => b.openedAt - a.openedAt)));
}

/** A song's audio was found at a new path on this computer: move its work there. */
export function relinkSong(from: string, to: string) {
  if (from === to) return;
  for (const key of [sessionKey, metaKey]) {
    const raw = localStorage.getItem(key(from));
    if (raw && !localStorage.getItem(key(to))) localStorage.setItem(key(to), raw);
  }
  const songs = listSongs();
  const prev = songs.find((s) => s.path === from);
  const rest = songs.filter((s) => s.path !== from && s.path !== to);
  if (prev) localStorage.setItem(SONGS, JSON.stringify([{ ...prev, path: to }, ...rest]));
}

/** Take a song off the list. Its session stays, so opening it again restores your work. */
export function forgetSong(path: string) {
  localStorage.setItem(SONGS, JSON.stringify(listSongs().filter((s) => s.path !== path)));
}
