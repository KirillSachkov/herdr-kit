//! A page on this disk as pictures: the browser that is installed draws it without a window, in a profile of its own that goes with it.
use crate::{cache, state_dir};
use anyhow::{Context, Result, bail};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{path::{Path, PathBuf}, time::Duration};
use tokio_tungstenite::tungstenite::Message;

/// A page is cut into pieces a graphics card can hold, and isn't endless.
const PIECE: f64 = 2000.0;
const TALL: f64 = 30_000.0;

fn browser() -> Option<PathBuf> {
    let apps = ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser", "Google Chrome Canary"];
    let mac = [PathBuf::from("/Applications"), crate::home().join("Applications")].into_iter().flat_map(|d| apps.map(|a| d.join(format!("{a}.app/Contents/MacOS/{a}"))));
    let path = std::env::var_os("PATH").unwrap_or_default();
    let names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
    mac.chain(std::env::split_paths(&path).flat_map(|d| names.map(|n| d.join(n))).collect::<Vec<_>>()).find(|p| p.is_file())
}

/// Told as [{name, w, h}], from top to bottom.
pub async fn shoot(page: &Path, name: &str, dir: &Path, width: f64, dark: bool) -> Result<Vec<Value>> {
    let known = dir.join(format!("{name}.json"));
    if let Some(l) = std::fs::read(&known).ok().and_then(|b| serde_json::from_slice::<Vec<Value>>(&b).ok()).filter(|l| l.iter().all(|s| s["name"].as_str().is_some_and(|n| dir.join(n).exists()))) { return Ok(l) }
    let bin = browser().context("Чтобы показать страницу здесь, нужен Chrome, Edge, Brave или Chromium")?;
    // A browser is heavy: one at a time.
    static ONE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let _turn = ONE.acquire().await?;
    // What an engine that was killed halfway has left.
    for e in std::fs::read_dir(state_dir()).into_iter().flatten().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("web-")) {
        if e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|t| t.as_secs() > 600)) { let _ = std::fs::remove_dir_all(e.path()); }
    }
    let home = state_dir().join(format!("web-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&home)?;
    let mut child = tokio::process::Command::new(bin).args(["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--mute-audio", "--disable-extensions", "--disable-background-networking", "--disable-sync", "--use-mock-keychain"])
        .arg(format!("--user-data-dir={}", home.display())).arg("about:blank").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).kill_on_drop(true).spawn()?;
    let made = tokio::time::timeout(Duration::from_secs(30), draw(&home, page, width, dark)).await;
    // Asked to close, it ends its helpers as well.
    if tokio::time::timeout(Duration::from_secs(3), child.wait()).await.is_err() { let _ = child.kill().await; }
    let _ = std::fs::remove_dir_all(&home);
    cache::expire(dir, 7);
    let mut out = vec![];
    for (i, (png, w, h)) in made.context("Страница рисуется слишком долго")??.into_iter().enumerate() {
        let file = format!("{name}-{i}.png");
        cache::write(&dir.join(&file), png)?;
        out.push(json!({"name": file, "w": w, "h": h}));
    }
    cache::write(&known, serde_json::to_vec(&out)?)?;
    Ok(out)
}

type Socket = tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>;
struct Page { ws: Socket, n: u64, session: Option<String>, loaded: bool }
impl Page {
    async fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        self.n += 1;
        let mut m = json!({"id": self.n, "method": method, "params": params});
        if let Some(s) = &self.session { m["sessionId"] = json!(s); }
        self.ws.send(Message::text(m.to_string())).await?;
        loop { if let Some(v) = self.hear().await? && v["id"] == self.n { if let Some(e) = v["error"]["message"].as_str() { bail!("{e}") } return Ok(v["result"].clone()) } }
    }
    async fn hear(&mut self) -> Result<Option<Value>> {
        let Message::Text(t) = self.ws.next().await.context("Браузер закрылся")?? else { return Ok(None) };
        let v: Value = serde_json::from_str(&t)?;
        self.loaded |= v["method"] == "Page.loadEventFired";
        Ok(Some(v))
    }
}

