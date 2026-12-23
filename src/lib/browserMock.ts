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
        case "midi_devices":
          return ["Digital Piano"];
        case "import_status":
          return { ytdlpVersion: "2026.12.12", ffmpeg: true };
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

/** Seed a demo session so the preview shows markers and a loop. */
/** Simulate a chord held on a MIDI keyboard (for screenshots of the demo). */
export function holdDemoChord() {
  setTimeout(() => {
    for (const note of [50, 53, 57, 60, 64]) emit("midi", { kind: "noteOn", note, velocity: 90 });
  }, 600);
}

export function seedDemo(): string {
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
      }),
    );
  }
  return DEMO_PATH;
}
