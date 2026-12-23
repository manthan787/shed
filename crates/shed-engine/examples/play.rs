//! Play a file from the command line: `cargo run -p shed-engine --example play -- song.mp3 0.75 -2`
//! Arguments: path, speed (default 1.0), pitch in semitones (default 0).

use std::time::Duration;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let path = args
        .next()
        .ok_or("usage: play <file> [speed] [semitones]")?;
    let speed: f32 = args.next().map(|s| s.parse()).transpose()?.unwrap_or(1.0);
    let pitch: f32 = args.next().map(|s| s.parse()).transpose()?.unwrap_or(0.0);

    let engine = shed_engine::Engine::new()?;
    let info = engine.load(path.as_ref())?;
    println!(
        "{path}: {:.1}s, {} Hz / {} ch (device {} Hz)",
        info.duration,
        info.source_sample_rate,
        info.source_channels,
        engine.sample_rate()
    );
    engine.set_speed(speed);
    engine.set_pitch(pitch);
    engine.play();
    while engine.is_playing() {
        print!("\r{:6.2}s / {:.2}s", engine.position(), info.duration);
        std::io::Write::flush(&mut std::io::stdout())?;
        std::thread::sleep(Duration::from_millis(100));
    }
    println!();
    Ok(())
}
