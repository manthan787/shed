import { invoke } from "@tauri-apps/api/core";

/** A loaded track, as returned by the Rust engine. */
export interface Track {
  path: string;
  name: string;
  duration: number;
  sourceSampleRate: number;
  sourceChannels: number;
  /** Peak amplitudes (0..1), `peaksPerSecond` per second. */
  peaks: number[];
  peaksPerSecond: number;
}

export interface PlaybackEvent {
  position: number;
  playing: boolean;
}

/** Typed wrappers around the Tauri commands in `src-tauri/src/lib.rs`. */
export const engine = {
  load: (path: string) => invoke<Track>("load_track", { path }),
  play: () => invoke<void>("play"),
  pause: () => invoke<void>("pause"),
  seek: (seconds: number) => invoke<void>("seek", { seconds }),
  setSpeed: (speed: number) => invoke<void>("set_speed", { speed }),
  setPitch: (semitones: number) => invoke<void>("set_pitch", { semitones }),
  setVolume: (volume: number) => invoke<void>("set_volume", { volume }),
  setLoop: (region: [number, number] | null) => invoke<void>("set_loop", { region }),
  status: () => invoke<number>("engine_status"),
};
