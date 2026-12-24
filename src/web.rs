//! Pages, of the web and of this disk, alive in the panel. The window has nothing that shows a page, so the browser that is installed draws them unseen,
//! in a profile of its own; the panel shows its pictures and tells it what the mouse and the keys do. It's talked to over a pipe: a port would be open to every program here.
use crate::{cache, home, hub::Hub};
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{collections::HashMap, os::fd::{AsRawFd, OwnedFd}, path::{Path, PathBuf}, process::Stdio, sync::{Arc, Mutex, Weak, atomic::{AtomicBool, AtomicU64, Ordering}}, time::{Duration, Instant}};
use tokio::{io::{AsyncBufReadExt, AsyncWriteExt, BufReader}, net::unix::pipe, sync::{mpsc, oneshot}};

/// Pictures that stay on the disk: the window may still be drawing one that isn't the newest.
const KEEP: u64 = 12;
/// No more of them than a window can draw: so long between two, and so much longer for each million of dots.
const PACE: f64 = 0.02;
const PACE_BIG: f64 = 0.003;
/// So long a page nobody looks at goes on: there may be music in it.
const IDLE: Duration = Duration::from_secs(15 * 60);
/// What a page asks for by itself is not what the person asked for.
const TOUCH: Duration = Duration::from_secs(3);

fn browser() -> Option<PathBuf> {
    let apps = ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser", "Google Chrome Canary"];
    let mac = [PathBuf::from("/Applications"), home().join("Applications")].into_iter().flat_map(|d| apps.map(|a| d.join(format!("{a}.app/Contents/MacOS/{a}"))));
    let path = std::env::var_os("PATH").unwrap_or_default();
    let names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
    mac.chain(std::env::split_paths(&path).flat_map(|d| names.map(|n| d.join(n))).collect::<Vec<_>>()).find(|p| p.is_file())
}

// The browser: questions with answers, words without, and what it tells by itself

type Answer = oneshot::Sender<Result<Value>>;
struct Browser { out: mpsc::UnboundedSender<String>, waiting: Mutex<HashMap<u64, Answer>>, n: AtomicU64, child: tokio::sync::Mutex<tokio::process::Child>, name: Mutex<String>, sessions: Mutex<HashMap<String, String>>, loads: Mutex<HashMap<String, (String, String)>>, scale: f64, png: AtomicBool }
impl Browser {
    fn put(&self, session: &str, method: &str, params: Value) -> u64 {
        let id = self.n.fetch_add(1, Ordering::Relaxed) + 1;
        let mut m = json!({"id": id, "method": method, "params": params});
        if !session.is_empty() { m["sessionId"] = json!(session); }
        let _ = self.out.send(m.to_string());
        id
    }
    async fn ask(&self, session: &str, method: &str, params: Value) -> Result<Value> {
        let (tx, rx) = oneshot::channel();
        {
            // Held over the send: the answer may come before the next line.
            let mut w = self.waiting.lock().unwrap();
            if self.out.is_closed() { bail!("Браузер закрылся") }
            w.insert(self.put(session, method, params), tx);
        }
        rx.await.context("Браузер закрылся")?
    }
}

