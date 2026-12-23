# Shed

**A practice and transcription workbench for musicians.** Slow a recording down without changing pitch, loop the bar you're stuck on, mark the form, and (soon) find the notes on your MIDI keyboard and write them down as notation.

Named for *woodshedding*: going off alone to work on the hard stuff until you can play it.

![Shed: waveform with a loop and section markers, speed and pitch controls](docs/screenshot.png)
<sub>UI shown in browser preview mode with demo data.</sub>

> **Status: early.** The audio core (time-stretch, pitch-shift, looping) works. MIDI and notation are next. See the [roadmap](#roadmap).

## Features

- **Slow down without changing pitch**, from 25% to 150%, using the [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) algorithm
- **Transpose** ±12 semitones, plus **fine tuning in cents** for old records that aren't at A=440
- **Loops**: drag across the waveform, or press `[` and `]` while listening. Nudge each edge 50 ms at a time. Loop points are crossfaded so they don't click.
- **Section markers**: press `M` to mark the head, choruses or the bridge. Name them, jump with `1`–`9`, and loop any section with one click.
- **Zoomable waveform** with an overview strip
- **Keyboard-first**: press `?` in the app for every shortcut
- Speed, pitch, loop and markers are **remembered for each file**
- Opens MP3, M4A/AAC, WAV, AIFF, FLAC, OGG and ALAC

## Getting started

Prerequisites: [Rust](https://rustup.rs) (stable, 1.94+), [Node.js](https://nodejs.org) 20+, [pnpm](https://pnpm.io), and on macOS the Xcode Command Line Tools.

```sh
git clone https://github.com/manthan787/shed
cd shed
pnpm install
pnpm tauri dev      # run in development
pnpm tauri build    # build a release .app / .dmg
```

To work on the UI in a normal browser without the Rust backend, run `pnpm dev` and open <http://localhost:1420/?demo>. A mocked engine (`src/lib/browserMock.ts`) stands in for the real one.

To try the audio engine on its own, without the UI:

```sh
cargo run -p shed-engine --example play -- path/to/song.mp3 0.75 -2   # 75% speed, down 2 semitones
```

## Architecture

```
shed/
├── crates/shed-engine/   # Pure-Rust audio engine (no UI dependencies)
│   ├── decode.rs         #   Symphonia decoding, downmix, Rubato resampling
│   ├── renderer.rs       #   Real-time core: stretch, pitch, loop, seek (lock-free)
│   ├── engine.rs         #   cpal device output and the thread-safe control API
│   └── peaks.rs          #   Waveform overview data
├── src-tauri/            # Tauri v2 shell: exposes the engine as commands and events
└── src/                  # React + TypeScript UI (waveform, transport, controls)
```

The rule that matters: **`Renderer::render` runs on the audio thread and must never block or allocate.** Parameters reach it through atomics, structural changes (load, seek, loop) through a channel, and replaced buffers are handed back to be freed elsewhere. The renderer has no device dependency, so it's covered by offline unit tests (`cargo test -p shed-engine`).

Tauri was chosen over a pure-Rust GUI because high-quality music notation rendering ([Verovio](https://www.verovio.org), [OpenSheetMusicDisplay](https://opensheetmusicdisplay.org), [VexFlow](https://vexflow.com)) is available for the web, not as native Rust widgets.

## Roadmap

- [x] Time-stretch and pitch-shift engine
- [x] Waveform, zoom, A/B loops with nudging, section markers
- [ ] **MIDI input**: on-screen keyboard, note display, play along with a loop
- [ ] **Spectrogram** on a piano-roll axis, with your MIDI notes overlaid on what's sounding
- [ ] Record MIDI while playing along, stored against the original song's timeline
- [ ] Swing-aware quantisation, then **notation view** and MusicXML/MIDI export
- [ ] Speed trainer (gradually raise the tempo across loop passes)
- [ ] EQ / band-pass filter to isolate bass or melody
- [ ] Tap-tempo beat grid (bars and beats instead of seconds)
- [ ] **System audio capture** (macOS ScreenCaptureKit): a rolling buffer for "grab the last 30 seconds" from any app
- [ ] Machine learning helpers: note suggestions with [Basic Pitch](https://github.com/spotify/basic-pitch), stem separation with [Demucs](https://github.com/facebookresearch/demucs)
- [ ] Project files (`.shed`) that bundle markers, loops and transcriptions

## A note on audio sources

Shed works with audio files you have. Streaming services (Spotify, Apple Music, YouTube) don't let apps read their audio, and their terms forbid downloading it. Planned system audio capture is meant for personal practice. Please respect artists' rights and the terms of the services you use.

## Contributing

Contributions are welcome, especially from musicians. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Licensed under either of [Apache License 2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT), at your option.

Unless you explicitly state otherwise, any contribution you intentionally submit for inclusion in this work, as defined in the Apache-2.0 license, is dual licensed as above, without any additional terms or conditions.
