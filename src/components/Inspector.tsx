import { timingSummary, type Assessment } from "../lib/assess";
import { passesToNextStep, trainerSpeed, type TrainerSettings } from "../lib/trainer";
import type { Track } from "../lib/engine";
import type { TrackMeta } from "../lib/session";
import type { Region } from "../lib/types";
import { formatTime } from "../lib/time";
import type { Lick, Take } from "../lib/licks";

interface Props {
  track: Track;
  meta: TrackMeta | null;
  speed: number;
  semitones: number;
  cents: number;
  volume: number;
  loop: Region | null;
  loopEnabled: boolean;
  onSpeed: (v: number) => void;
  trainer: TrainerSettings;
  trainerOn: boolean;
  trainerPasses: number;
  hasCycle: boolean;
  onTrainerChange: (t: TrainerSettings) => void;
  onTrainerToggle: () => void;
  onSemitones: (v: number) => void;
  onCents: (v: number) => void;
  isolate: number;
  onIsolate: (v: number) => void;
  onVolume: (v: number) => void;
  onNudgeLoop: (edge: "start" | "end", delta: number) => void;
  onClearLoop: () => void;
  takes: Take[];
  selectedTake: string | null;
  selectedLick: Lick | null;
  recording: boolean;
  guideOn: boolean;
  onSelectTake: (id: string) => void;
  onSaveTake: () => void;
  onClearTakes: () => void;
  onDeleteTake: (id: string) => void;
  assessments: Map<string, { lick: Lick; result: Assessment }>;
  calibrationMs: number;
  onCalibrate: (ms: number) => void;
  onPractiseLick: (l: Lick) => void;
  onToggleGuide: () => void;
  onExportLick: (l: Lick) => void;
  onCloseLick: () => void;
  /** The Tempo section, rendered after Cycle. */
  tempoPanel?: React.ReactNode;
}

const SPEEDS = [0.5, 0.6, 0.75, 0.9, 1];
const NUDGE = 0.05;
const SOURCE: Record<string, string> = { youtube: "YouTube", spotify: "Spotify (matched on YouTube)", file: "File" };

const ISOLATE = [
  { label: "Off", hint: "The whole band, unfiltered." },
  { label: "Bass", hint: "Only the low end: follow the bass line." },
  { label: "Melody", hint: "The middle of the range, where most lead lines sit." },
  { label: "No bass", hint: "Cuts the low end so voicings come through." },
  { label: "No centre", hint: "Cancels what’s panned to the middle, often the soloist." },
];

function Row({ label, value, children }: { label: string; value?: string; children: React.ReactNode }) {
  return (
    <section className="insp-row">
      <div className="insp-head">
        <span className="insp-label">{label}</span>
        {value !== undefined && <span className="insp-value">{value}</span>}
      </div>
      {children}
    </section>
  );
}

