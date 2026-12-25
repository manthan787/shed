//! Spectrogram of a span as a PGM image, with timing, for checking it on
//! real audio: `cargo run --release --example spectrogram -- song.wav <from> <to> <columns> out.pgm`
use shed_engine::decode::{decode_file, to_stereo};
use shed_engine::spectrogram::{spectrogram, ROWS};

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let audio = decode_file(std::path::Path::new(&a[0])).expect("decode");
    let stereo = to_stereo(&audio.samples, audio.channels);
    let (from, to): (f64, f64) = (a[1].parse().unwrap(), a[2].parse().unwrap());
    let columns: usize = a[3].parse().unwrap();
    let sr = audio.sample_rate as f64;
    let t = std::time::Instant::now();
    let spec = spectrogram(
        &stereo,
        audio.sample_rate,
        (from * sr) as usize,
        (to * sr) as usize,
        columns,
    );
    eprintln!(
        "{columns} columns over {:.1} s in {:?}",
        to - from,
        t.elapsed()
    );
    // Highest pitch on top.
    let mut pgm = format!("P5\n{columns} {ROWS}\n255\n").into_bytes();
    for r in (0..ROWS).rev() {
        pgm.extend_from_slice(&spec[r * columns..(r + 1) * columns]);
    }
    std::fs::write(&a[4], pgm).unwrap();
}
