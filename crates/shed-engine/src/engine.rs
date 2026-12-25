//! Device output and the thread-safe control API.

use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample, StreamConfig};
use crossbeam_channel::{bounded, Receiver, Sender};

use crate::analysis::{Analyzer, KEYS};
use crate::chroma;
pub use crate::chroma::Chroma;
pub use crate::click::{Click, ClickKind};
use crate::decode::{decode_file, resample_stereo, to_stereo};
pub use crate::filter::Isolate;
use crate::listen::HeardNote;
use crate::mic::Mic;
use crate::peaks::{compute_peaks, compute_rms, wave_detail, WaveDetail};
pub use crate::renderer::GuideNote;
use crate::renderer::{
    Command, Renderer, Shared, Track, MAX_PITCH_SEMITONES, MAX_SPEED, MIN_SPEED,
};
pub use crate::tempo::TempoEstimate;
use crate::{EngineError, Result};

/// Peaks per second of audio in [`TrackInfo::peaks`].
pub const PEAKS_PER_SECOND: u32 = 100;

/// Metadata about a loaded track, returned to the UI.
#[derive(Debug, Clone)]
pub struct TrackInfo {
    pub duration: f64,
    pub source_sample_rate: u32,
    pub source_channels: usize,
    /// Waveform peaks (0..=1), [`PEAKS_PER_SECOND`] per second.
    pub peaks: Vec<f32>,
    /// RMS levels (0..=1) at the same resolution as `peaks`.
    pub rms: Vec<f32>,
    pub peaks_per_second: u32,
}

/// The playback engine. Cheap to share: all methods take `&self`.
///
/// The cpal stream lives on a dedicated thread (streams aren't `Send` on
/// every platform); this handle talks to it through atomics and channels.
pub struct Engine {
    shared: Arc<Shared>,
    commands: Sender<Command>,
    garbage: Receiver<Arc<Track>>,
    sample_rate: u32,
    track_frames: Mutex<usize>,
    /// The loaded track, kept for analysis (the audio thread has its own Arc).
    track: Mutex<Option<Arc<Track>>>,
    analyzer: Mutex<Analyzer>,
    mic: Mutex<Option<Mic>>,
    shutdown: Option<Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl Engine {
    /// Open the default output device and start the (initially silent) stream.
    pub fn new() -> Result<Self> {
        let shared = Arc::new(Shared::default());
        let (cmd_tx, cmd_rx) = bounded::<Command>(1024);
        let (garbage_tx, garbage_rx) = bounded::<Arc<Track>>(16);
        let (ready_tx, ready_rx) = bounded::<Result<u32>>(1);
        let (shutdown_tx, shutdown_rx) = bounded::<()>(1);

        let thread_shared = shared.clone();
        let thread = std::thread::Builder::new()
            .name("shed-audio".into())
            .spawn(move || {
                let stream = match open_stream(thread_shared, cmd_rx, garbage_tx) {
                    Ok((stream, rate)) => {
                        let _ = ready_tx.send(Ok(rate));
                        stream
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(e));
                        return;
                    }
                };
                // Keep the stream alive until the engine is dropped.
                let _ = shutdown_rx.recv();
                drop(stream);
            })?;

        let sample_rate = ready_rx
            .recv()
            .map_err(|_| EngineError::Device("audio thread exited".into()))??;

        Ok(Self {
            shared,
            commands: cmd_tx,
            garbage: garbage_rx,
            sample_rate,
            track_frames: Mutex::new(0),
            track: Mutex::new(None),
            analyzer: Mutex::new(Analyzer::new()),
            mic: Mutex::new(None),
            shutdown: Some(shutdown_tx),
            thread: Some(thread),
        })
    }

    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    /// Decode, resample and load a file. Blocks while decoding, so call it
    /// off the UI thread. Playback is paused and the playhead reset.
    pub fn load(&self, path: &Path) -> Result<TrackInfo> {
        // Free any tracks the audio thread has handed back.
        while self.garbage.try_recv().is_ok() {}

        let decoded = decode_file(path)?;
        let stereo = to_stereo(&decoded.samples, decoded.channels);
        let samples = resample_stereo(&stereo, decoded.sample_rate, self.sample_rate)?;
        let bucket = (self.sample_rate / PEAKS_PER_SECOND) as usize;
        let peaks = compute_peaks(&samples, bucket);
        let rms = compute_rms(&samples, bucket);
        let frames = samples.len() / 2;

        self.shared.playing.store(false, Ordering::Relaxed);
        let track = Arc::new(Track {
            samples,
            sample_rate: self.sample_rate,
        });
        // Drop our previous reference before handing over the new track.
        *self.track.lock().unwrap() = None;
        self.send(Command::Load(track.clone()))?;
        *self.track.lock().unwrap() = Some(track);
        *self.track_frames.lock().unwrap() = frames;

        Ok(TrackInfo {
            duration: frames as f64 / self.sample_rate as f64,
            source_sample_rate: decoded.sample_rate,
            source_channels: decoded.channels,
            peaks,
            rms,
            peaks_per_second: PEAKS_PER_SECOND,
        })
    }

