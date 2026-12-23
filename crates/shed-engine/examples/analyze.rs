//! Print the strongest piano keys at a moment in a recording:
//! `cargo run -p shed-engine --example analyze -- song.m4a 92.5`

use shed_engine::analysis::{Analyzer, LOWEST_NOTE};
use shed_engine::decode::{decode_file, to_stereo};

const NAMES: [&str; 12] = [
    "C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B",
];

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let path = args.next().ok_or("usage: analyze <file> <seconds>")?;
    let at: f64 = args.next().map(|s| s.parse()).transpose()?.unwrap_or(10.0);
    let audio = decode_file(path.as_ref())?;
    let stereo = to_stereo(&audio.samples, audio.channels);
    let center = (at * audio.sample_rate as f64) as usize;
    let strengths = Analyzer::new().key_strengths(&stereo, audio.sample_rate, center, 0.0);
    let mut keys: Vec<(usize, f32)> = strengths.iter().copied().enumerate().collect();
    keys.sort_by(|a, b| b.1.total_cmp(&a.1));
    for (k, s) in keys.iter().take(8) {
        let note = LOWEST_NOTE as usize + k;
        println!("{:>3}{} {:.2}", NAMES[note % 12], note / 12 - 1, s);
    }
    Ok(())
}
