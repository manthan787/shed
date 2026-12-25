//! Importing audio from links.
//!
//! - **YouTube** links are downloaded with [yt-dlp]. Shed sets up its own
//!   copy on first use (see `tools`), or uses one the user installed.
//! - **Spotify** doesn't expose audio to third-party apps. For a Spotify track
//!   link we read its public metadata (title, artists, album, duration) and
//!   search YouTube for the same recording, ranking results by how closely
//!   their duration matches. The user confirms the match before downloading.
//!
//! [yt-dlp]: https://github.com/yt-dlp/yt-dlp

use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

/// Places GUI apps don't have on PATH but where Homebrew/pip put tools.
const EXTRA_BIN_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];
const AUDIO_EXTS: &[&str] = &["m4a", "mp3", "opus", "webm", "ogg", "wav", "flac", "aac"];
/// Durations within this many seconds count as the same recording.
const DURATION_MATCH_SECS: f64 = 4.0;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportStatus {
    ytdlp_version: Option<String>,
    ffmpeg: bool,
    /// Shed can download yt-dlp itself on this platform.
    can_setup: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    id: String,
    title: String,
    channel: Option<String>,
    duration: Option<f64>,
    url: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyTrack {
    title: String,
    artists: String,
    album: Option<String>,
    duration: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resolved {
    source: &'static str,
    spotify: Option<SpotifyTrack>,
    candidates: Vec<Candidate>,
    /// Index into `candidates` of the suggested match.
    best: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Downloaded {
    path: String,
    title: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    percent: f64,
}

// ---------- Tool discovery ----------

fn search_path() -> OsString {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(Path::new(&home).join(".local/bin"));
    }
    dirs.extend(EXTRA_BIN_DIRS.iter().map(PathBuf::from));
    std::env::join_paths(dirs).unwrap_or_default()
}

fn find_tool(name: &str) -> Option<PathBuf> {
    let name = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    std::env::split_paths(&search_path())
        .map(|d| d.join(&name))
        .find(|p| p.is_file())
}

fn ytdlp() -> Result<Command, String> {
    // Prefer Shed's own copy: it's kept up to date.
    let bin = crate::tools::installed()
        .or_else(|| find_tool("yt-dlp"))
        .ok_or("The YouTube downloader isn't set up yet. Open Import from a link to set it up.")?;
    let mut cmd = Command::new(bin);
    crate::tools::no_console(&mut cmd);
    // So yt-dlp can find ffmpeg even when Shed is launched from Finder.
    cmd.env("PATH", search_path());
    // YouTube needs a JS runtime. yt-dlp only looks for Deno by default, so
    // offer Node or Bun when Deno isn't installed.
    if find_tool("deno").is_none() {
        if let Some((name, path)) = ["node", "bun"]
            .iter()
            .find_map(|n| find_tool(n).map(|p| (n, p)))
        {
            cmd.arg("--js-runtimes")
                .arg(format!("{name}:{}", path.display()));
        }
    }
    Ok(cmd)
}

fn run(mut cmd: Command) -> Result<String, String> {
    let out = cmd
        .output()
        .map_err(|e| format!("failed to run yt-dlp: {e}"))?;
    if !out.status.success() {
        return Err(last_error_line(&String::from_utf8_lossy(&out.stderr)));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn last_error_line(stderr: &str) -> String {
    stderr
        .lines()
        .rev()
        .find(|l| l.contains("ERROR"))
        .or_else(|| stderr.lines().rev().find(|l| !l.trim().is_empty()))
        .unwrap_or("yt-dlp failed")
        .trim()
        .to_string()
}

/// Run `f`, and if it fails because Shed's yt-dlp is out of date, update it
/// and try once more.
fn with_update_retry<T>(app: &AppHandle, f: impl Fn() -> Result<T, String>) -> Result<T, String> {
    f().or_else(|e| {
        if crate::tools::update_after_failure(app) {
            f()
        } else {
            Err(e)
        }
    })
}

fn status() -> ImportStatus {
    ImportStatus {
        ytdlp_version: ytdlp().ok().and_then(|mut c| {
            run({
                c.arg("--version");
                c
            })
            .ok()
            .map(|v| v.trim().to_string())
        }),
        ffmpeg: find_tool("ffmpeg").is_some(),
        can_setup: crate::tools::supported(),
    }
}

#[tauri::command]
pub async fn import_status(app: AppHandle) -> ImportStatus {
    if crate::tools::update_due() {
        std::thread::spawn(move || {
            let _ = crate::tools::install(&app);
        });
    }
    tauri::async_runtime::spawn_blocking(status)
        .await
        .unwrap_or(ImportStatus {
            ytdlp_version: None,
            ffmpeg: false,
            can_setup: false,
        })
}

/// Download Shed's own yt-dlp, emitting `tool-setup` progress events.
#[tauri::command]
pub async fn import_setup(app: AppHandle) -> Result<ImportStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::tools::install(&app)?;
        Ok(status())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- Link classification ----------

#[derive(Debug, PartialEq)]
enum LinkKind {
    YouTube,
    Spotify,
}

fn classify(url: &str) -> Option<LinkKind> {
    let lower = url.trim().to_ascii_lowercase();
    let host = lower
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split(['/', '?'])
        .next()
        .unwrap_or("");
    if host.ends_with("youtube.com") || host == "youtu.be" {
        Some(LinkKind::YouTube)
    } else if host == "open.spotify.com" && lower.contains("/track/") {
        Some(LinkKind::Spotify)
    } else {
        None
    }
}

// ---------- Spotify metadata ----------

fn decode_entities(s: &str) -> String {
    let mut out = s
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    // Numeric entities like &#8211;
    while let Some(start) = out.find("&#") {
        let Some(len) = out[start..].find(';') else {
            break;
        };
        let code = &out[start + 2..start + len];
        let ch = code
            .strip_prefix('x')
            .map(|h| u32::from_str_radix(h, 16))
            .unwrap_or_else(|| code.parse())
            .ok()
            .and_then(char::from_u32);
        match ch {
            Some(c) => out.replace_range(start..start + len + 1, &c.to_string()),
            None => break,
        }
    }
    out
}

fn meta_content(html: &str, key: &str) -> Option<String> {
    for attr in ["property", "name"] {
        let needle = format!("<meta {attr}=\"{key}\" content=\"");
        if let Some(i) = html.find(&needle) {
            let rest = &html[i + needle.len()..];
            let end = rest.find('"')?;
            return Some(decode_entities(&rest[..end]));
        }
    }
    None
}

fn parse_spotify_page(html: &str) -> Option<SpotifyTrack> {
    let title = meta_content(html, "og:title")?;
    let description = meta_content(html, "og:description").unwrap_or_default();
    // og:description looks like "Artist, Artist · Album · Song · 1959".
    let mut parts = description.split(" · ");
    let artists = meta_content(html, "music:musician_description")
        .or_else(|| parts.next().map(str::to_string))
        .unwrap_or_default();
    let album = description.split(" · ").nth(1).map(str::to_string);
    let duration = meta_content(html, "music:duration").and_then(|d| d.parse().ok());
    Some(SpotifyTrack {
        title,
        artists,
        album,
        duration,
    })
}

fn fetch_spotify(url: &str) -> Result<SpotifyTrack, String> {
    let html = ureq::get(url.trim())
        .header(
            "User-Agent",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        )
        .header("Accept-Language", "en")
        .call()
        .map_err(|e| format!("couldn't reach Spotify: {e}"))?
        .into_body()
        .read_to_string()
        .map_err(|e| format!("couldn't read Spotify page: {e}"))?;
    parse_spotify_page(&html)
        .ok_or_else(|| "couldn't find track details on that Spotify page".into())
}

/// Strip parts of a title that hurt search: "(feat. …)", "- Remastered 2009".
fn clean_title(title: &str) -> String {
    let mut t = title.to_string();
    for open in ["(feat.", "(with ", "[feat."] {
        if let Some(i) = t.find(open) {
            if let Some(j) = t[i..].find([')', ']']) {
                t.replace_range(i..i + j + 1, "");
            }
        }
    }
    if let Some(i) = t.find(" - ") {
        let suffix = t[i + 3..].to_ascii_lowercase();
        if [
            "remaster", "version", "live", "mono", "stereo", "edit", "take",
        ]
        .iter()
        .any(|w| suffix.contains(w))
        {
            t.truncate(i);
        }
    }
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Choose the candidate whose duration best matches, if any is close enough.
fn best_match(candidates: &[Candidate], duration: Option<f64>) -> usize {
    let Some(target) = duration else { return 0 };
    candidates
        .iter()
        .enumerate()
        .filter_map(|(i, c)| Some((i, (c.duration? - target).abs())))
        .filter(|(_, d)| *d <= DURATION_MATCH_SECS)
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(i, _)| i)
        .unwrap_or(0)
}

// ---------- YouTube ----------

#[derive(Deserialize)]
struct YtEntry {
    id: String,
    title: Option<String>,
    channel: Option<String>,
    uploader: Option<String>,
    duration: Option<f64>,
    url: Option<String>,
    webpage_url: Option<String>,
}

impl From<YtEntry> for Candidate {
    fn from(e: YtEntry) -> Self {
        let url = e
            .webpage_url
            .or(e.url.filter(|u| u.starts_with("http")))
            .unwrap_or_else(|| format!("https://www.youtube.com/watch?v={}", e.id));
        Candidate {
            title: e.title.unwrap_or_else(|| e.id.clone()),
            channel: e.channel.or(e.uploader),
            duration: e.duration,
            id: e.id,
            url,
        }
    }
}

fn youtube_info(url: &str) -> Result<Candidate, String> {
    let mut cmd = ytdlp()?;
    cmd.args(["-J", "--no-playlist", "--skip-download", url.trim()]);
    let json = run(cmd)?;
    let entry: YtEntry =
        serde_json::from_str(&json).map_err(|e| format!("unexpected yt-dlp output: {e}"))?;
    Ok(entry.into())
}

fn youtube_search(query: &str, count: usize) -> Result<Vec<Candidate>, String> {
    let mut cmd = ytdlp()?;
    cmd.args(["-J", "--flat-playlist", &format!("ytsearch{count}:{query}")]);
    let json = run(cmd)?;
    #[derive(Deserialize)]
    struct Playlist {
        entries: Vec<YtEntry>,
    }
    let list: Playlist =
        serde_json::from_str(&json).map_err(|e| format!("unexpected yt-dlp output: {e}"))?;
    Ok(list.entries.into_iter().map(Candidate::from).collect())
}

#[tauri::command]
pub async fn resolve_link(app: AppHandle, url: String) -> Result<Resolved, String> {
    tauri::async_runtime::spawn_blocking(move || with_update_retry(&app, || resolve(&url)))
        .await
        .map_err(|e| e.to_string())?
}

fn resolve(url: &str) -> Result<Resolved, String> {
    match classify(url) {
        Some(LinkKind::YouTube) => Ok(Resolved {
            source: "youtube",
            spotify: None,
            candidates: vec![youtube_info(url)?],
            best: 0,
        }),
        Some(LinkKind::Spotify) => {
            let track = fetch_spotify(url)?;
            let first_artist = track.artists.split(',').next().unwrap_or("").trim();
            let query = format!("{first_artist} {}", clean_title(&track.title));
            let candidates = youtube_search(&query, 6)?;
            if candidates.is_empty() {
                return Err(format!("no YouTube results for “{query}”"));
            }
            let best = best_match(&candidates, track.duration);
            Ok(Resolved {
                source: "spotify",
                spotify: Some(track),
                candidates,
                best,
            })
        }
        None => Err("Paste a YouTube link or a Spotify track link.".into()),
    }
}

fn cached_file(dir: &Path, id: &str) -> Option<PathBuf> {
    AUDIO_EXTS
        .iter()
        .map(|ext| dir.join(format!("{id}.{ext}")))
        .find(|p| p.is_file())
}

/// Download a YouTube video's audio into the app cache (reusing an earlier
/// download), emitting `import-progress` events along the way.
#[tauri::command]
pub async fn download_audio(app: AppHandle, candidate: Candidate) -> Result<Downloaded, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("downloads");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    tauri::async_runtime::spawn_blocking(move || {
        if let Some(path) = cached_file(&dir, &candidate.id) {
            return Ok(Downloaded {
                path: path.to_string_lossy().into_owned(),
                title: candidate.title,
            });
        }

        let path = with_update_retry(&app, || fetch_audio(&app, &dir, &candidate))?;
        Ok(Downloaded {
            path,
            title: candidate.title,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn fetch_audio(app: &AppHandle, dir: &Path, candidate: &Candidate) -> Result<String, String> {
    let mut cmd = ytdlp()?;
    cmd.args([
        "--no-playlist",
        "-f",
        "bestaudio[ext=m4a]/bestaudio/best",
        "-o",
        &dir.join("%(id)s.%(ext)s").to_string_lossy(),
        "--newline",
        "--progress",
        "--progress-template",
        "download:SHED_PROGRESS %(progress._percent_str)s",
        "--print",
        "after_move:SHED_FILE %(filepath)s",
    ]);
    // Normalise to M4A/AAC when ffmpeg is available; WebM/Opus otherwise.
    if find_tool("ffmpeg").is_some() {
        cmd.args(["-x", "--audio-format", "m4a"]);
    }
    cmd.arg(&candidate.url);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to run yt-dlp: {e}"))?;
    let mut stderr = child.stderr.take().unwrap();
    let stderr_thread = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s);
        s
    });

    let mut path = None;
    for line in BufReader::new(child.stdout.take().unwrap())
        .lines()
        .map_while(Result::ok)
    {
        if let Some(p) = line.strip_prefix("SHED_PROGRESS ") {
            if let Ok(percent) = p.trim().trim_end_matches('%').trim().parse::<f64>() {
                let _ = app.emit("import-progress", Progress { percent });
            }
        } else if let Some(p) = line.strip_prefix("SHED_FILE ") {
            path = Some(p.trim().to_string());
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let stderr = stderr_thread.join().unwrap_or_default();
    if !status.success() {
        return Err(last_error_line(&stderr));
    }
    let path = path
        .filter(|p| Path::new(p).is_file())
        .or_else(|| cached_file(dir, &candidate.id).map(|p| p.to_string_lossy().into_owned()))
        .ok_or("yt-dlp finished but the audio file wasn't found")?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_links() {
        assert_eq!(
            classify("https://www.youtube.com/watch?v=abc"),
            Some(LinkKind::YouTube)
        );
        assert_eq!(classify("https://youtu.be/abc"), Some(LinkKind::YouTube));
        assert_eq!(
            classify("https://music.youtube.com/watch?v=abc"),
            Some(LinkKind::YouTube)
        );
        assert_eq!(
            classify("https://open.spotify.com/track/4vLYewWIvqHfKtJDk8c8tq?si=x"),
            Some(LinkKind::Spotify)
        );
        assert_eq!(classify("https://open.spotify.com/album/123"), None);
        assert_eq!(classify("https://example.com/youtube.com"), None);
    }

    #[test]
    fn parses_spotify_meta() {
        let html = r#"<meta property="og:title" content="So What (feat. John Coltrane &amp; Bill Evans)"/>
<meta property="og:description" content="Miles Davis, John Coltrane · Kind Of Blue (Legacy Edition) · Song · 1959"/>
<meta name="music:duration" content="563"/>
<meta name="music:musician_description" content="Miles Davis, John Coltrane"/>"#;
        let t = parse_spotify_page(html).unwrap();
        assert_eq!(t.title, "So What (feat. John Coltrane & Bill Evans)");
        assert_eq!(t.artists, "Miles Davis, John Coltrane");
        assert_eq!(t.album.as_deref(), Some("Kind Of Blue (Legacy Edition)"));
        assert_eq!(t.duration, Some(563.0));
        assert_eq!(clean_title(&t.title), "So What");
    }

    #[test]
    fn cleans_titles() {
        assert_eq!(
            clean_title("Blue in Green - Remastered 2009"),
            "Blue in Green"
        );
        assert_eq!(clean_title("Freddie Freeloader"), "Freddie Freeloader");
        assert_eq!(clean_title("Giant Steps - Alternate Take"), "Giant Steps");
    }

    #[test]
    fn matches_by_duration() {
        let c = |d| Candidate {
            id: String::new(),
            title: String::new(),
            channel: None,
            duration: d,
            url: String::new(),
        };
        let list = [c(Some(273.0)), c(Some(547.0)), c(Some(564.0)), c(None)];
        assert_eq!(best_match(&list, Some(563.0)), 2);
        assert_eq!(best_match(&list, Some(100.0)), 0);
        assert_eq!(best_match(&list, None), 0);
    }

    #[test]
    fn decodes_numeric_entities() {
        assert_eq!(
            decode_entities("Rock &#8211; Roll &#x27;n&#39;"),
            "Rock – Roll 'n'"
        );
    }
}

/// Hits the network: `cargo test -p shed -- --ignored live_`
#[cfg(test)]
mod live_tests {
    use super::*;

    #[test]
    #[ignore]
    fn live_spotify_resolves_to_youtube() {
        let r = resolve("https://open.spotify.com/track/4vLYewWIvqHfKtJDk8c8tq").unwrap();
        let best = &r.candidates[r.best];
        println!("{:?}\n-> {:?}", r.spotify, best);
        let target = r.spotify.unwrap().duration.unwrap();
        assert!((best.duration.unwrap() - target).abs() <= DURATION_MATCH_SECS);
    }
}
