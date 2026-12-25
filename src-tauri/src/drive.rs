//! Google Drive sync: keeps the Shed folder's songs and licks in step with a
//! "Shed" folder in the user's Drive, without the Drive app.
//!
//! - Sign-in is OAuth in the browser with PKCE and a loopback redirect, the
//!   flow Google recommends for desktop apps. The scope is `drive.file`: Shed
//!   sees only the files it created, nothing else in the Drive.
//! - Sync is per file. A manifest remembers each file's hash on both sides as
//!   of the last sync, so Shed can tell which side changed: one side changed,
//!   it's copied across; both changed, the newer `updatedAt` (or file time)
//!   wins; one side deleted something synced before, it's deleted on the other.
//!
//! The OAuth client comes from `google.json` in the app's config folder or,
//! failing that, from `SHED_GOOGLE_CLIENT_ID`/`SHED_GOOGLE_CLIENT_SECRET` at
//! build time. (A desktop app's client secret isn't confidential: Google's
//! flow for installed apps relies on PKCE, not on the secret.)

use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::library::data_root;

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const API: &str = "https://www.googleapis.com/drive/v3";
const UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3";
const SCOPE: &str = "https://www.googleapis.com/auth/drive.file openid email";
/// Folders kept in sync, inside the Shed folder and the Drive folder alike.
const SUBFOLDERS: [&str; 2] = ["Songs", "Licks"];
const FOLDER_MIME: &str = "application/vnd.google-apps.folder";

/// One sync at a time.
static SYNCING: Mutex<()> = Mutex::new(());

// ---------- Stored state ----------

#[derive(Clone, Deserialize)]
struct Client {
    client_id: String,
    #[serde(default)]
    client_secret: String,
}

/// What Shed remembers about the Drive connection, in the config folder.
#[derive(Default, Serialize, Deserialize)]
struct State {
    refresh_token: String,
    #[serde(default)]
    email: String,
    /// The Drive folder ids: the Shed folder, then each subfolder by name.
    #[serde(default)]
    root_id: String,
    #[serde(default)]
    folder_ids: BTreeMap<String, String>,
    /// Each synced file ("Songs/abc.json") as of the last sync.
    #[serde(default)]
    files: BTreeMap<String, Synced>,
    /// Seconds since 1970 of the last sync that finished.
    #[serde(default)]
    last_sync: u64,
}

#[derive(Clone, Default, PartialEq, Debug, Serialize, Deserialize)]
pub struct Synced {
    id: String,
    /// MD5 of the content as of the last sync (the same on both sides then).
    md5: String,
}

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn client(app: &AppHandle) -> Option<Client> {
    if let Ok(text) = std::fs::read_to_string(config_dir(app).ok()?.join("google.json")) {
        if let Ok(c) = serde_json::from_str::<Client>(&text) {
            if !c.client_id.trim().is_empty() {
                return Some(c);
            }
        }
    }
    let id = option_env!("SHED_GOOGLE_CLIENT_ID")?;
    (!id.is_empty()).then(|| Client {
        client_id: id.into(),
        client_secret: option_env!("SHED_GOOGLE_CLIENT_SECRET")
            .unwrap_or("")
            .into(),
    })
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join("drive.json"))
}

fn load_state(app: &AppHandle) -> Option<State> {
    let text = std::fs::read_to_string(state_path(app).ok()?).ok()?;
    serde_json::from_str::<State>(&text)
        .ok()
        .filter(|s| !s.refresh_token.is_empty())
}

/// The refresh token is a credential: readable by this user only.
fn save_state(app: &AppHandle, state: &State) -> Result<(), String> {
    let path = state_path(app)?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(
        &tmp,
        serde_json::to_string_pretty(state).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

// ---------- HTTP ----------

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(60)))
        .build()
        .into()
}

/// The body of a response, or an error naming the status and Google's message.
fn body(
    res: Result<ureq::http::Response<ureq::Body>, ureq::Error>,
    what: &str,
) -> Result<String, String> {
    let mut res = res.map_err(|e| format!("couldn't reach Google Drive ({what}): {e}"))?;
    let status = res.status().as_u16();
    let text = res.body_mut().read_to_string().unwrap_or_default();
    if (200..300).contains(&status) {
        return Ok(text);
    }
    let msg = serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| {
            v.pointer("/error/message")
                .or_else(|| v.get("error_description"))
                .or_else(|| v.get("error"))
                .and_then(|m| m.as_str().map(String::from))
        })
        .unwrap_or(text);
    Err(format!("Google Drive {what} failed ({status}): {msg}"))
}

