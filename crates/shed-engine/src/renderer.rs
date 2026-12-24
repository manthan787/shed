//! The real-time rendering core.
//!
//! [`Renderer::render`] runs on the audio thread. It must never block or
//! allocate: parameters arrive through atomics in [`Shared`], structural
//! changes (load, seek, loop) through a lock-free [`Command`] channel, and
//! replaced tracks are sent back to a non-real-time thread to be freed.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::Arc;
use std::time::Instant;

use crossbeam_channel::{Receiver, Sender};
use signalsmith_stretch::Stretch;

use crate::atomic::AtomicF32;
use crate::click::{clicks_in, Click, ClickSynth};
use crate::filter::{Isolate, Isolator};
use crate::synth::Synth;

pub const MIN_SPEED: f32 = 0.1;
pub const MAX_SPEED: f32 = 2.0;
pub const MAX_PITCH_SEMITONES: f32 = 24.0;

/// Frames processed per stretcher call. Keeps scratch buffers fixed-size.
const CHUNK: usize = 512;
/// Crossfade length at loop boundaries, in seconds.
const LOOP_FADE_SECS: f64 = 0.010;

/// Audio loaded for playback: interleaved stereo at the device sample rate.
#[derive(Debug)]
pub struct Track {
    pub samples: Vec<f32>,
    pub sample_rate: u32,
}

impl Track {
    pub fn frames(&self) -> usize {
        self.samples.len() / 2
    }

    #[inline]
    fn frame(&self, index: usize) -> (f32, f32) {
        match self.samples.get(index * 2..index * 2 + 2) {
            Some(f) => (f[0], f[1]),
            None => (0.0, 0.0),
        }
    }
}

/// Structural changes sent to the audio thread.
#[derive(Debug)]
pub enum Command {
    Load(Arc<Track>),
    Seek(usize),
    /// Loop region as `(start, end)` frames, or `None` to disable looping.
    SetLoop(Option<(usize, usize)>),
    NoteOn {
        note: u8,
        velocity: u8,
    },
    NoteOff {
        note: u8,
    },
    Sustain(bool),
    AllNotesOff,
    /// Notes to play through the synth in time with the recording (e.g. a
    /// transcription), or `None` to stop.
    SetGuide(Option<Arc<Vec<GuideNote>>>),
    /// Metronome clicks on the recording's timeline, or `None` for none.
    SetClicks(Option<Arc<Vec<Click>>>),
}

/// A note on the recording's timeline, in frames. Sorted by `start`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GuideNote {
    pub start: usize,
    pub end: usize,
    pub note: u8,
    pub velocity: u8,
}

/// Parameters and state shared between the audio thread and controllers.
#[derive(Debug)]
pub struct Shared {
    pub playing: AtomicBool,
    pub speed: AtomicF32,
    pub pitch_semitones: AtomicF32,
    pub volume: AtomicF32,
    /// Gain of the built-in synth used to monitor played notes.
    pub synth_volume: AtomicF32,
    /// Gain of the metronome click (0 mutes it).
    pub click_volume: AtomicF32,
    /// `Isolate` mode, as its index.
    pub isolate: AtomicU8,
    /// The frame leaving the renderer (stretcher latency compensated).
    pub position: AtomicU64,
    /// When `position` was last published, in ns since `epoch`.
    pub position_at_ns: AtomicU64,
    /// Device output latency: time from render to the speakers, in ns.
    pub output_latency_ns: AtomicU64,
    /// Active loop as frames; `loop_end == 0` means no loop.
    pub loop_start: AtomicU64,
    pub loop_end: AtomicU64,
    pub epoch: Instant,
}

impl Shared {
    pub fn now_ns(&self) -> u64 {
        self.epoch.elapsed().as_nanos() as u64
    }

    /// Where in the recording the listener was at `at_ns` (on the `epoch`
    /// clock), in seconds: the last published position, moved on at the
    /// playback speed, less the output latency, wrapped by the loop.
    pub fn heard_at(&self, sample_rate: u32, at_ns: u64) -> f64 {
        let sr = sample_rate as f64;
        let pos = self.position.load(Ordering::Relaxed) as f64 / sr;
        if !self.playing.load(Ordering::Relaxed) {
            return pos;
        }
        let at = self.position_at_ns.load(Ordering::Relaxed);
        let latency = self.output_latency_ns.load(Ordering::Relaxed);
        let elapsed = at_ns.saturating_sub(at) as f64 - latency as f64;
        let speed = self.speed.load() as f64;
        let mut t = pos + elapsed / 1e9 * speed;
        let end = self.loop_end.load(Ordering::Relaxed) as f64 / sr;
        if end > 0.0 && t > end {
            let start = self.loop_start.load(Ordering::Relaxed) as f64 / sr;
            t = start + (t - end) % (end - start).max(1e-3);
        }
        t.max(0.0)
    }
}

