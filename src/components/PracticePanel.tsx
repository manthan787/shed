import { timingSummary, type Assessment } from "../lib/assess";
import type { Lick, Take } from "../lib/licks";
import { keyPlan, passesToNextKey, passesToNextStep, trainerSpeed, type KeyOrder, type TrainerSettings } from "../lib/trainer";
import { keyName, transposeFifths, type Key } from "../lib/keys";

interface Props {
  /** Licks saved from this song. */
  licks: Lick[];
  takes: Take[];
  selectedTake: string | null;
  assessments: Map<string, { lick: Lick; result: Assessment }>;
  recording: boolean;
  onPractise: (l: Lick) => void;
  onStopPractice: () => void;
  onSelectTake: (id: string) => void;
  calibrationMs: number;
  onCalibrate: (ms: number) => void;
  trainer: TrainerSettings;
  trainerOn: boolean;
  trainerPasses: number;
  hasCycle: boolean;
  onTrainerChange: (t: TrainerSettings) => void;
  onTrainerToggle: () => void;
  /** Keys routine running: the current offset from the record's key, and which of the 12 it is. */
  routineKey: number | null;
  keyStepIndex: number | null;
  /** The song's key, to name the keys (null: offsets instead). */
  homeKey: Key | null;
  onClose: () => void;
}

/** A key's name `offset` half steps from the record's, or the offset itself. */
function keyLabel(home: Key | null, offset: number): string {
  if (!home) return offset === 0 ? "Original" : `${offset > 0 ? "+" : "−"}${Math.abs(offset)}`;
  // Chart style: "Dm", "E♭", "F♯m".
  return keyName({ fifths: transposeFifths(home.fifths, offset), minor: home.minor })
    .replace("#", "♯")
    .replace(/ minor$/, "m")
    .replace(/ major$/, "");
}

