//! # shed-engine
//!
//! The audio core of Shed, a practice and transcription tool for musicians.
//!
//! The crate is split so that everything except the device layer can be
//! tested offline:
//!
//! - [`decode`]: file decoding (via Symphonia), down-mixing and resampling.
//! - [`peaks`]: waveform overview data for the UI.
//! - [`renderer`]: the real-time core. Time-stretch, pitch-shift, looping
//!   and seeking, with no device dependency.
//! - [`synth`]: a small piano-like synth for monitoring played notes.
//! - [`analysis`]: per-key pitch strengths at the playhead.
//! - [`tempo`]: tempo estimation and beat tracking.
//! - [`click`]: the metronome click.
//! - [`engine`]: wires the renderer to the system output device (via cpal)
//!   and exposes a thread-safe control API.

pub mod analysis;
pub mod chroma;
pub mod click;
pub mod decode;
pub mod engine;
pub mod filter;
pub mod listen;
pub mod spectrogram;
pub mod mic;
pub mod peaks;
pub mod renderer;
pub mod synth;
pub mod tempo;

mod atomic;

pub use engine::{ClickKind, Engine, TrackInfo};

/// Errors produced by the engine.
#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
    #[error("could not decode audio: {0}")]
    Decode(#[from] symphonia::core::errors::Error),
    #[error("file contains no playable audio track")]
    NoAudioTrack,
    #[error("resampling failed: {0}")]
    Resample(String),
    #[error("audio device error: {0}")]
    Device(String),
    #[error("unsupported output sample format: {0}")]
    UnsupportedFormat(String),
}

pub type Result<T> = std::result::Result<T, EngineError>;