impl Default for Shared {
    fn default() -> Self {
        Self {
            playing: AtomicBool::new(false),
            speed: AtomicF32::new(1.0),
            pitch_semitones: AtomicF32::new(0.0),
            volume: AtomicF32::new(1.0),
            synth_volume: AtomicF32::new(0.8),
            click_volume: AtomicF32::new(0.7),
            isolate: AtomicU8::new(0),
            position: AtomicU64::new(0),
            position_at_ns: AtomicU64::new(0),
            output_latency_ns: AtomicU64::new(0),
            loop_start: AtomicU64::new(0),
            loop_end: AtomicU64::new(0),
            epoch: Instant::now(),
        }
    }
}

pub struct Renderer {
    shared: Arc<Shared>,
    commands: Receiver<Command>,
    garbage: Sender<Arc<Track>>,
    sample_rate: u32,
    stretch: Stretch,
    track: Option<Arc<Track>>,
    /// Next frame to feed into the stretcher.
    read_pos: usize,
    loop_region: Option<(usize, usize)>,
    /// Frames fed since the read head last wrapped to the loop start.
    since_wrap: usize,
    /// Earliest frame the listener can be hearing: the last seek target or
    /// loop start. Stops the latency estimate from reporting a position
    /// before where playback (re)started.
    anchor: usize,
    /// Fractional input frames carried between chunks so speed doesn't drift.
    frac: f64,
    current_pitch: f32,
    input: Vec<f32>,
    synth: Synth,
    guide: Option<Arc<Vec<GuideNote>>>,
    /// Guide notes currently sounding, by MIDI note number.
    guide_on: [bool; 128],
    /// Heard position at the end of the previous block, for guide scheduling.
    last_heard: usize,
    clicks: Option<Arc<Vec<Click>>>,
    click: ClickSynth,
    isolator: Isolator,
}

impl Renderer {
    pub fn new(
        sample_rate: u32,
        shared: Arc<Shared>,
        commands: Receiver<Command>,
        garbage: Sender<Arc<Track>>,
    ) -> Self {
        let max_input_frames = (CHUNK as f32 * MAX_SPEED).ceil() as usize + 2;
        Self {
            shared,
            commands,
            garbage,
            sample_rate,
            stretch: Stretch::preset_default(2, sample_rate),
            track: None,
            read_pos: 0,
            loop_region: None,
            since_wrap: usize::MAX,
            anchor: 0,
            frac: 0.0,
            current_pitch: 0.0,
            input: vec![0.0; max_input_frames * 2],
            synth: Synth::new(sample_rate),
            guide: None,
            guide_on: [false; 128],
            last_heard: 0,
            clicks: None,
            click: ClickSynth::new(sample_rate),
            isolator: Isolator::new(sample_rate),
        }
    }

    /// Fill `out` (interleaved stereo) with the next block of audio.
    pub fn render(&mut self, out: &mut [f32]) {
        self.drain_commands();
        self.render_track(out);
        self.synth.volume = self.shared.synth_volume.load();
        self.synth.mix_into(out);
    }

    /// Render the (stretched, looped) recording, or silence when paused.
    fn render_track(&mut self, out: &mut [f32]) {
        let Some(track) = self.track.clone() else {
            out.fill(0.0);
            return;
        };
        if !self.shared.playing.load(Ordering::Relaxed) {
            self.guide_all_off();
            self.click.stop();
            out.fill(0.0);
            return;
        }

        let speed = self.shared.speed.load().clamp(MIN_SPEED, MAX_SPEED);
        let pitch = self
            .shared
            .pitch_semitones
            .load()
            .clamp(-MAX_PITCH_SEMITONES, MAX_PITCH_SEMITONES);
        if pitch != self.current_pitch {
            self.stretch.set_transpose_factor_semitones(pitch, None);
            self.current_pitch = pitch;
        }

        let frames = out.len() / 2;
        let mut done = 0;
        while done < frames {
            let n = CHUNK.min(frames - done);
            self.frac += n as f64 * speed as f64;
            let k = self.frac.floor() as usize;
            self.frac -= k as f64;

            self.fill_input(&track, k);
            self.stretch
                .process(&self.input[..k * 2], &mut out[done * 2..(done + n) * 2]);
            done += n;
        }

        // Filter the recording only: clicks and the synth stay full range.
        self.isolator.set_mode(Isolate::from_index(
            self.shared.isolate.load(Ordering::Relaxed),
        ));
        self.isolator.process(out);

        let volume = self.shared.volume.load();
        if volume != 1.0 {
            out.iter_mut().for_each(|s| *s *= volume);
        }

        let heard = self.heard_position(speed);
        self.schedule_clicks(self.last_heard, heard, frames, speed);
        self.click.mix_into(out, self.shared.click_volume.load());
        self.schedule_guide(heard);
        if self.loop_region.is_none() && heard >= track.frames() {
            // Reached the end: stop and park the playhead there.
            self.shared.playing.store(false, Ordering::Relaxed);
            self.seek(track.frames());
        }
        self.publish_position(heard.min(track.frames()));
    }

