# Changelog

## Unreleased

**Tempo and time signature**
- Tap tempo (`T`): tap along at any playback speed; a missed or stray tap doesn't throw it off
- Tempo detection for the whole song, a section or the cycle, with half and double time a click away
- Tempo and time signature per section, shown in a tempo lane; bar numbers carry on across changes
- Ruler in bars and beats, beat lines through the waveform, snapping to beats, "Make this beat a downbeat"
- Metronome click (`K`) that follows the grid, sample-accurate at any speed

## v0.1.0 (first preview)

The first downloadable build of Shed, a practice and transcription workbench for musicians.

**Listening**
- Slow down from 25% to 150% without changing pitch; transpose ±12 semitones; fine-tune in cents
- Arrangement view: coloured section markers you can drag and rename, a cycle (loop) bar in the ruler, snapping, crossfaded loop points
- Waveform you can zoom down to individual samples, with peak and RMS drawing, ruler drag-to-zoom and amplitude zoom
- Import from YouTube links, and Spotify track links matched to the same recording on YouTube (needs `yt-dlp`)

**Playing**
- MIDI input from any connected keyboard, with hot-plug and sustain pedal
- Musical typing (⌘K) and a built-in piano sound
- 88-key keyboard showing pitches sounding in the recording and the notes you play, with jazz chord naming

**Transcribing**
- Record takes while playing along at any speed; each cycle pass becomes a take
- Save takes as licks in a library of JSON files (`~/Music/Shed/Licks`), with collections and tags
- "Hear notes" plays a transcription alongside the record; export licks as MIDI files

**Known limitations**
- macOS builds are not yet signed: right-click the app and choose **Open** the first time
- Windows and Linux builds compile in CI but are less tested than macOS
