# Changelog

## Unreleased

**Google Drive sync, built in**
- **Connect Google Drive…** on the home screen: sign in once in your browser and Shed keeps your songs and licks in a **Shed** folder in your Drive, in step on every computer, without the Drive app. It syncs when Shed starts, a few seconds after you change something, when you come back to the window, and every few minutes. If a file changed on two computers, the newer change wins; deleting on one deletes on the others (Drive keeps it in its bin for 30 days)
- Shed only asks for access to files it creates: it can't see anything else in your Drive
- Turned on once the app ships with its Google sign-in client; until then the option stays hidden

## v0.6.10: Ties that take just the next note

**Lead sheet**
- **Tie (+)** only ever takes the next note: tying a quarter into a 16th of another pitch makes that 16th the tied continuation (same pitch as the quarter) and leaves the notes after it alone. Before, it held the note for the palette's length, so tying a picked quarter could swallow a whole beat of 16ths
- A tied note's last piece is beamed with the notes of the beat it falls in: a quarter tied to a 16th joins the 16ths after it under one beam instead of standing alone with a flag

## v0.6.9: 16ths, ties and beams

**Lead sheet: 16ths, ties and beams**
- **16ths in swing** are written evenly: four 16ths land on the quarters of the beat and read as four 16ths under one beam. Before, the third one was swung late and the beat came out as a jumble of 16ths and eighths. A 16th written right after an eighth starts halfway through the beat
- **Ties**: press **+** (or the tie button) to hold the selected note, or the one you just wrote, into the next note of the same pitch, or for the chosen length if the next note is a different one. A chord ties each of its notes. The sheet draws the tie across beats and bar lines
- **Four eighths in half a bar** (beats 1–2 or 3–4 in 4/4) are beamed as one group of four, as on a chart, never across the middle of the bar. Printing and MusicXML follow

## v0.6.8: Try notes without writing them

**Lead sheet: try notes without writing them**
- While editing, **Esc** steps out of writing but keeps the sheet in edit mode: play your MIDI keyboard (or musical typing) to work out a line and nothing gets written. The caret dims and a notice says so; click the sheet (or the notice) to carry on writing from the same spot. **Esc** again finishes editing
- ←→ on the lead sheet move through its notes, not the playhead: once you've clicked the sheet, the arrows start editing on the note at the playhead. Click the track to give the arrows back to the playhead
- A take recorded over a cycle set by ear is written on the song's beat again: since 0.6.7 its bar 1 started at the exact cycle start, a hair off the beat, which could turn straight eighths into triplets. A sheet started with **New sheet** still starts exactly at the cycle

## v0.6.7: Bar 1 at the cycle's start

