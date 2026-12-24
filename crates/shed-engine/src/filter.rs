//! "Isolate": filters for hearing one part of the band more clearly.
//!
//! Biquads from the RBJ Audio EQ Cookbook, cascaded for steeper slopes.

use std::f64::consts::PI;

/// What to bring forward.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Isolate {
    #[default]
    Off,
    /// Low-pass: the bass line and kick.
    Bass,
    /// Band-pass over the range most lead lines sit in.
    Melody,
    /// High-pass: everything but the bass, for hearing voicings.
    NoBass,
    /// Cancel what's panned to the centre (often the soloist or vocal).
    NoCentre,
}

impl Isolate {
    pub fn from_index(i: u8) -> Self {
        match i {
            1 => Self::Bass,
            2 => Self::Melody,
            3 => Self::NoBass,
            4 => Self::NoCentre,
            _ => Self::Off,
        }
    }
    pub fn index(self) -> u8 {
        match self {
            Self::Off => 0,
            Self::Bass => 1,
            Self::Melody => 2,
            Self::NoBass => 3,
            Self::NoCentre => 4,
        }
    }
}

#[derive(Debug, Clone, Copy, Default)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    fn new(kind: Kind, freq: f64, q: f64, rate: f64) -> Self {
        let w = 2.0 * PI * freq / rate;
        let (sin, cos) = w.sin_cos();
        let alpha = sin / (2.0 * q);
        let (b0, b1, b2) = match kind {
            Kind::LowPass => ((1.0 - cos) / 2.0, 1.0 - cos, (1.0 - cos) / 2.0),
            Kind::HighPass => ((1.0 + cos) / 2.0, -(1.0 + cos), (1.0 + cos) / 2.0),
        };
        let a0 = 1.0 + alpha;
        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: -2.0 * cos / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// Transposed direct form II.
    #[inline]
    fn run(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

#[derive(Debug, Clone, Copy)]
enum Kind {
    LowPass,
    HighPass,
}

/// Butterworth Qs for a 4th-order (24 dB/octave) cascade of two biquads.
const Q4: [f64; 2] = [0.541_196_1, 1.306_563];

/// Up to four biquads per channel and a make-up gain.
pub struct Isolator {
    mode: Isolate,
    rate: f64,
    stages: Vec<[Biquad; 2]>,
    gain: f32,
}

impl Isolator {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            mode: Isolate::Off,
            rate: sample_rate as f64,
            stages: Vec::new(),
            gain: 1.0,
        }
    }

    pub fn mode(&self) -> Isolate {
        self.mode
    }

    pub fn set_mode(&mut self, mode: Isolate) {
        if mode == self.mode {
            return;
        }
        self.mode = mode;
        let r = self.rate;
        let stage = |k: Kind, f: f64, q: f64| [Biquad::new(k, f, q, r); 2];
        let (stages, gain) = match mode {
            Isolate::Off | Isolate::NoCentre => (vec![], 1.0),
            Isolate::Bass => (
                Q4.iter().map(|&q| stage(Kind::LowPass, 220.0, q)).collect(),
                1.6,
            ),
            Isolate::Melody => {
                let mut v: Vec<_> = Q4
                    .iter()
                    .map(|&q| stage(Kind::HighPass, 300.0, q))
                    .collect();
                v.extend(Q4.iter().map(|&q| stage(Kind::LowPass, 3500.0, q)));
                (v, 1.4)
            }
            Isolate::NoBass => (
                Q4.iter()
                    .map(|&q| stage(Kind::HighPass, 180.0, q))
                    .collect(),
                1.1,
            ),
        };
        self.stages = stages;
        self.gain = gain;
    }

    /// Filter interleaved stereo in place.
    pub fn process(&mut self, out: &mut [f32]) {
        match self.mode {
            Isolate::Off => {}
            Isolate::NoCentre => {
                for f in out.as_chunks_mut::<2>().0 {
                    let side = (f[0] - f[1]) * 0.5;
                    // Keep a little of the original so it isn't hollow.
                    f[0] = side * 1.6 + f[0] * 0.08;
                    f[1] = -side * 1.6 + f[1] * 0.08;
                }
            }
            _ => {
                for f in out.as_chunks_mut::<2>().0 {
                    for (c, s) in f.iter_mut().enumerate() {
                        let mut x = *s as f64;
                        for st in &mut self.stages {
                            x = st[c].run(x);
                        }
                        *s = (x as f32 * self.gain).clamp(-1.0, 1.0);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 48_000;

    /// Output RMS over input RMS for a stereo sine, after the filter settles.
    fn gain_at(mode: Isolate, freq: f64) -> f32 {
        let mut iso = Isolator::new(RATE);
        iso.set_mode(mode);
        let n = RATE as usize;
        let mut buf: Vec<f32> = (0..n)
            .flat_map(|i| {
                let s = (2.0 * PI * freq * i as f64 / RATE as f64).sin() as f32 * 0.5;
                [s, s * 0.3]
            })
            .collect();
        let rms = |b: &[f32]| (b.iter().map(|x| x * x).sum::<f32>() / b.len() as f32).sqrt();
        let before = rms(&buf[n..]);
        iso.process(&mut buf);
        rms(&buf[n..]) / before
    }

    #[test]
    fn bass_keeps_lows_and_drops_highs() {
        assert!(gain_at(Isolate::Bass, 80.0) > 1.0);
        assert!(gain_at(Isolate::Bass, 2000.0) < 0.01);
    }

    #[test]
    fn melody_is_a_band() {
        assert!(gain_at(Isolate::Melody, 60.0) < 0.02);
        assert!(gain_at(Isolate::Melody, 1000.0) > 1.0);
        assert!(gain_at(Isolate::Melody, 12000.0) < 0.05);
    }

    #[test]
    fn no_bass_drops_lows() {
        assert!(gain_at(Isolate::NoBass, 50.0) < 0.05);
        assert!(gain_at(Isolate::NoBass, 1000.0) > 0.95);
    }

    #[test]
    fn no_centre_cancels_what_is_in_both_channels() {
        let mut iso = Isolator::new(RATE);
        iso.set_mode(Isolate::NoCentre);
        let mut centred = vec![0.5f32, 0.5, -0.3, -0.3];
        iso.process(&mut centred);
        assert!(centred.iter().all(|s| s.abs() < 0.05));
        let mut left = vec![0.5f32, 0.0];
        iso.process(&mut left);
        assert!(left[0] > 0.3);
    }

    #[test]
    fn off_passes_through() {
        assert!((gain_at(Isolate::Off, 440.0) - 1.0).abs() < 1e-6);
        assert_eq!(
            Isolate::from_index(Isolate::Melody.index()),
            Isolate::Melody
        );
    }
}
