//! Metronome click, scheduled sample-accurately against the recording.

/// A click on the recording's timeline, in frames. Sorted by `frame`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Click {
    pub frame: usize,
    pub kind: ClickKind,
}

/// How a click sounds: downbeats highest and loudest, subdivisions soft.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ClickKind {
    /// The first beat of a bar.
    Downbeat,
    #[default]
    Beat,
    /// Between the beats: 8ths, triplets, 16ths.
    Sub,
}

impl ClickKind {
    /// 2 downbeat, 1 beat, 0 subdivision.
    pub fn from_level(level: u8) -> Self {
        match level {
            2 => Self::Downbeat,
            0 => Self::Sub,
            _ => Self::Beat,
        }
    }
}

const VOICES: usize = 6;
const LENGTH_SECS: f32 = 0.04;

#[derive(Debug, Clone, Copy, Default)]
struct Voice {
    active: bool,
    /// Samples to wait (within the current block) before starting.
    delay: usize,
    pos: usize,
    freq: f32,
    amp: f32,
    /// Decay time constant, seconds.
    decay: f32,
}

/// Renders short pitched clicks: a fast attack, a quick exponential decay.
#[derive(Debug)]
pub struct ClickSynth {
    sample_rate: f32,
    voices: [Voice; VOICES],
    next: usize,
}

impl ClickSynth {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            sample_rate: sample_rate as f32,
            voices: [Voice::default(); VOICES],
            next: 0,
        }
    }

    /// Start a click `offset` samples into the next rendered block.
    pub fn trigger(&mut self, offset: usize, kind: ClickKind) {
        let (freq, amp, decay) = match kind {
            ClickKind::Downbeat => (1760.0, 0.55, 0.009),
            ClickKind::Beat => (1175.0, 0.38, 0.009),
            // Softer, brighter and shorter: a tick between the beats.
            ClickKind::Sub => (2350.0, 0.15, 0.005),
        };
        self.voices[self.next] = Voice {
            active: true,
            delay: offset,
            pos: 0,
            freq,
            amp,
            decay,
        };
        self.next = (self.next + 1) % VOICES;
    }

    /// Number of clicks currently sounding.
    pub fn active(&self) -> usize {
        self.voices.iter().filter(|v| v.active).count()
    }

    pub fn stop(&mut self) {
        self.voices.iter_mut().for_each(|v| v.active = false);
    }

    /// Mix active clicks into interleaved stereo `out`.
    pub fn mix_into(&mut self, out: &mut [f32], gain: f32) {
        let frames = out.len() / 2;
        let len = (LENGTH_SECS * self.sample_rate) as usize;
        let sr = self.sample_rate;
        for v in self.voices.iter_mut().filter(|v| v.active) {
            for i in v.delay.min(frames)..frames {
                if v.pos >= len {
                    v.active = false;
                    break;
                }
                let t = v.pos as f32 / sr;
                let env = (t / 0.0008).min(1.0) * (-t / v.decay).exp();
                let w = std::f32::consts::TAU * v.freq * t;
                let s = (w.sin() + 0.3 * (2.0 * w).sin()) * env * v.amp * gain;
                out[i * 2] += s;
                out[i * 2 + 1] += s;
                v.pos += 1;
            }
            v.delay = v.delay.saturating_sub(frames);
        }
    }
}

/// Clicks in `[from, to)` frames, with each one's sample offset into a block
/// of `block` output frames that covers that span of the recording.
pub fn clicks_in(
    clicks: &[Click],
    from: usize,
    to: usize,
    block: usize,
) -> impl Iterator<Item = (usize, ClickKind)> + '_ {
    let a = clicks.partition_point(|c| c.frame < from);
    let b = clicks.partition_point(|c| c.frame < to);
    let span = to.saturating_sub(from).max(1) as f64;
    clicks[a..b].iter().map(move |c| {
        let off = ((c.frame - from) as f64 / span * block as f64) as usize;
        (off.min(block.saturating_sub(1)), c.kind)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offsets_scale_to_the_block() {
        let clicks = [
            Click {
                frame: 100,
                kind: ClickKind::Downbeat,
            },
            Click {
                frame: 150,
                kind: ClickKind::Beat,
            },
            Click {
                frame: 300,
                kind: ClickKind::Beat,
            },
        ];
        // Half speed: 100 recording frames are spread over a 200-frame block.
        let got: Vec<_> = clicks_in(&clicks, 100, 200, 200).collect();
        assert_eq!(got, vec![(0, ClickKind::Downbeat), (100, ClickKind::Beat)]);
    }

    #[test]
    fn click_sounds_at_its_offset() {
        let mut s = ClickSynth::new(48_000);
        s.trigger(64, ClickKind::Downbeat);
        let mut out = vec![0.0; 256];
        s.mix_into(&mut out, 1.0);
        assert!(
            out[..128].iter().all(|x| *x == 0.0),
            "silent before the offset"
        );
        assert!(out[130..].iter().any(|x| x.abs() > 0.01), "sounds after it");
    }
}

#[cfg(test)]
mod kind_tests {
    use super::*;

    fn peak(kind: ClickKind) -> f32 {
        let mut s = ClickSynth::new(44_100);
        s.trigger(0, kind);
        let mut out = vec![0f32; 4096];
        s.mix_into(&mut out, 1.0);
        out.iter().fold(0f32, |m, x| m.max(x.abs()))
    }

    #[test]
    fn subdivisions_are_softer_than_beats() {
        let (down, beat, sub) = (
            peak(ClickKind::Downbeat),
            peak(ClickKind::Beat),
            peak(ClickKind::Sub),
        );
        assert!(down > beat && beat > sub * 2.0, "{down} {beat} {sub}");
    }
}
