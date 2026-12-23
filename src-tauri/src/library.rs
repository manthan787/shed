//! The lick library: one JSON file per lick in a folder the user can see
//! (`~/Music/Shed/Licks`), so licks are easy to back up, sync and share.
//! The lick schema is owned by the UI; this module only stores files.

use std::path::PathBuf;

use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

fn library_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .audio_dir()
        .map(|d| d.join("Shed"))
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    let dir = base.join("Licks");
    std::fs::create_dir_all(&dir).map_err(|e| format!("couldn't create {}: {e}", dir.display()))?;
    Ok(dir)
}

/// Lick ids become file names, so allow only a safe character set.
fn lick_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("invalid lick id".into());
    }
    Ok(library_dir(app)?.join(format!("{id}.json")))
}

#[tauri::command]
pub fn library_location(app: AppHandle) -> Result<String, String> {
    Ok(library_dir(&app)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn library_list(app: AppHandle) -> Result<Vec<Value>, String> {
    let dir = library_dir(&app)?;
    let mut licks = Vec::new();
    for entry in std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
    {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        // Skip unreadable or hand-edited-into-invalid files rather than fail.
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(value) = serde_json::from_str::<Value>(&text) {
                licks.push(value);
            }
        }
    }
    Ok(licks)
}

#[tauri::command]
pub fn library_save(app: AppHandle, lick: Value) -> Result<(), String> {
    let id = lick
        .get("id")
        .and_then(Value::as_str)
        .ok_or("lick has no id")?;
    let path = lick_path(&app, id)?;
    let text = serde_json::to_string_pretty(&lick).map_err(|e| e.to_string())?;
    // Write atomically so a crash never leaves a half-written lick.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn library_delete(app: AppHandle, id: String) -> Result<(), String> {
    let path = lick_path(&app, &id)?;
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct ExportNote {
    /// Seconds from the start of the exported clip.
    start: f64,
    end: f64,
    pitch: u8,
    velocity: u8,
}

/// Write a text file (e.g. MusicXML) to a path the user chose in a save dialog.
#[tauri::command]
pub fn save_text_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("Couldn't write {path}: {e}"))
}

/// Write notes as a Standard MIDI File (format 0, one track).
#[tauri::command]
pub fn export_midi(
    path: String,
    notes: Vec<ExportNote>,
    bpm: Option<f64>,
    name: Option<String>,
) -> Result<(), String> {
    let bytes = midi_file(
        &notes,
        bpm.unwrap_or(120.0),
        name.as_deref().unwrap_or("Shed lick"),
    );
    std::fs::write(&path, bytes).map_err(|e| format!("couldn't write {path}: {e}"))
}

const PPQ: u16 = 480;

fn vlq(mut v: u32, out: &mut Vec<u8>) {
    let mut buf = [0u8; 4];
    let mut i = 3;
    buf[i] = (v & 0x7F) as u8;
    v >>= 7;
    while v > 0 {
        i -= 1;
        buf[i] = ((v & 0x7F) as u8) | 0x80;
        v >>= 7;
    }
    out.extend_from_slice(&buf[i..]);
}

fn midi_file(notes: &[ExportNote], bpm: f64, name: &str) -> Vec<u8> {
    let ticks_per_sec = PPQ as f64 * bpm / 60.0;
    let tick = |s: f64| (s.max(0.0) * ticks_per_sec).round() as u32;
    // (tick, order, bytes): note-offs sort before note-ons at the same tick.
    let mut events: Vec<(u32, u8, [u8; 3])> = Vec::new();
    for n in notes {
        let on = tick(n.start);
        let off = tick(n.end).max(on + 1);
        events.push((on, 1, [0x90, n.pitch.min(127), n.velocity.clamp(1, 127)]));
        events.push((off, 0, [0x80, n.pitch.min(127), 0]));
    }
    events.sort_by_key(|e| (e.0, e.1));

    let mut track = Vec::new();
    // Track name.
    track.extend_from_slice(&[0x00, 0xFF, 0x03]);
    vlq(name.len() as u32, &mut track);
    track.extend_from_slice(name.as_bytes());
    // Tempo.
    let us_per_quarter = (60_000_000.0 / bpm).round() as u32;
    track.extend_from_slice(&[0x00, 0xFF, 0x51, 0x03]);
    track.extend_from_slice(&us_per_quarter.to_be_bytes()[1..]);
    let mut last = 0;
    for (t, _, bytes) in events {
        vlq(t - last, &mut track);
        track.extend_from_slice(&bytes);
        last = t;
    }
    track.extend_from_slice(&[0x00, 0xFF, 0x2F, 0x00]);

    let mut out = Vec::new();
    out.extend_from_slice(b"MThd");
    out.extend_from_slice(&6u32.to_be_bytes());
    out.extend_from_slice(&0u16.to_be_bytes());
    out.extend_from_slice(&1u16.to_be_bytes());
    out.extend_from_slice(&PPQ.to_be_bytes());
    out.extend_from_slice(b"MTrk");
    out.extend_from_slice(&(track.len() as u32).to_be_bytes());
    out.extend_from_slice(&track);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vlq_encoding() {
        let enc = |v| {
            let mut o = Vec::new();
            vlq(v, &mut o);
            o
        };
        assert_eq!(enc(0), vec![0x00]);
        assert_eq!(enc(0x7F), vec![0x7F]);
        assert_eq!(enc(0x80), vec![0x81, 0x00]);
        assert_eq!(enc(0x3FFF), vec![0xFF, 0x7F]);
    }

    #[test]
    fn writes_valid_smf() {
        let notes = [
            ExportNote {
                start: 0.0,
                end: 0.5,
                pitch: 60,
                velocity: 90,
            },
            ExportNote {
                start: 0.5,
                end: 1.0,
                pitch: 64,
                velocity: 90,
            },
        ];
        let bytes = midi_file(&notes, 120.0, "test");
        assert_eq!(&bytes[0..4], b"MThd");
        assert_eq!(&bytes[14..18], b"MTrk");
        let len = u32::from_be_bytes(bytes[18..22].try_into().unwrap()) as usize;
        assert_eq!(bytes.len(), 22 + len);
        // At 120 bpm and 480 PPQ, 0.5 s is one quarter note (480 ticks = 0x83 0x60).
        let body = &bytes[22..];
        assert!(body.windows(5).any(|w| w == [0x83, 0x60, 0x80, 60, 0]));
        assert!(body.ends_with(&[0x00, 0xFF, 0x2F, 0x00]));
    }
}
