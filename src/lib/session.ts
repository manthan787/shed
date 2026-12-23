import type { Marker, Region } from "./types";
import type { Grid } from "./grid";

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
  /** Lead sheet pane: shown, its height, and how rhythms are written. */
  sheetOpen: boolean;
  sheetHeight: number;
  feel: "swing8" | "straight8" | "sixteenth" | "triplet";
}

export const defaultSession = (): Session => ({
  markers: [],
  loop: null,
  loopEnabled: false,
  speed: 1,
  semitones: 0,
  cents: 0,
  grid: [],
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
export const saveSession = (path: string, s: Session) => localStorage.setItem(sessionKey(path), JSON.stringify(s));

const metaKey = (path: string) => `shed:meta:${path}`;
export function loadMeta(path: string): TrackMeta | null {
  const raw = localStorage.getItem(metaKey(path));
  return raw ? (JSON.parse(raw) as TrackMeta) : null;
}
export const saveMeta = (path: string, m: TrackMeta) => localStorage.setItem(metaKey(path), JSON.stringify(m));

export const loadSettings = () => read<Settings>("shed:settings", { midiMonitor: false, synthVolume: 0.8, metronome: false, clickVolume: 0.7, sheetOpen: false, sheetHeight: 260, feel: "swing8" });
export const saveSettings = (s: Settings) => localStorage.setItem("shed:settings", JSON.stringify(s));

const RECENTS = "shed:recent";
export function recentFiles(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENTS) ?? "[]");
  } catch {
    return [];
  }
}
export function pushRecent(path: string) {
  const list = [path, ...recentFiles().filter((p) => p !== path)].slice(0, 8);
  localStorage.setItem(RECENTS, JSON.stringify(list));
}
