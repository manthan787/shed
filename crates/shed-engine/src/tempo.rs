//! Tempo estimation and beat tracking.
//!
//! 1. **Onset strength**: log-compressed spectral flux, which peaks wherever
//!    new energy appears (note attacks, the ride cymbal, bass notes).
//! 2. **Tempo**: the beat period that repeats most in the onset strength
//!    (autocorrelation), weighted towards typical tempos.
//! 3. **Beats**: dynamic programming (Ellis, 2007) chooses beat times that
//!    land on strong onsets while keeping the spacing close to the period.
//!
//! Like any tempo estimator this can land on half or double the tempo a
//! musician would count; callers should offer both.

use realfft::RealFftPlanner;

/// Analysis frames per second (approximately: the hop is whole samples).
const FRAME_RATE: f64 = 100.0;
const FFT: usize = 2048;
const MIN_BPM: f64 = 40.0;
const MAX_BPM: f64 = 320.0;
/// Tempo prior: log-normal around this, one octave wide.
const PRIOR_BPM: f64 = 120.0;
const PRIOR_OCTAVES: f64 = 1.0;
/// How strongly beat spacing is held to the period (librosa's default).
const TIGHTNESS: f64 = 100.0;

#[derive(Debug, Clone, PartialEq)]
pub struct TempoEstimate {
    /// Tempo in beats per minute, refined from the tracked beats.
    pub bpm: f64,
    /// Beat times in seconds of the recording, ascending.
    pub beats: Vec<f64>,
    /// 0..=1: how clearly one beat period stands out.
    pub confidence: f32,
}

/// Estimate the tempo and beats of `[start, end)` seconds of interleaved
/// stereo audio. Returns `None` if the range is too short or silent.
pub fn estimate(stereo: &[f32], sample_rate: u32, start: f64, end: f64) -> Option<TempoEstimate> {
    let sr = sample_rate as f64;
    let frames = stereo.len() / 2;
    let a = ((start.max(0.0) * sr) as usize).min(frames);
    let b = ((end * sr) as usize).min(frames);
    if b <= a || (b - a) as f64 / sr < 4.0 {
        return None;
    }
    let hop = (sr / FRAME_RATE).round() as usize;
    let fps = sr / hop as f64;

    let onset = onset_strength(stereo, a, b, hop, sample_rate);
    let (period, confidence) = estimate_period(&onset, fps)?;
    let beat_frames = track_beats(&onset, period);
    if beat_frames.len() < 4 {
        return None;
    }
    // Frame t's window is centred on sample t*hop + FFT/2.
    let to_secs = |f: usize| (a + f * hop + FFT / 2) as f64 / sr;
    let beats: Vec<f64> = beat_frames.into_iter().map(to_secs).collect();
    let bpm = 60.0 / fit_line(&beats).0;
    Some(TempoEstimate {
        bpm,
        beats,
        confidence,
    })
}

/// Least-squares fit of `times[i] ≈ phase + i * period`: `(period, phase)`.
pub fn fit_line(times: &[f64]) -> (f64, f64) {
    let n = times.len() as f64;
    let mean_i = (n - 1.0) / 2.0;
    let mean_t = times.iter().sum::<f64>() / n;
    let (mut num, mut den) = (0.0, 0.0);
    for (i, t) in times.iter().enumerate() {
        let di = i as f64 - mean_i;
        num += di * (t - mean_t);
        den += di * di;
    }
    let period = if den > 0.0 { num / den } else { 0.0 };
    (period, mean_t - period * mean_i)
}

/// Spectral flux of the mono mix, detrended and normalised.
fn onset_strength(stereo: &[f32], a: usize, b: usize, hop: usize, sample_rate: u32) -> Vec<f32> {
    let mut planner = RealFftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(FFT);
    let window: Vec<f32> = (0..FFT)
        .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / FFT as f32).cos())
        .collect();
    // Up to ~11 kHz: cymbals count, hiss above that mostly doesn't.
    let max_bin = ((11_000.0 / sample_rate as f32) * FFT as f32) as usize;
    let max_bin = max_bin.min(FFT / 2);

    let mut input = fft.make_input_vec();
    let mut spectrum = fft.make_output_vec();
    let mut prev = vec![0.0f32; max_bin];
    let mut cur = vec![0.0f32; max_bin];
    let count = (b - a).saturating_sub(FFT) / hop + 1;
    let mut flux = Vec::with_capacity(count);
    for f in 0..count {
        let s = a + f * hop;
        for (i, x) in input.iter_mut().enumerate() {
            let j = s + i;
            let m = if j < b {
                (stereo[j * 2] + stereo[j * 2 + 1]) * 0.5
            } else {
                0.0
            };
            *x = m * window[i];
        }
        if fft.process(&mut input, &mut spectrum).is_err() {
            return Vec::new();
        }
        let mut sum = 0.0;
        for k in 1..max_bin {
            cur[k] = (1.0 + 100.0 * spectrum[k].norm()).ln();
            if f > 0 {
                sum += (cur[k] - prev[k]).max(0.0);
            }
        }
        std::mem::swap(&mut prev, &mut cur);
        flux.push(sum);
    }

    // Subtract a moving average (≈0.3 s) and keep what rises above it.
    let half = (0.15 * FRAME_RATE) as usize;
    let mut prefix = vec![0.0f64; flux.len() + 1];
    for (i, v) in flux.iter().enumerate() {
        prefix[i + 1] = prefix[i] + *v as f64;
    }
    let mut out: Vec<f32> = (0..flux.len())
        .map(|i| {
            let lo = i.saturating_sub(half);
            let hi = (i + half + 1).min(flux.len());
            let mean = (prefix[hi] - prefix[lo]) / (hi - lo) as f64;
            (flux[i] as f64 - mean).max(0.0) as f32
        })
        .collect();
    let n = out.len().max(1) as f32;
    let rms = (out.iter().map(|v| v * v).sum::<f32>() / n).sqrt();
    if rms > 0.0 {
        out.iter_mut().for_each(|v| *v /= rms);
    }
    out
}

