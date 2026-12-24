import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { engine, type Candidate, type ImportStatus, type Resolved } from "../lib/engine";
import { formatTime } from "../lib/time";

const MATCH_SECS = 4;

export interface ImportResult {
  path: string;
  title: string;
  artist?: string;
  source: "youtube" | "spotify";
  url: string;
}

type Phase =
  | { kind: "idle" }
  | { kind: "resolving" }
  | { kind: "resolved"; result: Resolved }
  | { kind: "downloading"; result: Resolved; percent: number }
  | { kind: "error"; message: string };

export function ImportDialog({ onClose, onImported, initialUrl }: { onClose: () => void; onImported: (r: ImportResult) => void; initialUrl?: string }) {
  const [url, setUrl] = useState(initialUrl ?? "");
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [choice, setChoice] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const checkTools = () => engine.importStatus().then(setStatus);
  useEffect(() => {
    checkTools();
    input.current?.focus();
  }, []);

  useEffect(() => {
    const un = listen<{ percent: number }>("import-progress", ({ payload }) =>
      setPhase((p) => (p.kind === "downloading" ? { ...p, percent: payload.percent } : p)),
    );
    return () => {
      un.then((f) => f());
    };
  }, []);

  const resolve = async (link = url) => {
    if (!link.trim()) return;
    setPhase({ kind: "resolving" });
    try {
      const result = await engine.resolveLink(link.trim());
      setChoice(result.best);
      setPhase({ kind: "resolved", result });
    } catch (e) {
      setPhase({ kind: "error", message: String(e) });
    }
  };

  const download = async (result: Resolved) => {
    const candidate = result.candidates[choice];
    setPhase({ kind: "downloading", result, percent: 0 });
    try {
      const { path } = await engine.downloadAudio(candidate);
      const s = result.spotify;
      onImported({
        path,
        title: s ? s.title : candidate.title,
        artist: s ? s.artists : candidate.channel ?? undefined,
        source: result.source,
        url: url.trim(),
      });
    } catch (e) {
      setPhase({ kind: "error", message: String(e) });
    }
  };

  const missingTool = status && !status.ytdlpVersion;
  const busy = phase.kind === "resolving" || phase.kind === "downloading";
  const result = phase.kind === "resolved" || phase.kind === "downloading" ? phase.result : null;

  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog import" role="dialog" aria-labelledby="import-title" onKeyDown={(e) => e.stopPropagation()}>
        <h2 id="import-title">Import from a link</h2>
        <form
          className="link-row"
          onSubmit={(e) => {
            e.preventDefault();
            resolve();
          }}
        >
          <input
            ref={input}
            value={url}
            disabled={busy || !!missingTool}
            placeholder="Paste a YouTube or Spotify track link"
            onChange={(e) => setUrl(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              setTimeout(() => resolve(text), 0);
            }}
            onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}
          />
          <button type="submit" className="primary" disabled={busy || !url.trim() || !!missingTool}>
            Find
          </button>
        </form>

        {missingTool && (
          <div className="notice">
            <p>
              Importing uses <strong>yt-dlp</strong>, which isn’t installed. Install it in Terminal, then check again:
            </p>
            <code>brew install yt-dlp</code>
            <button onClick={checkTools}>Check again</button>
          </div>
        )}

        {phase.kind === "resolving" && (
          <div className="status-line">
            <span className="spinner" /> Looking up the track…
          </div>
        )}

        {phase.kind === "error" && <div className="error-line">{phase.message}</div>}

        {result && (
          <>
            {result.spotify && (
              <div className="spotify-card">
                <div className="sc-title">{result.spotify.title}</div>
                <div className="sc-sub">
                  {result.spotify.artists}
                  {result.spotify.album && <span className="sc-album">{result.spotify.album}</span>}
                </div>
                <p className="insp-hint">
                  Spotify doesn’t share its audio with other apps, so Shed finds the same recording on YouTube. Pick the
                  right one:
                </p>
              </div>
            )}
            <ul className="candidates" role="radiogroup">
              {result.candidates.map((c: Candidate, i) => {
                const target = result.spotify?.duration;
                const matches = target != null && c.duration != null && Math.abs(c.duration - target) <= MATCH_SECS;
                return (
                  <li key={c.id}>
                    <label className={choice === i ? "on" : ""}>
                      <input type="radio" name="candidate" checked={choice === i} onChange={() => setChoice(i)} disabled={busy} />
                      <span className="cand-main">
                        <span className="cand-title">{c.title}</span>
                        <span className="cand-sub">{c.channel}</span>
                      </span>
                      {matches && <span className="badge">Same length</span>}
                      <span className="cand-dur tnum">{c.duration != null ? formatTime(c.duration, false) : ""}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {phase.kind === "downloading" && (
          <div className="progress">
            <div className="bar" style={{ width: `${phase.percent}%` }} />
            <span>{phase.percent < 100 ? `Downloading ${Math.round(phase.percent)}%` : "Preparing audio…"}</span>
          </div>
        )}

        <footer className="dialog-actions">
          <span className="fine-print">Downloads are saved on this Mac for practice. Respect artists’ rights.</span>
          <button onClick={onClose} disabled={phase.kind === "downloading"}>
            Cancel
          </button>
          <button className="primary" disabled={!result || busy} onClick={() => result && download(result)}>
            Download and open
          </button>
        </footer>
      </div>
    </div>
  );
}
