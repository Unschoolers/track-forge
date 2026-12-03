use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::{rngs::OsRng, RngCore};
use reqwest::Url;
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

const CALLBACK_PATH: &str = "/trackforge/oauth";
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const MAX_REQUEST: usize = 8192;
const MAX_TOKEN_RESPONSE: u64 = 32_768;
static SIGN_IN_ACTIVE: AtomicBool = AtomicBool::new(false);
struct SignInGuard;
impl Drop for SignInGuard {
    fn drop(&mut self) { SIGN_IN_ACTIVE.store(false, Ordering::Release); }
}

fn random_value() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    OsRng.try_fill_bytes(&mut bytes).map_err(|_| "Could not generate secure sign-in state.")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}
fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

enum Callback {
    Code(String),
    Denied,
    Ignore,
}

fn parse_callback(request_line: &str, redirect: &Url, expected_state: &str) -> Callback {
    let mut parts = request_line.split_whitespace();
    let (Some("GET"), Some(target), Some(version), None) = (parts.next(), parts.next(), parts.next(), parts.next()) else {
        return Callback::Ignore;
    };
    if !matches!(version, "HTTP/1.0" | "HTTP/1.1") || !target.starts_with('/') || target.starts_with("//") {
        return Callback::Ignore;
    }
    let Ok(url) = redirect.join(target) else { return Callback::Ignore; };
    if url.origin() != redirect.origin() || url.path() != CALLBACK_PATH || url.fragment().is_some() {
        return Callback::Ignore;
    }
    let mut state = None;
    let mut code = None;
    let mut denied = false;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "state" if state.is_none() => state = Some(value.into_owned()),
            "code" if code.is_none() => code = Some(value.into_owned()),
            "error" if !denied => denied = true,
            "state" | "code" | "error" => return Callback::Ignore,
            _ => {}
        }
    }
    if state.as_deref() != Some(expected_state) { return Callback::Ignore; }
    match (code, denied) {
        (Some(code), false) if !code.is_empty() && code.len() <= 4096 => Callback::Code(code),
        (None, true) => Callback::Denied,
        _ => Callback::Ignore,
    }
}

// Bound each connection independently; a stray or slow local request cannot monopolize the listener.
fn read_request(stream: &mut TcpStream) -> Option<String> {
    stream.set_nonblocking(true).ok()?;
    let deadline = Instant::now() + Duration::from_secs(2);
    let mut bytes = Vec::new();
    let mut buffer = [0u8; 1024];
    while Instant::now() < deadline && bytes.len() < MAX_REQUEST {
        match stream.read(&mut buffer) {
            Ok(0) => return None,
            Ok(n) => {
                if bytes.len() + n > MAX_REQUEST { return None; }
                bytes.extend_from_slice(&buffer[..n]);
                if bytes.windows(4).any(|w| w == b"\r\n\r\n") {
                    let end = bytes.windows(2).position(|w| w == b"\r\n")?;
                    return String::from_utf8(bytes[..end].to_vec()).ok();
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(10)),
            Err(_) => return None,
        }
    }
    None
}

fn respond(stream: &mut TcpStream, accepted: bool) -> std::io::Result<()> {
    let (status, body) = if accepted {
        ("200 OK", "Return to Track Forge to finish signing in. You may close this tab.")
    } else {
        ("400 Bad Request", "Invalid Track Forge sign-in callback.")
    };
    stream.set_nonblocking(false)?;
    stream.set_write_timeout(Some(Duration::from_secs(1)))?;
    write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len())
}

fn wait_for_code(listener: TcpListener, redirect: &Url, state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|_| "Could not receive browser sign-in.")?;
    let deadline = Instant::now() + Duration::from_secs(180);
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let callback = read_request(&mut stream)
                    .map(|line| parse_callback(&line, redirect, state)).unwrap_or(Callback::Ignore);
                // A failed acknowledgement must not leak a callback or invalidate an already received code.
                if respond(&mut stream, !matches!(&callback, Callback::Ignore)).is_err() {
                    eprintln!("Could not acknowledge desktop sign-in callback.");
                }
                match callback {
                    Callback::Code(code) => return Ok(code),
                    Callback::Denied => return Err("Google sign-in was cancelled or denied.".into()),
                    Callback::Ignore => {}
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(25)),
            Err(_) => return Err("Could not receive browser sign-in.".into()),
        }
    }
    Err("Google sign-in timed out. Reconnect in Profile to retry.".into())
}