/// Beat period in frames (fractional) and a confidence, from the
/// autocorrelation of the onset strength.
fn estimate_period(onset: &[f32], fps: f64) -> Option<(f64, f32)> {
    let min_lag = (fps * 60.0 / MAX_BPM).floor() as usize;
    let max_lag = ((fps * 60.0 / MIN_BPM).ceil() as usize).min(onset.len() / 2);
    if max_lag <= min_lag + 2 {
        return None;
    }
    let ac: Vec<f64> = (0..=max_lag + 1)
        .map(|lag| {
            let n = onset.len() - lag;
            let s: f64 = (0..n)
                .map(|i| onset[i] as f64 * onset[i + lag] as f64)
                .sum();
            s / n as f64
        })
        .collect();
    if ac[0] <= 0.0 {
        return None;
    }
    let weighted = |lag: usize| {
        let bpm = fps * 60.0 / lag as f64;
        let z = (bpm / PRIOR_BPM).log2() / PRIOR_OCTAVES;
        ac[lag] * (-0.5 * z * z).exp()
    };
    let mut best = (min_lag..=max_lag).max_by(|x, y| weighted(*x).total_cmp(&weighted(*y)))?;
    // Accents on 2 and 4 (as in swing) make every other beat look like the
    // pulse. If the half period is nearly as periodic, there's a hit on
    // every beat of the faster tempo: count that, as a musician would.
    let half_lo = (best / 2).saturating_sub(1).max(min_lag);
    let half_hi = (best / 2 + 1).min(max_lag);
    if half_lo <= half_hi {
        let half = (half_lo..=half_hi).max_by(|x, y| ac[*x].total_cmp(&ac[*y]))?;
        if ac[half] >= 0.6 * ac[best] {
            best = half;
        }
    }
    // Parabolic interpolation around the peak for a sub-frame period.
    let (y0, y1, y2) = (ac[best - 1], ac[best], ac[best + 1]);
    let denom = y0 - 2.0 * y1 + y2;
    let delta = if denom.abs() > 1e-12 {
        (0.5 * (y0 - y2) / denom).clamp(-0.5, 0.5)
    } else {
        0.0
    };
    let period = best as f64 + delta;

    // Confidence: the peak's height against the typical correlation.
    let mean = (min_lag..=max_lag).map(|l| ac[l]).sum::<f64>() / (max_lag - min_lag + 1) as f64;
    let confidence = ((ac[best] / ac[0] - mean / ac[0]) * 2.0).clamp(0.0, 1.0) as f32;
    Some((period, confidence))
}

