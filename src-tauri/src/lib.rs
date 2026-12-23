use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use shed_engine::Engine;
use tauri::{Emitter, Manager, State};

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
    peaks_per_second: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlaybackDto {
    position: f64,
    playing: bool,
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

#[tauri::command]
fn engine_status(state: State<'_, AppState>) -> Result<u32, String> {
    Ok(state.engine()?.sample_rate())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let engine = Engine::new().map(Arc::new).map_err(|e| e.to_string());

            // Stream the playhead to the UI at ~30 fps.
            if let Ok(engine) = &engine {
                let engine = engine.clone();
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    let _ = handle.emit(
                        "playback",
                        PlaybackDto {
                            position: engine.position(),
                            playing: engine.is_playing(),
                        },
                    );
                    std::thread::sleep(Duration::from_millis(33));
                });
            }

            app.manage(AppState(engine));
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
            engine_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shed");
}
