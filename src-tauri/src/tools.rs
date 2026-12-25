//! Shed's own copy of yt-dlp, so importing from YouTube works without the
//! user installing anything.
//!
//! On first use the official build for this platform is downloaded from
//! yt-dlp's GitHub releases and checked against the release's SHA2-256SUMS.
//! YouTube changes often and old yt-dlp builds stop working, so Shed looks
//! for a newer release every few days and whenever a download fails.
//!
//! Layout under `app_data_dir/tools/yt-dlp/`:
//! - `<version>/`: the unpacked build
//! - `current`: the version in use
//! - `checked`: touched on every check for a new release

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

const REPO: &str = "https://github.com/yt-dlp/yt-dlp";
/// How often to look for a new yt-dlp release in the background.
const CHECK_EVERY: Duration = Duration::from_secs(3 * 24 * 3600);
/// After a failed download, look again at most this often.
const RECHECK_AFTER_FAILURE: Duration = Duration::from_secs(3600);
const MAX_DOWNLOAD: u64 = 300 * 1024 * 1024;

static ROOT: OnceLock<PathBuf> = OnceLock::new();
static INSTALLING: Mutex<()> = Mutex::new(());

pub fn init(app: &AppHandle) {
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = ROOT.set(dir.join("tools").join("yt-dlp"));
    }
}

struct Asset {
    /// Release file to download.
    file: &'static str,
    /// Executable inside it (or the file itself when not zipped).
    exe: &'static str,
    zipped: bool,
}

/// The release build for this platform. The zipped builds start quickly; the
/// single-file builds unpack themselves on every run, which on macOS and
/// Windows means a malware scan each time.
fn asset() -> Option<Asset> {
    let (file, exe, zipped) = if cfg!(target_os = "macos") {
        ("yt-dlp_macos.zip", "yt-dlp_macos", true)
    } else if cfg!(all(windows, target_arch = "x86_64")) {
        ("yt-dlp_win.zip", "yt-dlp.exe", true)
    } else if cfg!(all(windows, target_arch = "aarch64")) {
        ("yt-dlp_win_arm64.zip", "yt-dlp_arm64.exe", true)
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        ("yt-dlp_linux", "yt-dlp_linux", false)
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        ("yt-dlp_linux_aarch64", "yt-dlp_linux_aarch64", false)
    } else {
        return None;
    };
    Some(Asset { file, exe, zipped })
}

pub fn supported() -> bool {
    asset().is_some() && ROOT.get().is_some()
}

fn current_version(root: &Path) -> Option<String> {
    let v = fs::read_to_string(root.join("current")).ok()?;
    let v = v.trim();
    valid_version(v).then(|| v.to_string())
}

/// Path to Shed's yt-dlp, if it has been set up.
pub fn installed() -> Option<PathBuf> {
    let root = ROOT.get()?;
    let path = root.join(current_version(root)?).join(asset()?.exe);
    path.is_file().then_some(path)
}

fn checked_ago() -> Option<Duration> {
    let modified = fs::metadata(ROOT.get()?.join("checked"))
        .ok()?
        .modified()
        .ok()?;
    SystemTime::now().duration_since(modified).ok()
}

/// Whether the background check for a new release is due.
pub fn update_due() -> bool {
    installed().is_some() && checked_ago().is_none_or(|d| d >= CHECK_EVERY)
}

/// After a failed download: update yt-dlp if a newer release is out.
/// Returns true when a new version was installed, so the caller can retry.
pub fn update_after_failure(app: &AppHandle) -> bool {
    if installed().is_none() || checked_ago().is_some_and(|d| d < RECHECK_AFTER_FAILURE) {
        return false;
    }
    let before = ROOT.get().and_then(|r| current_version(r));
    install(app).is_ok() && ROOT.get().and_then(|r| current_version(r)) != before
}

