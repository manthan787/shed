import { useState } from "react";
import { nameChord } from "../lib/chords";
import type { TimedNote } from "../lib/engine";

export interface LickDetails {
  title: string;
  collection: string;
  tags: string[];
}

interface Props {
  notes: TimedNote[];
  defaultTitle: string;
  collections: string[];
  onSave: (d: LickDetails) => void;
  onCancel: () => void;
}

export function SaveLickDialog({ notes, defaultTitle, collections, onSave, onCancel }: Props) {
  const [title, setTitle] = useState(defaultTitle);
  const [collection, setCollection] = useState(collections[0] ?? "");
  const [tags, setTags] = useState("");
  const dur = notes.length ? Math.max(...notes.map((n) => n.end)) - Math.min(...notes.map((n) => n.start)) : 0;
  const firstChord = nameChord(notes.filter((n) => n.start - notes[0].start < 0.05).map((n) => n.pitch));

  const submit = () =>
    onSave({
      title: title.trim() || defaultTitle,
      collection: collection.trim(),
      tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
    });

  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <form
        className="dialog save-lick"
        role="dialog"
        aria-labelledby="save-title"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onCancel();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2 id="save-title">Save lick</h2>
        <p className="insp-hint">
          {notes.length} notes over {dur.toFixed(1)} s{firstChord ? `, starting on ${firstChord}` : ""}.
        </p>
        <label className="field">
          <span>Name</span>
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
        </label>
        <label className="field">
          <span>Collection</span>
          <input list="collections" value={collection} placeholder="e.g. Bill Evans voicings" onChange={(e) => setCollection(e.target.value)} />
          <datalist id="collections">
            {collections.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <label className="field">
          <span>Tags</span>
          <input value={tags} placeholder="ii–V, bebop, enclosure" onChange={(e) => setTags(e.target.value)} />
        </label>
        <footer className="dialog-actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Save lick
          </button>
        </footer>
      </form>
    </div>
  );
}