    pub fn play(&self) {
        let frames = *self.track_frames.lock().unwrap();
        if frames == 0 {
            return;
        }
        // Pressing play at the very end starts over.
        if self.shared.position.load(Ordering::Relaxed) as usize >= frames {
            let _ = self.send(Command::Seek(0));
        }
        self.shared.playing.store(true, Ordering::Relaxed);
    }

    pub fn pause(&self) {
        self.shared.playing.store(false, Ordering::Relaxed);
    }

    pub fn is_playing(&self) -> bool {
        self.shared.playing.load(Ordering::Relaxed)
    }

    /// Where in the original recording the listener is *right now*, in
    /// seconds: the last published position extrapolated by elapsed time and
    /// speed, minus the device output latency, wrapped at the loop. Use it to
    /// timestamp notes played along with the recording.
    pub fn source_time(&self) -> f64 {
        self.shared.heard_at(self.sample_rate, self.shared.now_ns())
    }

    /// Start capturing the default input device (a microphone) to score
    /// what's played against the recording. Replaces any capture running.
    pub fn start_listening(&self) -> Result<()> {
        let mic = Mic::start(self.shared.clone(), self.sample_rate)?;
        *self.mic.lock().unwrap_or_else(|e| e.into_inner()) = Some(mic);
        Ok(())
    }

    /// Stop capturing and return the notes heard, on the recording's timeline.
    pub fn stop_listening(&self) -> Vec<HeardNote> {
        match self.mic.lock().unwrap_or_else(|e| e.into_inner()).take() {
            Some(mic) => mic.finish(),
            None => vec![],
        }
    }