export function Inspector(p: Props) {
  const title = p.meta?.title ?? p.track.name;
  return (
    <aside className="inspector">
      <div className="insp-track">
        <div className="insp-title" title={title}>{title}</div>
        {p.meta?.artist && <div className="insp-sub">{p.meta.artist}</div>}
        <dl className="insp-facts">
          <dt>Source</dt>
          <dd>{SOURCE[p.meta?.source ?? "file"]}</dd>
          <dt>Length</dt>
          <dd>{formatTime(p.track.duration, false)}</dd>
          <dt>Format</dt>
          <dd>
            {(p.track.sourceSampleRate / 1000).toFixed(1)} kHz, {p.track.sourceChannels === 1 ? "mono" : "stereo"}
          </dd>
        </dl>
      </div>

      <Row label="Speed" value={`${Math.round(p.speed * 100)}%`}>
        <input type="range" min={25} max={150} value={Math.round(p.speed * 100)} onChange={(e) => p.onSpeed(Number(e.target.value) / 100)} onDoubleClick={() => p.onSpeed(1)} />
        <div className="segmented">
          {SPEEDS.map((s) => (
            <button key={s} className={Math.abs(p.speed - s) < 0.001 ? "on" : ""} onClick={() => p.onSpeed(s)}>
              {Math.round(s * 100)}
            </button>
          ))}
        </div>
        <SpeedTrainer {...p} />
      </Row>

      <Row label="Transpose" value={`${p.semitones > 0 ? "+" : ""}${p.semitones} st`}>
        <div className="stepper">
          <button onClick={() => p.onSemitones(Math.max(-12, p.semitones - 1))} title="Down a semitone (−)">−</button>
          <input type="range" min={-12} max={12} value={p.semitones} onChange={(e) => p.onSemitones(Number(e.target.value))} onDoubleClick={() => p.onSemitones(0)} />
          <button onClick={() => p.onSemitones(Math.min(12, p.semitones + 1))} title="Up a semitone (=)">+</button>
        </div>
      </Row>

      <Row label="Fine tune" value={`${p.cents > 0 ? "+" : ""}${p.cents}¢`}>
        <input type="range" min={-50} max={50} value={p.cents} onChange={(e) => p.onCents(Number(e.target.value))} onDoubleClick={() => p.onCents(0)} />
        <p className="insp-hint">For records that aren’t tuned to A440.</p>
      </Row>

      <Row label="Isolate" value={p.isolate ? ISOLATE[p.isolate].label : "Off"}>
        <div className="segmented isolate">
          {ISOLATE.map((m, i) => (
            <button key={m.label} className={p.isolate === i ? "on" : ""} onClick={() => p.onIsolate(i)} title={m.hint}>
              {m.label}
            </button>
          ))}
        </div>
        <p className="insp-hint">{ISOLATE[p.isolate]?.hint}</p>
      </Row>

      <Row label="Cycle" value={p.loop ? `${(p.loop.end - p.loop.start).toFixed(2)} s` : undefined}>
        {p.loop ? (
          <>
            {(["start", "end"] as const).map((edge) => p.loop && (
              <div className="cycle-edge" key={edge}>
                <span>{edge === "start" ? "Start" : "End"}</span>
                <button onClick={() => p.onNudgeLoop(edge, -NUDGE)} title="Nudge 50 ms earlier">‹</button>
                <span className="tnum">{formatTime(p.loop[edge])}</span>
                <button onClick={() => p.onNudgeLoop(edge, NUDGE)} title="Nudge 50 ms later">›</button>
              </div>
            ))}
            <button className="link-btn" onClick={p.onClearLoop}>Remove cycle</button>
          </>
        ) : (
          <p className="insp-hint">Drag in the ruler or across the waveform, or press [ and ] while listening.</p>
        )}
      </Row>

      {p.tempoPanel}

      <NotesSection {...p} />

      <Row label="Volume" value={`${Math.round(p.volume * 100)}%`}>
        <input type="range" min={0} max={150} value={Math.round(p.volume * 100)} onChange={(e) => p.onVolume(Number(e.target.value) / 100)} onDoubleClick={() => p.onVolume(1)} />
      </Row>
    </aside>
  );
}

function NotesSection(p: Props) {
  if (p.selectedLick) {
    const l = p.selectedLick;
    return (
      <Row label="Lick" value={`${l.notes.length} notes`}>
        <div className="lick-card">
          <div className="lick-title">{l.title}</div>
          {l.collection && <div className="insp-hint">{l.collection}</div>}
        </div>
        <button className="primary practise" onClick={() => p.onPractiseLick(l)} title="Cycle the lick and record yourself playing it; each pass is scored">
          <RecordDot /> Practise this lick
        </button>
        <div className="btn-row">
          <button className={p.guideOn ? "on" : ""} onClick={p.onToggleGuide} title="Play the lick's notes with the record">
            {p.guideOn ? "Notes on" : "Hear notes"}
          </button>
          <button onClick={() => p.onExportLick(l)}>Export MIDI</button>
        </div>
        <button className="link-btn" onClick={p.onCloseLick}>Back to takes</button>
      </Row>
    );
  }
  return (
    <Row label="Takes" value={p.takes.length ? String(p.takes.length) : undefined}>
      {p.takes.length === 0 ? (
        <p className="insp-hint">
          {p.recording
            ? "Recording. Each pass of the cycle becomes a take."
            : "Press R and play along. Each pass of the cycle becomes a take you can keep as a lick."}
        </p>
      ) : (
        <>
          <ul className="takes">
            {p.takes.map((t) => (
              <li key={t.id}>
                <label className={t.id === p.selectedTake ? "on" : ""}>
                  <input type="radio" name="take" checked={t.id === p.selectedTake} onChange={() => p.onSelectTake(t.id)} />
                  <span>Take {t.index}</span>
                  <span className="insp-hint">
                    {p.assessments.get(t.id)
                      ? `${p.assessments.get(t.id)!.result.hits}/${p.assessments.get(t.id)!.lick.notes.length} notes`
                      : `${t.notes.length} notes`}
                    {t.speed !== 1 ? `, ${Math.round(t.speed * 100)}%` : ""}
                  </span>
                </label>
                <button className="take-delete" onClick={() => p.onDeleteTake(t.id)} title={`Delete Take ${t.index}`} aria-label={`Delete Take ${t.index}`}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div className="btn-row">
            <button className="primary" onClick={p.onSaveTake} disabled={!p.selectedTake}>
              Save as lick
            </button>
            <button className={p.guideOn ? "on" : ""} onClick={p.onToggleGuide} disabled={!p.selectedTake} title="Play the take's notes with the record">
              {p.guideOn ? "Notes on" : "Hear notes"}
            </button>
          </div>
          <button className="link-btn" onClick={p.onClearTakes}>Clear takes</button>
          {p.selectedTake && p.assessments.get(p.selectedTake) && <AssessmentCard {...p.assessments.get(p.selectedTake)!} calibrationMs={p.calibrationMs} onCalibrate={p.onCalibrate} />}
        </>
      )}
    </Row>
  );
}

/** A percentage field for the trainer: typed as whole percents, stored as fractions. */
function Pct({ value, onChange, min, max, label }: { value: number; onChange: (v: number) => void; min: number; max: number; label: string }) {
  return (
    <input
      className="trainer-num"
      type="number"
      aria-label={label}
      min={min}
      max={max}
      value={Math.round(value * 100)}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)) / 100);
      }}
    />
  );
}