/// Release versions are dates like `2026.12.12` (sometimes with a fourth part).
fn valid_version(v: &str) -> bool {
    !v.is_empty() && v.len() <= 32 && v.chars().all(|c| c.is_ascii_digit() || c == '.')
}

#[derive(Clone, Serialize)]
struct SetupProgress {
    percent: f64,
}

fn agent(redirects: u32) -> ureq::Agent {
    ureq::Agent::config_builder()
        .max_redirects(redirects)
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(15)))
        .build()
        .into()
}

fn latest_version() -> Result<String, String> {
    let resp = agent(0)
        .get(format!("{REPO}/releases/latest"))
        .call()
        .map_err(|e| format!("couldn't reach GitHub: {e}"))?;
    let location = resp
        .headers()
        .get("location")
        .and_then(|l| l.to_str().ok())
        .unwrap_or_default();
    let version = location.rsplit("/tag/").next().unwrap_or_default();
    if location.contains("/tag/") && valid_version(version) {
        Ok(version.to_string())
    } else {
        Err("couldn't find the latest yt-dlp release".into())
    }
}

fn get(url: &str) -> Result<ureq::http::Response<ureq::Body>, String> {
    let resp = agent(10)
        .get(url)
        .call()
        .map_err(|e| format!("couldn't reach GitHub: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("GitHub answered {} for {url}", resp.status()));
    }
    Ok(resp)
}

fn expected_hash(sums: &str, file: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let (hash, name) = line.split_once(char::is_whitespace)?;
        (name.trim().trim_start_matches('*') == file).then(|| hash.to_ascii_lowercase())
    })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Download `url` to `dest`, reporting progress, and check its SHA-256.
fn download(progress: &dyn Fn(f64), url: &str, dest: &Path, sha256: &str) -> Result<(), String> {
    let resp = get(url)?;
    let total = resp
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    let mut reader = resp
        .into_body()
        .into_with_config()
        .limit(MAX_DOWNLOAD)
        .reader();
    let mut out = File::create(dest).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    let (mut done, mut shown) = (0u64, -1i64);
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("download interrupted: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        if let Some(total) = total.filter(|t| *t > 0) {
            let percent = (done as f64 / total as f64 * 100.0).min(100.0);
            if percent as i64 != shown {
                shown = percent as i64;
                progress(percent);
            }
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    if hex(&hasher.finalize()) != sha256 {
        return Err("the downloaded yt-dlp didn't match its checksum".into());
    }
    Ok(())
}

fn extract(zip: &Path, dest: &Path) -> Result<(), String> {
    let bad = |e: zip::result::ZipError| format!("couldn't unpack yt-dlp: {e}");
    let mut archive =
        zip::ZipArchive::new(File::open(zip).map_err(|e| e.to_string())?).map_err(bad)?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(bad)?;
        let Some(rel) = entry.enclosed_name() else {
            continue;
        };
        let out = dest.join(rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut file = File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut file).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        if let Some(mode) = entry.unix_mode() {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&out, fs::Permissions::from_mode(mode & 0o755));
        }
    }
    Ok(())
}

/// Don't flash a console window when a Windows GUI app runs a tool.
pub fn no_console(_cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        _cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
}

fn make_executable(_path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(_path, fs::Permissions::from_mode(0o755));
    }
}

/// Install the latest yt-dlp, or update to it. Returns the executable.
pub fn install(app: &AppHandle) -> Result<PathBuf, String> {
    install_with(&|percent| {
        let _ = app.emit("tool-setup", SetupProgress { percent });
    })
}

