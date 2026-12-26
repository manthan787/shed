/**
 * Browser preview: lets you work on the UI with `pnpm dev` in a normal
 * browser, without the Rust backend. A fake engine answers the Tauri
 * commands and emits playback events. Only loaded in development.
 *
 * Open http://localhost:1420/?demo to start with a demo track loaded.
 */
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";

const DEMO_PATH = "/demo/Blue in Green (demo).mp3";

function fakePeaks(duration: number, pps: number): number[] {
  const n = Math.floor(duration * pps);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const t = i / pps;
    const phrase = 0.55 + 0.35 * Math.sin(t * 0.21) * Math.sin(t * 0.047 + 1);
    const beat = 0.6 + 0.4 * Math.abs(Math.sin(t * Math.PI * 2.1));
    out[i] = Math.min(1, Math.max(0.03, phrase * beat * (0.75 + 0.25 * Math.random())));
  }
  return out;
}

/** A plausible "what's sounding" picture: a D-minor-ish voicing plus overtones. */
function fakeKeys(t: number): number[] {
  const keys = new Array(88).fill(0);
  const chord = Math.floor(t / 4) % 2 === 0 ? [38, 50, 53, 57, 60, 64] : [36, 48, 52, 55, 59, 62];
  for (const n of chord) {
    const i = n - 21;
    keys[i] = Math.max(keys[i], 0.85 + 0.15 * Math.sin(t * 3 + n));
    if (keys[i + 12] !== undefined) keys[i + 12] = Math.max(keys[i + 12], 0.35);
    if (keys[i + 19] !== undefined) keys[i + 19] = Math.max(keys[i + 19], 0.2);
  }
  return keys;
}

/** A synthetic "piano" signal: decaying notes every 0.4 s, so transients show when zoomed. */
function fakeSample(t: number): number {
  const beat = 0.4;
  const k = Math.floor(t / beat);
  const dt = t - k * beat;
  const f = 110 * Math.pow(2, ((k * 5) % 24) / 12);
  const env = Math.exp(-dt * 6) * (0.35 + 0.25 * Math.sin(k * 1.7) ** 2);
  const prev = Math.exp(-(dt + beat) * 6) * 0.3;
  return env * (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t)) + prev * Math.sin(2 * Math.PI * f * 0.75 * t);
}

function fakeWaveform(start: number, end: number, columns: number) {
  const rate = 48000;
  const frames = Math.round((end - start) * rate);
  if (frames <= columns) {
    const first = Math.max(0, Math.floor(start * rate) - 1);
    const samples = Array.from({ length: frames + 2 }, (_, i) => fakeSample((first + i) / rate));
    return { kind: "samples", first, samples, sampleRate: rate };
  }
  const min: number[] = [], max: number[] = [], rms: number[] = [];
  const per = (end - start) / columns;
  const probes = Math.min(96, Math.max(8, Math.round(per * rate)));
  for (let c = 0; c < columns; c++) {
    let lo = 1, hi = -1, sq = 0;
    for (let j = 0; j < probes; j++) {
      const v = fakeSample(start + c * per + (j / probes) * per);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
      sq += v * v;
    }
    min.push(lo);
    max.push(hi);
    rms.push(Math.sqrt(sq / probes));
  }
  return { kind: "columns", min, max, rms };
}

