//! Pitch analysis: how strongly each piano key is sounding at a point in the
//! recording. Drives the "what's sounding" overlay on the on-screen keyboard.
//!
//! A single long FFT (≈340 ms at 48 kHz) is taken around the playhead and the
//! energy near each key's fundamental is read off, after compensating for any
//! transposition so the keys match what you hear. Overtones light up too, so
//! this shows harmonic content rather than clean note detection; it's meant
//! as a visual aid for your ear, not a transcription.

use std::sync::Arc;

use realfft::num_complex::Complex;
use realfft::{RealFftPlanner, RealToComplex};

pub const KEYS: usize = 88;
/// MIDI note number of the lowest piano key (A0).
pub const LOWEST_NOTE: u8 = 21;
const FFT_SIZE: usize = 16_384;
/// Display range: keys this far below the loudest key read as silent.
const RANGE_DB: f32 = 42.0;

pub struct Analyzer {
    fft: Arc<dyn RealToComplex<f32>>,
    window: Vec<f32>,
    input: Vec<f32>,
    spectrum: Vec<Complex<f32>>,
    scratch: Vec<Complex<f32>>,
}

impl Default for Analyzer {
    fn default() -> Self {
        Self::new()
    }
}

impl Analyzer {
    pub fn new() -> Self {
        let fft = RealFftPlanner::<f32>::new().plan_fft_forward(FFT_SIZE);
        let window = (0..FFT_SIZE)
            .map(|i| {
                let x = i as f32 / (FFT_SIZE - 1) as f32;
                0.5 - 0.5 * (std::f32::consts::TAU * x).cos()
            })
            .collect();
        Self {
            input: fft.make_input_vec(),
            spectrum: fft.make_output_vec(),
            scratch: fft.make_scratch_vec(),
            fft,
            window,
        }
    }

    /// Key strengths (0..=1) for the 88 piano keys, for interleaved stereo
    /// audio around `center` (in frames), as heard after transposing by
    /// `semitones`.
    pub fn key_strengths(
        &mut self,
        stereo: &[f32],
        sample_rate: u32,
        center: usize,
        semitones: f32,
    ) -> [f32; KEYS] {
        let frames = stereo.len() / 2;
        let start = center as isize - FFT_SIZE as isize / 2;
        for (i, slot) in self.input.iter_mut().enumerate() {
            let idx = start + i as isize;
            let mono = if idx >= 0 && (idx as usize) < frames {
                let j = idx as usize * 2;
                (stereo[j] + stereo[j + 1]) * 0.5
            } else {
                0.0
            };
            *slot = mono * self.window[i];
        }
        if self
            .fft
            .process_with_scratch(&mut self.input, &mut self.spectrum, &mut self.scratch)
            .is_err()
        {
            return [0.0; KEYS];
        }

        let bin_hz = sample_rate as f32 / FFT_SIZE as f32;
        let shift = 2f32.powf(semitones / 12.0);
        let quarter_tone = 2f32.powf(0.5 / 12.0);
        let mut db = [f32::NEG_INFINITY; KEYS];
        for (k, out) in db.iter_mut().enumerate() {
            let note = LOWEST_NOTE as f32 + k as f32;
            // The source frequency that, after transposition, lands on this key.
            let freq = 440.0 * 2f32.powf((note - 69.0) / 12.0) / shift;
            let lo = (freq / quarter_tone / bin_hz).floor().max(1.0) as usize;
            let hi = ((freq * quarter_tone / bin_hz).ceil() as usize).min(self.spectrum.len() - 1);
            if lo > hi {
                continue;
            }
            let peak = if hi - lo <= 3 {
                // Bins are coarse relative to a semitone (low register): read
                // the magnitude at the key's exact frequency so neighbouring
                // keys don't all report the same bin.
                let pos = freq / bin_hz;
                let i = pos.floor() as usize;
                let frac = pos - i as f32;
                let a = self.spectrum[i].norm();
                let b = self.spectrum[(i + 1).min(self.spectrum.len() - 1)].norm();
                let m = a + (b - a) * frac;
                m * m
            } else {
                self.spectrum[lo..=hi]
                    .iter()
                    .map(|c| c.norm_sqr())
                    .fold(0.0f32, f32::max)
            };
            *out = 10.0 * (peak + 1e-12).log10();
        }

        let max = db.iter().copied().fold(f32::NEG_INFINITY, f32::max);
        let mut strengths = [0.0; KEYS];
        // Ignore near-silence entirely so quiet passages don't light up noise.
        if max < -40.0 {
            return strengths;
        }
        for (s, d) in strengths.iter_mut().zip(db) {
            *s = ((d - (max - RANGE_DB)) / RANGE_DB)
                .clamp(0.0, 1.0)
                .powf(1.5);
        }
        strengths
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(freqs: &[f32], rate: u32, frames: usize) -> Vec<f32> {
        (0..frames)
            .flat_map(|i| {
                let t = i as f32 / rate as f32;
                let s: f32 = freqs
                    .iter()
                    .map(|f| (t * f * std::f32::consts::TAU).sin() * 0.2)
                    .sum();
                [s, s]
            })
            .collect()
    }

    fn strongest(s: &[f32; KEYS]) -> u8 {
        let (i, _) = s
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.partial_cmp(b.1).unwrap())
            .unwrap();
        LOWEST_NOTE + i as u8
    }

    #[test]
    fn finds_a440() {
        let audio = tone(&[440.0], 48_000, 48_000);
        let s = Analyzer::new().key_strengths(&audio, 48_000, 24_000, 0.0);
        assert_eq!(strongest(&s), 69);
    }

    #[test]
    fn follows_transposition() {
        let audio = tone(&[440.0], 48_000, 48_000);
        let s = Analyzer::new().key_strengths(&audio, 48_000, 24_000, 3.0);
        assert_eq!(strongest(&s), 72);
    }

    #[test]
    fn chord_lights_its_notes() {
        // C major triad: C4, E4, G4.
        let audio = tone(&[261.63, 329.63, 392.0], 48_000, 48_000);
        let s = Analyzer::new().key_strengths(&audio, 48_000, 24_000, 0.0);
        for note in [60u8, 64, 67] {
            assert!(s[(note - LOWEST_NOTE) as usize] > 0.8, "note {note}");
        }
        assert!(s[(62 - LOWEST_NOTE) as usize] < 0.3);
    }

    #[test]
    fn separates_neighbouring_bass_notes() {
        // E2 (82.4 Hz): its neighbours Eb2 and F2 should be clearly weaker.
        let audio = tone(&[82.41], 48_000, 48_000);
        let s = Analyzer::new().key_strengths(&audio, 48_000, 24_000, 0.0);
        assert_eq!(strongest(&s), 40);
        let e2 = s[(40 - LOWEST_NOTE) as usize];
        assert!(s[(39 - LOWEST_NOTE) as usize] < e2 * 0.8);
        assert!(s[(41 - LOWEST_NOTE) as usize] < e2 * 0.8);
    }

    #[test]
    fn silence_is_dark() {
        let audio = vec![0.0; 48_000 * 2];
        let s = Analyzer::new().key_strengths(&audio, 48_000, 24_000, 0.0);
        assert!(s.iter().all(|&v| v == 0.0));
    }
}
