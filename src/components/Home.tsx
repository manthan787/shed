import { useEffect, useMemo, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { engine, type DriveStatus } from "../lib/engine";
import { syncedLabel } from "../lib/useDrive";
import { forgetSong, listSongs, loadMeta, loadSession, type SongEntry, type TrackMeta } from "../lib/session";
import { sigLabel, tempoLabel } from "../lib/grid";
import { markerColor, sectionEnd, type Marker } from "../lib/types";
import type { Lick } from "../lib/licks";
import { formatTime } from "../lib/time";
import { FolderIcon, LinkIcon, SearchIcon } from "./Icons";

interface Props {
  loading: string | null;
  licks: Lick[];
  onOpen: () => void;
  onImport: () => void;
  onOpenSong: (path: string) => void;
  /** Bumped when songs change from outside (synced from another computer). */
  version: number;
  /** The Shed folder, where songs and licks are saved. */
  folder: string;
  onChangeFolder: () => void;
  /** A song's audio isn't on this computer: download it again, or find the file. */
  onRelocate: (path: string, meta: TrackMeta | null) => void;
  drive: {
    status: DriveStatus | null;
    syncing: boolean;
    error: string | null;
    onConnect: () => void;
    onSyncNow: () => void;
    onDisconnect: () => void;
  };
}

interface Row {
  entry: SongEntry;
  meta: TrackMeta | null;
  title: string;
  markers: Marker[];
  tempo: string | null;
  /** Further tempo or metre changes after the first. */
  changes: number;
  takes: number;
  licks: number;
}

type Sort = "recent" | "title" | "artist";

const basename = (p: string) => p.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") ?? p;

/** "Today", "Yesterday", "3 days ago", then a date. */
export function openedLabel(ms: number, now = Date.now()): string {
  const day = (t: number) => Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 86400000);
  const d = day(now) - day(ms);
  if (d <= 0) return "Today";
  if (d === 1) return "Yesterday";
  if (d < 7) return `${d} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: d > 300 ? "numeric" : undefined });
}

const SOURCE: Record<string, string> = { youtube: "YouTube", spotify: "Spotify", file: "File" };

/** The home screen: every song you've worked on, with what you've done in each. */
export function Home(props: Props) {
  const [songs, setSongs] = useState(listSongs);
  useEffect(() => setSongs(listSongs()), [props.version]);
  /** Songs whose audio isn't on this computer (synced from another one). */
  const [missing, setMissing] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!isTauri() || songs.length === 0) return;
    const paths = songs.map((s) => s.path);
    void engine
      .pathsExist(paths)
      .then((ok) => setMissing(new Set(paths.filter((_, i) => !ok[i]))))
      .catch(() => {});
  }, [songs]);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("recent");

  const rows = useMemo<Row[]>(
    () =>
      songs.map((entry) => {
        const meta = loadMeta(entry.path);
        const s = loadSession(entry.path);
        const g = s.grid?.[0];
        return {
          entry,
          meta,
          title: meta?.title ?? basename(entry.path),
          markers: [...(s.markers ?? [])].sort((a, b) => a.time - b.time),
          tempo: g ? `${tempoLabel(g)}  ${sigLabel(g)}` : null,
          changes: Math.max(0, (s.grid?.length ?? 0) - 1),
          takes: s.takes?.length ?? 0,
          licks: props.licks.filter((l) => l.song.path === entry.path).length,
        };
      }),
    [songs, props.licks],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? rows.filter((r) => `${r.title} ${r.meta?.artist ?? ""}`.toLowerCase().includes(q)) : rows;
    const by = (f: (r: Row) => string) => [...list].sort((a, b) => f(a).localeCompare(f(b), undefined, { sensitivity: "base" }));
    if (sort === "title") return by((r) => r.title);
    if (sort === "artist") return by((r) => `${r.meta?.artist ?? "\uffff"} ${r.title}`);
    return list;
  }, [rows, query, sort]);

  if (props.loading)
    return (
      <div className="empty">
        <div className="status-line">
          <span className="spinner" /> Opening {props.loading}…
        </div>
      </div>
    );

  if (songs.length === 0)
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
        </div>
      </div>
    );

  const forget = (path: string) => {
    forgetSong(path);
    setSongs(listSongs());
  };

  return (
    <div className="home">
      <div className="home-inner">
        <header className="home-head">
          <div>
            <h1>Songs</h1>
            <p>
              {songs.length} {songs.length === 1 ? "song" : "songs"}. Drop an audio file anywhere to add one.
            </p>
          </div>
          <div className="home-actions">
            <button className="primary" onClick={props.onOpen}>
              <FolderIcon /> Open file…
            </button>
            <button onClick={props.onImport}>
              <LinkIcon /> Import from link…
            </button>
          </div>
        </header>

        <div className="home-tools">
          <label className="home-search">
            <SearchIcon />
            <input
              type="search"
              placeholder="Find a song or artist"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && shown[0]) props.onOpenSong(shown[0].entry.path);
                if (e.key === "Escape") setQuery("");
              }}
            />
          </label>
          <div className="segmented home-sort" role="group" aria-label="Sort by">
            {(["recent", "title", "artist"] as Sort[]).map((k) => (
              <button key={k} className={sort === k ? "on" : ""} onClick={() => setSort(k)}>
                {k === "recent" ? "Recent" : k === "title" ? "Title" : "Artist"}
              </button>
            ))}
          </div>
        </div>

        <div className="song-list" role="list">
          <div className="song-row song-cols" aria-hidden>
            <span>Song</span>
            <span>Sections</span>
            <span>Tempo</span>
            <span>Your work</span>
            <span className="num">Length</span>
            <span className="num">Opened</span>
          </div>
          {shown.map((r) => (
            <SongRow
              key={r.entry.path}
              row={r}
              missing={missing.has(r.entry.path)}
              onOpen={() => (missing.has(r.entry.path) ? props.onRelocate(r.entry.path, r.meta) : props.onOpenSong(r.entry.path))}
              onForget={() => forget(r.entry.path)}
            />
          ))}
          {shown.length === 0 && <p className="song-none">No songs match “{query}”.</p>}
        </div>

        <footer className="home-folder">
          <span>
            Your songs and licks are saved in {props.folder ? <code title={props.folder}>{props.folder}</code> : "your Shed folder"}. To use Shed on more than one computer, move it
            into a folder Google Drive, Dropbox or iCloud syncs.
          </span>
          <button onClick={props.onChangeFolder}>Change folder…</button>
        </footer>
        <DriveLine {...props.drive} />
      </div>
    </div>
  );
}

function SongRow({ row, missing, onOpen, onForget }: { row: Row; missing: boolean; onOpen: () => void; onForget: () => void }) {
  const { entry, meta, markers } = row;
  const dur = entry.duration;
  const work = [row.takes ? `${row.takes} ${row.takes === 1 ? "take" : "takes"}` : "", row.licks ? `${row.licks} ${row.licks === 1 ? "lick" : "licks"}` : ""]
    .filter(Boolean)
    .join(", ");
  return (
    <div className={`song-row ${missing ? "missing" : ""}`} role="listitem">
      <button
        className="song-open"
        onClick={onOpen}
        title={missing ? `The audio isn’t on this computer. ${meta?.url ? "Click to download it again." : "Click to find the file."}` : entry.path}
      >
        <span className="song-title">
          <strong>{row.title}</strong>
          <small>
            {meta?.artist ? `${meta.artist}, ` : ""}
            {SOURCE[meta?.source ?? "file"]}
          </small>
        </span>
        <span className="song-strip" aria-label={markers.length ? `${markers.length} sections` : "No sections"}>
          {dur && markers.length > 0 ? (
            markers.map((m, i) => {
              const end = sectionEnd(markers, i, dur);
              return (
                <i
                  key={m.id}
                  title={m.label}
                  style={{ left: `${(m.time / dur) * 100}%`, width: `${(Math.max(0, end - m.time) / dur) * 100}%`, background: markerColor(m, i) }}
                />
              );
            })
          ) : (
            <em>No sections yet</em>
          )}
        </span>
        <span className="song-tempo">
          {row.tempo ?? <em>Not set</em>}
          {row.changes > 0 && <small title={`${row.changes} more tempo or time signature ${row.changes === 1 ? "change" : "changes"}`}>+{row.changes}</small>}
        </span>
        <span className="song-work">{work || <em>Nothing yet</em>}</span>
        <span className="num">{dur ? formatTime(dur, false) : ""}</span>
        <span className="num dim">{missing ? <span className="song-missing">{meta?.url ? "Download again" : "Find file"}</span> : openedLabel(entry.openedAt)}</span>
      </button>
      <button className="song-forget" onClick={onForget} title="Remove from this list. Your work on it is kept." aria-label={`Remove ${row.title} from the list`}>
        ×
      </button>
    </div>
  );
}

/** Google Drive sync on the home screen: connect, or who it syncs as and when. */
function DriveLine(d: Props["drive"]) {
  const s = d.status;
  // Without a Google client (built in, or added by hand) signing in can't work,
  // and setting one up is a developer task: don't offer it.
  if (!s || (!s.configured && !s.connected)) return null;
  return (
    <div className={`home-folder drive-line ${s.connected ? "on" : ""}`}>
      <span>
        {s.connected ? (
          <>
            Synced with Google Drive{s.email ? <> as <b>{s.email}</b></> : null}, {d.syncing ? "syncing now…" : syncedLabel(s.lastSync)}. Your songs and
            licks are in the <b>Shed</b> folder there.
          </>
        ) : (
          <>Or sync with Google Drive directly, without the Drive app: sign in once and Shed keeps your work in step on every computer you use.</>
        )}
        {d.error && <em className="drive-error"> {d.error}</em>}
      </span>
      {s.connected ? (
        <span className="drive-actions">
          <button onClick={d.onSyncNow} disabled={d.syncing}>
            Sync now
          </button>
          <button className="link" onClick={d.onDisconnect} title="Stop syncing on this computer. Files stay in your Drive and here.">
            Disconnect
          </button>
        </span>
      ) : (
        <button onClick={d.onConnect}>Connect Google Drive…</button>
      )}
    </div>
  );
}
