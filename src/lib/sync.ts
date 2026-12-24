/**
 * Songs in the Shed folder, so work follows you between computers.
 *
 * localStorage stays the fast copy the app reads. Every change to a song's
 * work is also written, shortly after, as one JSON file per song in
 * `<Shed folder>/Songs`. Put the Shed folder in Google Drive, Dropbox or
 * iCloud and the files sync; on start (and when the window comes back to
 * the front) Shed reads them and takes in whatever changed elsewhere. The
 * newest change to a song wins.
 *
 * A song is recognised across computers by its link (YouTube, Spotify) or,
 * for a file, by its name and length, since the folder it's in differs.
 */
import { isTauri } from "@tauri-apps/api/core";
import { engine } from "./engine";
import {
  listSongs,
  loadMeta,
  loadSession,
  sessionUpdatedAt,
  songChanged,
  storeSyncedSession,
  upsertSong,
  type Session,
  type SongEntry,
  type TrackMeta,
} from "./session";

export interface SongRecord {
  schema: 1;
  id: string;
  title: string;
  /** Where the audio was on the computer that saved this. */
  path: string;
  meta: TrackMeta | null;
  duration: number;
  addedAt: number;
  openedAt: number;
  /** When the work last changed, in ms. The newest wins. */
  updatedAt: number;
  session: Session;
}

const IDS = "shed:songIds";

/** FNV-1a, 64-bit, as 16 hex digits: short, stable file names. */
function hash(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    h ^= BigInt(byte);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}

const basename = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The same song on any computer gets the same id. */
export function songId(path: string, meta: TrackMeta | null, duration: number): string {
  if (meta?.url) return hash(`url:${meta.url.trim()}`);
  return hash(`file:${basename(path).toLowerCase()}:${Math.round(duration)}`);
}

/** Which local path each synced song id lives at on this computer. */
function localPaths(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(IDS) ?? "{}");
  } catch {
    return {};
  }
}
function rememberPath(id: string, path: string) {
  localStorage.setItem(IDS, JSON.stringify({ ...localPaths(), [id]: path }));
}

/** The record for a song as it stands here, or null if it can't be identified yet. */
export function recordFor(entry: SongEntry): SongRecord | null {
  if (!entry.duration) return null;
  const meta = loadMeta(entry.path);
  const id = songId(entry.path, meta, entry.duration);
  return {
    schema: 1,
    id,
    title: meta?.title ?? basename(entry.path).replace(/\.[^.]+$/, ""),
    path: entry.path,
    meta,
    duration: entry.duration,
    addedAt: entry.addedAt,
    openedAt: entry.openedAt,
    updatedAt: sessionUpdatedAt(entry.path),
    session: loadSession(entry.path),
  };
}

const pending = new Map<string, number>();
/** Write a song's file a moment after its last change. */
export function pushSoon(path: string) {
  window.clearTimeout(pending.get(path));
  pending.set(
    path,
    window.setTimeout(() => {
      pending.delete(path);
      const entry = listSongs().find((s) => s.path === path);
      const rec = entry && recordFor(entry);
      if (!rec) return;
      rememberPath(rec.id, path);
      void engine.songSave(rec).catch(() => {});
    }, 1200),
  );
}

/**
 * Take in songs changed on other computers. Skips `openPath` (the song on
 * screen keeps what you're doing). Returns how many songs changed here.
 */
export async function pull(openPath: string | null): Promise<number> {
  const records = (await engine.songsList()) as SongRecord[];
  const ids = localPaths();
  const songs = listSongs();
  const known = new Map(songs.map((s) => [s.path, s]));
  // Songs this computer knows by path but the folder hasn't seen: write them.
  const inFolder = new Set(records.map((r) => r.id));
  for (const s of songs) {
    const rec = recordFor(s);
    if (rec && !inFolder.has(rec.id)) {
      rememberPath(rec.id, s.path);
      void engine.songSave(rec).catch(() => {});
    } else if (rec) ids[rec.id] ??= s.path;
  }
  let changed = 0;
  for (const r of records) {
    if (r?.schema !== 1 || !r.id || !r.session) continue;
    const path = ids[r.id] ?? r.path;
    if (path === openPath) continue;
    const isNew = !known.has(path);
    if (isNew || r.updatedAt > sessionUpdatedAt(path)) {
      storeSyncedSession(path, r.session, r.updatedAt);
      if (r.meta) localStorage.setItem(`shed:meta:${path}`, JSON.stringify(r.meta));
      changed++;
    }
    upsertSong({ path, addedAt: r.addedAt, openedAt: r.openedAt, duration: r.duration });
    rememberPath(r.id, path);
  }
  return changed;
}

/** Start writing changes to the Shed folder. Returns a function that stops it. */
export function startSync(): () => void {
  if (!isTauri()) return () => {};
  const onChange = (path: string) => pushSoon(path);
  songChanged.add(onChange);
  return () => songChanged.delete(onChange);
}
