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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peaks_bucket_and_clamp() {
        let audio = [0.1, -0.2, 0.5, 0.0, 0.0, 0.0, -2.0, 0.3];
        assert_eq!(compute_peaks(&audio, 2), vec![0.5, 1.0]);
        assert_eq!(compute_peaks(&audio, 3).len(), 2);
    }
}