/// Ellis's dynamic-programming beat tracker. Returns beat frame indices.
fn track_beats(onset: &[f32], period: f64) -> Vec<usize> {
    let n = onset.len();
    // Smooth the onset strength slightly so beats can sit between peaks.
    let w = (period / 32.0).max(1.0);
    let radius = period.round() as isize;
    let kernel: Vec<f64> = (-radius..=radius)
        .map(|i| (-0.5 * (i as f64 / w).powi(2)).exp())
        .collect();
    let local: Vec<f64> = (0..n as isize)
        .map(|i| {
            kernel
                .iter()
                .enumerate()
                .filter_map(|(k, kv)| {
                    let j = i + k as isize - radius;
                    (j >= 0 && (j as usize) < n).then(|| kv * onset[j as usize] as f64)
                })
                .sum()
        })
        .collect();

    let lo = (period / 2.0).round() as usize;
    let hi = (period * 2.0).round() as usize;
    let mut score = vec![0.0f64; n];
    let mut back = vec![usize::MAX; n];
    for i in 0..n {
        let mut best = f64::MIN;
        let mut arg = usize::MAX;
        for gap in lo.max(1)..=hi {
            if gap > i {
                break;
            }
            let j = i - gap;
            let penalty = TIGHTNESS * (gap as f64 / period).ln().powi(2);
            let s = score[j] - penalty;
            if s > best {
                best = s;
                arg = j;
            }
        }
        score[i] = local[i]
            + if arg != usize::MAX {
                best.max(0.0)
            } else {
                0.0
            };
        back[i] = if arg != usize::MAX && best > 0.0 {
            arg
        } else {
            usize::MAX
        };
    }

    // End on the last strong local maximum of the cumulative score.
    let maxima: Vec<usize> = (1..n.saturating_sub(1))
        .filter(|&i| score[i] > score[i - 1] && score[i] >= score[i + 1])
        .collect();
    if maxima.is_empty() {
        return Vec::new();
    }
    let mut vals: Vec<f64> = maxima.iter().map(|&i| score[i]).collect();
    vals.sort_by(f64::total_cmp);
    let median = vals[vals.len() / 2];
    let Some(&last) = maxima.iter().rev().find(|&&i| score[i] >= 0.5 * median) else {
        return Vec::new();
    };
    let mut beats = vec![last];
    let mut i = last;
    while back[i] != usize::MAX {
        i = back[i];
        beats.push(i);
    }
    beats.reverse();

    // Trim weak beats at either end (silence before or after the music).
    let rms = (local.iter().map(|v| v * v).sum::<f64>() / n as f64).sqrt();
    let strong = |b: &usize| local[*b] >= 0.5 * rms;
    let first = beats.iter().position(strong).unwrap_or(0);
    let last = beats.iter().rposition(strong).unwrap_or(beats.len() - 1);
    beats[first..=last].to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: u32 = 44_100;

    /// Deterministic noise so tests don't need a RNG crate.
    fn noise(seed: &mut u32) -> f32 {
        *seed ^= *seed << 13;
        *seed ^= *seed >> 17;
        *seed ^= *seed << 5;
        (*seed as f32 / u32::MAX as f32) * 2.0 - 1.0
    }

    /// Stereo audio with a decaying burst at each time in `hits` (seconds,
    /// with a gain), over a little background noise.
    fn render(seconds: f64, hits: &[(f64, f32)]) -> Vec<f32> {
        let n = (seconds * SR as f64) as usize;
        let mut mono = vec![0.0f32; n];
        let mut seed = 0x1234_5678;
        for m in mono.iter_mut() {
            *m = noise(&mut seed) * 0.01;
        }
        for &(t, g) in hits {
            let s = (t * SR as f64) as usize;
            for i in 0..(0.12 * SR as f64) as usize {
                if s + i >= n {
                    break;
                }
                let env = (-(i as f32) / (0.025 * SR as f32)).exp();
                let tone = (std::f32::consts::TAU * 220.0 * i as f32 / SR as f32).sin();
                mono[s + i] += g * env * (0.6 * noise(&mut seed) + 0.4 * tone);
            }
        }
        mono.into_iter().flat_map(|m| [m, m]).collect()
    }

    #[test]
    fn fit_line_recovers_period_and_phase() {
        let t: Vec<f64> = (0..8).map(|i| 0.25 + i as f64 * 0.5).collect();
        let (p, ph) = fit_line(&t);
        assert!((p - 0.5).abs() < 1e-9 && (ph - 0.25).abs() < 1e-9);
    }

    #[test]
    fn steady_pulse() {
        let bpm = 133.0;
        let first = 0.37;
        let hits: Vec<(f64, f32)> = (0..44)
            .map(|i| (first + i as f64 * 60.0 / bpm, 0.8))
            .collect();
        let audio = render(21.0, &hits);
        let est = estimate(&audio, SR, 0.0, 21.0).expect("estimate");
        assert!((est.bpm - bpm).abs() < 0.5, "bpm {}", est.bpm);
        // Every tracked beat should be within 20 ms of a real hit.
        for b in &est.beats {
            let nearest = hits
                .iter()
                .map(|(t, _)| (t - b).abs())
                .fold(f64::MAX, f64::min);
            assert!(nearest < 0.02, "beat at {b:.3} is {nearest:.3}s from a hit");
        }
        assert!(est.beats.len() >= 40, "only {} beats", est.beats.len());
    }

    #[test]
    fn swung_ride_pattern() {
        // "Ding, ding-a ding": quarters on every beat plus a softer swung
        // eighth before beats 2 and 4, at 180 BPM.
        let bpm = 180.0;
        let beat = 60.0 / bpm;
        let mut hits = Vec::new();
        for i in 0..60 {
            let t = 0.5 + i as f64 * beat;
            hits.push((t, if i % 2 == 1 { 0.9 } else { 0.7 }));
            if i % 2 == 0 {
                hits.push((t + beat * 2.0 / 3.0, 0.35));
            }
        }
        let audio = render(21.5, &hits);
        let est = estimate(&audio, SR, 0.0, 21.5).expect("estimate");
        assert!((est.bpm - bpm).abs() < 1.5, "bpm {}", est.bpm);
    }

    #[test]
    fn too_short_or_silent() {
        assert!(estimate(&render(2.0, &[]), SR, 0.0, 2.0).is_none());
        let silent = vec![0.0f32; SR as usize * 10 * 2];
        assert!(estimate(&silent, SR, 0.0, 10.0).is_none());
    }
}