function demoLicks() {
  const n = (pitch: number, start: number, len: number) => ({ pitch, start, end: start + len, velocity: 92 });
  // A swung Dm line on the demo grid (112 BPM from 9.4 s): bar 25 starts
  // at 60.83 s. Long-short eighths at about 64% swing, then a quarter.
  const beat = 60 / 112;
  const bar = 9.4 + 24 * 4 * beat;
  const line = [69, 67, 65, 64, 62, 61, 62, 65, 69, 72, 71, 70, 69, 65, 67, 64];
  const notes = line.map((p, i) => {
    const b = Math.floor((i + 1) / 2);
    const off = (i + 1) % 2 === 1 ? 0.64 : 0;
    const start = bar + (b + off) * beat + (i % 3 === 0 ? 0.008 : -0.006);
    return n(p, start, (off ? 0.3 : 0.55) * beat);
  });
  notes.push(n(62, bar + 8.64 * beat, 1.3 * beat));
  const mk = (id: string, title: string, collection: string, tags: string[], region: { start: number; end: number }, ns: typeof notes) => ({
    schema: 1, id, title, collection, tags, createdAt: "2026-12-20T10:00:00Z", updatedAt: "2026-12-2" + id.length + "T10:00:00Z",
    song: { path: DEMO_PATH, title: "Blue in Green (demo)", source: "file" }, region, notes: ns, recordedSpeed: 0.6,
  });
  return [
    mk("lick-a", "Bill's descending line", "Bill Evans", ["descending", "Dm"], { start: bar - 0.1, end: bar + 10.2 * beat }, notes),
    mk("lick-b", "Chromatic approach", "Bill Evans", ["enclosure"], { start: 101.2, end: 103.6 }, notes.map((x) => ({ ...x, start: x.start + 39.85, end: x.end + 39.85 }))),
    mk("lick-c", "Turnaround idea", "ii–V–I", ["turnaround"], { start: 150, end: 152.5 }, notes.map((x) => ({ ...x, start: x.start + 88.65, end: x.end + 88.65 }))),
  ];
}

let micSince: number | null = null;
let ytdlpReady = false;

