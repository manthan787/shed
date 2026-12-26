# Shed

**[Download Shed for Mac, Windows and Linux](https://manthan.io/shed/)**

**A practice and transcription workbench for musicians.** Slow a recording down without changing pitch, loop the bar you're stuck on, mark the form and the tempo, find the notes on your MIDI keyboard, see what you play written out as a lead sheet, and keep what you learn as a library of licks.

Named for *woodshedding*: going off alone to work on the hard stuff until you can play it.

![Shed: a tempo of 112 in 4/4 with bars and beats in the ruler, a cycle over a phrase, a recorded lick on the MIDI track, the same lick written out as a lead sheet with chord symbols, and the keyboard naming a Dm9 chord](docs/screenshot.png)
<sub>UI shown in browser preview mode with demo data.</sub>

> **Status: early preview (v0.4).** Playback, sections, MIDI, link import, recording licks, tempo, the lead sheet with chords and piano voicings, and timing feedback on MIDI playing all work. Timing feedback from a microphone is new and being tuned. See the [roadmap](#roadmap).

## Features

- **Slow down without changing pitch**, from 25% to 150%, using [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)
- **Transpose** ±12 semitones, plus **fine tuning in cents** for old records that aren't at A440
- **An arrangement view like a DAW's**: name your sections in a colored marker lane, drag to move them, double-click to rename, and right-click to change color, cycle or delete. A yellow cycle bar in the ruler sets the loop. Edges snap to sections and are crossfaded so they don't click.
- **On-screen 88-key keyboard**: blue shows what you're playing, an optional orange glow (off by default, in the keyboard's settings) roughly shows the pitches sounding in the recording at the playhead, and chords are named jazz-style (`Dm9`, `C7(♭9)`, `F7(♯11)`, slash chords)
- **MIDI input**: every connected keyboard is picked up automatically, including ones plugged in later, along with the sustain pedal. **Musical typing** (`⌘K`) plays notes from the computer keyboard through a built-in piano sound.
- **Import from links**: paste a **YouTube** link to download the audio, or a **Spotify** track link. Spotify doesn't share its audio, so Shed reads the track's details and finds the same recording on YouTube, matched by length. There's nothing to install: the first time you import, Shed downloads its own copy of [yt-dlp](https://github.com/yt-dlp/yt-dlp), checks it against the release's checksums and keeps it up to date. If you've installed yt-dlp yourself, Shed can use that instead.
- **Record licks**: press `R` and play along on MIDI or the computer keyboard at any speed. Each pass of the cycle becomes a take, timed against the original recording. Keep the best take as a **lick**: named, tagged and grouped in a library of plain JSON files in `~/Music/Shed/Licks`. **Hear notes** plays your transcription alongside the record so you can check it. **Export MIDI** for any DAW or notation app.
- **A waveform you can zoom into like a DAW's**: peak and RMS drawing, zoom all the way down to individual samples to find transients, drag in the ruler to zoom, adjust waveform height, zoom to the cycle with `Z`
- **Tempo and time signature, section by section**: tap the beat with `T` at any playback speed, or let Shed **detect the tempo** of the whole song, a section or the cycle (it does this by itself the first time you open a song). Give a section its own tempo or metre (a 3/4 bridge, a double-time shout chorus) and bar numbers carry on across the change. The ruler shows bars and beats, beat lines run through the waveform, cycles and sections snap to beats, and a **metronome** (`K`) follows the grid: beats, straight or swung 8ths, triplets or 16ths, on every beat or just 2 and 4.
- **Lead sheet view** (`N`): your take or lick written out as notation while you transcribe, following playback. Swung eighths are written as plain eighths, like a jazz chart, and Shed tells you how much swing you actually played; 16ths and triplets are found from the notes, beat by beat. Two-handed playing goes on a **piano grand staff**, with held notes as a second voice. **Chord symbols** are named from your voicings or suggested from the recording, and you can edit them. Key signatures, B♭/E♭/F parts, print to PDF, and **MusicXML export** for MuseScore, Sibelius, Dorico or Finale. No tempo yet? Bars are guessed from your playing.
- **Practise what you transcribed**: open the **Practice** panel (`P`), choose a lick, and Shed cycles it while you play along. Every pass is scored against the lick: notes hit, wrong and missed, how far ahead or behind the beat you were and how steady, and your swing next to the record's. Your notes are coloured by timing over the lick's outline, and a consistent offset can be counted as your setup's latency.
- **Speed trainer**: start a cycle slow and let Shed raise the speed a step every few passes until you reach your target
- **Isolate**: bring forward the bass, the melody range or everything but the bass, or cancel what's panned to the centre
- **Song library**: the home screen lists every song you've worked on with its sections, tempo, takes and licks. Takes, sections, cycles, tempo and settings are **remembered for each song**, and saved as files in your Shed folder: put it in Google Drive, Dropbox or iCloud to **use Shed on more than one computer**.
- **Keyboard-first**: press `?` in the app for every shortcut
- Opens MP3, M4A/AAC, WAV, AIFF, FLAC, OGG and ALAC

<table>
<tr>
<td colspan="2"><img src="docs/sheet.png" alt="A two-handed take on a piano grand staff: a melody over rootless voicings, with Dm9, G13, G7♭13 and Cmaj9 named above"><br><sub>The lead sheet: your take written out while you transcribe, with the chords you played named above it.</sub></td>
</tr>
<tr>
<td width="55%"><img src="docs/tempo.png" alt="A rubato intro with no grid, then the head at 112 BPM in 4/4 with bar numbers and beat lines"><br><sub>Tap or detect the tempo, section by section. Bars and beats line up with the waveform.</sub></td>
<td width="45%"><img src="docs/licks.png" alt="A recorded lick on the MIDI track next to the lick library"><br><sub>Keep takes as licks, grouped and tagged.</sub></td>
</tr>
<tr>
<td colspan="2"><img src="docs/practice.png" alt="A take scored against a lick: notes coloured by timing over the lick's outline, with 15 of 17 notes hit"><br><sub>Practise a lick and see each note: on time, close, off, wrong or missed.</sub></td>
</tr>
<tr>
<td colspan="2"><img src="docs/zoom.png" alt="Waveform zoomed to 140 ms, showing individual cycles and a note attack"><br><sub>Zoom down to individual samples to find exactly where a note starts.</sub></td>
</tr>
</table>

## Getting started

### Installing on macOS

The Mac build isn't signed with an Apple developer certificate yet, so macOS may say Shed "is damaged and can't be opened" or "can't be verified". The app is fine; macOS is reacting to an unsigned download. Drag Shed to Applications, then run this once in Terminal:

```sh
xattr -cr /Applications/Shed.app
```

From v0.3 on, Shed updates itself, and your songs, takes and licks are kept.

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
- [x] Lead sheet view with swing-aware notation and MusicXML export
- [x] Song library on the home screen; takes saved with each song
- [x] Windows and Linux builds, GitHub Releases with installers for every platform
- [x] Speed trainer and all-12-keys routine
- [x] Isolate filter: bass, melody, no bass, no centre
- [x] Playback assessment from MIDI or a microphone: per-note timing, consistency, swing, latency calibration
- [x] Signed automatic updates
- [x] Sync across computers through a folder you choose (Google Drive, Dropbox, iCloud)
- [x] Built-in Google Drive sync, for people who don't run the Drive app

**Next**
- [x] Lead sheet: chord symbols, piano grand staff, key signatures, transposing instruments, print/PDF
- [x] Configurable metronome
- [x] Practice routines: speed ladder, the lick through all 12 keys with a score per key
- [ ] More routines: rhythmic displacement, fragments, and a daily plan built from your weakest licks and keys
- [x] Spectrogram view, laid out by pitch, with your take over it
- [ ] Take folders for overlapping takes

**Distribution**
- [ ] Signed and notarized macOS builds, and a signed Windows installer

**Later**
- [ ] System audio capture (macOS ScreenCaptureKit): "grab the last 30 seconds" from any app, including Spotify
- [ ] Machine learning helpers: note suggestions with [Basic Pitch](https://github.com/spotify/basic-pitch), stem separation with [Demucs](https://github.com/facebookresearch/demucs)
- [ ] Project files (`.shed`) that bundle sections, cycles and transcriptions

## Releasing

Push a version tag and GitHub Actions builds installers for macOS (Apple Silicon and Intel), Windows and Linux, then attaches them to a **draft** release:

```sh
git tag v0.2.0 && git push origin v0.2.0
```

Review the draft on the Releases page and publish it. Installed copies find the new version through the release's `latest.json` and offer to update. Update bundles are signed with the key in the `TAURI_SIGNING_PRIVATE_KEY` repository secret; the matching public key is in `src-tauri/tauri.conf.json`. Keep a backup of the private key: without it, installed copies can't be updated. Until the macOS build is signed and notarized, people need to run `xattr -cr /Applications/Shed.app` once (see [Installing on macOS](#installing-on-macos)).

## A note on audio sources

Link import uses yt-dlp, which Shed downloads from yt-dlp's official GitHub releases the first time you import. Downloading from YouTube may go against its terms of service, and Spotify audio is never accessed directly. Shed is meant for personal practice and study. Please respect artists' rights and the terms of the services you use.

## Contributing

Contributions are welcome, especially from musicians. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Licensed under either of [Apache License 2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT), at your option.

Printed sheets are engraved by [Verovio](https://www.verovio.org) (LGPL-3.0), bundled unmodified as its own module; on-screen notation uses [VexFlow](https://vexflow.com) (MIT).

Unless you explicitly state otherwise, any contribution you intentionally submit for inclusion in this work, as defined in the Apache-2.0 license, is dual licensed as above, without any additional terms or conditions.