    fn publish_position(&self, frame: usize) {
        self.shared.position.store(frame as u64, Ordering::Relaxed);
        self.shared
            .position_at_ns
            .store(self.shared.now_ns(), Ordering::Relaxed);
    }

    /// Trigger clicks whose beat falls in the span of the recording this
    /// block covers, at their exact sample within the block.
    fn schedule_clicks(&mut self, from: usize, heard: usize, block: usize, speed: f32) {
        let Some(clicks) = self.clicks.clone() else {
            return;
        };
        if self.shared.click_volume.load() <= 0.0 {
            return;
        }
        if heard >= from {
            for (off, kind) in clicks_in(&clicks, from, heard, block) {
                self.click.trigger(off, kind);
            }
        } else if let Some((start, end)) = self.loop_region {
            // Wrapped at the loop end: the tail of the pass, then the head.
            let tail = ((end.saturating_sub(from)) as f64 / speed as f64) as usize;
            let tail = tail.min(block);
            for (off, kind) in clicks_in(&clicks, from, end, tail.max(1)) {
                self.click.trigger(off, kind);
            }
            for (off, kind) in clicks_in(&clicks, start, heard, block - tail) {
                self.click.trigger(tail + off, kind);
            }
        }
    }

    /// Start and stop guide notes that fall between the previous and the
    /// current heard position. Handles the jump back at a loop boundary.
    fn schedule_guide(&mut self, heard: usize) {
        let from = self.last_heard;
        self.last_heard = heard;
        let Some(guide) = self.guide.clone() else {
            return;
        };
        if heard < from {
            // Wrapped (loop): finish the pass, then start from the loop start.
            if let Some((start, end)) = self.loop_region {
                self.guide_range(&guide, from, end);
                self.guide_all_off();
                self.guide_range(&guide, start, heard);
            } else {
                self.guide_all_off();
            }
        } else {
            self.guide_range(&guide, from, heard);
        }
    }

    fn guide_range(&mut self, guide: &[GuideNote], from: usize, to: usize) {
        for n in guide.iter().take_while(|n| n.start < to.max(from)) {
            if n.end >= from && n.end < to && self.guide_on[n.note as usize] {
                self.synth.note_off(n.note);
                self.guide_on[n.note as usize] = false;
            }
            if n.start >= from && n.start < to {
                self.synth.note_on(n.note, n.velocity);
                self.guide_on[n.note as usize] = true;
            }
        }
        // Notes whose start came before `from` but end inside the window.
        for n in guide.iter() {
            if n.start < from && n.end >= from && n.end < to && self.guide_on[n.note as usize] {
                self.synth.note_off(n.note);
                self.guide_on[n.note as usize] = false;
            }
        }
    }

    fn guide_all_off(&mut self) {
        for (note, on) in self.guide_on.iter_mut().enumerate() {
            if *on {
                self.synth.note_off(note as u8);
                *on = false;
            }
        }
    }