export function installBrowserMock() {
  mockWindows("main");

  const state = { position: 0, playing: false, speed: 1, duration: 0, loop: null as [number, number] | null };
  let lastTick = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (state.playing) {
      state.position += ((now - lastTick) / 1000) * state.speed;
      if (state.loop && state.position >= state.loop[1]) state.position = state.loop[0];
      if (state.position >= state.duration) {
        state.position = state.duration;
        state.playing = false;
      }
    }
    lastTick = now;
    emit("playback", { position: state.position, playing: state.playing, keys: fakeKeys(state.position) });
  }, 33);

  mockIPC(
    (cmd, args) => {
      const a = args as Record<string, unknown>;
      switch (cmd) {
        case "load_track": {
          const path = String(a.path);
          state.duration = 337;
          state.position = 0;
          state.playing = false;
          return {
            path,
            name: path.split("/").pop()!.replace(/\.[^.]+$/, ""),
            duration: state.duration,
            sourceSampleRate: 44100,
            sourceChannels: 2,
            peaks: fakePeaks(state.duration, 100),
            rms: fakePeaks(state.duration, 100).map((p) => p * 0.42),
            peaksPerSecond: 100,
          };
        }
        case "play":
          state.playing = true;
          return;
        case "pause":
          state.playing = false;
          return;
        case "seek":
          state.position = Number(a.seconds);
          return;
        case "set_speed":
          state.speed = Number(a.speed);
          return;
        case "set_loop":
          state.loop = (a.region as [number, number] | null) ?? null;
          return;
        case "engine_status":
          return 48000;
        case "spectrogram":
          return fakeSpectrogram(Number(a.start), Number(a.end), Number(a.columns));
        case "waveform":
          return fakeWaveform(Number(a.start), Number(a.end), Number(a.columns));
        case "source_time":
          return state.position;
        case "detect_tempo": {
          const start = Number(a.start);
          const end = Number(a.end);
          const p = 60 / 112;
          const beats: number[] = [];
          for (let t = 9.4 + Math.ceil((start - 9.4) / p) * p; t < end; t += p) beats.push(t);
          return { bpm: 112.2, beats, confidence: 0.46 };
        }
        case "note_on":
        case "note_off":
          return state.position;
        case "open_external":
          return null;
        case "drive_status":
          return { configured: true, connected: false, email: "", lastSync: 0 };
        case "drive_connect":
        case "drive_set_client":
          return { configured: true, connected: true, email: "you@gmail.com", lastSync: Math.floor(Date.now() / 1000) };
        case "drive_sync":
          return { uploaded: 0, downloaded: 0, deleted: 0, status: { configured: true, connected: true, email: "you@gmail.com", lastSync: Math.floor(Date.now() / 1000) } };
        case "drive_disconnect":
          return { configured: true, connected: false, email: "", lastSync: 0 };
        case "songs_list":
          return [];
        case "song_save":
        case "song_delete":
          return null;
        case "data_location":
        case "set_data_location":
          return "/Users/you/Music/Shed";
        case "paths_exist":
          return ((args as { paths: string[] }).paths ?? []).map(() => true);
        case "start_listening":
          micSince = state.position;
          return null;
        case "listening_level":
          return micSince === null ? null : 0.15 + Math.random() * 0.4;
        case "stop_listening": {
          // Play back lick A as if heard: a little late, one note without a clear pitch.
          micSince = null;
          return demoLicks()[0].notes.map((n, i) => ({
            start: n.start + 0.025 + ((i * 5) % 7) * 0.004,
            end: n.end,
            pitch: i === 6 ? null : n.pitch,
            velocity: n.velocity,
            pass: 0,
          }));
        }
        case "chroma": {
          // A ii–V–I–VI loop in C, two chords a bar.
          const prog = [[2, 5, 9, 0], [7, 11, 2, 5], [0, 4, 7, 11], [9, 1, 4, 7]];
          const spans = (args as { spans: [number, number][] }).spans;
          return spans.map((_, i) => {
            const pcs = prog[i % 4];
            return {
              treble: Array.from({ length: 12 }, (_, k) => (pcs.includes(k) ? 1 : 0.1)),
              bass: Array.from({ length: 12 }, (_, k) => (k === pcs[0] ? 1 : 0.05)),
            };
          });
        }
        case "library_list":
          return demoLicks();
        case "library_location":
          return "~/Music/Shed/Licks";
        case "midi_devices":
          return ["Digital Piano"];
        case "import_status":
          return new URLSearchParams(location.search).has("noytdlp") && !ytdlpReady
            ? { ytdlpVersion: null, ffmpeg: false, canSetup: true }
            : { ytdlpVersion: "2026.12.12", ffmpeg: true, canSetup: true };
        case "import_setup":
          return new Promise((r) =>
            setTimeout(() => {
              ytdlpReady = true;
              r({ ytdlpVersion: "2026.12.12", ffmpeg: false, canSetup: true });
            }, 4000),
          );
        case "resolve_link":
          return {
            source: "spotify",
            spotify: { title: "So What", artists: "Miles Davis, John Coltrane, Cannonball Adderley, Bill Evans", album: "Kind of Blue", duration: 563 },
            candidates: [
              { id: "a", title: "Miles Davis - So What (Official Audio)", channel: "Miles Davis", duration: 564, url: "" },
              { id: "b", title: "Miles Davis - So What (Official Video)", channel: "Miles Davis", duration: 547, url: "" },
              { id: "c", title: "So What - Kind of Blue 50th anniversary", channel: "Jazz Archive", duration: 273, url: "" },
            ],
            best: 0,
          };
        case "download_audio": {
          for (let p = 0; p <= 100; p += 10) {
            setTimeout(() => emit("import-progress", { percent: p }), p * 15);
          }
          return new Promise((r) => setTimeout(() => r({ path: DEMO_PATH, title: "So What" }), 1700));
        }
        case "plugin:dialog|open":
          return DEMO_PATH;
        default:
          return;
      }
    },
    { shouldMockEvents: true },
  );
}

/** Simulate a chord held on a MIDI keyboard (for screenshots of the demo). */
export function holdDemoChord() {
  setTimeout(() => {
    for (const note of [50, 53, 57, 60, 64]) emit("midi", { kind: "noteOn", note, velocity: 90 });
  }, 600);
}

