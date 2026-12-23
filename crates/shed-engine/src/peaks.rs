//! Waveform overview data.

/// Compute peak amplitudes (0..=1) of interleaved stereo audio, one value
/// per `frames_per_peak` frames.
pub fn compute_peaks(stereo: &[f32], frames_per_peak: usize) -> Vec<f32> {
    let frames_per_peak = frames_per_peak.max(1);
    stereo
        .chunks(frames_per_peak * 2)
        .map(|chunk| {
            chunk
                .iter()
                .fold(0.0f32, |acc, s| acc.max(s.abs()))
                .min(1.0)
        })
        .collect()
}

/// RMS level (0..=1) of interleaved stereo audio per `frames_per_bucket`.
pub fn compute_rms(stereo: &[f32], frames_per_bucket: usize) -> Vec<f32> {
    let frames_per_bucket = frames_per_bucket.max(1);
    stereo
        .chunks(frames_per_bucket * 2)
        .map(|chunk| {
            let sum: f32 = chunk.iter().map(|s| s * s).sum();
            (sum / chunk.len().max(1) as f32).sqrt().min(1.0)
        })
        .collect()
}

/// Waveform detail for a window of the track, for drawing at any zoom.
#[derive(Debug, Clone, PartialEq)]
pub enum WaveDetail {
    /// Per screen column: lowest and highest sample, and RMS (mono mix).
    Columns {
        min: Vec<f32>,
        max: Vec<f32>,
        rms: Vec<f32>,
    },
    /// Zoomed in past one sample per column: the samples themselves, starting
    /// at frame `first`.
    Samples { first: usize, samples: Vec<f32> },
}

/// Summarise frames `[start, end)` of interleaved stereo audio into
/// `columns` columns, or return raw samples when there are fewer frames
/// than columns.
pub fn wave_detail(stereo: &[f32], start: usize, end: usize, columns: usize) -> WaveDetail {
    let frames = stereo.len() / 2;
    let end = end.min(frames);
    let start = start.min(end);
    let columns = columns.max(1);
    let mono = |i: usize| (stereo[i * 2] + stereo[i * 2 + 1]) * 0.5;
    if end - start <= columns {
        // Include one frame either side so lines reach the window edges.
        let first = start.saturating_sub(1);
        let last = (end + 1).min(frames);
        return WaveDetail::Samples {
            first,
            samples: (first..last).map(mono).collect(),
        };
    }
    let per = (end - start) as f64 / columns as f64;
    let mut min = Vec::with_capacity(columns);
    let mut max = Vec::with_capacity(columns);
    let mut rms = Vec::with_capacity(columns);
    for c in 0..columns {
        let a = start + (c as f64 * per) as usize;
        let b = (start + ((c + 1) as f64 * per) as usize).clamp(a + 1, end);
        let (mut lo, mut hi, mut sq) = (f32::MAX, f32::MIN, 0.0f32);
        for i in a..b {
            let v = mono(i);
            lo = lo.min(v);
            hi = hi.max(v);
            sq += v * v;
        }
        min.push(lo);
        max.push(hi);
        rms.push((sq / (b - a) as f32).sqrt());
    }
    WaveDetail::Columns { min, max, rms }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detail_columns_and_samples() {
        // Stereo ramp: frame i has value i/100 on both channels.
        let audio: Vec<f32> = (0..100).flat_map(|i| [i as f32 / 100.0; 2]).collect();
        match wave_detail(&audio, 0, 100, 10) {
            WaveDetail::Columns { min, max, .. } => {
                assert_eq!(min.len(), 10);
                assert!((min[0] - 0.0).abs() < 1e-6 && (max[0] - 0.09).abs() < 1e-6);
            }
            other => panic!("expected columns, got {other:?}"),
        }
        match wave_detail(&audio, 10, 20, 50) {
            WaveDetail::Samples { first, samples } => {
                assert_eq!(first, 9);
                assert_eq!(samples.len(), 12);
            }
            other => panic!("expected samples, got {other:?}"),
        }
    }

    #[test]
    fn peaks_bucket_and_clamp() {
        let audio = [0.1, -0.2, 0.5, 0.0, 0.0, 0.0, -2.0, 0.3];
        assert_eq!(compute_peaks(&audio, 2), vec![0.5, 1.0]);
        assert_eq!(compute_peaks(&audio, 3).len(), 2);
    }
}
