import { useMemo, useState } from "react";
import type { Lick } from "../lib/licks";
import { formatTime } from "../lib/time";

interface Props {
  licks: Lick[];
  selected: string | null;
  location: string;
  currentSong: string | null;
  onOpen: (lick: Lick) => void;
  onExport: (lick: Lick) => void;
  onDelete: (lick: Lick) => void;
  onClose: () => void;
}

/** Saved licks, grouped by collection, searchable by title, song or tag. */
export function LibraryPanel({ licks, selected, location, currentSong, onOpen, onExport, onDelete, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [onlyThisSong, setOnlyThisSong] = useState(false);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = licks
      .filter((l) => !onlyThisSong || l.song.path === currentSong)
      .filter(
        (l) =>
          !q ||
          l.title.toLowerCase().includes(q) ||
          l.song.title.toLowerCase().includes(q) ||
          (l.song.artist ?? "").toLowerCase().includes(q) ||
          l.tags.some((t) => t.toLowerCase().includes(q)),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const map = new Map<string, Lick[]>();
    for (const l of filtered) {
      const key = l.collection || "Unsorted";
      map.set(key, [...(map.get(key) ?? []), l]);
    }
    return [...map.entries()].sort(([a], [b]) => (a === "Unsorted" ? 1 : b === "Unsorted" ? -1 : a.localeCompare(b)));
  }, [licks, query, onlyThisSong, currentSong]);

  return (
    <aside className="library">
      <div className="lib-head">
        <h2>Licks</h2>
        <button className="tool icon-only" onClick={onClose} title="Hide library (⌘B)">
          ×
        </button>
      </div>
      <input className="lib-search" placeholder="Search titles, songs, tags" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      {currentSong && (
        <label className="check lib-filter">
          <input type="checkbox" checked={onlyThisSong} onChange={(e) => setOnlyThisSong(e.target.checked)} />
          Only this recording
        </label>
      )}
      <div className="lib-list">
        {licks.length === 0 ? (
          <p className="insp-hint lib-empty">
            Record yourself playing along (press R), then choose <strong>Save as lick</strong>. Licks are saved as files in{" "}
            <span className="path">{location}</span>.
          </p>
        ) : groups.length === 0 ? (
          <p className="insp-hint lib-empty">No licks match.</p>
        ) : (
          groups.map(([collection, items]) => (
            <section key={collection}>
              <h3>
                {collection} <span className="count">{items.length}</span>
              </h3>
              <ul>
                {items.map((l) => (
                  <li key={l.id} className={l.id === selected ? "on" : ""}>
                    <button className="lick-main" onClick={() => onOpen(l)} title="Open in its recording">
                      <span className="lick-title">{l.title}</span>
                      <span className="lick-sub">
                        {l.song.title}, {formatTime(l.region.start, false)}
                      </span>
                      {l.tags.length > 0 && (
                        <span className="tags">
                          {l.tags.map((t) => (
                            <span key={t} className="tag">{t}</span>
                          ))}
                        </span>
                      )}
                    </button>
                    <div className="lick-actions">
                      <button className="tool" onClick={() => onExport(l)} title="Export as a MIDI file">
                        MIDI
                      </button>
                      <button className="tool danger" onClick={() => onDelete(l)} title="Delete lick">
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </aside>
  );
}