/** Seed a demo session so the preview shows markers, a loop and a tempo map. */
export function seedDemo(opts: { grid?: boolean; takes?: boolean; practice?: boolean; chords?: boolean; voicings?: boolean } = {}): string {
  const key = `shed:session:${DEMO_PATH}`;
  if (!localStorage.getItem(key)) {
    const m = (time: number, label: string) => ({ id: crypto.randomUUID(), time, label });
    localStorage.setItem(
      key,
      JSON.stringify({
        markers: [m(0, "Intro"), m(9.4, "Head"), m(52.1, "Piano solo ch. 1"), m(96.8, "Piano solo ch. 2"), m(141.2, "Trumpet solo"), m(287.5, "Out head")],
        loop: { start: 61.35, end: 64.9 },
        loopEnabled: true,
        speed: 0.6,
        semitones: 0,
        cents: -12,
        // Rubato intro with no grid, the head in 4/4, a 3/4 section later.
        // Without a tempo: as if detection already ran and found nothing.
        tempoChecked: opts.grid === false,
        grid:
          opts.grid === false
            ? []
            : [
                { id: "g1", start: 9.4, bpm: 112, beats: 4, unit: 4 },
                { id: "g2", start: 141.2, bpm: 168, beats: 3, unit: 4 },
              ],
      }),
    );
  }
  if (opts.takes) {
    // Three takes over the head: two passes of the same phrase and one later.
    const s = JSON.parse(localStorage.getItem(key)!);
    const beat = 60 / 112;
    const bar = (b: number) => 9.4 + (b - 1) * 4 * beat;
    const phrase = (start: number, shift: number) =>
      [62, 65, 69, 72, 71, 69, 67, 65, 64, 62].map((p, i) => ({ pitch: p + shift, start: start + i * beat * 0.5 + (i % 2 ? 0.06 : 0), end: start + i * beat * 0.5 + beat * 0.4, velocity: 70 + ((i * 13) % 50) }));
    s.takes = [
      { id: "t1", index: 1, notes: phrase(bar(2), 0), speed: 0.75 },
      { id: "t2", index: 2, notes: phrase(bar(2), 2), speed: 0.75 },
      { id: "t3", index: 3, notes: phrase(bar(5), -3), speed: 0.75 },
    ];
    s.selectedTake = "t2";
    s.loop = null;
    s.loopEnabled = false;
    localStorage.setItem(key, JSON.stringify(s));
  }
  if (opts.voicings) {
    // Comping a ii–V–I with rootless voicings under a melody, two bars a chord pair.
    const s = JSON.parse(localStorage.getItem(key)!);
    const beat = 60 / 112;
    const t0 = 9.4 + 12 * 4 * beat;
    const notes: { pitch: number; start: number; end: number; velocity: number }[] = [];
    const chord = (at: number, len: number, ps: number[]) => ps.forEach((pitch, i) => notes.push({ pitch, start: t0 + at * beat + i * 0.008, end: t0 + (at + len) * beat - 0.05, velocity: 64 }));
    chord(0, 4, [38, 53, 57, 60, 64]); // Dm9
    chord(4, 2, [43, 53, 59, 64]); // G13
    chord(6, 2, [43, 53, 56, 63]); // G7♭13♭9-ish
    chord(8, 8, [36, 52, 55, 59, 62]); // Cmaj9
    [77, 76, 74, 72, 71, 72, 74, 67, 76].forEach((pitch, i) => {
      const at = [0, 1, 1.5, 2, 3, 4, 5, 6, 8][i];
      notes.push({ pitch, start: t0 + at * beat + 0.02, end: t0 + (at + (i === 8 ? 4 : 0.45)) * beat, velocity: 90 });
    });
    s.takes = [{ id: "v1", index: 1, notes, speed: 0.75 }];
    s.selectedTake = "v1";
    s.loop = null;
    s.loopEnabled = false;
    localStorage.setItem(key, JSON.stringify(s));
  }
  if (opts.chords) {
    // Two chords a bar over bars 25–27 of the demo grid.
    const s = JSON.parse(localStorage.getItem(key)!);
    const beat = 60 / 112;
    const bar = (b: number) => 9.4 + (b - 1) * 4 * beat;
    if (opts.voicings) {
      // The voicing take's ii–V–I, as "Name the chords I played" gives it.
      const names: [number, string][] = [[0, "Dm9"], [4, "G13"], [6, "G7♭13"], [8, "Cmaj9"]];
      s.chords = names.map(([b, name], i) => ({ id: `v${i}`, time: bar(13) + b * beat, name }));
    } else {
      const names = ["Dm9", "G7♭9", "Cmaj7", "A7/C♯", "Dm7", "G13"];
      s.chords = names.map((name, i) => ({ id: `c${i}`, time: bar(25 + Math.floor(i / 2)) + (i % 2) * 2 * beat, name }));
    }
    localStorage.setItem(key, JSON.stringify(s));
  }
  if (opts.practice) {
    // A pass over lick-a: a touch late overall, one wrong note, one missed, one rushed.
    const s = JSON.parse(localStorage.getItem(key)!);
    const ref = demoLicks()[0].notes;
    const played = ref
      .map((x, i) => ({ ...x, start: x.start + 0.018 + ((i * 7) % 5) * 0.006, end: x.end + 0.02 }))
      .filter((_, i) => i !== 9)
      .map((x, i) => (i === 4 ? { ...x, pitch: x.pitch + 1 } : i === 12 ? { ...x, start: x.start - 0.085 } : x));
    // The same lick in a few more keys (around the circle of fourths): stronger in some than others.
    const inKey = (drop: number[]) => ref.filter((_, i) => !drop.includes(i)).map((x) => ({ ...x, start: x.start + 0.012 }));
    s.takes = [
      { id: "p1", index: 1, notes: played, speed: 0.6, semitones: 0 },
      { id: "p2", index: 2, notes: inKey([]), speed: 0.6, semitones: 5 },
      { id: "p3", index: 3, notes: inKey([2, 5, 8, 11]), speed: 0.6, semitones: -2 },
      { id: "p4", index: 4, notes: inKey([1, 3, 4, 6, 7, 9, 10]), speed: 0.6, semitones: 3 },
    ];
    s.selectedTake = "p1";
    localStorage.setItem(key, JSON.stringify(s));
  }
  return DEMO_PATH;
}

