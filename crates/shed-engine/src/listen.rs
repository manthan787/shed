//! Turning a microphone recording into notes on the recording's timeline:
//! onsets from spectral flux, pitch from YIN (single notes only), and a map
//! from captured samples to the position the player was hearing.

use realfft::RealFftPlanner;

const FFT: usize = 1024;
const HOP: usize = 256;
/// Onsets closer than this merge (a note's attack can flicker).
const MIN_GAP_SECS: f64 = 0.06;

/// Where captured audio sat on the recording's timeline: the sample at
/// `frame` was captured while `source` (seconds) was being heard, at `speed`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Anchor {
    pub frame: usize,
    pub source: f64,
    pub speed: f64,
}

/// A note heard through the microphone.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HeardNote {
    /// On the recording's timeline, in seconds.
    pub start: f64,
    pub end: f64,
    /// MIDI note number, when a single clear pitch was found.
    pub pitch: Option<u8>,
    /// 1..=127 from the attack's loudness.
    pub velocity: u8,
    /// Which pass of the cycle it was played in (a new pass at each wrap).
    pub pass: usize,
}

/// Onset times (seconds into the capture) by spectral flux with an adaptive
/// threshold, plus each onset's peak level.
pub fn onsets(mono: &[f32], rate: u32) -> Vec<(f64, f32)> {
    if mono.len() < FFT * 2 {
        return vec![];
    }
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(FFT);
    let window: Vec<f32> = (0..FFT)
        .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / FFT as f32).cos())
        .collect();
    let mut input = fft.make_input_vec();
    let mut spec = fft.make_output_vec();
    let mut prev = vec![0f32; spec.len()];
    let mut flux = vec![];
    let mut level = vec![];
    let mut pos = 0;
    while pos + FFT <= mono.len() {
        let mut peak = 0f32;
        for (i, s) in input.iter_mut().enumerate() {
            let x = mono[pos + i];
            peak = peak.max(x.abs());
            *s = x * window[i];
        }
        let _ = fft.process(&mut input, &mut spec);
        let mut f = 0f32;
        for (k, c) in spec.iter().enumerate() {
            let m = (1.0 + 100.0 * c.norm()).ln();
            f += (m - prev[k]).max(0.0);
            prev[k] = m;
        }
        flux.push(f);
        level.push(peak);
        pos += HOP;
    }
    let secs_per_frame = HOP as f64 / rate as f64;
    let half = (0.1 / secs_per_frame) as usize;
    let floor = {
        let mut v = flux.clone();
        v.sort_by(|a, b| a.partial_cmp(b).unwrap());
        v[v.len() / 2]
    };
    let mut out: Vec<(f64, f32)> = vec![];
    for i in 1..flux.len().saturating_sub(1) {
        if flux[i] < flux[i - 1] || flux[i] < flux[i + 1] {
            continue;
        }
        let lo = i.saturating_sub(half);
        let hi = (i + half).min(flux.len() - 1);
        let mean = flux[lo..=hi].iter().sum::<f32>() / (hi - lo + 1) as f32;
        if flux[i] < mean * 1.4 + floor * 0.5 + 1.0 {
            continue;
        }
        // The attack is centred in the frame that sees it rise.
        let t = (i * HOP + FFT / 2) as f64 / rate as f64 - secs_per_frame / 2.0;
        let lvl = level[i..(i + 4).min(level.len())]
            .iter()
            .copied()
            .fold(0.0, f32::max);
        if lvl < 0.01 {
            continue;
        }
        // An attack gets louder; a note ending (or a click as it stops) doesn't.
        // Frames i-4 and earlier end before frame i's window begins.
        let before = level[i.saturating_sub(8)..i.saturating_sub(3)]
            .iter()
            .copied()
            .fold(0.0, f32::max);
        if lvl < before * 1.25 {
            continue;
        }
        match out.last_mut() {
            Some(last) if t - last.0 < MIN_GAP_SECS => {
                if lvl > last.1 {
                    last.1 = lvl;
                }
            }
            _ => out.push((t, lvl)),
        }
    }
    out
}

