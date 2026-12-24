//! Chroma: how much of each pitch class sounds over a span of the recording,
//! for suggesting chord symbols. A separate bass chroma (below ~260 Hz)
//! helps find the root and slash chords.

use realfft::RealFftPlanner;

const FFT: usize = 8192;
const HOP: usize = 2048;
const LOW_HZ: f32 = 40.0;
const BASS_TOP_HZ: f32 = 260.0;
/// High enough for upper voices, low enough that overtones (a B's third
/// harmonic reads as F♯) don't dominate.
const HIGH_HZ: f32 = 1250.0;

/// Pitch-class energy over a span: `treble` from all of the range, `bass`
/// from the low end only. Each is normalised to a maximum of 1 (all zeros
/// for silence).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Chroma {
    pub treble: [f32; 12],
    pub bass: [f32; 12],
}

/// Chroma for the frames `start..end` of interleaved stereo audio.
pub fn chroma(stereo: &[f32], sample_rate: u32, start: usize, end: usize) -> Chroma {
    let frames = stereo.len() / 2;
    let end = end.min(frames);
    if end <= start {
        return Chroma::default();
    }
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(FFT);
    let mut input = fft.make_input_vec();
    let mut spec = fft.make_output_vec();
    let window: Vec<f32> = (0..FFT)
        .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / (FFT - 1) as f32).cos())
        .collect();
    let bin_hz = sample_rate as f32 / FFT as f32;
    // Each bin's pitch class (and whether it's bass), or None outside the range.
    let bins: Vec<Option<(usize, bool)>> = (0..spec.len())
        .map(|b| {
            let f = b as f32 * bin_hz;
            if !(LOW_HZ..=HIGH_HZ).contains(&f) {
                return None;
            }
            let midi = 69.0 + 12.0 * (f / 440.0).log2();
            let nearest = midi.round();
            // Only bins close to a semitone centre: between-note smear adds
            // noise. Low down a bin is wider than a semitone, so keep them all.
            let semitone_hz = f * 0.059_5;
            if bin_hz < semitone_hz * 0.7 && (midi - nearest).abs() > 0.35 {
                return None;
            }
            Some(((nearest as i32).rem_euclid(12) as usize, f < BASS_TOP_HZ))
        })
        .collect();

    let mut treble = [0f32; 12];
    let mut bass = [0f32; 12];
    let mut pos = start;
    let mut frames_used = 0;
    loop {
        for (i, s) in input.iter_mut().enumerate() {
            let j = pos + i;
            *s = if j < end {
                (stereo[j * 2] + stereo[j * 2 + 1]) * 0.5 * window[i]
            } else {
                0.0
            };
        }
        if fft.process(&mut input, &mut spec).is_ok() {
            // Log magnitude, whitened by subtracting the frame's mean, so loud
            // low notes don't drown out the upper voices.
            let mags: Vec<f32> = spec
                .iter()
                .map(|c| (1.0 + 1000.0 * c.norm()).ln())
                .collect();
            let used: Vec<f32> = bins
                .iter()
                .zip(&mags)
                .filter(|(b, _)| b.is_some())
                .map(|(_, &m)| m)
                .collect();
            let mean = used.iter().sum::<f32>() / used.len().max(1) as f32;
            for (b, &m) in bins.iter().zip(&mags) {
                if let Some((pc, is_bass)) = *b {
                    let v = (m - mean).max(0.0);
                    treble[pc] += v;
                    if is_bass {
                        bass[pc] += v;
                    }
                }
            }
            frames_used += 1;
        }
        pos += HOP;
        if pos + FFT / 2 >= end || frames_used > 400 {
            break;
        }
    }
    let norm = |v: &mut [f32; 12]| {
        let max = v.iter().copied().fold(0.0, f32::max);
        if max > 1e-6 {
            v.iter_mut().for_each(|x| *x /= max);
        }
    };
    norm(&mut treble);
    norm(&mut bass);
    Chroma { treble, bass }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 44_100;

    fn tone(midis: &[f32], secs: f32) -> Vec<f32> {
        let n = (secs * RATE as f32) as usize;
        (0..n)
            .flat_map(|i| {
                let t = i as f32 / RATE as f32;
                let s: f32 = midis
                    .iter()
                    .map(|&m| {
                        let f = 440.0 * 2f32.powf((m - 69.0) / 12.0);
                        // A few harmonics, falling off, like a real instrument.
                        (1..=4)
                            .map(|h| {
                                (std::f32::consts::TAU * f * h as f32 * t).sin() / (h * h) as f32
                            })
                            .sum::<f32>()
                    })
                    .sum::<f32>()
                    * 0.1;
                [s, s]
            })
            .collect()
    }

    fn top(v: &[f32; 12], n: usize) -> Vec<usize> {
        let mut idx: Vec<usize> = (0..12).collect();
        idx.sort_by(|a, b| v[*b].partial_cmp(&v[*a]).unwrap());
        let mut t = idx[..n].to_vec();
        t.sort();
        t
    }

    #[test]
    fn finds_the_notes_of_a_chord_and_its_bass() {
        // C2 in the bass, E4 G4 B4 above: Cmaj7.
        let audio = tone(&[36.0, 64.0, 67.0, 71.0], 1.0);
        let c = chroma(&audio, RATE, 0, audio.len() / 2);
        assert_eq!(top(&c.treble, 4), vec![0, 4, 7, 11]);
        assert_eq!(top(&c.bass, 1), vec![0]);
    }

    #[test]
    fn silence_and_empty_spans_are_zero() {
        let silent = vec![0.0f32; RATE as usize * 2];
        assert_eq!(chroma(&silent, RATE, 0, RATE as usize), Chroma::default());
        assert_eq!(chroma(&silent, RATE, 100, 50), Chroma::default());
    }
}
