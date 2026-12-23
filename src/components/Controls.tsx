interface Props {
  speed: number;
  semitones: number;
  cents: number;
  volume: number;
  onSpeed: (v: number) => void;
  onSemitones: (v: number) => void;
  onCents: (v: number) => void;
  onVolume: (v: number) => void;
}

const SPEED_PRESETS = [0.5, 0.6, 0.75, 0.9, 1];

export function Controls(p: Props) {
  const pct = Math.round(p.speed * 100);
  return (
    <div className="controls">
      <section className="control">
        <header>
          <span className="label">Speed</span>
          <span className="value">{pct}%</span>
        </header>
        <input
          type="range"
          min={25}
          max={150}
          step={1}
          value={pct}
          onChange={(e) => p.onSpeed(Number(e.target.value) / 100)}
          onDoubleClick={() => p.onSpeed(1)}
        />
        <div className="chips">
          {SPEED_PRESETS.map((s) => (
            <button
              key={s}
              className={`chip ${Math.abs(p.speed - s) < 0.001 ? "active" : ""}`}
              onClick={() => p.onSpeed(s)}
            >
              {Math.round(s * 100)}
            </button>
          ))}
        </div>
      </section>

      <section className="control">
        <header>
          <span className="label">Transpose</span>
          <span className="value">
            {p.semitones > 0 ? "+" : ""}
            {p.semitones} st
          </span>
        </header>
        <div className="stepper">
          <button onClick={() => p.onSemitones(Math.max(-12, p.semitones - 1))} title="Down a semitone (-)">
            −
          </button>
          <input
            type="range"
            min={-12}
            max={12}
            step={1}
            value={p.semitones}
            onChange={(e) => p.onSemitones(Number(e.target.value))}
            onDoubleClick={() => p.onSemitones(0)}
          />
          <button onClick={() => p.onSemitones(Math.min(12, p.semitones + 1))} title="Up a semitone (=)">
            +
          </button>
        </div>
        <p className="hint">Hear a passage in a friendlier key.</p>
      </section>

      <section className="control">
        <header>
          <span className="label">Fine tune</span>
          <span className="value">
            {p.cents > 0 ? "+" : ""}
            {p.cents}¢
          </span>
        </header>
        <input
          type="range"
          min={-50}
          max={50}
          step={1}
          value={p.cents}
          onChange={(e) => p.onCents(Number(e.target.value))}
          onDoubleClick={() => p.onCents(0)}
        />
        <p className="hint">Match old records that aren’t at A=440.</p>
      </section>

      <section className="control">
        <header>
          <span className="label">Volume</span>
          <span className="value">{Math.round(p.volume * 100)}%</span>
        </header>
        <input
          type="range"
          min={0}
          max={150}
          step={1}
          value={Math.round(p.volume * 100)}
          onChange={(e) => p.onVolume(Number(e.target.value) / 100)}
          onDoubleClick={() => p.onVolume(1)}
        />
      </section>
    </div>
  );
}
