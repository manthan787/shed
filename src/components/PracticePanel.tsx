import { timingSummary, type Assessment } from "../lib/assess";
import type { Lick, Take } from "../lib/licks";
import { passesToNextStep, trainerSpeed, type TrainerSettings } from "../lib/trainer";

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
  onClose: () => void;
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
        </section>

        <section className="pr-section">
          <SpeedTrainer {...p} />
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

function SpeedTrainer(p: Props) {
  const t = p.trainer;
  const set = (patch: Partial<TrainerSettings>) => p.onTrainerChange({ ...t, ...patch });
  const next = passesToNextStep(t, p.trainerPasses);
  return (
    <div className={`trainer ${p.trainerOn ? "on" : ""}`}>
      <div className="trainer-head">
        <h3>Speed trainer</h3>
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
              : `Pass ${p.trainerPasses + 1} at ${Math.round(trainerSpeed(t, p.trainerPasses) * 100)}%. Next step in ${next} ${next === 1 ? "pass" : "passes"}.`}
      </p>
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
