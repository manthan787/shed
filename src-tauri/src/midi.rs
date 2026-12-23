//! MIDI input: connects to every available input device (and to devices
//! plugged in later), forwards notes to the UI as `midi` events and,
//! optionally, to the engine's monitor synth.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use midir::{Ignore, MidiInput, MidiInputConnection};
use serde::Serialize;
use shed_engine::Engine;
use tauri::{AppHandle, Emitter};

const RESCAN_INTERVAL: Duration = Duration::from_millis(1500);

/// A MIDI event stamped with where it happened in the original recording.
#[derive(Clone, Serialize)]
pub struct TimedEvent {
    /// Seconds on the recording's timeline (see `Engine::source_time`).
    time: f64,
    #[serde(flatten)]
    event: MidiEvent,
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MidiEvent {
    NoteOn { note: u8, velocity: u8 },
    NoteOff { note: u8 },
    Sustain { on: bool },
    AllNotesOff,
}

/// Shared MIDI state: connected device names and whether hardware input
/// should sound through Shed's synth (off by default, since a digital piano
/// makes its own sound).
#[derive(Clone, Default)]
pub struct Midi {
    pub devices: Arc<Mutex<Vec<String>>>,
    pub monitor: Arc<AtomicBool>,
}

/// Parse a raw MIDI message. Channel is ignored: all channels are merged.
pub fn parse(msg: &[u8]) -> Option<MidiEvent> {
    let (&status, data) = msg.split_first()?;
    match (status & 0xF0, data) {
        (0x90, &[note, velocity, ..]) if velocity > 0 => Some(MidiEvent::NoteOn { note, velocity }),
        (0x90, &[note, ..]) | (0x80, &[note, ..]) => Some(MidiEvent::NoteOff { note }),
        (0xB0, &[64, value, ..]) => Some(MidiEvent::Sustain { on: value >= 64 }),
        (0xB0, &[120 | 123, ..]) => Some(MidiEvent::AllNotesOff),
        _ => None,
    }
}

impl Midi {
    /// Start the background thread that keeps device connections up to date.
    pub fn spawn(&self, app: AppHandle, engine: Arc<Engine>) {
        let midi = self.clone();
        std::thread::Builder::new()
            .name("shed-midi".into())
            .spawn(move || midi.run(app, engine))
            .expect("failed to spawn MIDI thread");
    }

    fn run(self, app: AppHandle, engine: Arc<Engine>) {
        let mut connections: HashMap<String, (String, MidiInputConnection<()>)> = HashMap::new();
        loop {
            let available = list_ports();

            connections.retain(|id, _| available.iter().any(|(pid, _)| pid == id));
            for (id, name) in &available {
                if connections.contains_key(id) {
                    continue;
                }
                if let Some(conn) = self.connect(id, app.clone(), engine.clone()) {
                    connections.insert(id.clone(), (name.clone(), conn));
                }
            }

            let mut names: Vec<String> = connections.values().map(|(n, _)| n.clone()).collect();
            names.sort();
            let changed = {
                let mut devices = self.devices.lock().unwrap();
                let changed = *devices != names;
                *devices = names.clone();
                changed
            };
            if changed {
                let _ = app.emit("midi-devices", names);
            }
            std::thread::sleep(RESCAN_INTERVAL);
        }
    }

    fn connect(
        &self,
        id: &str,
        app: AppHandle,
        engine: Arc<Engine>,
    ) -> Option<MidiInputConnection<()>> {
        let mut input = MidiInput::new("Shed").ok()?;
        input.ignore(Ignore::All);
        let port = input.find_port_by_id(id)?;
        let monitor = self.monitor.clone();
        input
            .connect(
                &port,
                "shed-input",
                move |_stamp, msg, _| {
                    let Some(event) = parse(msg) else { return };
                    let time = engine.source_time();
                    if monitor.load(Ordering::Relaxed) {
                        match &event {
                            MidiEvent::NoteOn { note, velocity } => {
                                engine.note_on(*note, *velocity)
                            }
                            MidiEvent::NoteOff { note } => engine.note_off(*note),
                            MidiEvent::Sustain { on } => engine.sustain(*on),
                            MidiEvent::AllNotesOff => engine.all_notes_off(),
                        }
                    }
                    let _ = app.emit("midi", TimedEvent { time, event });
                },
                (),
            )
            .ok()
    }
}

/// `(id, name)` of every MIDI input port, skipping Shed's own virtual ports.
fn list_ports() -> Vec<(String, String)> {
    let Ok(probe) = MidiInput::new("Shed probe") else {
        return Vec::new();
    };
    probe
        .ports()
        .iter()
        .filter_map(|p| {
            let name = probe.port_name(p).ok()?;
            Some((p.id(), name))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_messages() {
        assert!(matches!(
            parse(&[0x90, 60, 100]),
            Some(MidiEvent::NoteOn {
                note: 60,
                velocity: 100
            })
        ));
        assert!(matches!(
            parse(&[0x93, 60, 0]),
            Some(MidiEvent::NoteOff { note: 60 })
        ));
        assert!(matches!(
            parse(&[0x80, 61, 40]),
            Some(MidiEvent::NoteOff { note: 61 })
        ));
        assert!(matches!(
            parse(&[0xB0, 64, 127]),
            Some(MidiEvent::Sustain { on: true })
        ));
        assert!(matches!(
            parse(&[0xB0, 64, 0]),
            Some(MidiEvent::Sustain { on: false })
        ));
        assert!(parse(&[0xF8]).is_none());
        assert!(parse(&[]).is_none());
    }
}