    /// Input level while listening (peak, 0..=1), for a meter.
    pub fn listening_level(&self) -> Option<f32> {
        self.mic
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|m| m.level())
    }

    /// Device output latency in seconds, as reported by the audio driver.
    pub fn output_latency(&self) -> f64 {
        self.shared.output_latency_ns.load(Ordering::Relaxed) as f64 / 1e9
    }

    /// Waveform detail for `start..end` seconds across `columns` columns.
    /// Returns `None` when nothing is loaded.
    pub fn waveform(&self, start: f64, end: f64, columns: usize) -> Option<WaveDetail> {
        let track = self.track.lock().unwrap().clone()?;
        let sr = self.sample_rate as f64;
        let a = (start.max(0.0) * sr) as usize;
        let b = (end.max(start) * sr).ceil() as usize;
        Some(wave_detail(&track.samples, a, b, columns.min(8192)))
    }

    /// Spectrogram of `start..end` seconds, laid out by pitch (see
    /// [`crate::spectrogram`]). CPU-heavy for long ranges: call off the UI thread.
    pub fn spectrogram(&self, start: f64, end: f64, columns: usize) -> Option<Vec<u8>> {
        let track = self.track.lock().unwrap().clone()?;
        let sr = self.sample_rate as f64;
        let a = (start.max(0.0) * sr) as usize;
        let b = (end.max(start) * sr).ceil() as usize;
        Some(crate::spectrogram::spectrogram(
            &track.samples,
            self.sample_rate,
            a,
            b,
            columns,
        ))
    }

    /// Play `notes` through the synth in time with the recording (`None` stops).
    pub fn set_guide(&self, notes: Option<Vec<GuideNote>>) -> Result<()> {
        self.send(Command::SetGuide(notes.map(|mut n| {
            n.sort_by_key(|g| g.start);
            Arc::new(n)
        })))
    }

    /// Metronome clicks at these times (seconds of the recording), each a
    /// downbeat, beat or subdivision. `None` removes them.
    pub fn set_clicks(&self, clicks: Option<Vec<(f64, ClickKind)>>) -> Result<()> {
        let sr = self.sample_rate as f64;
        self.send(Command::SetClicks(clicks.map(|c| {
            let mut v: Vec<Click> = c
                .into_iter()
                .filter(|(t, _)| *t >= 0.0)
                .map(|(t, kind)| Click {
                    frame: (t * sr).round() as usize,
                    kind,
                })
                .collect();
            v.sort_by_key(|c| c.frame);
            Arc::new(v)
        })))
    }

    /// Metronome volume, 0..=1.
    pub fn set_click_volume(&self, volume: f32) {
        self.shared.click_volume.store(volume.clamp(0.0, 1.0));
    }

    /// Estimate the tempo and beats of `start..end` seconds of the loaded
    /// track. CPU-heavy for long ranges: call off the UI thread.
    pub fn detect_tempo(&self, start: f64, end: f64) -> Option<TempoEstimate> {
        let track = self.track.lock().unwrap().clone()?;
        crate::tempo::estimate(&track.samples, self.sample_rate, start, end)
    }

    /// Current playhead in seconds of the original recording.
    pub fn position(&self) -> f64 {
        self.shared.position.load(Ordering::Relaxed) as f64 / self.sample_rate as f64
    }

    pub fn duration(&self) -> f64 {
        *self.track_frames.lock().unwrap() as f64 / self.sample_rate as f64
    }

    pub fn seek(&self, seconds: f64) -> Result<()> {
        self.send(Command::Seek(self.to_frames(seconds)))
    }

    /// Playback speed as a ratio (0.5 = half speed). Pitch is unaffected.
    pub fn set_speed(&self, speed: f32) {
        self.shared.speed.store(speed.clamp(MIN_SPEED, MAX_SPEED));
    }

    /// Transposition in semitones; fractional values give cents.
    pub fn set_pitch(&self, semitones: f32) {
        self.shared
            .pitch_semitones
            .store(semitones.clamp(-MAX_PITCH_SEMITONES, MAX_PITCH_SEMITONES));
    }

    /// Linear output gain (1.0 = unity).
    pub fn set_volume(&self, volume: f32) {
        self.shared.volume.store(volume.clamp(0.0, 2.0));
    }

    /// Filter the recording to bring one part forward.
    pub fn set_isolate(&self, mode: Isolate) {
        self.shared
            .isolate
            .store(mode.index(), std::sync::atomic::Ordering::Relaxed);
    }

    /// Loop between two times in seconds, or pass `None` to stop looping.
    pub fn set_loop(&self, region: Option<(f64, f64)>) -> Result<()> {
        let region = region.map(|(a, b)| {
            let (a, b) = if a <= b { (a, b) } else { (b, a) };
            (self.to_frames(a), self.to_frames(b))
        });
        self.send(Command::SetLoop(region))
    }

    /// Play a note on the built-in monitor synth.
    pub fn note_on(&self, note: u8, velocity: u8) {
        let _ = self.commands.try_send(Command::NoteOn {
            note: note.min(127),
            velocity: velocity.min(127),
        });
    }

    pub fn note_off(&self, note: u8) {
        let _ = self.commands.try_send(Command::NoteOff { note });
    }

    pub fn sustain(&self, on: bool) {
        let _ = self.commands.try_send(Command::Sustain(on));
    }

    pub fn all_notes_off(&self) {
        let _ = self.commands.try_send(Command::AllNotesOff);
    }

    pub fn set_synth_volume(&self, volume: f32) {
        self.shared.synth_volume.store(volume.clamp(0.0, 2.0));
    }

    /// How strongly each of the 88 piano keys sounds at the playhead, as
    /// heard (transposition included). All zeros when nothing is loaded.
    pub fn key_strengths(&self) -> [f32; KEYS] {
        let Some(track) = self.track.lock().unwrap().clone() else {
            return [0.0; KEYS];
        };
        let center = self.shared.position.load(Ordering::Relaxed) as usize;
        let semitones = self.shared.pitch_semitones.load();
        self.analyzer.lock().unwrap().key_strengths(
            &track.samples,
            self.sample_rate,
            center,
            semitones,
        )
    }

    /// Pitch-class content of spans of the recording (seconds), for chord
    /// suggestions. In the recording's own key, ignoring transposition.
    pub fn chroma(&self, spans: &[(f64, f64)]) -> Vec<Chroma> {
        let Some(track) = self.track.lock().unwrap().clone() else {
            return vec![Chroma::default(); spans.len()];
        };
        spans
            .iter()
            .map(|&(a, b)| {
                chroma::chroma(
                    &track.samples,
                    self.sample_rate,
                    self.to_frames(a),
                    self.to_frames(b),
                )
            })
            .collect()
    }

    fn to_frames(&self, seconds: f64) -> usize {
        let frames = *self.track_frames.lock().unwrap();
        ((seconds.max(0.0) * self.sample_rate as f64) as usize).min(frames)
    }

    fn send(&self, cmd: Command) -> Result<()> {
        self.commands
            .send(cmd)
            .map_err(|_| EngineError::Device("audio thread is not running".into()))
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown.take() {
            let _ = tx.send(());
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn open_stream(
    shared: Arc<Shared>,
    commands: Receiver<Command>,
    garbage: Sender<Arc<Track>>,
) -> Result<(cpal::Stream, u32)> {
    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or_else(|| EngineError::Device("no output device found".into()))?;
    let supported = device
        .default_output_config()
        .map_err(|e| EngineError::Device(e.to_string()))?;
    let format = supported.sample_format();
    let config: StreamConfig = supported.into();
    let rate = config.sample_rate;
    let renderer = Renderer::new(rate, shared.clone(), commands, garbage);

    let stream = match format {
        SampleFormat::F32 => build::<f32>(&device, config, renderer, shared),
        SampleFormat::I16 => build::<i16>(&device, config, renderer, shared),
        SampleFormat::I32 => build::<i32>(&device, config, renderer, shared),
        SampleFormat::U16 => build::<u16>(&device, config, renderer, shared),
        other => return Err(EngineError::UnsupportedFormat(format!("{other:?}"))),
    }?;
    stream
        .play()
        .map_err(|e| EngineError::Device(e.to_string()))?;
    Ok((stream, rate))
}

fn build<T>(
    device: &cpal::Device,
    config: StreamConfig,
    mut renderer: Renderer,
    shared: Arc<Shared>,
) -> Result<cpal::Stream>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = config.channels as usize;
    // Stereo scratch buffer; large device buffers are rendered in pieces.
    let mut scratch = vec![0.0f32; 4096 * 2];

    device
        .build_output_stream(
            config,
            move |data: &mut [T], info: &cpal::OutputCallbackInfo| {
                let ts = info.timestamp();
                let latency = ts.playback.duration_since(ts.callback);
                shared
                    .output_latency_ns
                    .store(latency.as_nanos() as u64, Ordering::Relaxed);
                let frames = data.len() / channels;
                let mut offset = 0;
                while offset < frames {
                    let n = (frames - offset).min(scratch.len() / 2);
                    let buf = &mut scratch[..n * 2];
                    renderer.render(buf);
                    for (i, frame) in data[offset * channels..(offset + n) * channels]
                        .chunks_exact_mut(channels)
                        .enumerate()
                    {
                        let (l, r) = (buf[i * 2], buf[i * 2 + 1]);
                        if channels == 1 {
                            frame[0] = T::from_sample((l + r) * 0.5);
                        } else {
                            frame[0] = T::from_sample(l);
                            frame[1] = T::from_sample(r);
                            for s in &mut frame[2..] {
                                *s = T::from_sample(0.0);
                            }
                        }
                    }
                    offset += n;
                }
            },
            |err| eprintln!("shed-engine: stream error: {err}"),
            None,
        )
        .map_err(|e| EngineError::Device(e.to_string()))
}
