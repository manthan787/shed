mod drive;
mod import;
mod library;
#[cfg(target_os = "macos")]
mod menu;
mod midi;
mod tools;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use shed_engine::{ClickKind, Engine};
use tauri::{Emitter, Manager, State};

use midi::Midi;

/// The audio engine, or the reason it couldn't start (e.g. no output device).
struct AppState(Result<Arc<Engine>, String>);

impl AppState {
    fn engine(&self) -> Result<&Arc<Engine>, String> {
        self.0.as_ref().map_err(Clone::clone)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TrackDto {
    path: String,
    name: String,
    duration: f64,
    source_sample_rate: u32,
    source_channels: usize,
    peaks: Vec<f32>,
    rms: Vec<f32>,
    peaks_per_second: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlaybackDto {
    position: f64,
    playing: bool,
    /// Strength (0..1) of each of the 88 piano keys at the playhead.
    keys: Vec<f32>,
}

#[tauri::command]
async fn load_track(state: State<'_, AppState>, path: String) -> Result<TrackDto, String> {
    let engine = state.engine()?.clone();
    let path_buf = PathBuf::from(&path);
    let info = tauri::async_runtime::spawn_blocking(move || engine.load(&path_buf))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let name = PathBuf::from(&path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.clone());
    Ok(TrackDto {
        path,
        name,
        duration: info.duration,
        source_sample_rate: info.source_sample_rate,
        source_channels: info.source_channels,
        peaks: info.peaks,
        rms: info.rms,
        peaks_per_second: info.peaks_per_second,
    })
}

#[tauri::command]
fn play(state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.play();
    Ok(())
}

#[tauri::command]
fn pause(state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.pause();
    Ok(())
}

#[tauri::command]
fn seek(state: State<'_, AppState>, seconds: f64) -> Result<(), String> {
    state.engine()?.seek(seconds).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_speed(state: State<'_, AppState>, speed: f32) -> Result<(), String> {
    state.engine()?.set_speed(speed);
    Ok(())
}

#[tauri::command]
fn set_pitch(state: State<'_, AppState>, semitones: f32) -> Result<(), String> {
    state.engine()?.set_pitch(semitones);
    Ok(())
}

#[tauri::command]
fn set_volume(state: State<'_, AppState>, volume: f32) -> Result<(), String> {
    state.engine()?.set_volume(volume);
    Ok(())
}

#[tauri::command]
fn set_loop(state: State<'_, AppState>, region: Option<(f64, f64)>) -> Result<(), String> {
    state.engine()?.set_loop(region).map_err(|e| e.to_string())
}

/// Play a note on the monitor synth. Returns when it happened on the
/// recording's timeline, so the UI can record it.
#[tauri::command]
fn note_on(state: State<'_, AppState>, note: u8, velocity: u8) -> Result<f64, String> {
    let engine = state.engine()?;
    let time = engine.source_time();
    engine.note_on(note, velocity);
    Ok(time)
}

#[tauri::command]
fn note_off(state: State<'_, AppState>, note: u8) -> Result<f64, String> {
    let engine = state.engine()?;
    let time = engine.source_time();
    engine.note_off(note);
    Ok(time)
}

#[derive(serde::Deserialize)]
struct GuideNoteDto {
    start: f64,
    end: f64,
    pitch: u8,
    velocity: u8,
}

/// Play notes (seconds on the recording's timeline) through the synth in
/// time with playback, e.g. to check a transcription against the record.
#[tauri::command]
fn set_guide(state: State<'_, AppState>, notes: Option<Vec<GuideNoteDto>>) -> Result<(), String> {
    let engine = state.engine()?;
    let sr = engine.sample_rate() as f64;
    let notes = notes.map(|ns| {
        ns.into_iter()
            .map(|n| shed_engine::engine::GuideNote {
                start: (n.start.max(0.0) * sr) as usize,
                end: (n.end.max(n.start) * sr) as usize,
                note: n.pitch.min(127),
                velocity: n.velocity.clamp(1, 127),
            })
            .collect()
    });
    engine.set_guide(notes).map_err(|e| e.to_string())
}

#[tauri::command]
fn all_notes_off(state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.all_notes_off();
    Ok(())
}

#[tauri::command]
fn set_synth_volume(state: State<'_, AppState>, volume: f32) -> Result<(), String> {
    state.engine()?.set_synth_volume(volume);
    Ok(())
}

#[tauri::command]
fn midi_devices(midi: State<'_, Midi>) -> Vec<String> {
    midi.devices.lock().unwrap().clone()
}

/// Whether notes from MIDI devices also sound through Shed's synth.
#[tauri::command]
fn set_midi_monitor(midi: State<'_, Midi>, on: bool) {
    midi.monitor.store(on, std::sync::atomic::Ordering::Relaxed);
}

/// Whether to work out which keys sound in the recording for the on-screen
/// keyboard. Off by default: it's rough (overtones light up too).
static KEY_ANALYSIS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[tauri::command]
fn set_key_analysis(on: bool) {
    KEY_ANALYSIS.store(on, std::sync::atomic::Ordering::Relaxed);
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum WaveDto {
    Columns {
        min: Vec<f32>,
        max: Vec<f32>,
        rms: Vec<f32>,
    },
    Samples {
        first: usize,
        samples: Vec<f32>,
        sample_rate: u32,
    },
}

/// Spectrogram of the visible window, by pitch: raw bytes, rows (A0 up) by
/// `columns`. Empty when no track is loaded.
#[tauri::command]
async fn spectrogram(
    state: State<'_, AppState>,
    start: f64,
    end: f64,
    columns: usize,
) -> Result<tauri::ipc::Response, String> {
    let engine = state.engine()?.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        engine.spectrogram(start, end, columns).unwrap_or_default()
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Full-resolution waveform for the visible window, for deep zoom.
#[tauri::command]
fn waveform(
    state: State<'_, AppState>,
    start: f64,
    end: f64,
    columns: usize,
) -> Result<Option<WaveDto>, String> {
    use shed_engine::peaks::WaveDetail;
    let engine = state.engine()?;
    Ok(engine.waveform(start, end, columns).map(|d| match d {
        WaveDetail::Columns { min, max, rms } => WaveDto::Columns { min, max, rms },
        WaveDetail::Samples { first, samples } => WaveDto::Samples {
            first,
            samples,
            sample_rate: engine.sample_rate(),
        },
    }))
}

/// Where playback is right now, in seconds of the recording (for taps).
#[tauri::command]
fn source_time(state: State<'_, AppState>) -> Result<f64, String> {
    Ok(state.engine()?.source_time())
}

#[derive(Serialize)]
struct TempoDto {
    bpm: f64,
    beats: Vec<f64>,
    confidence: f32,
}

/// Estimate tempo and beats for a range of the track.
#[tauri::command]
async fn detect_tempo(
    state: State<'_, AppState>,
    start: f64,
    end: f64,
) -> Result<Option<TempoDto>, String> {
    let engine = state.engine()?.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine.detect_tempo(start, end).map(|e| TempoDto {
            bpm: e.bpm,
            beats: e.beats,
            confidence: e.confidence,
        })
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HeardNoteDto {
    start: f64,
    end: f64,
    pitch: Option<u8>,
    velocity: u8,
    pass: usize,
}

/// Start listening to the microphone (asks for permission the first time).
#[tauri::command]
fn start_listening(state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.start_listening().map_err(|e| e.to_string())
}

/// Stop listening; the notes heard, on the recording's timeline, by pass.
#[tauri::command]
async fn stop_listening(state: State<'_, AppState>) -> Result<Vec<HeardNoteDto>, String> {
    let engine = state.engine()?.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine
            .stop_listening()
            .into_iter()
            .map(|n| HeardNoteDto {
                start: n.start,
                end: n.end,
                pitch: n.pitch,
                velocity: n.velocity,
                pass: n.pass,
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Microphone level while listening, for a meter.
#[tauri::command]
fn listening_level(state: State<'_, AppState>) -> Result<Option<f32>, String> {
    Ok(state.engine()?.listening_level())
}

#[derive(Serialize)]
struct ChromaDto {
    treble: [f32; 12],
    bass: [f32; 12],
}

/// Pitch-class content of spans `[start, end]` (seconds), for chord suggestions.
#[tauri::command]
async fn chroma(
    state: State<'_, AppState>,
    spans: Vec<(f64, f64)>,
) -> Result<Vec<ChromaDto>, String> {
    let engine = state.engine()?.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine
            .chroma(&spans)
            .into_iter()
            .map(|c| ChromaDto {
                treble: c.treble,
                bass: c.bass,
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct ClickDto {
    time: f64,
    /// 2 downbeat, 1 beat, 0 subdivision.
    level: u8,
}

#[tauri::command]
fn set_clicks(state: State<'_, AppState>, clicks: Option<Vec<ClickDto>>) -> Result<(), String> {
    state
        .engine()?
        .set_clicks(clicks.map(|c| {
            c.into_iter()
                .map(|c| (c.time, ClickKind::from_level(c.level)))
                .collect()
        }))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_click_volume(state: State<'_, AppState>, volume: f32) -> Result<(), String> {
    state.engine()?.set_click_volume(volume);
    Ok(())
}

/// Print the page (the lead sheet's print styles show only the score).
/// WKWebView ignores `window.print()`, so go through the webview.
#[tauri::command]
fn print_page(webview: tauri::Webview) -> Result<(), String> {
    webview.print().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_isolate(state: State<'_, AppState>, mode: u8) -> Result<(), String> {
    state
        .engine()?
        .set_isolate(shed_engine::engine::Isolate::from_index(mode));
    Ok(())
}

#[tauri::command]
fn engine_status(state: State<'_, AppState>) -> Result<u32, String> {
    Ok(state.engine()?.sample_rate())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            tools::init(app.handle());
            #[cfg(target_os = "macos")]
            menu::install(app)?;
            let engine = Engine::new().map(Arc::new).map_err(|e| e.to_string());

            let midi = Midi::default();
            if let Ok(engine) = &engine {
                // Stream the playhead and pitch analysis to the UI at ~30 fps.
                let e = engine.clone();
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    let _ = handle.emit(
                        "playback",
                        PlaybackDto {
                            position: e.position(),
                            playing: e.is_playing(),
                            keys: if KEY_ANALYSIS.load(std::sync::atomic::Ordering::Relaxed) {
                                e.key_strengths().to_vec()
                            } else {
                                Vec::new()
                            },
                        },
                    );
                    std::thread::sleep(Duration::from_millis(33));
                });
                midi.spawn(app.handle().clone(), engine.clone());
            }

            app.manage(AppState(engine));
            app.manage(midi);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_track,
            play,
            pause,
            seek,
            set_speed,
            set_pitch,
            set_volume,
            set_loop,
            engine_status,
            note_on,
            note_off,
            all_notes_off,
            set_synth_volume,
            midi_devices,
            set_midi_monitor,
            set_key_analysis,
            import::import_status,
            import::import_setup,
            import::resolve_link,
            import::download_audio,
            set_guide,
            waveform,
            spectrogram,
            drive::drive_status,
            drive::open_external,
            drive::drive_set_client,
            drive::drive_connect,
            drive::drive_sync,
            drive::drive_disconnect,
            source_time,
            detect_tempo,
            set_clicks,
            set_click_volume,
            set_isolate,
            print_page,
            chroma,
            start_listening,
            stop_listening,
            listening_level,
            library::library_location,
            library::library_list,
            library::library_save,
            library::library_delete,
            library::songs_list,
            library::song_save,
            library::song_delete,
            library::data_location,
            library::set_data_location,
            library::paths_exist,
            library::export_midi,
            library::save_text_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shed");
}
