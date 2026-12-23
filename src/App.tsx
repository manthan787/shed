import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";

import { engine, type PlaybackEvent, type Track } from "./lib/engine";
import { loadSession, pushRecent, recentFiles, saveSession } from "./lib/session";
import { clamp, formatTime } from "./lib/time";
import type { Marker, Region, View } from "./lib/types";
import { Waveform } from "./components/Waveform";
import { Overview } from "./components/Overview";
import { Controls } from "./components/Controls";
import { Markers } from "./components/Markers";
import { Shortcuts } from "./components/Shortcuts";

const AUDIO_EXTENSIONS = ["mp3", "m4a", "aac", "mp4", "wav", "aif", "aiff", "flac", "ogg", "oga", "opus", "caf", "alac"];
const NUDGE = 0.05; // seconds, for loop-edge nudges

const basename = (p: string) => p.split(/[\\/]/).pop() ?? p;

export default function App({ initialPath }: { initialPath?: string }) {
  const [track, setTrack] = useState<Track | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [view, setView] = useState<View>({ start: 0, end: 1 });

  const [speed, setSpeed] = useState(1);
  const [semitones, setSemitones] = useState(0);
  const [cents, setCents] = useState(0);
  const [volume, setVolume] = useState(1);
  const [loop, setLoop] = useState<Region | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [markers, setMarkers] = useState<Marker[]>([]);

  const duration = track?.duration ?? 0;

  // --- Playhead: engine events at ~30 Hz, interpolated to display refresh. ---
  const last = useRef({ pos: 0, at: 0, playing: false });
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const loopRef = useRef<{ loop: Region | null; enabled: boolean }>({ loop: null, enabled: false });
  loopRef.current = { loop, enabled: loopEnabled };

  useEffect(() => {
    const unlisten = listen<PlaybackEvent>("playback", ({ payload }) => {
      last.current = { pos: payload.position, at: performance.now(), playing: payload.playing };
      setPlaying(payload.playing);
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

  // --- Loading ---
  const loadPath = useCallback(async (path: string) => {
    setLoading(basename(path));
    setError(null);
    try {
      const t = await engine.load(path);
      const s = loadSession(path);
      setTrack(t);
      setView({ start: 0, end: t.duration });
      setMarkers(s.markers);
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
      setError(String(e));
    } finally {
      setLoading(null);
    }
  }, []);

  useEffect(() => {
    if (initialPath) loadPath(initialPath);
  }, [initialPath, loadPath]);

  const openFile = useCallback(async () => {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Audio", extensions: AUDIO_EXTENSIONS }],
    });
    if (typeof path === "string") loadPath(path);
  }, [loadPath]);

  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "drop" && e.payload.paths.length > 0) loadPath(e.payload.paths[0]);
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [loadPath]);

  // --- Engine sync ---
  useEffect(() => void engine.setSpeed(speed), [speed]);
  useEffect(() => void engine.setPitch(semitones + cents / 100), [semitones, cents]);
  useEffect(() => void engine.setVolume(volume), [volume]);
  useEffect(() => {
    if (!track) return;
    engine.setLoop(loopEnabled && loop ? [loop.start, loop.end] : null);
  }, [track, loop, loopEnabled]);

  useEffect(() => {
    if (!track) return;
    saveSession(track.path, { markers, loop, loopEnabled, speed, semitones, cents });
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

  // --- Actions ---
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

  const addMarker = useCallback(() => {
    if (!track) return;
    const t = last.current.pos;
    setMarkers((ms) =>
      [...ms, { id: crypto.randomUUID(), time: t, label: "" }].sort((a, b) => a.time - b.time),
    );
  }, [track]);

  const loopSection = useCallback(
    (start: number, end: number) => {
      setLoop({ start, end });
      setLoopEnabled(true);
      seek(start);
    },
    [seek],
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
      const fallback = edge === "start" ? { start: t, end: duration } : { start: 0, end: t };
      const base = loop ?? fallback;
      const next = edge === "start" ? { start: t, end: base.end } : { start: base.start, end: t };
      if (next.end - next.start < 0.05) return;
      setLoop(next);
      setLoopEnabled(true);
    },
    [loop, duration],
  );

  const nudgeLoop = useCallback(
    (edge: "start" | "end", delta: number) => {
      if (!loop) return;
      setLoopEdge(edge, clamp(loop[edge] + delta, 0, duration));
    },
    [loop, setLoopEdge, duration],
  );

  // --- Keyboard ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target instanceof HTMLInputElement && target.type === "text") return;
      if (e.metaKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        openFile();
        return;
      }
      if (e.metaKey || e.ctrlKey) return;
      if (e.key === "?") return setShowHelp((s) => !s);
      if (!track) return;
      const p = last.current.pos;
      const handled = (() => {
        switch (e.key) {
          case " ":
            togglePlay();
            return true;
          case "ArrowLeft":
            seek(p - (e.shiftKey ? 5 : 1));
            return true;
          case "ArrowRight":
            seek(p + (e.shiftKey ? 5 : 1));
            return true;
          case "ArrowUp":
            setSpeed((s) => clamp(Math.round((s + 0.05) * 100) / 100, 0.25, 1.5));
            return true;
          case "ArrowDown":
            setSpeed((s) => clamp(Math.round((s - 0.05) * 100) / 100, 0.25, 1.5));
            return true;
          case "[":
            setLoopEdge("start", p);
            return true;
          case "]":
            setLoopEdge("end", p);
            return true;
          case "l":
          case "L":
            toggleLoop();
            return true;
          case "m":
          case "M":
            addMarker();
            return true;
          case "-":
            setSemitones((s) => Math.max(-12, s - 1));
            return true;
          case "=":
          case "+":
            setSemitones((s) => Math.min(12, s + 1));
            return true;
          case "Enter":
          case "Home":
            seek(loopEnabled && loop ? loop.start : 0);
            return true;
          case "Escape":
            if (showHelp) setShowHelp(false);
            else setLoopEnabled(false);
            return true;
          default:
            if (/^[1-9]$/.test(e.key)) {
              const m = markers[Number(e.key) - 1];
              if (m) seek(m.time);
              return true;
            }
            return false;
        }
      })();
      if (handled) {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [track, togglePlay, seek, setLoopEdge, toggleLoop, addMarker, openFile, markers, loop, loopEnabled, showHelp]);

  // --- Render ---
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>
            ▍▌▍
          </span>
          Shed
        </div>
        <div className="track-title">
          {track ? (
            <>
              <strong>{track.name}</strong>
              <span className="meta">
                {formatTime(track.duration, false)} · {(track.sourceSampleRate / 1000).toFixed(1)} kHz ·{" "}
                {track.sourceChannels === 1 ? "mono" : "stereo"}
              </span>
            </>
          ) : (
            <span className="meta">No track loaded</span>
          )}
        </div>
        <div className="topbar-actions">
          <button className="ghost" onClick={() => setShowHelp(true)} title="Keyboard shortcuts (?)">
            Shortcuts
          </button>
          <button className="primary" onClick={openFile}>
            Open…
          </button>
        </div>
      </header>

      {error && (
        <div className="toast" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}

      {!track ? (
        <EmptyState loading={loading} onOpen={openFile} onRecent={loadPath} />
      ) : (
        <main className="workspace">
          <section className="wave-panel">
            <Waveform
              peaks={track.peaks}
              peaksPerSecond={track.peaksPerSecond}
              duration={duration}
              position={position}
              view={view}
              loop={loop}
              loopEnabled={loopEnabled}
              markers={markers}
              onSeek={seek}
              onViewChange={setView}
              onLoopChange={(r) => {
                setLoop(r);
                setLoopEnabled(true);
              }}
            />
            <Overview
              peaks={track.peaks}
              duration={duration}
              position={position}
              view={view}
              loop={loop}
              onViewChange={setView}
            />
          </section>

          <section className="transport">
            <button className="ghost round" onClick={() => seek(loopEnabled && loop ? loop.start : 0)} title="Back to start (Enter)">
              ⏮
            </button>
            <button className="play" onClick={togglePlay} title="Play / pause (Space)">
              {playing ? "❚❚" : "▶"}
            </button>
            <div className="clock">
              <span className="now">{formatTime(position)}</span>
              <span className="total">/ {formatTime(duration)}</span>
            </div>

            <div className="loop-box">
              <button
                className={`loop-toggle ${loopEnabled ? "on" : ""}`}
                onClick={toggleLoop}
                disabled={!loop}
                title="Toggle loop (L)"
              >
                ⟲ Loop
              </button>
              {loop ? (
                <>
                  <LoopEdge label="In" value={loop.start} onNudge={(d) => nudgeLoop("start", d)} onSet={() => setLoopEdge("start", last.current.pos)} hotkey="[" />
                  <LoopEdge label="Out" value={loop.end} onNudge={(d) => nudgeLoop("end", d)} onSet={() => setLoopEdge("end", last.current.pos)} hotkey="]" />
                  <span className="loop-len">{(loop.end - loop.start).toFixed(2)}s</span>
                  <button className="ghost small" onClick={() => { setLoop(null); setLoopEnabled(false); }} title="Clear loop">
                    Clear
                  </button>
                </>
              ) : (
                <span className="hint">Drag across the waveform, or press <kbd>[</kbd> and <kbd>]</kbd>, to set a loop</span>
              )}
            </div>
          </section>

          <section className="bottom">
            <Controls
              speed={speed}
              semitones={semitones}
              cents={cents}
              volume={volume}
              onSpeed={setSpeed}
              onSemitones={setSemitones}
              onCents={setCents}
              onVolume={setVolume}
            />
            <Markers
              markers={markers}
              duration={duration}
              position={position}
              onJump={seek}
              onAdd={addMarker}
              onRename={(id, label) => setMarkers((ms) => ms.map((m) => (m.id === id ? { ...m, label } : m)))}
              onDelete={(id) => setMarkers((ms) => ms.filter((m) => m.id !== id))}
              onLoopSection={loopSection}
            />
          </section>
        </main>
      )}

      {showHelp && <Shortcuts onClose={() => setShowHelp(false)} />}
    </div>
  );
}

function LoopEdge(props: { label: string; value: number; hotkey: string; onNudge: (d: number) => void; onSet: () => void }) {
  return (
    <div className="loop-edge">
      <span className="label">{props.label}</span>
      <button className="ghost tiny" onClick={() => props.onNudge(-NUDGE)} title={`Nudge −${NUDGE * 1000}ms`}>
        ‹
      </button>
      <button className="time" onClick={props.onSet} title={`Set to playhead (${props.hotkey})`}>
        {formatTime(props.value)}
      </button>
      <button className="ghost tiny" onClick={() => props.onNudge(NUDGE)} title={`Nudge +${NUDGE * 1000}ms`}>
        ›
      </button>
    </div>
  );
}

function EmptyState({ loading, onOpen, onRecent }: { loading: string | null; onOpen: () => void; onRecent: (p: string) => void }) {
  const recents = recentFiles();
  return (
    <main className="empty-state">
      {loading ? (
        <div className="loading">
          <div className="spinner" />
          Decoding <strong>{loading}</strong>…
        </div>
      ) : (
        <>
          <div className="drop">
            <h1>Drop a recording to start shedding</h1>
            <p>MP3, M4A/AAC, WAV, AIFF, FLAC, OGG</p>
            <button className="primary large" onClick={onOpen}>
              Open audio file <kbd>⌘O</kbd>
            </button>
          </div>
          {recents.length > 0 && (
            <div className="recents">
              <span className="label">Recent</span>
              <ul>
                {recents.map((p) => (
                  <li key={p}>
                    <button className="link" onClick={() => onRecent(p)} title={p}>
                      {basename(p)}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </main>
  );
}