/// YIN pitch for a window, as a MIDI note, when one pitch is clear.
pub fn yin(frame: &[f32], rate: u32) -> Option<u8> {
    let w = frame.len() / 2;
    let min_lag = (rate as f32 / 1500.0) as usize;
    let max_lag = ((rate as f32 / 55.0) as usize).min(w - 1);
    if min_lag >= max_lag {
        return None;
    }
    let mut d = vec![0f32; max_lag + 1];
    for (tau, dv) in d.iter_mut().enumerate().skip(1) {
        let mut s = 0f32;
        for j in 0..w {
            let x = frame[j] - frame[j + tau];
            s += x * x;
        }
        *dv = s;
    }
    // Cumulative mean normalised difference.
    let mut cmnd = vec![1f32; max_lag + 1];
    let mut run = 0f32;
    for tau in 1..=max_lag {
        run += d[tau];
        cmnd[tau] = if run > 0.0 {
            d[tau] * tau as f32 / run
        } else {
            1.0
        };
    }
    let mut tau = min_lag;
    while tau < max_lag {
        if cmnd[tau] < 0.15 {
            while tau + 1 < max_lag && cmnd[tau + 1] < cmnd[tau] {
                tau += 1;
            }
            // Parabolic interpolation for a finer period.
            let (a, b, c) = (cmnd[tau - 1], cmnd[tau], cmnd[tau + 1]);
            let shift = if a + c - 2.0 * b != 0.0 {
                0.5 * (a - c) / (a + c - 2.0 * b)
            } else {
                0.0
            };
            let period = tau as f32 + shift.clamp(-1.0, 1.0);
            let f = rate as f32 / period;
            let midi = (69.0 + 12.0 * (f / 440.0).log2()).round();
            return (21.0..=108.0).contains(&midi).then_some(midi as u8);
        }
        tau += 1;
    }
    None
}

/// Where a captured frame lands on the recording's timeline: from the last
/// anchor at or before it, moving at that anchor's speed.
pub fn source_at(anchors: &[Anchor], frame: usize, rate: u32) -> Option<(f64, usize)> {
    let i = anchors
        .partition_point(|a| a.frame <= frame)
        .checked_sub(1)?;
    let a = anchors[i];
    Some((
        a.source + (frame - a.frame) as f64 / rate as f64 * a.speed,
        i,
    ))
}

/// Pass number at each anchor: a new pass whenever the heard position falls
/// behind where playback would have reached (a cycle wrap).
fn passes(anchors: &[Anchor], rate: u32) -> Vec<usize> {
    let mut out = Vec::with_capacity(anchors.len());
    let mut pass = 0;
    for (i, a) in anchors.iter().enumerate() {
        if i > 0 {
            let p = anchors[i - 1];
            let expected = p.source + (a.frame - p.frame) as f64 / rate as f64 * p.speed;
            if a.source < expected - 0.05 {
                pass += 1;
            }
        }
        out.push(pass);
    }
    out
}