    fn drain_commands(&mut self) {
        while let Ok(cmd) = self.commands.try_recv() {
            match cmd {
                Command::Load(track) => {
                    if let Some(old) = self.track.replace(track) {
                        // Free the old buffer off the audio thread. If the
                        // channel is somehow full we accept the dealloc here.
                        let _ = self.garbage.try_send(old);
                    }
                    self.loop_region = None;
                    self.shared.loop_end.store(0, Ordering::Relaxed);
                    self.guide = None;
                    self.guide_all_off();
                    self.seek(0);
                }
                Command::Seek(frame) => self.seek(frame),
                Command::SetLoop(region) => {
                    self.loop_region = region.filter(|(s, e)| e > s);
                    self.since_wrap = usize::MAX;
                    let (s, e) = self.loop_region.unwrap_or((0, 0));
                    self.shared.loop_start.store(s as u64, Ordering::Relaxed);
                    self.shared.loop_end.store(e as u64, Ordering::Relaxed);
                }
                Command::SetClicks(clicks) => {
                    self.click.stop();
                    self.clicks = clicks;
                }
                Command::SetGuide(guide) => {
                    self.guide_all_off();
                    self.guide = guide;
                }
                Command::NoteOn { note, velocity } => self.synth.note_on(note, velocity),
                Command::NoteOff { note } => self.synth.note_off(note),
                Command::Sustain(on) => self.synth.set_sustain(on),
                Command::AllNotesOff => self.synth.all_notes_off(),
            }
        }
    }

    fn seek(&mut self, frame: usize) {
        let Some(track) = self.track.clone() else {
            return;
        };
        let frame = frame.min(track.frames());
        self.read_pos = frame;
        self.anchor = frame;
        self.frac = 0.0;
        self.since_wrap = usize::MAX;
        self.stretch.reset();
        self.current_pitch = f32::NAN; // force transpose to be re-applied
                                       // Pre-roll the stretcher with the audio just before the seek point so
                                       // playback starts cleanly instead of fading in from silence.
        let preroll = self.stretch.input_latency();
        let start = frame.saturating_sub(preroll);
        let speed = self.shared.speed.load().clamp(MIN_SPEED, MAX_SPEED);
        self.stretch
            .seek(&track.samples[start * 2..frame * 2], speed as f64);
        self.last_heard = frame;
        self.guide_all_off();
        self.publish_position(frame);
    }

    /// Copy `count` input frames into `self.input`, wrapping at the loop end
    /// with a short crossfade so the loop point doesn't click.
    fn fill_input(&mut self, track: &Track, count: usize) {
        let fade = match self.loop_region {
            Some((start, end)) => {
                let fade = (LOOP_FADE_SECS * self.sample_rate as f64) as usize;
                fade.min((end - start) / 4).min(start)
            }
            None => 0,
        };

        for i in 0..count {
            let (l, r) = match self.loop_region {
                Some((start, end)) => {
                    if self.read_pos >= end {
                        self.read_pos = start;
                        self.anchor = start;
                        self.since_wrap = 0;
                    }
                    let to_end = end - self.read_pos;
                    if to_end <= fade && self.read_pos >= start {
                        // Fade from the loop tail into the audio just before the
                        // loop start, so wrapping lands exactly where that audio
                        // continues.
                        let g = to_end as f32 / fade as f32;
                        let (al, ar) = track.frame(self.read_pos);
                        let (bl, br) = track.frame(start - to_end);
                        (al * g + bl * (1.0 - g), ar * g + br * (1.0 - g))
                    } else {
                        track.frame(self.read_pos)
                    }
                }
                None => track.frame(self.read_pos),
            };
            self.input[i * 2] = l;
            self.input[i * 2 + 1] = r;
            self.read_pos += 1;
            self.since_wrap = self.since_wrap.saturating_add(1);
        }
    }