**Sheets on the track**
- With **Bars: From cycle**, bar 1 starts exactly where the cycle starts, even when that's off the song's beat (a solo rarely starts on the tempo map's bar line). The sheet's bar lines are redrawn from there, on the lead sheet, inside its clip on the MIDI track, and on the waveform and ruler (**New sheet** starts a bar in the tempo map at the cycle's start, keeping the tempo: delete that tempo marker to undo it). Tapping **T** or detecting the tempo there changes only the tempo; bar 1 stays at the cycle's start. Before, a new sheet could start a bar early and your first notes landed before the cycle
- Drag a take or sheet along the MIDI track to move it: its notes and bars move together, snapping to the beat (hold ⌥ to move freely)

## v0.6.6: Write on the lead sheet, a Licks page, and proper printing

**What's new**
- After an update, Shed shows what changed since the version you had. The update notice has a **What's new** button too, and the shortcuts window (?) can show it any time

**Licks page**
- **Licks** (⌘B) now opens a page with every saved lick from every recording, drawn as sheet music with its song's tempo, key and chords.
- Play a lick to loop its slice of the recording (Shed loads the recording if needed); the sounding note lights up. 50/75/100% speed on the page.
- Search by title, song, collection or tag, or pick one recording. **Open** takes you to the lick in its recording to revise it.

**Write and edit the lead sheet**
- Clicking the lead sheet selects instead of writing: a note (anywhere in its column) is picked, a rest or empty beat gets the caret. Double-click writes a note; ⇧-click still adds to a chord. The caret stays visible after a picked note, and the box on a rest shows exactly what the next note fills.
- Printing (and Save as PDF) lays the lead sheet out on real pages with Verovio, a music engraver bundled into Shed: proper spacing, beams, line and page breaks, and chord symbols. Lines used to be cut off at the right edge.
- MusicXML exports include beams.
- Rests are stops on the lead sheet: ←→ land on them and clicking one picks it. The rest lights up and takes the palette's length, so typing a note replaces it.
- **Edit** on the lead sheet lets you change the notes right on the staff: double-click to write a note where you click, type **A–G** for the next note, **↑↓** to change pitch, **3–7** for the length (16th to whole), **.** for dotted, **0** for a rest, **⌫** to delete and **⌘Z** to undo. Edits go back into the take or lick, so playback, practice and export all follow
- **Triplets** (T) and a **rest** button: triplet 8ths, quarters or halves, and a rest at the caret or in place of the selected note. Quarter-note triplets read as quarter triplets over two beats, played or written
- **⌫** deletes the note before the caret (or the selected note, then selects the one before it)
- **Play your MIDI keyboard** while editing to write notes at the cursor; notes played together become a chord
- **Accidentals**: ♯ ♭ ♮ on the selected note or the next one you write, and ↑ spells a raised note as a sharp, ↓ a lowered one as a flat
- **Undo and Redo** buttons (and ⌘Z / ⇧⌘Z, now also from the Edit menu on the Mac), and **+ Bar / − Bar** to add a bar or drop an empty last one
- **Write notes** in the sidebar's Takes section, **New sheet** in the lead sheet header, or **New blank sheet** on an empty lead sheet starts an empty sheet over the cycle (or four bars from the playhead), so you can write a line without recording it first
- Beams don't tilt steeply over wide leaps, and the note palette no longer overlaps the lead sheet header
- Editing: half and whole notes keep their value, a sheet written from scratch stays in C (pick a key to change it), bars get room by how busy they are, a thin caret shows where the next note goes, ←→ step through notes (a chord is one stop), and clicks away from the staff no longer write notes, so chords can be added above it
- **Play** in the lead sheet header plays just the written notes on Shed's piano, with the recording muted, at the current speed and key
- **Solo notes** next to **Hear notes** does the same from the sidebar; the track shows the recording dimmed while it's muted
- The lead sheet can sit in a **column on the right** instead of below the track: use the dock button in its header, or Settings

## v0.6.5: Mac menus, Settings and a grid on the track

**Mac menus and Settings**
- A real menu bar on the Mac: **Shed › Check for Updates…** and **Settings…** (⌘,), **File › Open Audio File…** (⌘O) and **Import from Link…** (⌘L), the usual Edit and Window menus, and **Help** with keyboard shortcuts, the website and a link to report an issue or idea
- **Settings** gathers the app-wide options in one window: playing your MIDI keyboard through Shed, piano and metronome volume, what R records from, the latency allowance, the track's view and grid, the keyboard glow, and the lead sheet's instrument, eighths, quantize and bar 1. Open it with ⌘, or the gear in the toolbar

**Grid on the track**
- **Grid** in the display at the top (next to Speed and Pitch) divides the beats on the track with faint lines, like the grid in a DAW: **1/4**, **1/8**, **1/8T**, **1/16** or **1/16T**. **Auto** (the default) adds 8ths and 16ths as you zoom in. The lines run through the waveform, the spectrogram and your takes, so you can see where each note lands, and dragging the cycle or a section snaps to them. Zoomed out, a fine grid steps down to coarser lines, and Shed tells you to zoom in to see all of it
- The lead sheet's rhythm menu is now called **Quantize**, so it isn't confused with the track's grid

## v0.6.4: Lead sheet rhythm grid

- **Grid** in the lead sheet header sets the finest rhythm written, like a score quantize in a DAW: 1/4, 1/8, 1/8T or 1/16. **Auto** (the default) still picks 8ths, triplets or 16ths beat by beat
- Swung eighths in a line with 16ths are no longer written as triplets: the swing amount was being measured from the 16ths too

## v0.6.3: Lead sheet bars from the cycle

- The lead sheet now counts bars from the start of the cycle (a lick's cycle, or the one you recorded a take over), so the first beat of a lick is written as beat 1 even when an intro or pickup throws the song's bar lines off. The tempo still comes from the song. **Bars → Song's bars** in the lead sheet header goes back to the song's bar numbers

## v0.6.2: Linux fixes

- **openSUSE and other Linux systems:** the .rpm and .deb now pull in the ALSA sound library Shed needs (a minimal openSUSE Leap install didn't have it, and Shed wouldn't start)
- **No more blank window** on Linux with some NVIDIA drivers and Wayland setups: Shed turns off WebKitGTK's DMA-BUF renderer unless you've set `WEBKIT_DISABLE_DMABUF_RENDERER` yourself
- The download page says which Linux package to pick: the .rpm for openSUSE and Fedora (`sudo zypper install --allow-unsigned-rpm ./Shed-*.rpm` on openSUSE), and that the AppImage needs FUSE 2 (`libfuse2`)

## v0.6.1: keyboard glow off by default

- The orange glow on the on-screen keyboard is now **off by default**. It's a rough picture of the frequencies in the recording, not note detection (overtones light up too, and fast lines blur together), so it could mislead more than help. Turn it back on with the gear button at the right of the keyboard bar: **Light up keys from the recording**. While it's off, Shed doesn't spend any time on the analysis

## v0.6.0: import from links with nothing to install

**Import from links with nothing to install**
- The first time you import a YouTube or Spotify link, Shed sets up its own copy of yt-dlp, the downloader it uses (a one-time download of 25 to 55 MB), so you no longer need Terminal or Homebrew. It's checked against yt-dlp's published checksums, and Shed looks for a newer version every few days and again whenever a download fails, since YouTube changes often. A yt-dlp you installed yourself still works
- Windows: Shed now finds a yt-dlp you installed yourself, and no console window flashes up while importing

## v0.5.0: spectrogram, all 12 keys, microphone and sync

**Spectrogram**
- Switch the recording between **Wave** and **Notes** (S, or the switch in the zoom bar). Notes is a spectrogram laid out by pitch, E1 to C7, with each C marked: you can see the bass line, chord tones and melody as lines. Hover to name the pitch, select a take to see its notes outlined over it, and use the height slider for brightness

**Speed**
- Change the speed right on the display at the top: drag the Speed readout up or down, or scroll/swipe over it, a percent at a time. Double-click it for 100%

**Metronome**
- Its settings (volume, subdivision, swing, which beats, accent) moved out of the Tempo panel into a dropdown on the metronome button: click the arrow beside it, or right-click the button

**Sections**
- **Drag along the section strip** to mark a section, like drawing a cycle in the ruler, then name it. Only the part you drag becomes a section: the rest of the track is left unmarked (drawn inside a section, it splits it and the rest keeps its name). Drag either edge to resize
- A **+ Section** button in the section strip (or M). With a cycle dragged in the ruler, it becomes **Make cycle a section**, which adds the boundaries and lets you name it
- Cycle any section any time: the ⟳ button on the selected section, or Shift+1–9. While a section is cycling, clicking another moves the cycle to it; Shift-click cycles from the selected section through the one you click

**Use Shed on more than one computer**
- Songs are now saved as files too, next to your licks in the Shed folder (`~/Music/Shed`). Move that folder into Google Drive, Dropbox or iCloud from the home screen (**Change folder…**), do the same on your other computer, and your sections, takes, tempo, chords and settings follow you. The newest change to a song wins
- A song synced from another computer whose audio isn't here yet offers to download it again (YouTube and Spotify imports) or to find the file

**Practice**
- **All 12 keys**: the speed trainer is now **Routine**, with a second mode that moves the record itself through all 12 keys (circle of fourths, half steps or random), a few passes in each, while you play along. It returns to the original key when it's done. Every take remembers the key it was played in, and a grid under "How it went" shows your best pass in each key, so weak keys stand out
- **Record from the microphone**: choose Microphone where your MIDI keyboard's name shows (top right), and Record listens to your instrument instead. Each pass of the cycle becomes a take, scored against the lick like a MIDI take: timing, wrong and missed notes. A note in the wrong octave still counts (pitch tracking can slip an octave), and a note whose pitch isn't clear counts for timing. A level meter shows Shed is hearing you

## v0.4.0: piano voicings, chords and a better metronome

**Lead sheet**
- Piano voicings: a take played with both hands is written on a grand staff, split the way a pianist plays it (the left hand takes the bottom of each grip, as far as a hand reaches). Notes held under a moving melody become a second voice instead of being cut short. Choose Single or Piano from **Staff**, or leave it on Auto
- **Chords ▾ → Name the chords I played** names your voicings, two a bar, as chord symbols; **Listen to the recording** still suggests the band's chords
- 16ths and triplets are found from where the notes fall, beat by beat, so a bar can mix 8ths, 16ths and triplets. The only choice left is Swing or Straight
- No tempo needed: without one, bars are guessed from your playing, with a button to find the song's real beat
- MusicXML exports keep both staves and voices

**Tempo**
- Metronome options in the Tempo panel: beats only, straight 8ths, swung 8ths (with a swing amount), triplets or 16ths, softer clicks between the beats; click every beat, only on 2 and 4, or only downbeats; accent beat 1 or not
- Opening a song for the first time finds its tempo in the background, so the ruler shows bars straight away. Removing it sticks; Detect and tapping work as before

## v0.3.0: practice, chords and updates

- **Updates**: Shed checks for new versions and offers to update and restart; your songs, takes and licks stay as they are. Updates are signed, and Shed only installs ones signed by the project. (Install this version by hand once; it updates itself from then on.) "Check for updates" is in the shortcuts window (`?`)

**Lead sheet**
- Key signatures: Shed detects the key (or choose one) and spells sharps and flats to suit it, with a raised leading tone in minor keys
- Write it out for B♭, E♭ or F instruments (trumpet, clarinet, tenor, alto, baritone, horn), with the key signature transposed
- Print, or save as PDF from the print dialog; MusicXML exports keep the key, mode and transposition
- Chord symbols over the staff: **Suggest chords** listens to the recording under the bars and fills them in, two a bar; click a chord to change it, or above the staff to add one. Typed names are tidied (`Bb-7` → `B♭m7`), transposed for your instrument, and exported to MusicXML as real chord symbols

**Layout**
- Practice panel (`P`): licks from this song with their latest scores, how the last pass went, a bar for every pass, and the speed trainer
- Cleaner sidebar: foldable sections (remembered) with the current value in each header; Playback (speed and volume), Pitch (transpose and fine tune), Isolate, Cycle, Tempo, Takes
- Resizable sidebar: drag its right edge (double-click to reset)

**Playback assessment (MIDI)**
- Practise a lick: Shed cycles it and records you; every pass becomes a take scored against it
- Notes hit, wrong, missed and extra; how far ahead or behind you are on average and how steady; your swing next to the record's
- The take shows the lick as outlines with your notes coloured by timing; the take list shows each score
- Latency calibration: count a consistent offset as your setup's delay

- Speed trainer: start slow and step the speed up every few passes of the cycle
- Isolate: bring forward the bass, the melody range, everything but the bass, or cancel the centre of the mix

- Takes are saved with the song, so they're there when you come back
- Home screen lists every song you've worked on: sections to scale, tempo, takes and licks, when you last opened it; search and sort
- Songs button to get back to the list from a song
- Every take shows on the MIDI track; click one to select it, then Delete or Backspace removes it (right-click for a menu). Undo from the toast or with ⌘Z

## v0.2.0: tempo and the lead sheet

**Tempo and time signature**
- Tap tempo (`T`): tap along at any playback speed; a missed or stray tap doesn't throw it off
- Tempo detection for the whole song, a section or the cycle, with half and double time a click away
- Tempo and time signature per section, shown in a tempo lane; bar numbers carry on across changes
- Ruler in bars and beats, beat lines through the waveform, snapping to beats, "Make this beat a downbeat"
- Metronome click (`K`) that follows the grid, sample-accurate at any speed

**Lead sheet**
- Notation view (`N`) of the current take, lick or live recording, engraved with VexFlow and following playback
- Swing 8ths, straight 8ths, 16ths or triplets; swung eighths written as plain eighths, with the measured swing ratio
- Syncopations tied across the beat, notes tied across bar lines, rests filled, chords merged
- Click a note to seek; export MusicXML

**Arrangement**
- MIDI notes drawn as solid, outlined blocks with C guide lines; a taller MIDI track
- Grid lines thin out as you zoom out instead of turning the lanes into stripes
- Double-click a MIDI clip (or press `Z`) to zoom to the take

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