fn install_with(progress: &dyn Fn(f64)) -> Result<PathBuf, String> {
    let _one_at_a_time = INSTALLING.lock().unwrap_or_else(|e| e.into_inner());
    let root = ROOT.get().ok_or("no app data folder")?;
    let asset = asset().ok_or("Shed can't set up importing on this kind of computer yet.")?;
    fs::create_dir_all(root).map_err(|e| e.to_string())?;

    let version = latest_version()?;
    let _ = fs::write(root.join("checked"), &version);
    if current_version(root).as_deref() == Some(version.as_str()) {
        if let Some(path) = installed() {
            return Ok(path);
        }
    }

    let release = format!("{REPO}/releases/download/{version}");
    let sums = get(&format!("{release}/SHA2-256SUMS"))?
        .into_body()
        .read_to_string()
        .map_err(|e| e.to_string())?;
    let sha256 = expected_hash(&sums, asset.file)
        .ok_or("yt-dlp's release has no checksum for this platform")?;

    let tmp = root.join(format!("{}.download", asset.file));
    let staging = root.join(format!("{version}.partial"));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    progress(0.0);
    let unpacked = download(
        progress,
        &format!("{release}/{}", asset.file),
        &tmp,
        &sha256,
    )
    .and_then(|()| {
        if asset.zipped {
            extract(&tmp, &staging)
        } else {
            fs::rename(&tmp, staging.join(asset.exe)).map_err(|e| e.to_string())
        }
    });
    let _ = fs::remove_file(&tmp);
    if let Err(e) = unpacked {
        let _ = fs::remove_dir_all(&staging);
        return Err(e);
    }
    make_executable(&staging.join(asset.exe));

    let dir = root.join(&version);
    let _ = fs::remove_dir_all(&dir);
    fs::rename(&staging, &dir).map_err(|e| e.to_string())?;
    let exe = dir.join(asset.exe);

    // Run it once now: macOS checks a new program on its first launch, which
    // takes several seconds, and it's better spent here than on the import.
    let mut check = Command::new(&exe);
    no_console(&mut check);
    let works = check
        .arg("--version")
        .output()
        .is_ok_and(|o| o.status.success());
    if !works {
        let _ = fs::remove_dir_all(&dir);
        return Err("the downloaded yt-dlp didn't run".into());
    }

    let pointer = root.join("current.tmp");
    fs::write(&pointer, &version).map_err(|e| e.to_string())?;
    fs::rename(&pointer, root.join("current")).map_err(|e| e.to_string())?;

    // Remove older versions. One still running (on Windows) stays until next time.
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name != version && entry.path().is_dir() {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
    Ok(exe)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_checksum_for_a_file() {
        let sums = "aa11  yt-dlp\nBB22  yt-dlp_macos.zip\ncc33 *yt-dlp_win.zip\n";
        assert_eq!(
            expected_hash(sums, "yt-dlp_macos.zip").as_deref(),
            Some("bb22")
        );
        assert_eq!(
            expected_hash(sums, "yt-dlp_win.zip").as_deref(),
            Some("cc33")
        );
        assert_eq!(expected_hash(sums, "yt-dlp_macos"), None);
    }

    #[test]
    fn only_date_versions_are_accepted() {
        assert!(valid_version("2026.12.12"));
        assert!(valid_version("2026.12.12.1"));
        assert!(!valid_version("../etc"));
        assert!(!valid_version(""));
    }

    /// Downloads yt-dlp for real: `cargo test --lib live_install -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_install() {
        let dir = std::env::temp_dir().join("shed-tools-test");
        let _ = fs::remove_dir_all(&dir);
        ROOT.set(dir.clone()).unwrap();
        let t = std::time::Instant::now();
        let exe = install_with(&|p| {
            if p as i64 % 25 == 0 {
                println!("{p:.0}%")
            }
        })
        .unwrap();
        println!("installed {} in {:?}", exe.display(), t.elapsed());
        assert_eq!(installed().as_deref(), Some(exe.as_path()));
        // Already current: no download.
        let t = std::time::Instant::now();
        assert_eq!(install_with(&|_| panic!("downloaded again")).unwrap(), exe);
        println!("second check took {:?}", t.elapsed());
        assert!(!update_due());
    }

    #[test]
    fn this_platform_has_a_build() {
        assert!(asset().is_some());
    }
}