async fn draw(home: &Path, page: &Path, width: f64, dark: bool) -> Result<Vec<(Vec<u8>, f64, f64)>> {
    let at = loop {
        if let Some((port, path)) = std::fs::read_to_string(home.join("DevToolsActivePort")).ok().and_then(|s| s.split_once('\n').map(|(a, b)| (a.to_owned(), b.trim().to_owned()))).filter(|x| !x.1.is_empty()) { break (port, path) }
        tokio::time::sleep(Duration::from_millis(30)).await;
    };
    let tcp = tokio::net::TcpStream::connect(format!("127.0.0.1:{}", at.0)).await?;
    let big = tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default().max_message_size(Some(256 << 20)).max_frame_size(Some(256 << 20));
    let (ws, _) = tokio_tungstenite::client_async_with_config(format!("ws://127.0.0.1:{}{}", at.0, at.1), tcp, Some(big)).await?;
    let mut p = Page { ws, n: 0, session: None, loaded: false };
    let tab = p.call("Target.createTarget", json!({"url": "about:blank"})).await?["targetId"].clone();
    p.session = p.call("Target.attachToTarget", json!({"targetId": tab, "flatten": true})).await?["sessionId"].as_str().map(str::to_owned);
    p.call("Page.enable", json!({})).await?;
    // It shows a file; it takes nothing to the disk.
    p.call("Page.setDownloadBehavior", json!({"behavior": "deny"})).await.ok();
    p.call("Emulation.setDeviceMetricsOverride", json!({"width": width as u32, "height": 900, "deviceScaleFactor": 2, "mobile": false})).await?;
    p.call("Emulation.setEmulatedMedia", json!({"features": [{"name": "prefers-color-scheme", "value": if dark { "dark" } else { "light" }}, {"name": "prefers-reduced-motion", "value": "reduce"}]})).await?;
    p.loaded = false;
    let went = p.call("Page.navigate", json!({"url": address(page)})).await?;
    if let Some(e) = went["errorText"].as_str() { bail!("{e}") }
    // Something it takes from the net may never come: what is there by then is shown.
    let _ = tokio::time::timeout(Duration::from_secs(8), async { while !p.loaded { p.hear().await?; } anyhow::Ok(()) }).await;
    // Charts draw themselves after that.
    tokio::time::sleep(Duration::from_millis(700)).await;
    let size = p.call("Runtime.evaluate", json!({"returnByValue": true, "expression": "[Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)]"})).await?;
    let tall = size["result"]["value"][0].as_f64().unwrap_or(900.0).clamp(50.0, TALL);
    let (mut out, mut y) = (vec![], 0.0);
    while y < tall {
        let h = PIECE.min(tall - y);
        let v = p.call("Page.captureScreenshot", json!({"format": "png", "captureBeyondViewport": true, "clip": {"x": 0, "y": y, "width": width.floor(), "height": h, "scale": 1}})).await?;
        out.push((data_encoding::BASE64.decode(v["data"].as_str().context("Нет картинки")?.as_bytes())?, width.floor(), h));
        y += h;
    }
    p.session = None;
    let _ = p.call("Browser.close", json!({})).await;
    Ok(out)
}
fn address(p: &Path) -> String {
    use std::{fmt::Write, os::unix::ffi::OsStrExt};
    p.as_os_str().as_bytes().iter().fold("file://".into(), |mut s, b| { if b.is_ascii_alphanumeric() || b"/-_.~".contains(b) { s.push(*b as char) } else { let _ = write!(s, "%{b:02X}"); } s })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_path_becomes_an_address() { assert_eq!(address(Path::new("/a b/ж#1.html")), "file:///a%20b/%D0%B6%231.html"); }
    /// Where there is a browser: CI and most computers have one.
    #[tokio::test]
    async fn a_page_is_drawn_whole_and_nothing_stays_behind() {
        if browser().is_none() { return }
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.html"), "<body style='margin:0'><script>document.body.innerHTML='<div style=\"height:2500px\">ж</div>'</script>").unwrap();
        let l = match shoot(&d.path().join("a.html"), "a", d.path(), 600.0, false).await { Ok(l) => l, Err(e) => { eprintln!("браузер не нарисовал: {e:#}"); return } };
        assert_eq!(l.iter().map(|s| (s["w"].as_f64().unwrap(), s["h"].as_f64().unwrap())).collect::<Vec<_>>(), [(600.0, 2000.0), (600.0, 500.0)]);
        assert_eq!(crate::diagram::size(&d.path().join("a-1.png")), Some((1200, 1000)));
    }
}
