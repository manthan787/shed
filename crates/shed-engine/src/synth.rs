//! A small polyphonic piano-like synth, so notes played on a MIDI or computer
//! keyboard can be heard against the recording.
//!
//! Additive synthesis: a handful of decaying harmonics per voice with a soft
//! attack, a frequency-dependent decay (low notes ring longer) and a short
//! release. It runs on the audio thread, so all state is preallocated.

const MAX_VOICES: usize = 32;
const HARMONICS: [(f32, f32); 6] = [
    // (harmonic multiple, relative amplitude)
    (1.0, 1.0),
    (2.0, 0.45),
    (3.0, 0.22),
    (4.0, 0.12),
    (5.0, 0.06),
    (6.0, 0.035),
];
const ATTACK_SECS: f32 = 0.004;
const RELEASE_SECS: f32 = 0.18;

#[derive(Clone, Copy, Default)]
struct Voice {
    active: bool,
    note: u8,
    /// Key physically held down.
    held: bool,
    /// Held only by the sustain pedal.
    sustained: bool,
    releasing: bool,
    velocity: f32,
    phase: [f32; HARMONICS.len()],
    increments: [f32; HARMONICS.len()],
    /// Per-harmonic amplitude after decay.
    amps: [f32; HARMONICS.len()],
    decay: [f32; HARMONICS.len()],
    env: f32,
    age: u64,
}

pub struct Synth {
    sample_rate: f32,
    voices: [Voice; MAX_VOICES],
    sustain: bool,
    clock: u64,
    attack_step: f32,
    release_mul: f32,
    pub volume: f32,
}

impl Synth {
    pub fn new(sample_rate: u32) -> Self {
        let sr = sample_rate as f32;
        Self {
            sample_rate: sr,
            voices: [Voice::default(); MAX_VOICES],
            sustain: false,
            clock: 0,
            attack_step: 1.0 / (ATTACK_SECS * sr),
            // Exponential release to -60 dB over RELEASE_SECS.
            release_mul: (0.001f32).powf(1.0 / (RELEASE_SECS * sr)),
            volume: 0.8,
        }
    }

    pub fn note_on(&mut self, note: u8, velocity: u8) {
        if velocity == 0 {
            return self.note_off(note);
        }
        self.clock += 1;
        // Re-strike the same note's voice, else a free voice, else steal the
        // oldest (preferring one that is already releasing).
        let idx = self
            .voices
            .iter()
            .position(|v| v.active && v.note == note)
            .or_else(|| self.voices.iter().position(|v| !v.active))
            .unwrap_or_else(|| {
                self.voices
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, v)| (!v.releasing, v.age))
                    .map(|(i, _)| i)
                    .unwrap_or(0)
            });

        let freq = 440.0 * 2f32.powf((note as f32 - 69.0) / 12.0);
        // Low notes ring for ~8s, high notes for ~1.5s; upper harmonics die faster.
        let base_decay_secs = (8.0 * (220.0 / freq).powf(0.5)).clamp(1.2, 9.0);
        let nyquist = self.sample_rate * 0.5;
        let vel = (velocity as f32 / 127.0).powf(1.6);
        let mut v = Voice {
            active: true,
            note,
            held: true,
            sustained: false,
            releasing: false,
            velocity: vel,
            env: if self.voices[idx].active {
                self.voices[idx].env
            } else {
                0.0
            },
            age: self.clock,
            ..Voice::default()
        };
        for (h, &(mult, amp)) in HARMONICS.iter().enumerate() {
            let f = freq * mult;
            v.increments[h] = f / self.sample_rate;
            // Brighter tone at higher velocity.
            let brightness = 0.5 + 0.5 * vel;
            v.amps[h] = if f < nyquist * 0.9 {
                amp * brightness.powf(h as f32)
            } else {
                0.0
            };
            let decay_secs = base_decay_secs / (1.0 + h as f32 * 0.8);
            v.decay[h] = (0.001f32).powf(1.0 / (decay_secs * self.sample_rate));
        }
        self.voices[idx] = v;
    }

    pub fn note_off(&mut self, note: u8) {
        for v in self
            .voices
            .iter_mut()
            .filter(|v| v.active && v.note == note && v.held)
        {
            v.held = false;
            if self.sustain {
                v.sustained = true;
            } else {
                v.releasing = true;
            }
        }
    }

    pub fn set_sustain(&mut self, on: bool) {
        self.sustain = on;
        if !on {
            for v in self.voices.iter_mut().filter(|v| v.active && v.sustained) {
                v.sustained = false;
                v.releasing = true;
            }
        }
    }

    pub fn all_notes_off(&mut self) {
        self.sustain = false;
        for v in self.voices.iter_mut().filter(|v| v.active) {
            v.held = false;
            v.sustained = false;
            v.releasing = true;
        }
    }

    pub fn is_silent(&self) -> bool {
        !self.voices.iter().any(|v| v.active)
    }

    /// Add the synth's output to interleaved stereo `out`.
    pub fn mix_into(&mut self, out: &mut [f32]) {
        if self.is_silent() {
            return;
        }
        let gain = self.volume * 0.18;
        for v in self.voices.iter_mut().filter(|v| v.active) {
            for frame in out.as_chunks_mut::<2>().0 {
                if v.releasing {
                    v.env *= self.release_mul;
                    if v.env < 1e-4 {
                        v.active = false;
                        break;
                    }
                } else if v.env < 1.0 {
                    v.env = (v.env + self.attack_step).min(1.0);
                }
                let mut s = 0.0;
                for h in 0..HARMONICS.len() {
                    if v.amps[h] == 0.0 {
                        continue;
                    }
                    s += (v.phase[h] * std::f32::consts::TAU).sin() * v.amps[h];
                    v.phase[h] += v.increments[h];
                    if v.phase[h] >= 1.0 {
                        v.phase[h] -= 1.0;
                    }
                    v.amps[h] *= v.decay[h];
                }
                let s = s * v.env * v.velocity * gain;
                frame[0] += s;
                frame[1] += s;
            }
            // Fully decayed while held: free the voice.
            if v.active && v.amps[0] < 1e-4 {
                v.active = false;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn note_sounds_and_releases() {
        let mut s = Synth::new(48_000);
        s.note_on(60, 100);
        let mut buf = vec![0.0; 4800 * 2];
        s.mix_into(&mut buf);
        assert!(buf.iter().any(|x| x.abs() > 0.01));
        s.note_off(60);
        for _ in 0..10 {
            buf.fill(0.0);
            s.mix_into(&mut buf);
        }
        assert!(s.is_silent());
    }

    #[test]
    fn sustain_pedal_holds_notes() {
        let mut s = Synth::new(48_000);
        s.set_sustain(true);
        s.note_on(60, 100);
        s.note_off(60);
        let mut buf = vec![0.0; 48_000 * 2];
        s.mix_into(&mut buf);
        assert!(!s.is_silent());
        s.set_sustain(false);
        s.mix_into(&mut buf);
        assert!(s.is_silent());
    }

    #[test]
    fn voice_stealing_caps_polyphony() {
        let mut s = Synth::new(48_000);
        for n in 0..100u8 {
            s.note_on(20 + n, 90);
        }
        assert_eq!(s.voices.iter().filter(|v| v.active).count(), MAX_VOICES);
    }
}
