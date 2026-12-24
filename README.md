# Shed

**[Download Shed for Mac, Windows and Linux](https://manthan.io/shed/)**

**A practice and transcription workbench for musicians.** Slow a recording down without changing pitch, loop the bar you're stuck on, mark the form and the tempo, find the notes on your MIDI keyboard, see what you play written out as a lead sheet, and keep what you learn as a library of licks.

Named for *woodshedding*: going off alone to work on the hard stuff until you can play it.

![Shed: a tempo of 112 in 4/4 with bars and beats in the ruler, a cycle over a phrase, a recorded lick on the MIDI track, the same lick written out as a lead sheet, and the keyboard naming a Dm9 chord](docs/screenshot.png)
<sub>UI shown in browser preview mode with demo data.</sub>

> **Status: early preview.** v0.1 has playback, sections, MIDI, link import, recording licks and MIDI export. The tempo tools and the lead sheet view are built and will ship in v0.2. Timing feedback on your playing is next. See the [roadmap](#roadmap).

## Features

- **Slow down without changing pitch**, from 25% to 150%, using [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)
- **Transpose** ±12 semitones, plus **fine tuning in cents** for old records that aren't at A440
- **An arrangement view like a DAW's**: name your sections in a colored marker lane, drag to move them, double-click to rename, and right-click to change color, cycle or delete. A yellow cycle bar in the ruler sets the loop. Edges snap to sections and are crossfaded so they don't click.
- **On-screen 88-key keyboard**: an orange glow shows the pitches sounding in the recording at the playhead (following your transposition), blue shows what you're playing, and chords are named jazz-style (`Dm9`, `C7(♭9)`, `F7(♯11)`, slash chords)
- **MIDI input**: every connected keyboard is picked up automatically, including ones plugged in later, along with the sustain pedal. **Musical typing** (`⌘K`) plays notes from the computer keyboard through a built-in piano sound.
- **Import from links**: paste a **YouTube** link to download the audio, or a **Spotify** track link. Spotify doesn't share its audio, so Shed reads the track's details and finds the same recording on YouTube, matched by length. This needs [yt-dlp](https://github.com/yt-dlp/yt-dlp) (`brew install yt-dlp`).
- **Record licks**: press `R` and play along on MIDI or the computer keyboard at any speed. Each pass of the cycle becomes a take, timed against the original recording. Keep the best take as a **lick**: named, tagged and grouped in a library of plain JSON files in `~/Music/Shed/Licks`. **Hear notes** plays your transcription alongside the record so you can check it. **Export MIDI** for any DAW or notation app.
- **A waveform you can zoom into like a DAW's**: peak and RMS drawing, zoom all the way down to individual samples to find transients, drag in the ruler to zoom, adjust waveform height, zoom to the cycle with `Z`
- **Tempo and time signature, section by section**: tap the beat with `T` at any playback speed, or let Shed **detect the tempo** of the whole song, a section or the cycle. Give a section its own tempo or metre (a 3/4 bridge, a double-time shout chorus) and bar numbers carry on across the change. The ruler shows bars and beats, beat lines run through the waveform, cycles and sections snap to beats, and a **metronome click** (`K`) follows the grid.
- **Lead sheet view** (`N`): your take or lick written out as notation while you transcribe, following playback. Swung eighths are written as plain eighths, like a jazz chart, and Shed tells you how much swing you actually played. Choose swing 8ths, straight 8ths, 16ths or triplets. Click a note to jump there. **Export MusicXML** for MuseScore, Sibelius, Dorico or Finale.
- **Keyboard-first**: press `?` in the app for every shortcut
- Speed, pitch, cycle and sections are **remembered for each track**
- Opens MP3, M4A/AAC, WAV, AIFF, FLAC, OGG and ALAC

<table>
<tr>
<td colspan="2"><img src="docs/sheet.png" alt="A recorded line written out as swung eighth notes, played at 63% swing"><br><sub>The lead sheet: your take written out while you transcribe, swing and all.</sub></td>
</tr>
<tr>
<td width="55%"><img src="docs/tempo.png" alt="A rubato intro with no grid, then the head at 112 BPM in 4/4 with bar numbers and beat lines"><br><sub>Tap or detect the tempo, section by section. Bars and beats line up with the waveform.</sub></td>
<td width="45%"><img src="docs/licks.png" alt="A recorded lick on the MIDI track next to the lick library"><br><sub>Keep takes as licks, grouped and tagged.</sub></td>
</tr>
<tr>
<td colspan="2"><img src="docs/zoom.png" alt="Waveform zoomed to 140 ms, showing individual cycles and a note attack"><br><sub>Zoom down to individual samples to find exactly where a note starts.</sub></td>
</tr>
</table>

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

**Done**
- [x] Time-stretch and pitch-shift engine
- [x] Arrangement view: section markers, cycle bar, zoom, overview
- [x] MIDI input with hot-plug, sustain pedal, musical typing, built-in piano sound
- [x] On-screen keyboard showing what's sounding, plus chord naming
- [x] Import from YouTube and Spotify links (Spotify via YouTube matching)

- [x] Record takes while playing along; lick library; MIDI export
- [x] Zoomable waveform down to individual samples

- [x] Beat grid: tap tempo, tempo detection, tempo and metre per section, metronome

**Next**
- [x] Lead sheet view with swing-aware notation and MusicXML export
- [ ] Notation, next steps: chord symbols over the staff, key signatures and sharps/flats by key, transposing instruments (B♭, E♭), PDF
- [ ] **Playback assessment**: play a lick along with the record and get timing feedback (early/late per note, consistency, swing ratio), first from MIDI, then from **audio** (onset detection for any instrument, pitch tracking for single-note instruments), with latency calibration
- [ ] Practice routines: exercises generated from licks (all 12 keys, rhythmic displacement, fragments, tempo ladders), scheduled by assessment scores
- [ ] Spectrogram lane under the waveform
- [ ] Swing-aware quantisation, then **notation view** and MusicXML/MIDI export
- [ ] Tap-tempo beat grid (bars and beats instead of seconds)
- [ ] Speed trainer (gradually raise the tempo across cycle passes)
- [ ] EQ / band-pass filter to isolate bass or melody

**Platforms and distribution**
- [ ] **Windows and Linux builds**: the code is cross-platform (cpal, midir, Symphonia, Tauri), and the release workflow already builds for all three
- [ ] **GitHub Releases** with downloadable installers (`.dmg`, `.msi`/`.exe`, `.AppImage`/`.deb`)
- [ ] Signed and notarized macOS builds, and a signed Windows installer
- [ ] Auto-update through Tauri's updater

**Later**
- [ ] System audio capture (macOS ScreenCaptureKit): "grab the last 30 seconds" from any app, including Spotify
- [ ] Machine learning helpers: note suggestions with [Basic Pitch](https://github.com/spotify/basic-pitch), stem separation with [Demucs](https://github.com/facebookresearch/demucs)
- [ ] Project files (`.shed`) that bundle sections, cycles and transcriptions

## Releasing

Push a version tag and GitHub Actions builds installers for macOS (Apple Silicon and Intel), Windows and Linux, then attaches them to a **draft** release:

```sh
git tag v0.2.0 && git push origin v0.2.0
```

Review the draft on the Releases page and publish it. Until the macOS build is signed and notarized, people will need to right-click the app and choose **Open** the first time.

## A note on audio sources

Link import uses yt-dlp, which you install yourself; Shed doesn't bundle it. Downloading from YouTube may go against its terms of service, and Spotify audio is never accessed directly. Shed is meant for personal practice and study. Please respect artists' rights and the terms of the services you use.

## Contributing

Contributions are welcome, especially from musicians. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Licensed under either of [Apache License 2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT), at your option.

Unless you explicitly state otherwise, any contribution you intentionally submit for inclusion in this work, as defined in the Apache-2.0 license, is dual licensed as above, without any additional terms or conditions.