/// Notes from a mono capture and its anchors.
pub fn heard_notes(mono: &[f32], rate: u32, anchors: &[Anchor]) -> Vec<HeardNote> {
    let ons = onsets(mono, rate);
    let pass_at = passes(anchors, rate);
    let yin_len = (rate as f32 * 0.046) as usize * 2; // ~46 ms window, doubled for lags
    let mut out = vec![];
    for (k, &(t, lvl)) in ons.iter().enumerate() {
        let frame = (t * rate as f64) as usize;
        let next = ons
            .get(k + 1)
            .map_or(mono.len(), |n| (n.0 * rate as f64) as usize);
        // Pitch from just after the attack, where the tone has settled.
        let from = frame + (rate as f64 * 0.025) as usize;
        let pitch = if from + yin_len <= next.min(mono.len()) {
            yin(&mono[from..from + yin_len], rate)
        } else {
            None
        };
        // The note ends when it decays to a fifth of its peak, or at the next onset.
        let mut end = next;
        let step = (rate / 200) as usize;
        let mut j = frame + step * 4;
        while j + step < next {
            let peak = mono[j..j + step].iter().fold(0f32, |m, x| m.max(x.abs()));
            if peak < lvl * 0.2 {
                end = j;
                break;
            }
            j += step;
        }
        let (Some((start, ai)), Some((stop, _))) = (
            source_at(anchors, frame, rate),
            source_at(anchors, end.max(frame + 1), rate),
        ) else {
            continue;
        };
        // Played while the recording was paused: it doesn't sit anywhere on the timeline.
        if anchors[ai].speed == 0.0 {
            continue;
        }
        out.push(HeardNote {
            start,
            end: if stop > start { stop } else { start + 0.05 },
            pitch,
            velocity: (40.0 + 87.0 * (lvl / 0.5).min(1.0)) as u8,
            pass: pass_at[ai],
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 44_100;

    /// Plucked tones: (start seconds, MIDI note), each decaying over ~0.3 s.
    fn plucks(notes: &[(f64, f32)], secs: f64) -> Vec<f32> {
        let n = (secs * RATE as f64) as usize;
        let mut out = vec![0f32; n];
        for &(t, m) in notes {
            let f = 440.0 * 2f32.powf((m - 69.0) / 12.0);
            let s0 = (t * RATE as f64) as usize;
            for i in 0..(RATE as usize).min(n - s0) {
                let x = i as f32 / RATE as f32;
                let env = (-x * 9.0).exp();
                out[s0 + i] += 0.4
                    * env
                    * ((std::f32::consts::TAU * f * x).sin()
                        + 0.3 * (std::f32::consts::TAU * 2.0 * f * x).sin());
            }
        }
        out
    }

    #[test]
    fn finds_onsets_and_pitches() {
        let played = [(0.25, 60.0), (0.75, 64.0), (1.1, 67.0), (1.6, 72.0)];
        let audio = plucks(&played, 2.2);
        let anchors = [Anchor {
            frame: 0,
            source: 10.0,
            speed: 1.0,
        }];
        let notes = heard_notes(&audio, RATE, &anchors);
        assert_eq!(notes.len(), 4, "{notes:?}");
        for (n, &(t, m)) in notes.iter().zip(&played) {
            assert!(
                (n.start - (10.0 + t)).abs() < 0.015,
                "onset {} vs {}",
                n.start,
                10.0 + t
            );
            assert_eq!(n.pitch, Some(m as u8));
        }
    }

    #[test]
    fn maps_through_speed_and_splits_passes_at_wraps() {
        // Half speed from 20 s; after one second of capture the cycle wraps back to 20 s.
        let anchors = [
            Anchor {
                frame: 0,
                source: 20.0,
                speed: 0.5,
            },
            Anchor {
                frame: RATE as usize,
                source: 20.0,
                speed: 0.5,
            },
        ];
        assert_eq!(
            source_at(&anchors, RATE as usize / 2, RATE),
            Some((20.25, 0))
        );
        let audio = plucks(&[(0.4, 60.0), (1.4, 60.0)], 2.0);
        let notes = heard_notes(&audio, RATE, &anchors);
        assert_eq!(notes.len(), 2);
        assert_eq!((notes[0].pass, notes[1].pass), (0, 1));
        assert!((notes[0].start - 20.2).abs() < 0.01 && (notes[1].start - 20.2).abs() < 0.01);
    }

    #[test]
    fn ignores_notes_played_while_paused() {
        let anchors = [Anchor {
            frame: 0,
            source: 5.0,
            speed: 0.0,
        }];
        assert!(heard_notes(&plucks(&[(0.3, 60.0)], 1.0), RATE, &anchors).is_empty());
    }

    #[test]
    fn silence_has_no_notes() {
        assert!(heard_notes(
            &vec![0.0; RATE as usize],
            RATE,
            &[Anchor {
                frame: 0,
                source: 0.0,
                speed: 1.0
            }]
        )
        .is_empty());
    }
}
