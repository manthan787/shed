import type { Marker, Region } from "./types";

/** Per-track practice state, remembered between launches. */
export interface Session {
  markers: Marker[];
  loop: Region | null;
  loopEnabled: boolean;
  speed: number;
  semitones: number;
  cents: number;
}

export const defaultSession = (): Session => ({
  markers: [],
  loop: null,
  loopEnabled: false,
  speed: 1,
  semitones: 0,
  cents: 0,
});

const key = (path: string) => `shed:session:${path}`;

export function loadSession(path: string): Session {
  try {
    const raw = localStorage.getItem(key(path));
    if (raw) return { ...defaultSession(), ...JSON.parse(raw) };
  } catch {
    // Corrupt entry: fall through to defaults.
  }
  return defaultSession();
}

export function saveSession(path: string, session: Session) {
  localStorage.setItem(key(path), JSON.stringify(session));
}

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
