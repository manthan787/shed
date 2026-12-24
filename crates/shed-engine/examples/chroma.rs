//! Chroma per span as JSON, for checking chord suggestions on real audio:
//! `cargo run --example chroma -- song.m4a <bpm> <first downbeat> <from> <to> [beats per span]`
use shed_engine::chroma::chroma;
use shed_engine::decode::{decode_file, to_stereo};

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let audio = decode_file(std::path::Path::new(&a[0])).expect("decode");
    let stereo = to_stereo(&audio.samples, audio.channels);
    let (bpm, down, from, to): (f64, f64, f64, f64) = (
        a[1].parse().unwrap(),
        a[2].parse().unwrap(),
        a[3].parse().unwrap(),
        a[4].parse().unwrap(),
    );
    let per: f64 = a.get(5).map_or(2.0, |s| s.parse().unwrap());
    let span = 60.0 / bpm * per;
    let mut t = down + ((from - down) / span).ceil() * span;
    let sr = audio.sample_rate as f64;
    let mut out = vec![];
    while t + span <= to {
        let c = chroma(
            &stereo,
            audio.sample_rate,
            (t * sr) as usize,
            ((t + span) * sr) as usize,
        );
        out.push(format!(
            "{{\"t\":{t:.2},\"treble\":{:?},\"bass\":{:?}}}",
            c.treble, c.bass
        ));
        t += span;
    }
    println!("[{}]", out.join(","));
}