/** Fill the song list for previews of the home screen. */
export function seedSongs() {
  seedDemo();
  const day = 86400000;
  const now = Date.now();
  const m = (time: number, label: string, color?: number) => ({ id: crypto.randomUUID(), time, label, color });
  const take = (n: number) => ({ id: crypto.randomUUID(), index: n, notes: [], speed: 0.75 });
  const songs: { path: string; meta: object | null; ago: number; duration: number; session: object }[] = [
    {
      path: "/Music/Shed/Kiefer - Superhero.m4a",
      meta: { title: "Superhero", artist: "Kiefer", source: "youtube" },
      ago: 0.1,
      duration: 166,
      session: { markers: [m(0, "Intro"), m(22, "A"), m(66, "B"), m(110, "Keys solo"), m(148, "Out")], grid: [{ id: "a", start: 0.08, bpm: 89, beats: 4, unit: 4 }], takes: [take(1), take(2), take(3)] },
    },
    { path: DEMO_PATH, meta: { title: "Blue in Green (demo)", source: "file" }, ago: 0.6, duration: 337, session: {} },
    {
      path: "/Music/Shed/Waltz for Debby.flac",
      meta: { title: "Waltz for Debby", artist: "Bill Evans Trio", source: "file" },
      ago: 1.2,
      duration: 418,
      session: { markers: [m(0, "Rubato intro", 6), m(44, "Head", 5), m(120, "Piano solo", 1), m(260, "Bass solo", 3), m(330, "Head out", 5)], grid: [{ id: "a", start: 44, bpm: 204, beats: 3, unit: 4 }, { id: "b", start: 120, bpm: 204, beats: 4, unit: 4 }], takes: [take(1)] },
    },
    {
      path: "/Music/Shed/Stella by Starlight.mp3",
      meta: { title: "Stella by Starlight", artist: "Keith Jarrett Trio", source: "spotify" },
      ago: 4,
      duration: 702,
      session: { markers: [m(0, "Intro"), m(70, "Head"), m(170, "Piano solo"), m(560, "Head out")], grid: [{ id: "a", start: 70, bpm: 152, beats: 4, unit: 4 }], takes: [] },
    },
    { path: "/Music/Shed/Footprints (live).wav", meta: { title: "Footprints (live)", artist: "Wayne Shorter Quartet", source: "youtube" }, ago: 9, duration: 1104, session: { markers: [m(0, "Head"), m(96, "Sax"), m(500, "Piano")], grid: [] } },
    { path: "/Music/Shed/practice-loop-03.aiff", meta: null, ago: 31, duration: 92, session: {} },
  ];
  for (const s of songs) {
    if (s.meta) localStorage.setItem(`shed:meta:${s.path}`, JSON.stringify(s.meta));
    if (s.path !== DEMO_PATH) localStorage.setItem(`shed:session:${s.path}`, JSON.stringify(s.session));
  }
  localStorage.setItem(
    "shed:songs",
    JSON.stringify(songs.map((s) => ({ path: s.path, addedAt: now - (s.ago + 20) * day, openedAt: now - s.ago * day, duration: s.duration }))),
  );
}

