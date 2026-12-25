//! A spectrogram laid out by pitch, for seeing which notes sound: rows run
//! from A0 to C8, a few per semitone, so they line up with piano keys.
//!
//! Two window sizes: a long one below middle C, where notes are close in
//! hertz and need fine frequency resolution, and a short one above, where
//! fast lines need fine timing.

use realfft::RealFftPlanner;

/// Lowest row's pitch (A0) and the number of semitones covered (to C8).
pub const LOW_MIDI: f32 = 21.0;
pub const SEMITONES: usize = 88;
/// Rows per semitone.
pub const PER_SEMITONE: usize = 3;
pub const ROWS: usize = SEMITONES * PER_SEMITONE;
/// Range shown, in dB below the loudest point of the request.
const RANGE_DB: f32 = 72.0;

const LONG: usize = 8192;
const SHORT: usize = 2048;
/// The long window below this octave, the short one above, blended across it
/// so there's no seam.
const BLEND_LO_MIDI: f32 = 54.0;
const BLEND_HI_MIDI: f32 = 66.0;

/// The MIDI pitch at the centre of `row` (row 0 lowest).
pub fn row_pitch(row: usize) -> f32 {
    LOW_MIDI + (row as f32 - (PER_SEMITONE as f32 - 1.0) / 2.0) / PER_SEMITONE as f32
}

fn hz(midi: f32) -> f32 {
    440.0 * 2f32.powf((midi - 69.0) / 12.0)
}

struct Band {
    fft: std::sync::Arc<dyn realfft::RealToComplex<f32>>,
    window: Vec<f32>,
    input: Vec<f32>,
    spec: Vec<realfft::num_complex::Complex<f32>>,
    /// For each row this band draws: the bin range it covers (fractional).
    rows: Vec<(usize, f32, f32)>,
}

impl Band {
    fn new(
        planner: &mut RealFftPlanner<f32>,
        n: usize,
        sample_rate: u32,
        rows: impl Iterator<Item = usize>,
    ) -> Self {
        let fft = planner.plan_fft_forward(n);
        let bin_hz = sample_rate as f32 / n as f32;
        let half = 0.5 / PER_SEMITONE as f32;
        Band {
            window: (0..n)
                .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / (n - 1) as f32).cos())
                .collect(),
            input: fft.make_input_vec(),
            spec: fft.make_output_vec(),
            rows: rows
                .map(|r| {
                    let p = row_pitch(r);
                    (r, hz(p - half) / bin_hz, hz(p + half) / bin_hz)
                })
                .collect(),
            fft,
        }
    }

    /// One column: power (linear) for this band's rows, written into `out`.
    fn column(&mut self, mono: &dyn Fn(isize) -> f32, centre: isize, out: &mut [f32]) {
        let n = self.window.len() as isize;
        for (i, x) in self.input.iter_mut().enumerate() {
            *x = mono(centre - n / 2 + i as isize) * self.window[i];
        }
        if self.fft.process(&mut self.input, &mut self.spec).is_err() {
            return;
        }
        let last = self.spec.len() - 1;
        let mag = |b: usize| self.spec[b.min(last)].norm_sqr();
        for &(r, b0, b1) in &self.rows {
            // A row narrower than a bin: read between bins. Wider: the loudest bin in it.
            let v = if b1 - b0 < 1.0 {
                let c = (b0 + b1) * 0.5;
                let i = c.floor() as usize;
                let f = c - i as f32;
                mag(i) * (1.0 - f) + mag(i + 1) * f
            } else {
                (b0.ceil() as usize..=b1.floor() as usize)
                    .map(mag)
                    .fold(0.0, f32::max)
            };
            out[r] = v;
        }
    }
}

