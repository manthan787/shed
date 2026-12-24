//! Microphone capture: mono audio from the default input device, with
//! anchors that tie captured samples to the position being heard, so what
//! was played can be scored against the recording.

use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample, StreamConfig};
use crossbeam_channel::{bounded, Sender};

use crate::atomic::AtomicF32;
use crate::listen::{heard_notes, Anchor, HeardNote};
use crate::renderer::Shared;
use crate::{EngineError, Result};

/// At most this much is kept (an hour at 48 kHz is ~690 MB of f32s; ten minutes is plenty for a take).
const MAX_SECS: usize = 600;

#[derive(Default)]
struct Capture {
    samples: Vec<f32>,
    anchors: Vec<Anchor>,
    rate: u32,
}

/// A running capture. Dropping it stops the device.
pub struct Mic {
    data: Arc<Mutex<Capture>>,
    level: Arc<AtomicF32>,
    stop: Option<Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl Mic {
    /// Open the default input device and start capturing. `output_rate` is
    /// the playback stream's rate, for reading the heard position.
    pub fn start(shared: Arc<Shared>, output_rate: u32) -> Result<Self> {
        let data = Arc::new(Mutex::new(Capture::default()));
        let level = Arc::new(AtomicF32::new(0.0));
        let (ready_tx, ready_rx) = bounded::<Result<()>>(1);
        let (stop_tx, stop_rx) = bounded::<()>(1);
        let (d, l) = (data.clone(), level.clone());
        // Streams aren't Send on every platform: own it on its own thread.
        let thread = std::thread::Builder::new()
            .name("shed-mic".into())
            .spawn(move || match open(d, l, shared, output_rate) {
                Ok(stream) => {
                    let _ = ready_tx.send(Ok(()));
                    let _ = stop_rx.recv();
                    drop(stream);
                }
                Err(e) => {
                    let _ = ready_tx.send(Err(e));
                }
            })
            .map_err(|e| EngineError::Device(e.to_string()))?;
        ready_rx
            .recv()
            .map_err(|_| EngineError::Device("microphone thread ended".into()))??;
        Ok(Self {
            data,
            level,
            stop: Some(stop_tx),
            thread: Some(thread),
        })
    }

    /// Recent peak input level, 0..=1.
    pub fn level(&self) -> f32 {
        self.level.load()
    }

    /// Stop the device and turn the capture into notes.
    pub fn finish(mut self) -> Vec<HeardNote> {
        self.shutdown();
        let cap = std::mem::take(&mut *self.data.lock().unwrap_or_else(|e| e.into_inner()));
        if cap.rate == 0 {
            return vec![];
        }
        heard_notes(&cap.samples, cap.rate, &cap.anchors)
    }

    fn shutdown(&mut self) {
        if let Some(tx) = self.stop.take() {
            let _ = tx.send(());
        }
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for Mic {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn open(
    data: Arc<Mutex<Capture>>,
    level: Arc<AtomicF32>,
    shared: Arc<Shared>,
    output_rate: u32,
) -> Result<cpal::Stream> {
    let device = cpal::default_host()
        .default_input_device()
        .ok_or_else(|| EngineError::Device("no microphone or audio input found".into()))?;
    let supported = device
        .default_input_config()
        .map_err(|e| EngineError::Device(e.to_string()))?;
    let format = supported.sample_format();
    let config: StreamConfig = supported.into();
    data.lock().unwrap_or_else(|e| e.into_inner()).rate = config.sample_rate;
    let stream = match format {
        SampleFormat::F32 => build::<f32>(&device, config, data, level, shared, output_rate),
        SampleFormat::I16 => build::<i16>(&device, config, data, level, shared, output_rate),
        SampleFormat::I32 => build::<i32>(&device, config, data, level, shared, output_rate),
        SampleFormat::U16 => build::<u16>(&device, config, data, level, shared, output_rate),
        other => return Err(EngineError::UnsupportedFormat(format!("{other:?}"))),
    }?;
    stream
        .play()
        .map_err(|e| EngineError::Device(e.to_string()))?;
    Ok(stream)
}

fn build<T>(
    device: &cpal::Device,
    config: StreamConfig,
    data: Arc<Mutex<Capture>>,
    level: Arc<AtomicF32>,
    shared: Arc<Shared>,
    output_rate: u32,
) -> Result<cpal::Stream>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = config.channels as usize;
    let rate = config.sample_rate as usize;
    let mut peak = 0f32;
    device
        .build_input_stream(
            config,
            move |input: &[T], info: &cpal::InputCallbackInfo| {
                // The first frame here was captured `delay` ago: read the heard
                // position at that moment.
                let ts = info.timestamp();
                let delay = ts.callback.duration_since(ts.capture).as_nanos() as u64;
                let at = shared.now_ns().saturating_sub(delay);
                let playing = shared.playing.load(Ordering::Relaxed);
                let anchor_source = shared.heard_at(output_rate, at);
                let speed = if playing {
                    shared.speed.load() as f64
                } else {
                    0.0
                };

                let Ok(mut cap) = data.lock() else { return };
                if cap.samples.len() > MAX_SECS * rate {
                    return;
                }
                let frame = cap.samples.len();
                if cap
                    .anchors
                    .last()
                    .is_none_or(|a| a.speed != speed || frame - a.frame >= rate / 4)
                {
                    cap.anchors.push(Anchor {
                        frame,
                        source: anchor_source,
                        speed,
                    });
                }
                peak *= 0.9;
                for f in input.chunks_exact(channels) {
                    let x = f.iter().map(|s| f32::from_sample(*s)).sum::<f32>() / channels as f32;
                    peak = peak.max(x.abs());
                    cap.samples.push(x);
                }
                level.store(peak.min(1.0));
            },
            |err| eprintln!("shed-engine: microphone error: {err}"),
            None,
        )
        .map_err(|e| EngineError::Device(e.to_string()))
}