/// Starts it and hands over the ends of its two pipes.
fn spawn(bin: &Path, profile: &Path, scale: f64) -> Result<(tokio::process::Child, OwnedFd, OwnedFd)> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::create_dir_all(profile)?;
    // The person's logins live here.
    std::fs::set_permissions(profile, std::fs::Permissions::from_mode(0o700))?;
    let ((theirs_in, ours_out), (ours_in, theirs_out)) = (std::io::pipe()?, std::io::pipe()?);
    let mut cmd = tokio::process::Command::new(bin);
    cmd.args(["--headless=new", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--disable-component-update", "--disable-default-apps", "--disable-sync", "--no-startup-window", "--autoplay-policy=user-gesture-required"]);
    // In a container there is nobody else, and Chrome refuses to run as root otherwise.
    if unsafe { libc::geteuid() } == 0 { cmd.arg("--no-sandbox"); }
    if cfg!(test) { cmd.args(["--use-mock-keychain", "--mute-audio"]); }
    if cfg!(not(target_os = "macos")) { cmd.arg("--password-store=basic"); }
    cmd.arg(format!("--force-device-scale-factor={scale}")).arg(format!("--user-data-dir={}", profile.display())).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
    let (r, w) = (theirs_in.as_raw_fd(), theirs_out.as_raw_fd());
    unsafe {
        cmd.pre_exec(move || {
            // It reads from 3 and writes to 4. Out of the way first: one of them may be the other's number.
            let (a, b) = (libc::fcntl(r, libc::F_DUPFD_CLOEXEC, 10), libc::fcntl(w, libc::F_DUPFD_CLOEXEC, 10));
            if a < 0 || b < 0 || libc::dup2(a, 3) < 0 || libc::dup2(b, 4) < 0 { return Err(std::io::Error::last_os_error()) }
            Ok(())
        });
    }
    Ok((cmd.spawn()?, ours_in.into(), ours_out.into()))
}

// Tabs

/// How a page is to be drawn. `scale` is that of the browser.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Look { pub w: u32, pub h: u32, pub dark: bool, pub scale: f64 }
/// One page of a tab. `going`: which sending to an address hasn't been answered yet; 0: none.
#[derive(Default)]
struct Leaf { target: String, session: String, url: String, title: String, loading: bool, going: u64, back: Option<i64>, forward: Option<i64>, error: Option<String>, dialog: Value, chooser: Option<i64> }
/// `leaves`: a page and the windows it opened, one over another; the last is on screen, and the way back from it leads to the one below.
/// `alone`: a file of the disk that is shown by itself; its links are the panel's to open.
struct Tab { leaves: Vec<Leaf>, look: Look, dir: PathBuf, alone: bool, n: u64, frame: Value, casts: Option<String>, acked: Instant, touched: Option<Instant>, seen: Instant }
impl Tab {
    fn state(&self) -> Value {
        self.leaves.last().map_or(Value::Null, |l| json!({"url": l.url, "title": l.title, "loading": l.loading, "back": l.back.is_some() || self.leaves.len() > 1, "forward": l.forward.is_some(), "error": l.error, "dialog": l.dialog}))
    }
    fn touched(&self) -> bool { self.touched.is_some_and(|t| t.elapsed() < TOUCH) }
}

pub struct Web { me: Weak<Web>, hub: Arc<Hub>, home: PathBuf, link: tokio::sync::Mutex<Option<Arc<Browser>>>, tabs: Mutex<HashMap<String, Tab>> }

fn topic(id: &str) -> String { format!("web:{id}") }

impl Web {
    pub fn new(hub: Arc<Hub>, home: PathBuf) -> Arc<Self> { Arc::new_cyclic(|me| Self { me: me.clone(), hub, home, link: Default::default(), tabs: Mutex::default() }) }

    /// `scale`: how many dots of a picture there are to a point. It's given to a browser at its start: another one means a new start.
    async fn browser(&self, scale: f64) -> Result<Arc<Browser>> {
        if self.link.lock().await.as_ref().is_some_and(|b| b.scale != scale) {
            // Not an accident: whoever comes back to another page asks for it again.
            self.tabs.lock().unwrap().clear();
            self.shutdown().await;
        }
        let mut slot = self.link.lock().await;
        if let Some(b) = slot.as_ref().filter(|b| !b.out.is_closed()) { return Ok(b.clone()) }
        *slot = None;
        let bin = browser().context("Чтобы показать страницу здесь, нужен Chrome, Edge, Brave или Chromium")?;
        for _ in 0..4 {
            let b = self.start(&bin, scale)?;
            // One that found the last one still closing ends at once.
            if let Ok(Ok(v)) = tokio::time::timeout(Duration::from_secs(20), b.ask("", "Browser.getVersion", json!({}))).await {
                *b.name.lock().unwrap() = v["userAgent"].as_str().unwrap_or("").replace("Headless", "");
                // Tells of windows that close.
                b.put("", "Target.setDiscoverTargets", json!({"discover": true}));
                b.put("", "Target.setAutoAttach", json!({"autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true, "filter": [{"type": "page"}]}));
                let to = if cfg!(test) { self.home.join("downloads") } else { home().join("Downloads") };
                b.put("", "Browser.setDownloadBehavior", json!({"behavior": "allow", "downloadPath": to, "eventsEnabled": true}));
                *slot = Some(b.clone());
                return Ok(b)
            }
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
        bail!("Браузер не запустился: {}", bin.display())
    }
    fn start(&self, bin: &Path, scale: f64) -> Result<Arc<Browser>> {
        let (child, from, to) = spawn(bin, &self.home, scale)?;
        let (mut from, mut to) = (BufReader::with_capacity(1 << 18, pipe::Receiver::from_owned_fd(from)?), pipe::Sender::from_owned_fd(to)?);
        let (out, mut words) = mpsc::unbounded_channel::<String>();
        let b = Arc::new(Browser { out, waiting: Mutex::default(), n: AtomicU64::new(0), child: tokio::sync::Mutex::new(child), name: Mutex::default(), sessions: Mutex::default(), loads: Mutex::default(), scale, png: AtomicBool::new(false) });
        let (me, it) = (self.me.clone(), Arc::downgrade(&b));
        tokio::spawn(async move {
            let write = async { while let Some(m) = words.recv().await { if to.write_all(m.as_bytes()).await.is_err() || to.write_all(b"\0").await.is_err() { break } } };
            let read = async {
                let mut line = vec![];
                while { line.clear(); from.read_until(0, &mut line).await.is_ok_and(|n| n > 0) } {
                    line.pop();
                    let (Ok(v), Some(b)) = (serde_json::from_slice::<Value>(&line), it.upgrade()) else { continue };
                    let Some(id) = v["id"].as_u64() else { if let Some(me) = me.upgrade() { me.event(&b, &v) } continue };
                    let Some(w) = b.waiting.lock().unwrap().remove(&id) else { continue };
                    let _ = w.send(match v["error"]["message"].as_str() { Some(e) => Err(anyhow::anyhow!("{e}")), None => Ok(v["result"].clone()) });
                }
            };
            tokio::select! { _ = write => {}, _ = read => {} }
            words.close();
            if let Some(b) = it.upgrade() {
                b.waiting.lock().unwrap().clear();
                if let Some(me) = me.upgrade() { me.fell(&b); }
            }
        });
        Ok(b)
    }
    /// It ended: a panel that shows one of its pages asks for it anew.
    fn fell(&self, b: &Browser) {
        let known = b.sessions.lock().unwrap();
        let mut tabs = self.tabs.lock().unwrap();
        tabs.retain(|id, t| {
            if !t.leaves.iter().any(|l| known.contains_key(&l.target)) { return true }
            self.hub.publish(&topic(id), Some("state"), json!({"state": null}));
            false
        });
    }

    // What the panel asks for

    /// Shows an address in a tab; one that is there already stays as it is, `again`: loads anew.
    pub async fn open(&self, id: &str, url: &str, look: Look, dir: &Path, alone: bool, again: bool) -> Result<Value> {
        let url = &address(url)?;
        let b = self.browser(look.scale).await?;
        let session = {
            // Two that ask at once get the same one.
            let _one = self.link.lock().await;
            let has = |me: &Self| me.tabs.lock().unwrap().get(id).and_then(|t| t.leaves.last().map(|l| l.session.clone()));
            match has(self) {
                Some(s) => s,
                None => {
                    let target = b.ask("", "Target.createTarget", json!({"url": "about:blank#kit"})).await?["targetId"].as_str().context("Браузер не открыл страницу")?.to_owned();
                    let session = b.sessions.lock().unwrap().get(&target).cloned().context("Браузер не открыл страницу")?;
                    let leaf = Leaf { target, session: session.clone(), ..Leaf::default() };
                    let now = Instant::now();
                    // No name is used twice: the window knows a picture by its name.
                    let n = std::time::UNIX_EPOCH.elapsed().map_or(0, |d| d.as_millis() as u64);
                    self.tabs.lock().unwrap().insert(id.into(), Tab { leaves: vec![leaf], look, dir: dir.into(), alone, n, frame: Value::Null, casts: None, acked: now, touched: None, seen: now });
                    self.prepare(&b, &session, look, alone);
                    // An address given sooner would come to a page that isn't ready for it.
                    b.ask(&session, "Page.getFrameTree", json!({})).await?;
                    session
                }
            }
        };
        self.size(id, look).await;
        let there = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(l) = tabs.get_mut(id).and_then(|t| t.leaves.last_mut()) else { bail!("Страница закрылась") };
            let there = l.url == *url && l.error.is_none();
            if !there { l.url = url.clone(); l.title.clear(); }
            if !there || again { l.loading = true; l.error = None; }
            there
        };
        self.cast(&b, id);
        self.told(id);
        if there { if again { b.put(&session, "Page.reload", json!({})); } } else { self.go(&b, id, &session, url); }
        Ok(self.snapshot(id))
    }
    /// The answer comes once the page begins to come: a slow one must not hold anybody.
    fn go(&self, b: &Arc<Browser>, id: &str, session: &str, url: &str) {
        let (Some(me), b, id, session, url) = (self.me.upgrade(), b.clone(), id.to_owned(), session.to_owned(), url.to_owned()) else { return };
        static N: AtomicU64 = AtomicU64::new(1);
        let n = N.fetch_add(1, Ordering::Relaxed);
        me.with(&session, |l, _| { l.going = n; l.loading = true; });
        tokio::spawn(async move {
            let r = b.ask(&session, "Page.navigate", json!({"url": url})).await;
            let why = match &r { Ok(v) => v["errorText"].as_str().map(str::to_owned), Err(e) => Some(format!("{e:#}")) };
            // Taken back by the next address, or became a download.
            let why = why.filter(|w| !w.contains("ERR_ABORTED"));
            me.with(&session, |l, _| if l.going == n { l.going = 0; if let Some(w) = &why { l.url = url; l.loading = false; l.error = Some(said(w)); } });
            me.told(&id);
            // The page with the reason takes its place in the history a moment later.
            if why.is_some() { tokio::time::sleep(Duration::from_millis(250)).await; me.steps(&b, &session); }
        });
    }
    /// Everything a page needs before it runs.
    fn prepare(&self, b: &Browser, session: &str, look: Look, alone: bool) {
        let script = include_str!("page.js").replace("/*alone*/false", if alone { "true" } else { "false" });
        for (method, params) in [
            ("Page.enable", json!({})), ("Runtime.enable", json!({})), ("Runtime.addBinding", json!({"name": "__kit"})),
            ("Page.addScriptToEvaluateOnNewDocument", json!({"source": script})),
            ("Emulation.setUserAgentOverride", json!({"userAgent": *b.name.lock().unwrap()})),
            // Its caret blinks and its fields know they have the keyboard.
            ("Emulation.setFocusEmulationEnabled", json!({"enabled": true})),
            ("Page.setInterceptFileChooserDialog", json!({"enabled": true})),
        ] { b.put(session, method, params); }
        dress(b, session, look);
        b.put(session, "Runtime.runIfWaitingForDebugger", json!({}));
    }
    pub async fn size(&self, id: &str, look: Look) {
        let Some(b) = self.link.lock().await.clone() else { return };
        let mut tabs = self.tabs.lock().unwrap();
        let Some(t) = tabs.get_mut(id).filter(|t| t.look != look) else { return };
        t.look = look;
        for l in &t.leaves { dress(&b, &l.session, look); }
    }
    pub fn snapshot(&self, id: &str) -> Value { self.tabs.lock().unwrap().get(id).map_or(json!({"state": null}), |t| json!({"state": t.state(), "frame": t.frame})) }

    /// The mouse and the keys, in their order. Nobody waits for them: a page that asks something of the person answers none.
    pub async fn input(&self, id: &str, all: &[Value]) {
        let Some(b) = self.link.lock().await.clone() else { return };
        let mut tabs = self.tabs.lock().unwrap();
        let Some(t) = tabs.get_mut(id) else { return };
        let Some(s) = t.leaves.last().map(|l| l.session.clone()) else { return };
        for e in all {
            if e["t"] != "move" && e["t"] != "wheel" { t.touched = Some(Instant::now()); }
            for (method, params) in gesture(e) { b.put(&s, method, params); }
        }
    }
    pub async fn act(&self, id: &str, what: &str, v: &Value) -> Result<Value> {
        let Some(b) = self.link.lock().await.clone() else { return Ok(Value::Null) };
        let (s, target, back, forward, chooser, url, failed, more) = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else { return Ok(Value::Null) };
            t.touched = Some(Instant::now());
            let more = t.leaves.len() > 1;
            let Some(l) = t.leaves.last_mut() else { return Ok(Value::Null) };
            (l.session.clone(), l.target.clone(), l.back, l.forward, if what == "files" { l.chooser.take() } else { None }, l.url.clone(), l.error.is_some(), more)
        };
        match what {
            "back" => match back { Some(e) => { b.put(&s, "Page.navigateToHistoryEntry", json!({"entryId": e})); } None if more => { b.put("", "Target.closeTarget", json!({"targetId": target})); } None => {} },
            "forward" => if let Some(e) = forward { b.put(&s, "Page.navigateToHistoryEntry", json!({"entryId": e})); },
            "reload" if failed => {
                self.with(&s, |l, _| { l.loading = true; l.error = None; });
                self.told(id);
                self.go(&b, id, &s, &url);
            }
            "reload" => { b.put(&s, "Page.reload", json!({})); }
            "stop" => { b.put(&s, "Page.stopLoading", json!({})); }
            "dialog" => { b.ask(&s, "Page.handleJavaScriptDialog", json!({"accept": v["accept"] == true, "promptText": v["text"].as_str().unwrap_or("")})).await?; }
            "files" => if let Some(node) = chooser { b.ask(&s, "DOM.setFileInputFiles", json!({"files": v["paths"], "backendNodeId": node})).await?; },
            "pause" => { b.put(&s, "Runtime.evaluate", json!({"expression": "document.querySelectorAll('video,audio').forEach(x => x.pause())"})); }
            // A page may take what is pasted for itself; what it leaves goes where the caret is.
            "paste" => {
                let text = v["text"].as_str().unwrap_or("");
                let took = b.ask(&s, "Runtime.evaluate", json!({"returnByValue": true, "userGesture": true, "expression": format!("(t => {{ const d = new DataTransfer(); d.setData('text/plain', t); return !(document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', {{ clipboardData: d, bubbles: true, cancelable: true }})); }})({})", json!(text))})).await?;
                if took["result"]["value"] != true { b.put(&s, "Input.insertText", json!({"text": text})); }
            }
            _ => bail!("Что такое {what}?"),
        }
        Ok(Value::Null)
    }
    pub async fn close(&self, id: &str) {
        let Some(t) = self.tabs.lock().unwrap().remove(id) else { return };
        for k in 0..=KEEP { let _ = std::fs::remove_file(t.dir.join(name(id, t.n.wrapping_sub(k)))); }
        if let Some(b) = self.link.lock().await.clone() { for l in &t.leaves { b.put("", "Target.closeTarget", json!({"targetId": l.target})); } }
    }
    /// Somebody began or stopped looking.
    pub async fn tidy(&self) {
        let Some(b) = self.link.lock().await.clone() else { return };
        let ids: Vec<String> = self.tabs.lock().unwrap().keys().cloned().collect();
        for id in ids { self.cast(&b, &id); }
    }
    /// Pages nobody has looked at for long are closed, and with the last of them the browser.
    pub async fn rest(self: Arc<Self>) {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let old: Vec<String> = {
                let mut tabs = self.tabs.lock().unwrap();
                for (id, t) in tabs.iter_mut() { if self.hub.watched(&topic(id)) { t.seen = Instant::now(); } }
                tabs.iter().filter(|(_, t)| t.seen.elapsed() > IDLE).map(|(id, _)| id.clone()).collect()
            };
            for id in old { self.close(&id).await; }
            if self.tabs.lock().unwrap().is_empty() { self.shutdown().await; }
        }
    }
    /// Asked to close, it writes down the logins and ends its helpers as well.
    pub async fn shutdown(&self) {
        let Some(b) = self.link.lock().await.take() else { return };
        b.put("", "Browser.close", json!({}));
        let mut child = b.child.lock().await;
        if tokio::time::timeout(Duration::from_secs(4), child.wait()).await.is_err() { let _ = child.kill().await; }
    }

    // What the browser tells

    /// The page of a session, wherever it is; false: it's nobody's.
    fn with(&self, session: &str, f: impl FnOnce(&mut Leaf, bool)) -> Option<String> {
        let mut tabs = self.tabs.lock().unwrap();
        for (id, t) in tabs.iter_mut() {
            let (n, touched) = (t.leaves.len(), t.touched());
            if let Some(i) = t.leaves.iter().position(|l| l.session == session) {
                f(&mut t.leaves[i], touched);
                return (i + 1 == n).then(|| id.clone())
            }
        }
        None
    }
    fn told(&self, id: &str) { if let Some(t) = self.tabs.lock().unwrap().get(id) { self.hub.publish(&topic(id), Some("state"), json!({"state": t.state()})); } }
    /// Pictures come from the page on top, while somebody looks.
    fn cast(&self, b: &Browser, id: &str) {
        let mut tabs = self.tabs.lock().unwrap();
        let Some(t) = tabs.get_mut(id) else { return };
        let want = t.leaves.last().filter(|_| self.hub.watched(&topic(id))).map(|l| l.session.clone());
        if want == t.casts { return }
        if want.is_some() || t.casts.is_some() { t.seen = Instant::now(); }
        if let Some(s) = t.casts.take() { b.put(&s, "Page.stopScreencast", json!({})); }
        if let Some(s) = &want { b.put(s, "Page.startScreencast", json!({"format": if b.png.load(Ordering::Relaxed) { "png" } else { "jpeg" }, "quality": 85, "maxWidth": 8000, "maxHeight": 8000, "everyNthFrame": 1})); }
        t.casts = want;
    }
    fn event(&self, b: &Arc<Browser>, v: &Value) {
        let (p, s, w) = (&v["params"], v["sessionId"].as_str().unwrap_or(""), |v: &Value| v.as_str().unwrap_or("").to_owned());
        match v["method"].as_str().unwrap_or("") {
            "Page.screencastFrame" => self.frame(b, s, p),
            "Target.attachedToTarget" => {
                let (info, session) = (&p["targetInfo"], w(&p["sessionId"]));
                let target = w(&info["targetId"]);
                b.sessions.lock().unwrap().insert(target.clone(), session.clone());
                if info["url"] == "about:blank#kit" { return }
                // A window a page opened. One that hides who opened it belongs to the tab that was pressed just now.
                let mut tabs = self.tabs.lock().unwrap();
                let from = tabs.iter().find(|(_, t)| t.leaves.iter().any(|l| info["openerId"] == l.target.as_str())).or_else(|| tabs.iter().filter(|(_, t)| t.touched()).max_by_key(|(_, t)| t.touched)).map(|(id, _)| id.clone());
                let Some((id, t)) = from.and_then(|id| tabs.get_mut(&id).map(|t| (id, t))) else { drop(tabs); b.put("", "Target.closeTarget", json!({"targetId": target})); return };
                t.leaves.push(Leaf { target, session: session.clone(), url: w(&info["url"]), loading: true, ..Leaf::default() });
                let (look, alone) = (t.look, t.alone);
                drop(tabs);
                self.prepare(b, &session, look, alone);
                self.cast(b, &id);
                self.told(&id);
            }
            "Target.targetDestroyed" => {
                let target = w(&p["targetId"]);
                b.sessions.lock().unwrap().remove(&target);
                let mut tabs = self.tabs.lock().unwrap();
                let Some((id, t)) = tabs.iter_mut().find(|(_, t)| t.leaves.iter().any(|l| l.target == target)) else { return };
                let id = id.clone();
                t.leaves.retain(|l| l.target != target);
                if t.leaves.is_empty() { tabs.remove(&id); drop(tabs); self.hub.publish(&topic(&id), Some("state"), json!({"state": null})); return }
                drop(tabs);
                self.cast(b, &id);
                self.told(&id);
            }
            "Page.frameNavigated" if p["frame"]["parentId"].is_null() => {
                let f = &p["frame"];
                let url = format!("{}{}", w(&f["url"]), w(&f["urlFragment"]));
                let mut why = false;
                let id = self.with(s, |l, _| if f["unreachableUrl"].is_string() { l.url = w(&f["unreachableUrl"]); why = l.going == 0 && l.error.is_none(); } else if !url.starts_with("about:blank") { if l.url != url { l.title.clear(); } l.url = url; l.error = None; l.dialog = Value::Null; });
                self.steps(b, s);
                let Some(id) = id else { return };
                // The page a browser draws in place of one that didn't come: only who sends it there is told the reason.
                if why { self.go(b, &id, s, &w(&f["unreachableUrl"])); }
                self.told(&id);
            }
            "Page.navigatedWithinDocument" => {
                let id = self.with(s, |l, _| if p["frameId"] == l.target.as_str() && l.going == 0 { l.url = w(&p["url"]); });
                self.steps(b, s);
                if let Some(id) = id { self.told(&id); }
            }
            m @ ("Page.frameStartedLoading" | "Page.frameStoppedLoading") => {
                let on = m.ends_with("StartedLoading");
                let mut news = false;
                let id = self.with(s, |l, _| if p["frameId"] == l.target.as_str() && l.loading != on { l.loading = on; news = true; });
                if let Some(id) = id.filter(|_| news) { self.told(&id); }
            }
            "Page.javascriptDialogOpening" => {
                // Whoever leaves a page wants to leave it.
                if p["type"] == "beforeunload" { b.put(s, "Page.handleJavaScriptDialog", json!({"accept": true})); return }
                if let Some(id) = self.with(s, |l, _| l.dialog = json!({"kind": p["type"], "text": p["message"], "value": p["defaultPrompt"]})) { self.told(&id); }
                else { b.put(s, "Page.handleJavaScriptDialog", json!({"accept": false})); }
            }
            "Page.javascriptDialogClosed" => if let Some(id) = self.with(s, |l, _| l.dialog = Value::Null) { self.told(&id); },
            "Page.fileChooserOpened" => if let Some(id) = self.with(s, |l, _| l.chooser = p["backendNodeId"].as_i64()) { self.hub.publish(&topic(&id), None, json!({"choose": {"many": p["mode"] == "selectMultiple"}})); },
            "Inspector.targetCrashed" => if let Some(id) = self.with(s, |l, _| { l.loading = false; l.error = Some("Страница упала".into()); }) { self.told(&id); },
            "Runtime.bindingCalled" if p["name"] == "__kit" => {
                let Ok(m) = serde_json::from_str::<Value>(p["payload"].as_str().unwrap_or("")) else { return };
                if let Some(title) = m["title"].as_str() {
                    if let Some(id) = self.with(s, |l, _| l.title = title.chars().take(300).collect()) { self.told(&id); }
                    return
                }
                let mut touched = false;
                let Some(id) = self.with(s, |_, t| touched = t) else { return };
                if m["cursor"].is_string() { self.hub.publish(&topic(&id), Some("cursor"), m); } else if touched || m["failed"] == true { self.hub.publish(&topic(&id), None, m); }
            }
            "Browser.downloadWillBegin" => {
                let Some(id) = self.with(&b.sessions.lock().unwrap().get(p["frameId"].as_str().unwrap_or("")).cloned().unwrap_or_default(), |l, _| l.loading = false) else { return };
                self.told(&id);
                // A file of this disk has nowhere to be brought from.
                if p["url"].as_str().is_some_and(|u| u.starts_with("file:")) {
                    b.put("", "Browser.cancelDownload", json!({"guid": p["guid"]}));
                    self.hub.publish(&topic(&id), None, json!({"link": p["url"]}));
                    return
                }
                b.loads.lock().unwrap().insert(w(&p["guid"]), (id, w(&p["suggestedFilename"])));
            }
            "Browser.downloadProgress" if p["state"] != "inProgress" => {
                let Some((id, file)) = b.loads.lock().unwrap().remove(p["guid"].as_str().unwrap_or("")) else { return };
                if p["state"] == "completed" { self.hub.publish(&topic(&id), None, json!({"file": p["filePath"].as_str().map_or_else(|| home().join("Downloads").join(file).to_string_lossy().into_owned(), str::to_owned)})); }
            }
            _ => {}
        }
    }
    /// Whether there is a way back and forward.
    fn steps(&self, b: &Arc<Browser>, session: &str) {
        let (Some(me), b, session) = (self.me.upgrade(), b.clone(), session.to_owned()) else { return };
        tokio::spawn(async move {
            let Ok(v) = b.ask(&session, "Page.getNavigationHistory", json!({})).await else { return };
            let (l, at) = (v["entries"].as_array().cloned().unwrap_or_default(), v["currentIndex"].as_i64().unwrap_or(0) as usize);
            let to = |i: Option<usize>| i.and_then(|i| l.get(i)).filter(|e| e["url"].as_str().is_some_and(|u| !u.starts_with("about:blank"))).and_then(|e| e["id"].as_i64());
            let mut news = false;
            let id = me.with(&session, |x, _| { let now = (to(at.checked_sub(1)), to(Some(at + 1))); news = (x.back, x.forward) != now; (x.back, x.forward) = now; });
            if let Some(id) = id.filter(|_| news) { me.told(&id); }
        });
    }
    fn frame(&self, b: &Arc<Browser>, s: &str, p: &Value) {
        let Ok(pic) = data_encoding::BASE64.decode(p["data"].as_str().unwrap_or("").as_bytes()) else { return };
        if !b.png.load(Ordering::Relaxed) && !readable(&pic) {
            b.png.store(true, Ordering::Relaxed);
            let id = { let mut tabs = self.tabs.lock().unwrap(); tabs.iter_mut().find(|(_, t)| t.casts.as_deref() == Some(s)).map(|(id, t)| { t.casts = None; id.clone() }) };
            b.put(s, "Page.stopScreencast", json!({}));
            if let Some(id) = id { self.cast(b, &id); }
            return
        }
        let wait = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some((id, t)) = tabs.iter_mut().find(|(_, t)| t.casts.as_deref() == Some(s)) else { return };
            t.n += 1;
            let _ = std::fs::remove_file(t.dir.join(name(id, t.n - KEEP)));
            if let Err(e) = cache::write(&t.dir.join(name(id, t.n)), pic) { eprintln!("web: {e:#}"); return }
            t.frame = json!({"name": name(id, t.n), "w": p["metadata"]["deviceWidth"], "h": p["metadata"]["deviceHeight"]});
            self.hub.publish(&topic(id), Some("frame"), json!({"frame": t.frame}));
            let dots = t.look.w as f64 * t.look.h as f64 * b.scale * b.scale / 1e6;
            let next = (t.acked + Duration::from_secs_f64(PACE + PACE_BIG * dots)).max(Instant::now());
            t.acked = next;
            next
        };
        let (b, s, n) = (b.clone(), s.to_owned(), p["sessionId"].clone());
        tokio::spawn(async move { tokio::time::sleep_until(wait.into()).await; b.put(&s, "Page.screencastFrameAck", json!({"sessionId": n})); });
    }
}
/// Whether Herdr can read it. Chrome from 161 on tells each colour of a picture by itself, one after another, and Herdr makes green stripes of that.
fn readable(jpg: &[u8]) -> bool {
    let mut i = 2;
    while i + 4 < jpg.len() && jpg[i] == 0xff {
        // The head of the data: how many colours are told in it.
        if jpg[i + 1] == 0xda { return jpg[i + 4] != 1 }
        i += 2 + u16::from_be_bytes([jpg[i + 2], jpg[i + 3]]) as usize;
    }
    true
}
/// Herdr looks into a file for what it is, not at its name.
fn name(id: &str, n: u64) -> String { format!("live-{id}-{n}.jpg") }
fn dress(b: &Browser, session: &str, l: Look) {
    // 0: as sharp as the browser was started; any other number gives pictures half as sharp.
    b.put(session, "Emulation.setDeviceMetricsOverride", json!({"width": l.w, "height": l.h, "deviceScaleFactor": 0, "mobile": false}));
    b.put(session, "Emulation.setEmulatedMedia", json!({"features": [{"name": "prefers-color-scheme", "value": if l.dark { "dark" } else { "light" }}]}));
}
/// Why a page didn't come.
fn said(code: &str) -> String {
    let has = |l: &[&str]| l.iter().any(|x| code.contains(x));
    if has(&["CONNECTION_REFUSED", "CONNECTION_RESET", "EMPTY_RESPONSE", "CONNECTION_CLOSED"]) { "Сервер по этому адресу не отвечает" }
    else if has(&["NAME_NOT_RESOLVED", "ADDRESS_UNREACHABLE"]) { "Такого сайта нет, или до него не достать" }
    else if has(&["INTERNET_DISCONNECTED", "NETWORK_CHANGED"]) { "Нет сети" }
    else if has(&["TIMED_OUT"]) { "Сервер отвечает слишком долго" }
    else if has(&["ERR_CERT", "ERR_SSL"]) { "Соединение с сайтом не защищено" }
    else if has(&["FILE_NOT_FOUND"]) { "Такого файла больше нет" }
    else { return format!("Страница не открылась: {code}") }.into()
}
/// A path of the disk becomes an address; an address stays one.
fn address(s: &str) -> Result<String> {
    use std::fmt::Write;
    if !s.starts_with('/') { if ["http://", "https://", "file:///"].iter().any(|p| s.starts_with(p)) { return Ok(s.into()) } bail!("Это не адрес страницы: {s}") }
    Ok(s.bytes().fold("file://".into(), |mut s, b| { if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) { s.push(b as char) } else { let _ = write!(s, "%{b:02X}"); } s }))
}