/// Spectrogram of frames `start..end` of interleaved stereo audio, `columns`
/// wide: `ROWS * columns` bytes, row-major from the lowest row, 0 silent to
/// 255 loudest (log scale, relative to the loudest point here).
pub fn spectrogram(
    stereo: &[f32],
    sample_rate: u32,
    start: usize,
    end: usize,
    columns: usize,
) -> Vec<u8> {
    let frames = stereo.len() / 2;
    let columns = columns.clamp(1, 4096);
    let mut out = vec![0u8; ROWS * columns];
    if end <= start || frames == 0 {
        return out;
    }
    let mono = |i: isize| -> f32 {
        if i < 0 || i as usize >= frames {
            0.0
        } else {
            let i = i as usize;
            (stereo[i * 2] + stereo[i * 2 + 1]) * 0.5
        }
    };
    let row_of = |m: f32| (((m - LOW_MIDI) * PER_SEMITONE as f32) as usize).min(ROWS);
    let (b0, b1) = (row_of(BLEND_LO_MIDI), row_of(BLEND_HI_MIDI));
    let mut planner = RealFftPlanner::new();
    let mut low = Band::new(&mut planner, LONG, sample_rate, 0..b1);
    let mut high = Band::new(&mut planner, SHORT, sample_rate, b0..ROWS);
    // The short window gathers less energy per bin: bring it level with the long one.
    let gain = ((LONG / SHORT) as f32).powi(2);
    let step = (end - start) as f64 / columns as f64;
    let mut power = vec![0f32; ROWS * columns];
    let mut lo_col = vec![0f32; ROWS];
    let mut hi_col = vec![0f32; ROWS];
    for c in 0..columns {
        let centre = (start as f64 + (c as f64 + 0.5) * step) as isize;
        low.column(&mono, centre, &mut lo_col);
        high.column(&mono, centre, &mut hi_col);
        for r in 0..ROWS {
            let v = if r < b0 {
                lo_col[r]
            } else if r >= b1 {
                hi_col[r] * gain
            } else {
                // Across the blend octave: from one window to the other, in dB.
                let f = (r - b0) as f32 / (b1 - b0) as f32;
                let (a, b) = (lo_col[r], hi_col[r] * gain);
                if a <= 0.0 && b <= 0.0 {
                    0.0
                } else {
                    (a.max(1e-12).ln() * (1.0 - f) + b.max(1e-12).ln() * f).exp()
                }
            };
            power[r * columns + c] = v;
        }
    }
    let peak = power.iter().cloned().fold(0.0, f32::max);
    if peak <= 0.0 {
        return out;
    }
    let floor_db = 10.0 * peak.log10() - RANGE_DB;
    for (o, &p) in out.iter_mut().zip(&power) {
        if p > 0.0 {
            let db = 10.0 * p.log10();
            *o = (((db - floor_db) / RANGE_DB).clamp(0.0, 1.0) * 255.0) as u8;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(midi: f32, secs: f32, sr: u32) -> Vec<f32> {
        let f = hz(midi);
        (0..(secs * sr as f32) as usize)
            .flat_map(|i| {
                let v = (std::f32::consts::TAU * f * i as f32 / sr as f32).sin() * 0.5;
                [v, v]
            })
            .collect()
    }

    fn loudest_row(spec: &[u8], columns: usize, c: usize) -> usize {
        (0..ROWS).max_by_key(|&r| spec[r * columns + c]).unwrap()
    }

    #[test]
    fn a_tone_lights_its_own_row() {
        let sr = 44_100;
        for midi in [33.0, 45.0, 57.0, 69.0, 81.0, 96.0] {
            let s = tone(midi, 1.0, sr);
            let spec = spectrogram(&s, sr, 0, s.len() / 2, 8);
            let r = loudest_row(&spec, 8, 4);
            assert!(
                (row_pitch(r) - midi).abs() < 0.5,
                "midi {midi}: row {r} is {}",
                row_pitch(r)
            );
        }
    }

    #[test]
    fn silence_is_dark_and_rows_start_at_a0() {
        let s = vec![0.0; 44_100 * 2];
        assert!(spectrogram(&s, 44_100, 0, 44_100, 4)
            .iter()
            .all(|&v| v == 0));
        assert!((row_pitch(1) - 21.0).abs() < 1e-4);
    }
}