fn json(text: &str) -> Result<Value, String> {
    serde_json::from_str(text).map_err(|e| format!("unexpected reply from Google: {e}"))
}

fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn form(pairs: &[(&str, &str)]) -> String {
    pairs
        .iter()
        .map(|(k, v)| format!("{}={}", enc(k), enc(v)))
        .collect::<Vec<_>>()
        .join("&")
}

fn post_form(url: &str, pairs: &[(&str, &str)], what: &str) -> Result<Value, String> {
    let res = agent()
        .post(url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .send(form(pairs));
    json(&body(res, what)?)
}

/// A short-lived access token from the stored refresh token.
fn access_token(client: &Client, refresh: &str) -> Result<String, String> {
    let v = post_form(
        TOKEN_URL,
        &[
            ("client_id", &client.client_id),
            ("client_secret", &client.client_secret),
            ("refresh_token", refresh),
            ("grant_type", "refresh_token"),
        ],
        "sign-in",
    )
    .map_err(|e| {
        if e.contains("invalid_grant") || e.contains("expired or revoked") {
            "Google Drive signed Shed out. Connect again to keep syncing.".to_string()
        } else {
            e
        }
    })?;
    v.get("access_token")
        .and_then(|t| t.as_str())
        .map(String::from)
        .ok_or_else(|| "no access token from Google".into())
}

struct Drive {
    token: String,
}

impl Drive {
    fn get(&self, url: &str, what: &str) -> Result<String, String> {
        body(
            agent()
                .get(url)
                .header("Authorization", &format!("Bearer {}", self.token))
                .call(),
            what,
        )
    }

    fn list(&self, q: &str) -> Result<Vec<Value>, String> {
        let mut out = Vec::new();
        let mut page = String::new();
        loop {
            let mut url = format!(
                "{API}/files?q={}&fields=nextPageToken,files(id,name,md5Checksum,modifiedTime)&pageSize=1000&spaces=drive",
                enc(q)
            );
            if !page.is_empty() {
                url.push_str(&format!("&pageToken={}", enc(&page)));
            }
            let v = json(&self.get(&url, "listing")?)?;
            out.extend(
                v.get("files")
                    .and_then(|f| f.as_array())
                    .cloned()
                    .unwrap_or_default(),
            );
            match v.get("nextPageToken").and_then(|t| t.as_str()) {
                Some(t) => page = t.into(),
                None => return Ok(out),
            }
        }
    }

    /// The id of a folder Shed made (found by its marker), making it if needed.
    fn folder(&self, name: &str, parent: Option<&str>, marker: &str) -> Result<String, String> {
        let mut q = format!(
            "mimeType='{FOLDER_MIME}' and trashed=false and appProperties has {{ key='shed' and value='{marker}' }}"
        );
        if let Some(p) = parent {
            q.push_str(&format!(" and '{p}' in parents"));
        }
        if let Some(id) = self
            .list(&q)?
            .first()
            .and_then(|f| f.get("id")?.as_str().map(String::from))
        {
            return Ok(id);
        }
        let mut meta = serde_json::json!({ "name": name, "mimeType": FOLDER_MIME, "appProperties": { "shed": marker } });
        if let Some(p) = parent {
            meta["parents"] = serde_json::json!([p]);
        }
        let res = agent()
            .post(&format!("{API}/files?fields=id"))
            .header("Authorization", &format!("Bearer {}", self.token))
            .header("Content-Type", "application/json")
            .send(meta.to_string());
        json(&body(res, "making a folder")?)?
            .get("id")
            .and_then(|i| i.as_str())
            .map(String::from)
            .ok_or_else(|| "no folder id from Google".into())
    }

    fn download(&self, id: &str) -> Result<Vec<u8>, String> {
        let mut res = agent()
            .get(&format!("{API}/files/{id}?alt=media"))
            .header("Authorization", &format!("Bearer {}", self.token))
            .call()
            .map_err(|e| format!("couldn't reach Google Drive (download): {e}"))?;
        if !res.status().is_success() {
            return Err(format!("Google Drive download failed ({})", res.status()));
        }
        let mut bytes = Vec::new();
        res.body_mut()
            .as_reader()
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        Ok(bytes)
    }

    /// Upload a new file into `parent`, or new content for `id`. Returns (id, md5).
    fn upload(
        &self,
        name: &str,
        parent: &str,
        id: Option<&str>,
        content: &[u8],
    ) -> Result<(String, String), String> {
        let auth = format!("Bearer {}", self.token);
        let text = match id {
            Some(id) => body(
                agent()
                    .patch(&format!(
                        "{UPLOAD}/files/{id}?uploadType=media&fields=id,md5Checksum"
                    ))
                    .header("Authorization", &auth)
                    .header("Content-Type", "application/json")
                    .send(content),
                "upload",
            )?,
            None => {
                let boundary = format!("shed{}", random_string(16));
                let meta = serde_json::json!({ "name": name, "parents": [parent], "mimeType": "application/json" });
                let mut b = format!(
                    "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n--{boundary}\r\nContent-Type: application/json\r\n\r\n"
                )
                .into_bytes();
                b.extend_from_slice(content);
                b.extend_from_slice(format!("\r\n--{boundary}--").as_bytes());
                body(
                    agent()
                        .post(&format!(
                            "{UPLOAD}/files?uploadType=multipart&fields=id,md5Checksum"
                        ))
                        .header("Authorization", &auth)
                        .header(
                            "Content-Type",
                            &format!("multipart/related; boundary={boundary}"),
                        )
                        .send(&b[..]),
                    "upload",
                )?
            }
        };
        let v = json(&text)?;
        let id = v
            .get("id")
            .and_then(|i| i.as_str())
            .ok_or("no file id from Google")?;
        Ok((
            id.into(),
            v.get("md5Checksum")
                .and_then(|m| m.as_str())
                .unwrap_or("")
                .into(),
        ))
    }

    /// Into the Drive's bin (recoverable for 30 days), not gone for good.
    fn trash(&self, id: &str) -> Result<(), String> {
        body(
            agent()
                .patch(&format!("{API}/files/{id}?fields=id"))
                .header("Authorization", &format!("Bearer {}", self.token))
                .header("Content-Type", "application/json")
                .send(r#"{"trashed":true}"#),
            "moving to the bin",
        )
        .map(|_| ())
    }
}

// ---------- Deciding what to do ----------

/// One side of a file as it is now.
#[derive(Clone, Debug, PartialEq)]
pub struct Side {
    pub md5: String,
    /// When it last changed: the content's `updatedAt` if it has one, else the file time (ms).
    pub changed: f64,
}

#[derive(Debug, PartialEq)]
pub enum Action {
    Nothing,
    /// Same content both sides: just remember it.
    Remember,
    Upload,
    Download,
    DeleteLocal,
    DeleteRemote,
}

/// What to do with one file, given each side now and the last sync.
pub fn decide(local: Option<&Side>, remote: Option<&Side>, last: Option<&Synced>) -> Action {
    match (local, remote) {
        (None, None) => Action::Nothing,
        (Some(l), Some(r)) if l.md5 == r.md5 => {
            if last.map(|s| s.md5.as_str()) == Some(&l.md5) {
                Action::Nothing
            } else {
                Action::Remember
            }
        }
        (Some(l), Some(r)) => {
            let base = last.map(|s| s.md5.as_str());
            let local_changed = base != Some(&l.md5);
            let remote_changed = base != Some(&r.md5);
            match (local_changed, remote_changed) {
                (true, false) => Action::Upload,
                (false, true) => Action::Download,
                // Both changed (or never synced): the newer change wins; a tie keeps what's here.
                _ => {
                    if r.changed > l.changed {
                        Action::Download
                    } else {
                        Action::Upload
                    }
                }
            }
        }
        // Synced before and now gone from Drive: deleted on another computer,
        // unless it changed here since (then the change wins and goes back up).
        (Some(l), None) => match last {
            Some(s) if s.md5 == l.md5 => Action::DeleteLocal,
            _ => Action::Upload,
        },
        (None, Some(r)) => match last {
            Some(s) if s.md5 == r.md5 => Action::DeleteRemote,
            _ => Action::Download,
        },
    }
}

fn md5_hex(bytes: &[u8]) -> String {
    use md5::{Digest, Md5};
    Md5::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// When the content says it last changed (songs carry `updatedAt` in ms).
fn content_changed(bytes: &[u8]) -> Option<f64> {
    serde_json::from_slice::<Value>(bytes)
        .ok()?
        .get("updatedAt")?
        .as_f64()
}

fn rfc3339_ms(s: &str) -> f64 {
    // "2026-12-23T10:20:30.123Z": enough precision to compare, without a date library.
    let p: Vec<f64> = s
        .split(|c: char| !c.is_ascii_digit())
        .filter(|x| !x.is_empty())
        .filter_map(|x| x.parse().ok())
        .collect();
    if p.len() < 6 {
        return 0.0;
    }
    let (y, m, d) = (p[0] as i64, p[1] as i64, p[2] as i64);
    // Days since 1970 (civil-from-days inverse, Howard Hinnant's algorithm).
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let ms = p.get(6).map_or(0.0, |f| {
        let digits = s
            .split('.')
            .nth(1)
            .map_or(3, |t| t.trim_end_matches('Z').len().max(1)) as i32;
        f / 10f64.powi(digits - 3)
    });
    ((days * 86_400 + p[3] as i64 * 3600 + p[4] as i64 * 60 + p[5] as i64) as f64) * 1000.0 + ms
}

// ---------- Sign in ----------

fn random_string(n: usize) -> String {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
    let mut bytes = vec![0u8; n];
    getrandom::fill(&mut bytes).expect("system random numbers");
    bytes
        .iter()
        .map(|b| CHARS[*b as usize % CHARS.len()] as char)
        .collect()
}

fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let r = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn();
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    let r = std::process::Command::new("xdg-open").arg(url).spawn();
    r.map(|_| ())
        .map_err(|e| format!("couldn't open the browser: {e}"))
}

/// The query string's value for `key` in a request line like `GET /?code=…&state=… HTTP/1.1`.
fn query_param(request_line: &str, key: &str) -> Option<String> {
    let path = request_line.split_whitespace().nth(1)?;
    let query = path.split_once('?')?.1;
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == key).then(|| decode(v))
    })
}

fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => {
                if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
                out.push(b'%');
            }
            b'+' => out.push(b' '),
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

const DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Shed</title><body style=\"font:15px -apple-system,system-ui,sans-serif;background:#1c1d20;color:#e8e9ec;display:grid;place-items:center;height:90vh\"><div><h2 style=\"font-weight:600\">Shed is connected to Google Drive</h2><p style=\"color:#9a9ca3\">You can close this tab and go back to Shed.</p></div>";
const FAILED_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Shed</title><body style=\"font:15px -apple-system,system-ui,sans-serif;background:#1c1d20;color:#e8e9ec;display:grid;place-items:center;height:90vh\"><div><h2 style=\"font-weight:600\">Shed wasn't connected</h2><p style=\"color:#9a9ca3\">Go back to Shed and try Connect again.</p></div>";

/// Wait for Google to send the browser back with a code (5 minutes at most).
fn wait_for_code(listener: &TcpListener, state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(300);
    loop {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let line = req.lines().next().unwrap_or("");
                // Browsers also ask for /favicon.ico: answer and keep waiting.
                if !line.contains("state=") && !line.contains("error=") {
                    let _ = stream.write_all(
                        b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    continue;
                }
                let ok = query_param(line, "state").as_deref() == Some(state);
                let code = query_param(line, "code").filter(|_| ok);
                let page = if code.is_some() {
                    DONE_PAGE
                } else {
                    FAILED_PAGE
                };
                let _ = stream.write_all(
                    format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len())
                        .as_bytes(),
                );
                return match (code, query_param(line, "error")) {
                    (Some(c), _) => Ok(c),
                    (None, Some(e)) if e == "access_denied" => {
                        Err("Google Drive access wasn't allowed.".into())
                    }
                    (None, Some(e)) => Err(format!("Google sign-in failed: {e}")),
                    (None, None) => Err("Google sign-in came back without a code.".into()),
                };
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() > deadline {
                    return Err("Timed out waiting for Google sign-in. Try Connect again.".into());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn sign_in(app: &AppHandle) -> Result<DriveStatus, String> {
    let client = client(app).ok_or("Shed doesn't have a Google client set up yet.")?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let redirect = format!(
        "http://127.0.0.1:{}",
        listener.local_addr().map_err(|e| e.to_string())?.port()
    );
    let verifier = random_string(64);
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(<sha2::Sha256 as sha2::Digest>::digest(verifier.as_bytes()));
    let state = random_string(24);
    let url = format!(
        "{AUTH_URL}?{}",
        form(&[
            ("client_id", &client.client_id),
            ("redirect_uri", &redirect),
            ("response_type", "code"),
            ("scope", SCOPE),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("state", &state),
            ("access_type", "offline"),
            ("prompt", "consent"),
        ])
    );
    open_browser(&url)?;
    let code = wait_for_code(&listener, &state)?;
    let tokens = post_form(
        TOKEN_URL,
        &[
            ("code", &code),
            ("client_id", &client.client_id),
            ("client_secret", &client.client_secret),
            ("redirect_uri", &redirect),
            ("grant_type", "authorization_code"),
            ("code_verifier", &verifier),
        ],
        "sign-in",
    )?;
    let refresh = tokens
        .get("refresh_token")
        .and_then(|t| t.as_str())
        .ok_or("Google didn't give Shed lasting access. Try Connect again.")?;
    let access = tokens
        .get("access_token")
        .and_then(|t| t.as_str())
        .unwrap_or("");
    let email = body(
        agent()
            .get("https://openidconnect.googleapis.com/v1/userinfo")
            .header("Authorization", &format!("Bearer {access}"))
            .call(),
        "account",
    )
    .ok()
    .and_then(|t| serde_json::from_str::<Value>(&t).ok())
    .and_then(|v| v.get("email")?.as_str().map(String::from))
    .unwrap_or_default();
    let state = State {
        refresh_token: refresh.into(),
        email,
        ..Default::default()
    };
    save_state(app, &state)?;
    Ok(status_of(app, Some(&state)))
}

// ---------- Sync ----------

fn local_files(dir: &Path) -> BTreeMap<String, (Vec<u8>, f64)> {
    let mut out = BTreeMap::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for e in entries.flatten() {
        let p = e.path();
        let Some(name) = p.file_name().and_then(|n| n.to_str()).map(String::from) else {
            continue;
        };
        if !name.ends_with(".json") || name.starts_with('.') {
            continue;
        }
        if let Ok(bytes) = std::fs::read(&p) {
            let mtime = e
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0.0, |d| d.as_millis() as f64);
            out.insert(name, (bytes, mtime));
        }
    }
    out
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    uploaded: usize,
    downloaded: usize,
    deleted: usize,
    status: DriveStatus,
}

fn sync(app: &AppHandle) -> Result<SyncResult, String> {
    let _one = SYNCING.lock().map_err(|_| "sync lock poisoned")?;
    let client = client(app).ok_or("Shed doesn't have a Google client set up yet.")?;
    let mut st = load_state(app).ok_or("Not connected to Google Drive.")?;
    let drive = Drive {
        token: access_token(&client, &st.refresh_token)?,
    };

    // The Shed folder in Drive and its subfolders (made the first time).
    let root = drive.folder("Shed", None, "root")?;
    if root != st.root_id {
        // A different Drive folder (first sync, or the old one was deleted): start the manifest over.
        st.root_id = root.clone();
        st.folder_ids.clear();
        st.files.clear();
    }
    let mut result = SyncResult::default();
    let data = data_root(app)?;
    for sub in SUBFOLDERS {
        let folder = match st.folder_ids.get(sub) {
            Some(id) => id.clone(),
            None => {
                let id = drive.folder(sub, Some(&root), sub)?;
                st.folder_ids.insert(sub.into(), id.clone());
                id
            }
        };
        let dir = data.join(sub);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let local = local_files(&dir);
        let remote: BTreeMap<String, Value> = drive
            .list(&format!(
                "'{folder}' in parents and trashed=false and mimeType!='{FOLDER_MIME}'"
            ))?
            .into_iter()
            .filter_map(|f| Some((f.get("name")?.as_str()?.to_string(), f)))
            .filter(|(n, _)| n.ends_with(".json"))
            .collect();
        let names: BTreeSet<&String> = local.keys().chain(remote.keys()).collect();
        for name in names {
            let key = format!("{sub}/{name}");
            let l = local.get(name).map(|(bytes, mtime)| Side {
                md5: md5_hex(bytes),
                changed: content_changed(bytes).unwrap_or(*mtime),
            });
            let r = remote.get(name).map(|f| Side {
                md5: f
                    .get("md5Checksum")
                    .and_then(|m| m.as_str())
                    .unwrap_or("")
                    .into(),
                changed: f
                    .get("modifiedTime")
                    .and_then(|m| m.as_str())
                    .map_or(0.0, rfc3339_ms),
            });
            let rid = remote
                .get(name)
                .and_then(|f| f.get("id")?.as_str().map(String::from));
            let last = st.files.get(&key).cloned();
            let mut action = decide(l.as_ref(), r.as_ref(), last.as_ref());
            let mut fetched: Option<Vec<u8>> = None;
            if let (Some(l), Some(r), Some(id)) = (&l, &r, &rid) {
                let base = last.as_ref().map(|s| s.md5.as_str());
                let both_changed = base != Some(l.md5.as_str()) && base != Some(r.md5.as_str());
                if both_changed && matches!(action, Action::Upload | Action::Download) {
                    // Compare the content's own times (songs carry updatedAt), not file times.
                    let bytes = drive.download(id)?;
                    if let Some(rc) = content_changed(&bytes) {
                        action = if rc > l.changed {
                            Action::Download
                        } else {
                            Action::Upload
                        };
                    }
                    fetched = Some(bytes);
                }
            }
            match action {
                Action::Nothing => {}
                Action::Remember => {
                    st.files.insert(
                        key,
                        Synced {
                            id: rid.unwrap_or_default(),
                            md5: l.map(|s| s.md5).unwrap_or_default(),
                        },
                    );
                }
                Action::Upload => {
                    let bytes = &local[name].0;
                    let (id, md5) = drive.upload(name, &folder, rid.as_deref(), bytes)?;
                    st.files.insert(
                        key,
                        Synced {
                            id,
                            md5: if md5.is_empty() { md5_hex(bytes) } else { md5 },
                        },
                    );
                    result.uploaded += 1;
                }
                Action::Download => {
                    let id = rid.unwrap_or_default();
                    let bytes = match fetched {
                        Some(b) => b,
                        None => drive.download(&id)?,
                    };
                    write_atomic(&dir.join(name), &bytes)?;
                    st.files.insert(
                        key,
                        Synced {
                            id,
                            md5: md5_hex(&bytes),
                        },
                    );
                    result.downloaded += 1;
                }
                Action::DeleteLocal => {
                    let _ = std::fs::remove_file(dir.join(name));
                    st.files.remove(&key);
                    result.deleted += 1;
                }
                Action::DeleteRemote => {
                    if let Some(id) = rid {
                        drive.trash(&id)?;
                    }
                    st.files.remove(&key);
                    result.deleted += 1;
                }
            }
        }
        // Forget files gone from both sides.
        st.files.retain(|k, _| {
            !k.starts_with(&format!("{sub}/")) || {
                let n = &k[sub.len() + 1..];
                local.contains_key(n) || remote.contains_key(n)
            }
        });
    }
    st.last_sync = now_secs();
    save_state(app, &st)?;
    result.status = status_of(app, Some(&st));
    Ok(result)
}

// ---------- Commands ----------

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveStatus {
    /// A Google client is set up (built in, or pasted in by the user).
    configured: bool,
    connected: bool,
    email: String,
    /// Seconds since 1970 of the last sync, 0 if none yet.
    last_sync: u64,
}

fn status_of(app: &AppHandle, st: Option<&State>) -> DriveStatus {
    DriveStatus {
        configured: client(app).is_some(),
        connected: st.is_some(),
        email: st.map(|s| s.email.clone()).unwrap_or_default(),
        last_sync: st.map_or(0, |s| s.last_sync),
    }
}

/// Open a web page in the browser (https only), e.g. Google Cloud Console from the setup steps.
#[tauri::command]
pub fn open_external(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("only https links open".into());
    }
    open_browser(&url)
}

#[tauri::command]
pub fn drive_status(app: AppHandle) -> DriveStatus {
    status_of(&app, load_state(&app).as_ref())
}

/// Use your own Google client (from Google Cloud Console, type "Desktop app").
#[tauri::command]
pub fn drive_set_client(
    app: AppHandle,
    client_id: String,
    client_secret: String,
) -> Result<DriveStatus, String> {
    let id = client_id.trim();
    if !id.ends_with(".apps.googleusercontent.com") {
        return Err(
            "That doesn't look like a Google client ID (it ends in .apps.googleusercontent.com)."
                .into(),
        );
    }
    let path = config_dir(&app)?.join("google.json");
    let text =
        serde_json::json!({ "client_id": id, "client_secret": client_secret.trim() }).to_string();
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(drive_status(app))
}

#[tauri::command]
pub async fn drive_connect(app: AppHandle) -> Result<DriveStatus, String> {
    tauri::async_runtime::spawn_blocking(move || sign_in(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn drive_sync(app: AppHandle) -> Result<SyncResult, String> {
    tauri::async_runtime::spawn_blocking(move || sync(&app))
        .await
        .map_err(|e| e.to_string())?
}

/// Stop syncing on this computer. Files stay where they are, on both sides.
#[tauri::command]
pub fn drive_disconnect(app: AppHandle) -> Result<DriveStatus, String> {
    if let Some(st) = load_state(&app) {
        // Tell Google to drop the access too (best effort).
        let _ = agent()
            .post("https://oauth2.googleapis.com/revoke")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .send(form(&[("token", &st.refresh_token)]));
    }
    let _ = std::fs::remove_file(state_path(&app)?);
    Ok(drive_status(app))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn side(md5: &str, changed: f64) -> Side {
        Side {
            md5: md5.into(),
            changed,
        }
    }
    fn synced(md5: &str) -> Synced {
        Synced {
            id: "x".into(),
            md5: md5.into(),
        }
    }

    #[test]
    fn copies_whichever_side_changed() {
        let base = synced("a");
        assert_eq!(
            decide(Some(&side("b", 2.0)), Some(&side("a", 1.0)), Some(&base)),
            Action::Upload
        );
        assert_eq!(
            decide(Some(&side("a", 1.0)), Some(&side("b", 0.0)), Some(&base)),
            Action::Download
        );
        assert_eq!(
            decide(Some(&side("a", 1.0)), Some(&side("a", 1.0)), Some(&base)),
            Action::Nothing
        );
    }

    #[test]
    fn both_changed_the_newer_wins() {
        let base = synced("a");
        assert_eq!(
            decide(Some(&side("b", 5.0)), Some(&side("c", 9.0)), Some(&base)),
            Action::Download
        );
        assert_eq!(
            decide(Some(&side("b", 9.0)), Some(&side("c", 5.0)), Some(&base)),
            Action::Upload
        );
        // Never synced, different on each side: same rule.
        assert_eq!(
            decide(Some(&side("b", 1.0)), Some(&side("c", 2.0)), None),
            Action::Download
        );
    }

    #[test]
    fn new_files_are_copied_and_deletions_follow() {
        assert_eq!(decide(Some(&side("a", 1.0)), None, None), Action::Upload);
        assert_eq!(decide(None, Some(&side("a", 1.0)), None), Action::Download);
        assert_eq!(
            decide(Some(&side("a", 1.0)), None, Some(&synced("a"))),
            Action::DeleteLocal
        );
        assert_eq!(
            decide(None, Some(&side("a", 1.0)), Some(&synced("a"))),
            Action::DeleteRemote
        );
        // Deleted over there, but changed here since: the change wins.
        assert_eq!(
            decide(Some(&side("b", 1.0)), None, Some(&synced("a"))),
            Action::Upload
        );
        assert_eq!(
            decide(None, Some(&side("b", 1.0)), Some(&synced("a"))),
            Action::Download
        );
        // Same on both sides but not yet remembered.
        assert_eq!(
            decide(Some(&side("a", 1.0)), Some(&side("a", 3.0)), None),
            Action::Remember
        );
    }

    #[test]
    fn reads_drive_times() {
        assert_eq!(rfc3339_ms("1970-01-01T00:00:01.500Z"), 1500.0);
        assert_eq!(rfc3339_ms("2026-12-24T00:00:00Z"), 1_798_070_400_000.0);
    }

    #[test]
    fn reads_the_redirect() {
        let line = "GET /?state=abc&code=4%2F0Ab-x&scope=email HTTP/1.1";
        assert_eq!(query_param(line, "code").as_deref(), Some("4/0Ab-x"));
        assert_eq!(query_param(line, "state").as_deref(), Some("abc"));
        assert_eq!(query_param(line, "missing"), None);
    }
}