    /// Estimate which source frame is currently coming out of the speakers,
    /// compensating for the stretcher's latency.
    fn heard_position(&self, speed: f32) -> usize {
        let latency = (self.stretch.input_latency() as f64
            + self.stretch.output_latency() as f64 * speed as f64) as usize;
        if let Some((start, end)) = self.loop_region {
            if self.since_wrap < latency {
                // The read head has wrapped but the listener hasn't yet.
                return end.saturating_sub(latency - self.since_wrap).max(start);
            }
        }
        self.read_pos.saturating_sub(latency).max(self.anchor)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crossbeam_channel::unbounded;

    const RATE: u32 = 48_000;

    fn setup(seconds: f32) -> (Renderer, Arc<Shared>, Sender<Command>) {
        let shared = Arc::new(Shared::default());
        let (tx, rx) = unbounded();
        let (gtx, _grx) = unbounded();
        let renderer = Renderer::new(RATE, shared.clone(), rx, gtx);
        let frames = (RATE as f32 * seconds) as usize;
        let samples = (0..frames)
            .flat_map(|i| {
                let s = (i as f32 * 440.0 * std::f32::consts::TAU / RATE as f32).sin() * 0.5;
                [s, s]
            })
            .collect();
        tx.send(Command::Load(Arc::new(Track {
            samples,
            sample_rate: RATE,
        })))
        .unwrap();
        (renderer, shared, tx)
    }

    fn render_secs(r: &mut Renderer, secs: f32) -> Vec<f32> {
        let mut out = vec![0.0; (RATE as f32 * secs) as usize * 2];
        for block in out.chunks_mut(1024) {
            r.render(block);
        }
        out
    }

    #[test]
    fn silent_when_paused() {
        let (mut r, _shared, _tx) = setup(1.0);
        let out = render_secs(&mut r, 0.1);
        assert!(out.iter().all(|&s| s == 0.0));
    }

    #[test]
    fn plays_and_advances() {
        let (mut r, shared, _tx) = setup(2.0);
        shared.playing.store(true, Ordering::Relaxed);
        let out = render_secs(&mut r, 0.5);
        assert!(out.iter().any(|s| s.abs() > 0.1));
        let pos = shared.position.load(Ordering::Relaxed) as f32 / RATE as f32;
        assert!((0.3..=0.55).contains(&pos), "position {pos}");
    }

    #[test]
    fn half_speed_advances_half_as_fast() {
        let (mut r, shared, _tx) = setup(4.0);
        shared.speed.store(0.5);
        shared.playing.store(true, Ordering::Relaxed);
        render_secs(&mut r, 1.0);
        let pos = shared.position.load(Ordering::Relaxed) as f32 / RATE as f32;
        assert!((0.35..=0.55).contains(&pos), "position {pos}");
    }

    #[test]
    fn loop_keeps_playhead_in_region() {
        let (mut r, shared, tx) = setup(4.0);
        let (start, end) = (RATE as usize, RATE as usize * 3 / 2);
        tx.send(Command::Seek(start)).unwrap();
        tx.send(Command::SetLoop(Some((start, end)))).unwrap();
        shared.playing.store(true, Ordering::Relaxed);
        let mut out = vec![0.0; 1024];
        for _ in 0..400 {
            r.render(&mut out);
            let pos = shared.position.load(Ordering::Relaxed) as usize;
            assert!((start..=end).contains(&pos), "position {pos} outside loop");
        }
        assert!(shared.playing.load(Ordering::Relaxed));
    }

    #[test]
    fn synth_sounds_while_paused() {
        let (mut r, _shared, tx) = setup(1.0);
        tx.send(Command::NoteOn {
            note: 64,
            velocity: 100,
        })
        .unwrap();
        let out = render_secs(&mut r, 0.1);
        assert!(out.iter().any(|s| s.abs() > 0.01));
    }

    #[test]
    fn guide_notes_play_in_time() {
        let (mut r, shared, tx) = setup(2.0);
        let guide = vec![GuideNote {
            start: RATE as usize / 2,
            end: RATE as usize,
            note: 72,
            velocity: 100,
        }];
        tx.send(Command::SetGuide(Some(Arc::new(guide)))).unwrap();
        shared.playing.store(true, Ordering::Relaxed);
        render_secs(&mut r, 0.3);
        assert!(!r.guide_on[72], "too early");
        render_secs(&mut r, 0.5);
        assert!(r.guide_on[72], "should be sounding around 0.5-0.8s");
        render_secs(&mut r, 0.6);
        assert!(!r.guide_on[72], "should have ended");
    }

    #[test]
    fn clicks_follow_the_recording_at_half_speed() {
        let (mut r, shared, tx) = setup(3.0);
        let clicks = vec![Click {
            frame: RATE as usize,
            kind: crate::click::ClickKind::Downbeat,
        }];
        tx.send(Command::SetClicks(Some(Arc::new(clicks)))).unwrap();
        shared.speed.store(0.5);
        shared.playing.store(true, Ordering::Relaxed);
        // At half speed the click at 1.0 s of the recording comes ~2 s in.
        render_secs(&mut r, 1.5);
        assert_eq!(r.click.active(), 0, "too early");
        render_secs(&mut r, 0.7);
        assert_eq!(r.click.active(), 1, "should be clicking");
    }

    #[test]
    fn stops_at_end() {
        let (mut r, shared, _tx) = setup(0.25);
        shared.playing.store(true, Ordering::Relaxed);
        render_secs(&mut r, 1.0);
        assert!(!shared.playing.load(Ordering::Relaxed));
        assert_eq!(shared.position.load(Ordering::Relaxed), (RATE / 4) as u64);
    }
}