function SpeedTrainer(p: Props) {
  const t = p.trainer;
  const set = (patch: Partial<TrainerSettings>) => p.onTrainerChange({ ...t, ...patch });
  const next = passesToNextStep(t, p.trainerPasses);
  return (
    <div className={`trainer ${p.trainerOn ? "on" : ""}`}>
      <div className="trainer-head">
        <span>Speed trainer</span>
        <button className={p.trainerOn ? "on" : ""} onClick={p.onTrainerToggle} disabled={!p.hasCycle && !p.trainerOn}>
          {p.trainerOn ? "Stop" : "Start"}
        </button>
      </div>
      <div className="trainer-form">
        From <Pct label="Start speed" value={t.from} min={25} max={150} onChange={(from) => set({ from })} />% to{" "}
        <Pct label="Target speed" value={t.to} min={25} max={150} onChange={(to) => set({ to })} />%, up{" "}
        <Pct label="Step" value={t.step} min={1} max={25} onChange={(step) => set({ step })} />% every{" "}
        <input
          className="trainer-num"
          type="number"
          aria-label="Passes per step"
          min={1}
          max={16}
          value={t.every}
          onChange={(e) => set({ every: Math.min(16, Math.max(1, Math.round(Number(e.target.value) || 1))) })}
        />{" "}
        {t.every === 1 ? "pass" : "passes"}.
      </div>
      <p className="insp-hint">
        {!p.hasCycle
          ? "Set a cycle first: the speed goes up each time it comes round."
          : !p.trainerOn
            ? "Starts the cycle at the first speed."
            : next === null
              ? `Done: at ${Math.round(trainerSpeed(t, p.trainerPasses) * 100)}% after ${p.trainerPasses} passes.`
              : `Pass ${p.trainerPasses + 1}. Next step in ${next} ${next === 1 ? "pass" : "passes"}.`}
      </p>
    </div>
  );
}

const RecordDot = () => <span className="rec-dot" aria-hidden />;

function AssessmentCard({ lick, result: a, calibrationMs, onCalibrate }: { lick: Lick; result: Assessment; calibrationMs: number; onCalibrate: (ms: number) => void }) {
  const total = lick.notes.length;
  const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);
  return (
    <div className="assess">
      <div className="assess-title">
        Against <strong>{lick.title}</strong>
      </div>
      <div className="assess-score">
        <span className="big">{a.hits}</span>
        <span>of {total} notes</span>
      </div>
      <div className="assess-counts">
        {a.wrong > 0 && <span className="wrong">{a.wrong} wrong</span>}
        {a.missed > 0 && <span className="missed">{a.missed} missed</span>}
        {a.extras.length > 0 && <span>{a.extras.length} extra</span>}
        {a.wrong + a.missed + a.extras.length === 0 && <span>Every note.</span>}
      </div>
      <dl className="assess-facts">
        <dt>Timing</dt>
        <dd>
          {timingSummary(a)}
          {a.spreadMs !== null && <span className="insp-hint"> ±{a.spreadMs} ms</span>}
        </dd>
        {(a.swing !== null || a.refSwing !== null) && (
          <>
            <dt>Swing</dt>
            <dd>
              {pct(a.swing)} <span className="insp-hint">(record {pct(a.refSwing)})</span>
            </dd>
          </>
        )}
      </dl>
      <div className="assess-legend" aria-label="Colours">
        {(
          [
            ["good", "on time"],
            ["close", "close"],
            ["off", "off"],
            ["wrong", "wrong"],
            ["missed", "missed"],
          ] as const
        ).map(([k, label]) => (
          <span key={k}>
            <i className={k} /> {label}
          </span>
        ))}
      </div>
      {a.meanMs !== null && Math.abs(a.meanMs) >= 8 && (
        <button
          className="link-btn"
          onClick={() => onCalibrate(calibrationMs + a.meanMs!)}
          title="If you were playing in time but your setup adds delay, count this as latency from now on"
        >
          Count {Math.abs(a.meanMs)} ms as latency
        </button>
      )}
      {calibrationMs !== 0 && (
        <p className="insp-hint">
          Allowing {Math.abs(calibrationMs)} ms of latency.{" "}
          <button className="link-btn inline" onClick={() => onCalibrate(0)}>
            Reset
          </button>
        </p>
      )}
    </div>
  );
}
