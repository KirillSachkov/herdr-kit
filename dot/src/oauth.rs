use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as URL64};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    path::Path,
    process::Command,
    time::{Duration, Instant},
};
use url::Url;

#[derive(Deserialize)]
struct Desktop {
    installed: Client,
}
#[derive(Deserialize, Serialize)]
struct Client {
    project_id: String,
    client_id: String,
    client_secret: String,
}
#[derive(Deserialize, Serialize)]
pub struct Login {
    client: Client,
    refresh: String,
    pub owner: String,
    pub dot: String,
}

const SERVICE: &str = "local.herdr-kit-dot.gmail";
const TOKEN: &str = "https://oauth2.googleapis.com/token";
const SCOPE: &str =
    "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send";
pub fn http() -> ureq::Agent {
    ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(20)))
        .build()
        .into()
}

fn token(fields: &[(&str, &str)]) -> Result<Value> {
    http()
        .post(TOKEN)
        .send_form(fields.iter().copied())
        .map_err(|_| anyhow::anyhow!("oauth"))?
        .body_mut()
        .read_json()
        .context("oauth")
}
fn access(v: &Value) -> Result<String> {
    Ok(v["access_token"].as_str().context("oauth")?.to_owned())
}

pub fn load() -> Result<Login> {
    let bytes = security_framework::passwords::get_generic_password(SERVICE, "gmail")
        .map_err(|_| anyhow::anyhow!("keychain"))?;
    Ok(serde_json::from_slice(&bytes)?)
}
pub fn unlink() -> Result<()> {
    security_framework::passwords::delete_generic_password(SERVICE, "gmail").context("keychain")
}
impl Login {
    pub fn access(&self) -> Result<String> {
        let v = token(&[
            ("client_id", &self.client.client_id),
            ("client_secret", &self.client.client_secret),
            ("refresh_token", &self.refresh),
            ("grant_type", "refresh_token"),
        ])?;
        access(&v)
    }
}

fn callback(line: &str, state: &str) -> Option<String> {
    let mut parts = line.split_whitespace();
    if parts.next()? != "GET" {
        return None;
    }
    let path = parts.next()?;
    if !path.starts_with("/?") {
        return None;
    }
    let url = Url::parse(&format!("http://127.0.0.1{path}")).ok()?;
    let value = |key: &str| {
        url.query_pairs()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.into_owned())
    };
    if value("state")? != state {
        return None;
    }
    value("code").filter(|s| !s.is_empty())
}

pub fn connect(file: &Path, owner: &str, dot: &str) -> Result<()> {
    ensure!(
        crate::address(owner) && crate::dot_address(dot) && owner != dot,
        "address"
    );
    let client = serde_json::from_slice::<Desktop>(&std::fs::read(file)?)
        .context("desktop_client")?
        .installed;
    ensure!(
        !client.project_id.trim().is_empty()
            && client.client_id.ends_with(".apps.googleusercontent.com")
            && !client.client_secret.is_empty(),
        "desktop_client"
    );
    let listener = TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let redirect = format!("http://{}/", listener.local_addr()?);
    let verifier = URL64.encode(rand::random::<[u8; 32]>());
    let challenge = URL64.encode(Sha256::digest(verifier.as_bytes()));
    let state = URL64.encode(rand::random::<[u8; 32]>());
    let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth")?;
    url.query_pairs_mut().extend_pairs([
        ("client_id", client.client_id.as_str()),
        ("redirect_uri", &redirect),
        ("response_type", "code"),
        ("access_type", "offline"),
        ("prompt", "consent"),
        ("scope", SCOPE),
        ("login_hint", owner),
        ("state", &state),
        ("code_challenge_method", "S256"),
        ("code_challenge", &challenge),
    ]);
    ensure!(
        Command::new("/usr/bin/open")
            .args(["-b", "com.apple.Safari"])
            .arg(url.as_str())
            .status()?
            .success(),
        "browser"
    );
    let start = Instant::now();
    let code = loop {
        if start.elapsed() > Duration::from_secs(600) {
            bail!("timeout")
        }
        match listener.accept() {
            Ok((mut socket, _)) => {
                socket.set_read_timeout(Some(Duration::from_secs(3)))?;
                let mut line = String::new();
                use std::io::Read;
                if BufReader::new((&socket).take(8192))
                    .read_line(&mut line)
                    .is_err()
                {
                    continue;
                }
                if let Some(code) = callback(&line, &state) {
                    let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to Herdr Dot to check the connection.");
                    break code;
                }
                let _ = socket.write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(80))
            }
            Err(e) => return Err(e.into()),
        }
    };
    let v = token(&[
        ("client_id", &client.client_id),
        ("client_secret", &client.client_secret),
        ("code", &code),
        ("code_verifier", &verifier),
        ("redirect_uri", &redirect),
        ("grant_type", "authorization_code"),
    ])?;
    let scopes = v["scope"].as_str().unwrap_or_default();
    ensure!(
        SCOPE
            .split_whitespace()
            .all(|s| scopes.split_whitespace().any(|t| s == t)),
        "missing_scope"
    );
    crate::verify_owner(&access(&v)?, owner)?;
    let login = Login {
        client,
        owner: owner.into(),
        dot: dot.into(),
        refresh: v["refresh_token"].as_str().context("oauth")?.to_owned(),
    };
    security_framework::passwords::set_generic_password(
        SERVICE,
        "gmail",
        &serde_json::to_vec(&login)?,
    )
    .context("keychain")
}

#[test]
fn callback_checks_state_and_path() {
    assert_eq!(
        callback("GET /?code=a%2Bb&state=good HTTP/1.1", "good").as_deref(),
        Some("a+b")
    );
    for s in [
        "GET /?code=a&state=wrong",
        "GET /?state=good",
        "GET /other?state=good&code=a",
        "POST /?state=good&code=a",
    ] {
        assert!(callback(s, "good").is_none())
    }
}