/// A page around a video, for its player. Told where it is.
pub fn player(video: &Path, dir: &Path) -> Result<PathBuf> {
    let html = format!("<!doctype html><meta charset=utf-8><style>html{{color-scheme:light dark}}body{{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0000}}video{{max-width:100%;max-height:100vh;outline:0}}</style><video data-kit controls autofocus preload=auto src=\"{}\"></video>", address(&video.to_string_lossy())?);
    let mut h = std::hash::DefaultHasher::new();
    std::hash::Hash::hash(&html, &mut h);
    cache::made(dir, &format!("video-{:016x}.html", std::hash::Hasher::finish(&h)), || Ok(html.into_bytes()))
}

// The mouse and the keys in the browser's words

fn gesture(e: &Value) -> Vec<(&'static str, Value)> {
    let (x, y, n) = (e["x"].as_f64().unwrap_or(0.0), e["y"].as_f64().unwrap_or(0.0), |k: &str| e[k].as_i64().unwrap_or(0));
    let button = e["button"].as_str().unwrap_or("none");
    let held = match button { "left" => 1, "right" => 2, "middle" => 4, _ => 0 };
    let mouse = |kind: &str, held: i64| vec![("Input.dispatchMouseEvent", json!({"type": kind, "x": x, "y": y, "modifiers": n("mods"), "button": button, "buttons": held, "clickCount": n("n")}))];
    match e["t"].as_str().unwrap_or("") {
        "move" => mouse("mouseMoved", held),
        "down" => mouse("mousePressed", held),
        "up" => mouse("mouseReleased", 0),
        "wheel" => vec![("Input.dispatchMouseEvent", json!({"type": "mouseWheel", "x": x, "y": y, "modifiers": n("mods"), "deltaX": e["dx"], "deltaY": e["dy"]}))],
        "key" => key(e["key"].as_str().unwrap_or(""), e["char"].as_str(), n("mods")),
        _ => vec![],
    }
}
const ALT: i64 = 1;
const CTRL: i64 = 2;
const CMD: i64 = 4;
const SHIFT: i64 = 8;
/// A key as Herdr calls it: pressed and let go.
fn key(name: &str, typed: Option<&str>, mods: i64) -> Vec<(&'static str, Value)> {
    let special = [("enter", "Enter", 13), ("backspace", "Backspace", 8), ("tab", "Tab", 9), ("escape", "Escape", 27), ("delete", "Delete", 46), ("left", "ArrowLeft", 37), ("up", "ArrowUp", 38), ("right", "ArrowRight", 39), ("down", "ArrowDown", 40), ("home", "Home", 36), ("end", "End", 35), ("pageup", "PageUp", 33), ("pagedown", "PageDown", 34)];
    let plain = mods & (CTRL | CMD) == 0;
    let (key, code, number, text) = if let Some((_, k, n)) = special.iter().find(|x| x.0 == name) {
        (k.to_string(), k.to_string(), *n, (name == "enter" && plain).then(|| "\r".to_owned()))
    } else if name == "space" { (" ".into(), "Space".into(), 32, plain.then(|| " ".to_owned())) }
    else if let Some(n) = name.strip_prefix('f').and_then(|n| n.parse::<i64>().ok()).filter(|n| (1..=12).contains(n)) { (format!("F{n}"), format!("F{n}"), 111 + n, None) }
    else {
        let c = name.chars().next().filter(|_| name.chars().count() == 1);
        let Some(shown) = typed.filter(|s| !s.is_empty()).map(str::to_owned).or_else(|| c.map(|c| if mods & SHIFT != 0 { c.to_uppercase().to_string() } else { c.to_string() })) else { return vec![] };
        let (code, number) = match c { Some(c) if c.is_ascii_alphabetic() => (format!("Key{}", c.to_ascii_uppercase()), c.to_ascii_uppercase() as i64), Some(c) if c.is_ascii_digit() => (format!("Digit{c}"), c as i64), _ => (String::new(), 0) };
        (if plain { shown.clone() } else { name.into() }, code, number, plain.then_some(shown))
    };
    let mut down = json!({"type": if text.is_some() { "keyDown" } else { "rawKeyDown" }, "key": key, "code": code, "windowsVirtualKeyCode": number, "modifiers": mods});
    let up = json!({"type": "keyUp", "key": key, "code": code, "windowsVirtualKeyCode": number, "modifiers": mods});
    if let Some(t) = text { down["text"] = t.into(); }
    if let Some(c) = edit(name, mods) { down["commands"] = json!([c]); }
    vec![("Input.dispatchKeyEvent", down), ("Input.dispatchKeyEvent", up)]
}
/// What a Mac does to a text itself, and a browser without a window has to be told.
fn edit(name: &str, mods: i64) -> Option<String> {
    let (m, more) = (mods & !SHIFT, mods & SHIFT != 0);
    if !cfg!(target_os = "macos") { return (m == CTRL && matches!(name, "c" | "x")).then(|| if name == "c" { "copy" } else { "cut" }.into()) }
    let done = match (name, m) {
        ("a", CMD) => "selectAll", ("c", CMD) => "copy", ("x", CMD) => "cut", ("z", CMD) => if more { "redo" } else { "undo" },
        ("backspace", ALT) => "deleteWordBackward", ("backspace", CMD) => "deleteToBeginningOfLine", ("delete", ALT) => "deleteWordForward",
        _ => {
            let to = match (name, m) {
                ("left", ALT) => "moveWordLeft", ("right", ALT) => "moveWordRight", ("left", CMD) => "moveToLeftEndOfLine", ("right", CMD) => "moveToRightEndOfLine",
                ("up", CMD) => "moveToBeginningOfDocument", ("down", CMD) => "moveToEndOfDocument", _ => return None,
            };
            return Some(if more { format!("{to}AndModifySelection") } else { to.into() })
        }
    };
    Some(done.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hub::Client;
    #[test]
    fn a_path_becomes_an_address() {
        assert_eq!(address("/a b/ж#1.html").unwrap(), "file:///a%20b/%D0%B6%231.html");
        assert_eq!(address("http://localhost:3000/a?b#c").unwrap(), "http://localhost:3000/a?b#c");
        for bad in ["javascript:alert(1)", "chrome://settings", "a.html", ""] { assert!(address(bad).is_err(), "{bad}"); }
    }
    #[test]
    fn keys_are_told_as_a_browser_knows_them() {
        let k = |n: &str, c: Option<&str>, m| key(n, c, m).first().map(|x| x.1.clone()).unwrap_or(Value::Null);
        assert_eq!(k("a", Some("A"), SHIFT), json!({"type": "keyDown", "key": "A", "code": "KeyA", "windowsVirtualKeyCode": 65, "modifiers": 8, "text": "A"}));
        assert_eq!((k("ф", Some("ф"), 0)["text"].clone(), k("enter", None, 0)["text"].clone()), (json!("ф"), json!("\r")));
        assert_eq!(k("k", None, CMD), json!({"type": "rawKeyDown", "key": "k", "code": "KeyK", "windowsVirtualKeyCode": 75, "modifiers": 4}));
        assert_eq!((k("f5", None, 0)["windowsVirtualKeyCode"].clone(), k("left", None, 0)["key"].clone()), (json!(116), json!("ArrowLeft")));
        assert_eq!(k("shift", None, SHIFT), Value::Null);
        if cfg!(target_os = "macos") { assert_eq!(k("left", None, ALT | SHIFT)["commands"], json!(["moveWordLeftAndModifySelection"])); }
    }

    #[test]
    fn a_picture_told_colour_by_colour_is_known() {
        let pic = |n: u8| [&[0xff, 0xd8, 0xff, 0xdb, 0, 3, 0, 0xff, 0xda, 0, 6 + 2 * n, n][..], &vec![0; 20]].concat();
        assert!(readable(&pic(3)) && !readable(&pic(1)) && readable(&[0xff, 0xd8, 0xff]));
    }

    /// What the panel would do and hear.
    struct Panel { web: Arc<Web>, c: Arc<Client>, dir: tempfile::TempDir, heard: Vec<Value> }
    impl Panel {
        async fn new(alone: bool, html: &str) -> Option<Self> {
            browser()?;
            let (dir, hub) = (tempfile::tempdir().unwrap(), Arc::new(Hub::default()));
            std::fs::write(dir.path().join("a.html"), html).unwrap();
            let (c, web) = (hub.add(1), Web::new(hub.clone(), dir.path().join("browser")));
            c.subscribe("web:t", true);
            let mut p = Self { web, c, dir, heard: vec![] };
            // Where a browser can't run at all there is nothing to try.
            if let Err(e) = p.open("a.html", alone).await { eprintln!("браузер не открылся: {e:#}"); return None }
            p.until(|v| v["state"]["loading"] == false && v["state"]["url"].as_str().is_some_and(|u| u.ends_with("a.html"))).await;
            Some(p)
        }
        async fn open(&mut self, file: &str, alone: bool) -> Result<Value> { self.web.open("t", &self.dir.path().join(file).to_string_lossy(), Look { w: 600, h: 400, dark: false, scale: 2.0 }, &self.dir.path().join("pics"), alone, false).await }
        async fn until(&mut self, is: impl Fn(&Value) -> bool) -> Value {
            let end = Instant::now() + Duration::from_secs(8);
            while Instant::now() < end {
                if let Some(i) = self.heard.iter().position(&is) { let v = self.heard[i].clone(); self.heard.drain(..=i); return v }
                let Ok(Some(m)) = tokio::time::timeout(Duration::from_secs(8), self.c.next()).await else { break };
                self.c.ack();
                self.heard.extend(serde_json::from_str::<Vec<Value>>(&m).unwrap().into_iter().map(|v| v["data"].clone()));
            }
            panic!("не дождались: {} после {:?}", self.web.snapshot("t"), self.heard.iter().filter(|v| v["frame"].is_null()).map(Value::to_string).collect::<Vec<_>>())
        }
        async fn press(&self, x: i64, y: i64) { self.web.input("t", &["move", "down", "up"].map(|t| json!({"t": t, "x": x, "y": y, "button": if t == "move" { "none" } else { "left" }, "n": 1}))).await; }
        async fn keys(&self, l: &[(&str, Option<&str>, i64)]) { self.web.input("t", &l.iter().map(|(k, c, m)| json!({"t": "key", "key": k, "char": c, "mods": m})).collect::<Vec<_>>()).await; }
        async fn title(&mut self, want: &str) { self.until(|v| v["state"]["title"] == want).await; }
    }
    const AT: &str = "<!doctype html><meta charset=utf-8><style>*{position:absolute;margin:0;left:0;width:200px;height:40px}html,body{width:600px;height:400px}</style>";
    #[tokio::test]
    async fn a_page_is_drawn_and_takes_the_mouse_and_the_keys() {
        let Some(mut p) = Panel::new(false, &format!("{AT}<input id=i style='top:0' oninput='document.title=value'><select style='top:50px' onchange='document.title=value'><option>один<option>два<option>три</select><button style='top:100px' onclick='document.title=prompt(\"имя?\",\"x\")'>b</button><a style='top:150px' href='b.html' target=_blank>нов</a>")).await else { return };
        std::fs::write(p.dir.path().join("b.html"), "<title>вторая</title>б").unwrap();
        let f = p.until(|v| v["frame"]["w"] == 600).await;
        let pic = p.dir.path().join("pics").join(f["frame"]["name"].as_str().unwrap());
        // Twice as sharp as it's big.
        assert_eq!(imagesize::size(&pic).map(|s| (s.width, s.height)).unwrap(), (1200, 800));
        p.press(20, 20).await;
        p.keys(&[("a", Some("a"), 0), ("ж", Some("ж"), 0), ("space", Some(" "), 0), ("1", Some("1"), 0), ("backspace", None, 0), ("z", Some("Z"), SHIFT)]).await;
        p.title("aж Z").await;
        let all = if cfg!(target_os = "macos") { CMD } else { CTRL };
        p.keys(&[("a", None, all), ("c", None, all)]).await;
        assert_eq!(p.until(|v| v["copied"].is_string()).await["copied"], "aж Z");
        p.web.act("t", "paste", &json!({"text": "вставка"})).await.unwrap();
        p.title("вставка").await;
        // The list of a field to choose from is drawn in the page itself.
        p.press(20, 70).await;
        p.keys(&[("down", None, 0), ("enter", None, 0)]).await;
        p.title("два").await;
        p.press(20, 120).await;
        assert_eq!(p.until(|v| !v["state"]["dialog"].is_null()).await["state"]["dialog"], json!({"kind": "prompt", "text": "имя?", "value": "x"}));
        p.web.act("t", "dialog", &json!({"accept": true, "text": "ответ"})).await.unwrap();
        p.title("ответ").await;
        // A window of its own stands over the page, and the way back leads out of it.
        p.press(10, 170).await;
        assert_eq!(p.until(|v| v["state"]["title"] == "вторая").await["state"]["back"], true);
        p.web.act("t", "back", &json!({})).await.unwrap();
        p.title("ответ").await;
        let left = |p: &Panel| std::fs::read_dir(p.dir.path().join("pics")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("live-")).count() as u64;
        assert!(left(&p) <= KEEP);
        p.web.close("t").await;
        assert_eq!(p.web.snapshot("t"), json!({"state": null}));
        assert_eq!(left(&p), 0);
        p.web.shutdown().await;
        assert!(p.web.link.lock().await.is_none());
    }
    #[tokio::test]
    async fn links_of_a_file_are_the_panels_and_a_page_has_no_say_without_a_press() {
        let Some(mut p) = Panel::new(true, &format!("{AT}<title>раз</title><a style='top:0' href='b.docx'>d</a><a style='top:50px' href='https://example.com/x'>w</a><a style='top:100px' href='#here' onclick='document.title=\"тут\"'>h</a><script>setTimeout(()=>window.__kit?document.title='видит':navigator.clipboard?.writeText('чужое'),50)</script>")).await else { return };
        std::fs::write(p.dir.path().join("b.docx"), "x").unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        p.press(10, 20).await;
        assert!(p.until(|v| v["link"].is_string()).await["link"].as_str().unwrap().ends_with("/b.docx"));
        p.press(10, 70).await;
        assert_eq!(p.until(|v| v["link"].is_string()).await["link"], "https://example.com/x");
        p.press(10, 120).await;
        p.title("тут").await;
        assert!(!p.heard.iter().any(|v| v["copied"].is_string()));
        p.open("нет.html", true).await.unwrap();
        assert_eq!(p.until(|v| v["state"]["error"].is_string()).await["state"]["error"], "Такого файла больше нет");
        // Killed, it is told of, and the next page starts it anew.
        let b = p.web.link.lock().await.clone().unwrap();
        b.child.lock().await.kill().await.unwrap();
        p.until(|v| v["state"].is_null() && v.get("state").is_some()).await;
        p.open("a.html", true).await.unwrap();
        p.title("раз").await;
        p.web.shutdown().await;
    }
}