fn google_credential() -> Result<String, String> {
    let client_id = option_env!("TRACKFORGE_GOOGLE_DESKTOP_CLIENT_ID")
        .map(str::trim).filter(|v| !v.is_empty())
        .ok_or("Google sign-in is not configured in this Windows build.")?;
    if SIGN_IN_ACTIVE.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).is_err() {
        return Err("Google sign-in is already open in your browser.".into());
    }
    let _guard = SignInGuard;
    let state = random_value()?;
    let verifier = random_value()?;
    let pkce = challenge(&verifier);
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| "Could not open local browser callback.")?;
    let port = listener.local_addr().map_err(|_| "Could not open local browser callback.")?.port();
    let redirect = Url::parse(&format!("http://127.0.0.1:{port}{CALLBACK_PATH}"))
        .map_err(|_| "Could not create browser callback.")?;
    let mut authorize = Url::parse(AUTH_URL).map_err(|_| "Invalid Google authorization endpoint.")?;
    authorize.query_pairs_mut().extend_pairs([
        ("client_id", client_id), ("redirect_uri", redirect.as_str()), ("response_type", "code"),
        ("scope", "openid"), ("state", state.as_str()), ("code_challenge", pkce.as_str()),
        ("code_challenge_method", "S256"), ("prompt", "select_account"),
    ]);
    open::that(authorize.as_str()).map_err(|_| "Could not open your default browser.")?;
    let code = wait_for_code(listener, &redirect, &state)?;
    let mut form = vec![
        ("client_id", client_id), ("redirect_uri", redirect.as_str()),
        ("grant_type", "authorization_code"), ("code", code.as_str()),
        ("code_verifier", verifier.as_str()),
    ];
    if let Some(secret) = option_env!("TRACKFORGE_GOOGLE_DESKTOP_CLIENT_SECRET").map(str::trim).filter(|v| !v.is_empty()) {
        form.push(("client_secret", secret));
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(20)).redirect(reqwest::redirect::Policy::none())
        .build().map_err(|_| "Could not initialize secure Google sign-in.")?;
    let response = client.post(TOKEN_URL).form(&form).send()
        .map_err(|_| "Google token exchange is temporarily unavailable.")?;
    if !response.status().is_success() {
        return Err(format!("Google token exchange failed (HTTP {}).", response.status().as_u16()));
    }
    let mut bytes = Vec::new();
    response.take(MAX_TOKEN_RESPONSE + 1).read_to_end(&mut bytes)
        .map_err(|_| "Could not read Google credential.")?;
    if bytes.len() as u64 > MAX_TOKEN_RESPONSE { return Err("Invalid Google credential response.".into()); }
    let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid Google credential response.")?;
    let token = value.get("id_token").and_then(|v| v.as_str())
        .filter(|v| !v.is_empty() && v.len() <= 8192).ok_or("Google did not return an identity credential.")?;
    Ok(token.to_owned())
}

#[tauri::command]
pub async fn desktop_google_sign_in() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(google_credential).await.map_err(|_| "Google sign-in could not finish.")?
}

fn session_entry() -> Result<keyring::Entry, String> {
    if !cfg!(target_os = "windows") { return Err("Windows secure session storage is unavailable.".into()); }
    keyring::Entry::new("io.trackforge.desktop", "cloud-device-session")
        .map_err(|_| "Could not access Windows Credential Manager.".into())
}

#[tauri::command]
pub fn desktop_session_read() -> Result<Option<String>, String> {
    match session_entry()?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Could not read the secure device session.".into()),
    }
}

#[tauri::command]
pub fn desktop_session_write(data: String) -> Result<(), String> {
    if data.is_empty() || data.len() > 1024 { return Err("Invalid secure device session size.".into()); }
    session_entry()?.set_password(&data).map_err(|_| "Could not save the secure device session.".into())
}

#[tauri::command]
pub fn desktop_session_clear() -> Result<(), String> {
    match session_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not clear the secure device session.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn callback(target: &str) -> Callback {
        let redirect = Url::parse("http://127.0.0.1:54321/trackforge/oauth").unwrap();
        parse_callback(&format!("GET {target} HTTP/1.1"), &redirect, "expected")
    }
    #[test]
    fn pkce_uses_standard_s256() {
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }
    #[test]
    fn callback_requires_exact_path_and_single_matching_state() {
        assert!(matches!(callback("/trackforge/oauth?state=expected&code=one"), Callback::Code(code) if code == "one"));
        assert!(matches!(callback("/trackforge/oauth?state=expected&error=access_denied"), Callback::Denied));
        for target in [
            "/favicon.ico?state=expected&code=one", "/trackforge/oauth?code=one",
            "/trackforge/oauth?state=wrong&code=one", "/trackforge/oauth?state=expected&state=wrong&code=one",
            "/trackforge/oauth?state=expected&code=one&code=two", "/trackforge/oauth?state=expected&code=one&error=denied",
            "//other.example/trackforge/oauth?state=expected&code=one",
        ] { assert!(matches!(callback(target), Callback::Ignore), "{target}"); }
    }
}
