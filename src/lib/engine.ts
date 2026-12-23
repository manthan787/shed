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
  /** Strength (0..1) of each of the 88 piano keys at the playhead, as heard. */
  keys: number[];
}

export type MidiEvent =
  | { kind: "noteOn"; note: number; velocity: number }
  | { kind: "noteOff"; note: number }
  | { kind: "sustain"; on: boolean }
  | { kind: "allNotesOff" };

export interface ImportStatus {
  ytdlpVersion: string | null;
  ffmpeg: boolean;
}

export interface Candidate {
  id: string;
  title: string;
  channel: string | null;
  duration: number | null;
  url: string;
}

export interface SpotifyTrack {
  title: string;
  artists: string;
  album: string | null;
  duration: number | null;
}

export interface Resolved {
  source: "youtube" | "spotify";
  spotify: SpotifyTrack | null;
  candidates: Candidate[];
  best: number;
}

/** Typed wrappers around the Tauri commands in `src-tauri/src`. */
export const engine = {
  load: (path: string) => invoke<Track>("load_track", { path }),
  play: () => invoke<void>("play"),
  pause: () => invoke<void>("pause"),
  seek: (seconds: number) => invoke<void>("seek", { seconds }),
  setSpeed: (speed: number) => invoke<void>("set_speed", { speed }),
  setPitch: (semitones: number) => invoke<void>("set_pitch", { semitones }),
  setVolume: (volume: number) => invoke<void>("set_volume", { volume }),
  setLoop: (region: [number, number] | null) => invoke<void>("set_loop", { region }),
  noteOn: (note: number, velocity: number) => invoke<void>("note_on", { note, velocity }),
  noteOff: (note: number) => invoke<void>("note_off", { note }),
  allNotesOff: () => invoke<void>("all_notes_off"),
  setSynthVolume: (volume: number) => invoke<void>("set_synth_volume", { volume }),
  midiDevices: () => invoke<string[]>("midi_devices"),
  setMidiMonitor: (on: boolean) => invoke<void>("set_midi_monitor", { on }),
  importStatus: () => invoke<ImportStatus>("import_status"),
  resolveLink: (url: string) => invoke<Resolved>("resolve_link", { url }),
  downloadAudio: (candidate: Candidate) =>
    invoke<{ path: string; title: string }>("download_audio", { candidate }),
};