/** A made-up spectrogram for the preview: a walking bass, chord tones and a melody with overtones. */
function fakeSpectrogram(start: number, end: number, columns: number): ArrayBuffer {
  const ROWS = 88 * 3;
  const out = new Uint8Array(ROWS * columns);
  const beat = 60 / 112;
  const melody = [72, 74, 76, 79, 77, 76, 74, 71, 72, 69, 67, 69];
  const bass = [41, 43, 45, 46, 48, 46, 45, 43];
  const chords = [[57, 60, 64], [55, 59, 62], [53, 57, 60], [52, 55, 59]];
  const put = (c: number, midi: number, level: number) => {
    for (let h = 1; h <= 5; h++) {
      const m = midi + 12 * Math.log2(h);
      const row = Math.round((m - 21) * 3 + 1);
      for (const [dr, k] of [[0, 1], [-1, 0.55], [1, 0.55]] as const) {
        const r = row + dr;
        if (r < 0 || r >= ROWS) continue;
        const v = Math.min(255, level * k * (1 / Math.sqrt(h)));
        const i = r * columns + c;
        out[i] = Math.max(out[i], v);
      }
    }
  };
  for (let c = 0; c < columns; c++) {
    const t = start + ((c + 0.5) / columns) * (end - start);
    const b = Math.floor(t / beat);
    const inBeat = (t / beat) % 1;
    const decay = Math.exp(-inBeat * 1.4);
    for (let r = 0; r < ROWS; r++) out[r * columns + c] = Math.max(out[r * columns + c], 20 + ((r * 7 + c * 13) % 23));
    put(c, bass[b % bass.length], 150 + 90 * decay);
    for (const p of chords[Math.floor(b / 4) % chords.length]) put(c, p, 110 + 60 * Math.exp(-((t / beat) % 4) * 0.6));
    const e = Math.floor((t / beat) * 2);
    if (e % 16 < 12) put(c, melody[e % melody.length], 170 + 85 * Math.exp(-((t / beat) * 2 % 1) * 2));
  }
  return out.buffer;
}

/** Dev previews: play notes as if from a MIDI keyboard, e.g. `__shedMidi(60, 64, 67)` for a chord. */
if (typeof window !== "undefined") {
  (window as unknown as { __shedMidi: (...notes: number[]) => void }).__shedMidi = (...notes) => {
    for (const note of notes) emit("midi", { kind: "noteOn", note, velocity: 90 });
    setTimeout(() => notes.forEach((note) => emit("midi", { kind: "noteOff", note, velocity: 0 })), 200);
  };
}
