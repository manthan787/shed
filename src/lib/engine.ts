import { isTauri, invoke } from "@tauri-apps/api/core";

/** A loaded track, as returned by the Rust engine. */
export interface Track {
  path: string;
  name: string;
  duration: number;
  sourceSampleRate: number;
  sourceChannels: number;
  /** Peak amplitudes (0..1), `peaksPerSecond` per second. */
  peaks: number[];
  /** RMS levels at the same resolution as `peaks`. */
  rms: number[];
  peaksPerSecond: number;
}

/** Full-resolution waveform for a window (see `waveform` command). */
/** Called after anything is written to the Shed folder (Drive sync listens). */
export const folderWrites = new Set<() => void>();
function wrote<T>(p: Promise<T>): Promise<T> {
  return p.then((v) => {
    folderWrites.forEach((f) => f());
    return v;
  });
}

export interface DriveStatus {
  /** A Google client is set up (built in, or your own). */
  configured: boolean;
  connected: boolean;
  email: string;
  /** Seconds since 1970 of the last sync; 0 before the first. */
  lastSync: number;
}
export interface DriveResult {
  uploaded: number;
  downloaded: number;
  deleted: number;
  status: DriveStatus;
}

/** Spectrogram layout (matches the engine): rows from A0, three per semitone, to C8. */
export const SPEC_LOW_MIDI = 21;
export const SPEC_PER_SEMITONE = 3;
export const SPEC_ROWS = 88 * SPEC_PER_SEMITONE;

export type WaveDetail =
  | { kind: "columns"; min: number[]; max: number[]; rms: number[] }
  | { kind: "samples"; first: number; samples: number[]; sampleRate: number };

export interface PlaybackEvent {
  position: number;
  playing: boolean;
  /** Strength (0..1) of each of the 88 piano keys at the playhead, as heard. */
  keys: number[];
}

/** MIDI input, stamped with `time`: seconds on the recording's timeline. */
export type MidiEvent = { time: number } & (
  | { kind: "noteOn"; note: number; velocity: number }
  | { kind: "noteOff"; note: number }
  | { kind: "sustain"; on: boolean }
  | { kind: "allNotesOff" }
);

/** A note on the recording's timeline (seconds). */
export interface TimedNote {
  pitch: number;
  start: number;
  end: number;
  velocity: number;
  /** Heard through a microphone without a clear pitch: counts for timing only. */
  unpitched?: boolean;
  /** Written as a sharp (1) or a flat (−1) when it's outside the key (set while editing the sheet). */
  spell?: 1 | -1;
  /** Written as a triplet (so the sheet shows one before the group is complete). */
  triplet?: true;
}

/** A note heard through the microphone, on the recording's timeline. */
export interface HeardNote {
  start: number;
  end: number;
  pitch: number | null;
  velocity: number;
  /** Pass of the cycle it was played in. */
  pass: number;
}

export interface ImportStatus {
  ytdlpVersion: string | null;
  ffmpeg: boolean;
  /** Shed can download yt-dlp itself on this computer. */
  canSetup: boolean;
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
  /** Returns when the note happened on the recording's timeline. */
  noteOn: (note: number, velocity: number) => invoke<number>("note_on", { note, velocity }),
  noteOff: (note: number) => invoke<number>("note_off", { note }),
  waveform: (start: number, end: number, columns: number) =>
    invoke<WaveDetail | null>("waveform", { start, end, columns }),
  /** Spectrogram by pitch: SPEC_ROWS rows (A0 up, 3 per semitone) by `columns`, 0–255. */
  spectrogram: async (start: number, end: number, columns: number) =>
    new Uint8Array(await invoke<ArrayBuffer>("spectrogram", { start, end, columns })),
  sourceTime: () => invoke<number>("source_time"),
  detectTempo: (start: number, end: number) =>
    invoke<{ bpm: number; beats: number[]; confidence: number } | null>("detect_tempo", { start, end }),
  /** Listen to the microphone while you play along (asks for permission the first time). */
  startListening: () => invoke<void>("start_listening"),
  stopListening: () => invoke<HeardNote[]>("stop_listening"),
  listeningLevel: () => invoke<number | null>("listening_level"),
  /** Levels: 2 downbeat, 1 beat, 0 subdivision. */
  setClicks: (clicks: { time: number; level: number }[] | null) => invoke<void>("set_clicks", { clicks }),
  setClickVolume: (volume: number) => invoke<void>("set_click_volume", { volume }),
  /** 0 off, 1 bass, 2 melody, 3 no bass, 4 no centre. */
  setIsolate: (mode: number) => invoke<void>("set_isolate", { mode }),
  /** Pitch-class energy (12 values each, max 1) over spans of the recording, for chord suggestions. */
  chroma: (spans: [number, number][]) => invoke<{ treble: number[]; bass: number[] }[]>("chroma", { spans }),
  /** Print the page through the native webview (window.print is a no-op in WKWebView). */
  print: () => (isTauri() ? invoke<void>("print_page") : Promise.resolve(window.print())),
  setGuide: (notes: TimedNote[] | null) => invoke<void>("set_guide", { notes }),
  libraryLocation: () => invoke<string>("library_location"),
  /** Song records in the Shed folder (see sync.ts). */
  songsList: () => invoke<unknown[]>("songs_list"),
  songSave: (song: unknown) => wrote(invoke<void>("song_save", { song })),
  songDelete: (id: string) => wrote(invoke<void>("song_delete", { id })),
  /** The Shed folder, where licks and songs are saved. */
  dataLocation: () => invoke<string>("data_location"),
  setDataLocation: (folder: string) => invoke<string>("set_data_location", { folder }),
  pathsExist: (paths: string[]) => invoke<boolean[]>("paths_exist", { paths }),
  libraryList: () => invoke<unknown[]>("library_list"),
  librarySave: (lick: unknown) => wrote(invoke<void>("library_save", { lick })),
  libraryDelete: (id: string) => wrote(invoke<void>("library_delete", { id })),
  driveStatus: () => invoke<DriveStatus>("drive_status"),
  openExternal: (url: string) => invoke<void>("open_external", { url }),
  driveSetClient: (clientId: string, clientSecret: string) => invoke<DriveStatus>("drive_set_client", { clientId, clientSecret }),
  driveConnect: () => invoke<DriveStatus>("drive_connect"),
  driveSync: () => invoke<DriveResult>("drive_sync"),
  driveDisconnect: () => invoke<DriveStatus>("drive_disconnect"),
  saveTextFile: (path: string, contents: string) => invoke<void>("save_text_file", { path, contents }),
  exportMidi: (path: string, notes: TimedNote[], name: string, bpm?: number) =>
    invoke<void>("export_midi", { path, notes, name, bpm }),
  allNotesOff: () => invoke<void>("all_notes_off"),
  setSynthVolume: (volume: number) => invoke<void>("set_synth_volume", { volume }),
  midiDevices: () => invoke<string[]>("midi_devices"),
  setMidiMonitor: (on: boolean) => invoke<void>("set_midi_monitor", { on }),
  setKeyAnalysis: (on: boolean) => invoke<void>("set_key_analysis", { on }),
  importStatus: () => invoke<ImportStatus>("import_status"),
  /** Download Shed's own yt-dlp. Emits `tool-setup` progress events. */
  importSetup: () => invoke<ImportStatus>("import_setup"),
  resolveLink: (url: string) => invoke<Resolved>("resolve_link", { url }),
  downloadAudio: (candidate: Candidate) =>
    invoke<{ path: string; title: string }>("download_audio", { candidate }),
};
