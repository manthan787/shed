//! Estimate the tempo of a file: `cargo run --example tempo -- song.m4a [start] [end]`
use shed_engine::decode::{decode_file, to_stereo};
use shed_engine::tempo::estimate;

fn main() {
    let mut args = std::env::args().skip(1);
    let path = args.next().expect("usage: tempo <file> [start] [end]");
    let start: f64 = args.next().map_or(0.0, |s| s.parse().unwrap());
    let end: f64 = args.next().map_or(f64::MAX, |s| s.parse().unwrap());
    let audio = decode_file(std::path::Path::new(&path)).expect("decode");
    let stereo = to_stereo(&audio.samples, audio.channels);
    let t = std::time::Instant::now();
    match estimate(&stereo, audio.sample_rate, start, end) {
        Some(e) => println!(
            "{:.1} BPM (confidence {:.2}), {} beats from {:.2}s to {:.2}s, in {:?}",
            e.bpm,
            e.confidence,
            e.beats.len(),
            e.beats[0],
            e.beats[e.beats.len() - 1],
            t.elapsed()
        ),
        None => println!("no tempo found"),
    }
}