/** The practice side panel: speed trainer, licks to practise, and how the last take went. */
export function PracticePanel(p: Props) {
  const selected = p.selectedTake ? p.assessments.get(p.selectedTake) : undefined;
  return (
    <aside className="library practice">
      <div className="lib-head">
        <h2>Practice</h2>
        <button className="tool icon-only" onClick={p.onClose} title="Hide practice (P)">
          ×
        </button>
      </div>
      <div className="practice-body">
        <section className="pr-section">
          <h3>Licks in this song</h3>
          {p.licks.length === 0 ? (
            <p className="insp-hint">Save a take as a lick, then practise it here: Shed cycles it while you play and scores every pass.</p>
          ) : (
            <ul className="pr-licks">
              {p.licks.map((l) => {
                const scored = p.takes.filter((t) => p.assessments.get(t.id)?.lick.id === l.id).map((t) => ({ t, a: p.assessments.get(t.id)!.result }));
                const last = scored[scored.length - 1];
                const best = scored.reduce<number | null>((b, s) => Math.max(b ?? 0, s.a.hits), null);
                return (
                  <li key={l.id}>
                    <div className="pr-lick-text">
                      <strong>{l.title}</strong>
                      <small>
                        {last
                          ? `Last ${last.a.hits}/${l.notes.length}${best !== null && best > last.a.hits ? `, best ${best}` : ""}, ${scored.length} ${scored.length === 1 ? "pass" : "passes"}`
                          : `${l.notes.length} notes, not practised yet`}
                      </small>
                    </div>
                    <button className={last ? "" : "primary"} onClick={() => p.onPractise(l)} disabled={p.recording}>
                      Practise
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {p.recording && (
            <button className="practice-stop" onClick={p.onStopPractice}>
              <span className="rec-dot live" aria-hidden /> Stop recording
            </button>
          )}
        </section>

        <section className="pr-section">
          <h3>How it went</h3>
          {selected ? (
            <AssessmentCard {...selected} calibrationMs={p.calibrationMs} onCalibrate={p.onCalibrate} />
          ) : (
            <p className="insp-hint">Record over a saved lick and each pass is scored here, note by note.</p>
          )}
          {selected && <PassStrip {...p} lickId={selected.lick.id} />}
          {selected && <KeyGrid {...p} lickId={selected.lick.id} />}
        </section>

        <section className="pr-section">
          <Routine {...p} />
        </section>
      </div>
    </aside>
  );
}

/** Every pass over the same lick, as small bars: click one to see it. */
function PassStrip(p: Props & { lickId: string }) {
  const passes = p.takes.filter((t) => p.assessments.get(t.id)?.lick.id === p.lickId);
  if (passes.length < 2) return null;
  return (
    <div className="pass-strip" aria-label="Passes">
      {passes.map((t) => {
        const { lick, result } = p.assessments.get(t.id)!;
        const frac = result.hits / Math.max(1, lick.notes.length);
        return (
          <button
            key={t.id}
            className={t.id === p.selectedTake ? "on" : ""}
            onClick={() => p.onSelectTake(t.id)}
            title={`Take ${t.index}: ${result.hits}/${lick.notes.length}, ${timingSummary(result)}`}
          >
            <i style={{ height: `${Math.max(8, frac * 100)}%` }} />
          </button>
        );
      })}
    </div>
  );
}

/** A percentage field: typed as whole percents, stored as fractions. */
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

const ORDERS: { id: KeyOrder; label: string }[] = [
  { id: "fourths", label: "Circle of fourths" },
  { id: "chromatic", label: "Half steps" },
  { id: "random", label: "Random" },
];

/** Routines over the cycle: a speed ladder, or the lick through all 12 keys. */
function Routine(p: Props) {
  const t = p.trainer;
  const mode = t.mode ?? "speed";
  const set = (patch: Partial<TrainerSettings>) => p.onTrainerChange({ ...t, ...patch });
  const next = passesToNextStep(t, p.trainerPasses);
  const nextKey = passesToNextKey(t, p.trainerPasses);
  const keyEvery = t.keyEvery ?? 2;
  return (
    <div className={`trainer ${p.trainerOn ? "on" : ""}`}>
      <div className="trainer-head">
        <h3>Routine</h3>
        <button className={p.trainerOn ? "on" : ""} onClick={p.onTrainerToggle} disabled={!p.hasCycle && !p.trainerOn}>
          {p.trainerOn ? "Stop" : "Start"}
        </button>
      </div>
      <div className="segmented routine-mode" role="radiogroup" aria-label="Routine">
        {(
          [
            ["speed", "Speed ladder"],
            ["keys", "All 12 keys"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} role="radio" aria-checked={mode === id} className={mode === id ? "on" : ""} disabled={p.trainerOn} onClick={() => set({ mode: id })}>
            {label}
          </button>
        ))}
      </div>
      {mode === "speed" ? (
        <div className="trainer-form">
          From <Pct label="Start speed" value={t.from} min={25} max={150} onChange={(from) => set({ from })} />% to{" "}
          <Pct label="Target speed" value={t.to} min={25} max={150} onChange={(to) => set({ to })} />%, up{" "}
          <Pct label="Step" value={t.step} min={1} max={25} onChange={(step) => set({ step })} />% every{" "}
          <Passes value={t.every} onChange={(every) => set({ every })} /> {t.every === 1 ? "pass" : "passes"}.
        </div>
      ) : (
        <div className="trainer-form">
          <select value={t.keyOrder ?? "fourths"} onChange={(e) => set({ keyOrder: e.target.value as KeyOrder })} disabled={p.trainerOn} aria-label="Order of keys">
            {ORDERS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          , <Passes value={keyEvery} onChange={(keyEvery) => set({ keyEvery })} /> {keyEvery === 1 ? "pass" : "passes"} in each key.
        </div>
      )}
      <p className="insp-hint">
        {!p.hasCycle
          ? mode === "speed"
            ? "Set a cycle first: the speed goes up each time it comes round."
            : "Set a cycle first (or press Practise on a lick): the record moves to a new key every few passes."
          : !p.trainerOn
            ? mode === "speed"
              ? "Starts the cycle at the first speed."
              : "Plays along with the record itself, transposed. Your takes are scored in every key."
            : mode === "speed"
              ? next === null
                ? `Done: at ${Math.round(trainerSpeed(t, p.trainerPasses) * 100)}% after ${p.trainerPasses} passes.`
                : `Pass ${p.trainerPasses + 1} at ${Math.round(trainerSpeed(t, p.trainerPasses) * 100)}%. Next step in ${next} ${next === 1 ? "pass" : "passes"}.`
              : p.keyStepIndex !== null && p.routineKey !== null
                ? `Key ${p.keyStepIndex + 1} of 12: ${keyLabel(p.homeKey, p.routineKey)}. ${nextKey === 1 ? "Next key after this pass." : `Next key in ${nextKey} passes.`}`
                : "Done."}
      </p>
    </div>
  );
}

function Passes({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      className="trainer-num"
      type="number"
      aria-label="Passes per step"
      min={1}
      max={16}
      value={value}
      onChange={(e) => onChange(Math.min(16, Math.max(1, Math.round(Number(e.target.value) || 1))))}
    />
  );
}

/**
 * The lick in every key you've played it in: the best pass in each, round
 * the circle of fourths. Shows which keys need work.
 */
function KeyGrid(p: Props & { lickId: string }) {
  const scored = p.takes.filter((t) => p.assessments.get(t.id)?.lick.id === p.lickId);
  const keysPlayed = new Set(scored.map((t) => (((t.semitones ?? 0) % 12) + 12) % 12));
  if (keysPlayed.size < 2 && (p.trainer.mode ?? "speed") !== "keys") return null;
  const total = p.assessments.get(scored[0]?.id ?? "")?.lick.notes.length ?? 1;
  const best = new Map<number, number>();
  for (const t of scored) {
    const k = (((t.semitones ?? 0) % 12) + 12) % 12;
    best.set(k, Math.max(best.get(k) ?? 0, p.assessments.get(t.id)!.result.hits));
  }
  const current = p.routineKey === null ? null : ((p.routineKey % 12) + 12) % 12;
  return (
    <div className="key-grid" aria-label="Best pass in each key">
      {keyPlan("fourths").map((offset) => {
        const k = ((offset % 12) + 12) % 12;
        const hits = best.get(k);
        const frac = hits === undefined ? null : hits / Math.max(1, total);
        return (
          <span
            key={k}
            className={`${frac === null ? "none" : frac >= 0.9 ? "good" : frac >= 0.6 ? "close" : "off"} ${current === k ? "now" : ""}`}
            title={hits === undefined ? `${keyLabel(p.homeKey, offset)}: not played yet` : `${keyLabel(p.homeKey, offset)}: best ${hits}/${total}`}
          >
            <b>{keyLabel(p.homeKey, offset)}</b>
            <small>{hits === undefined ? "–" : `${hits}/${total}`}</small>
          </span>
        );
      })}
    </div>
  );
}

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
        <button className="link-btn" onClick={() => onCalibrate(calibrationMs + a.meanMs!)} title="If you were playing in time but your setup adds delay, count this as latency from now on">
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
