//! HTML files and videos of this disk, alive in the panel. The window has nothing that shows a page, so the browser that is installed draws them unseen,
//! in a profile of its own; the panel shows its pictures and tells it what the mouse and the keys do. It's talked to over a pipe: a port would be open to every program here.
use crate::{cache, home, hub::Hub};
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{collections::HashMap, path::{Path, PathBuf}, process::Stdio, sync::{Arc, Mutex, Weak, atomic::{AtomicBool, AtomicU64, Ordering}}, time::{Duration, Instant}};
use tokio::{io::{AsyncBufReadExt, AsyncWriteExt, BufReader}, sync::{mpsc, oneshot}};

/// Pictures that stay on the disk: the window may still be drawing one that isn't the newest.
const KEEP: u64 = 12;
/// No more of them than a window can draw: so long between two, and so much longer for each million of dots.
const PACE: f64 = 0.02;
const PACE_BIG: f64 = 0.003;
/// So long a page nobody looks at goes on: there may be music in it.
const IDLE: Duration = Duration::from_secs(15 * 60);
/// What a page asks for by itself is not what the person asked for.
const TOUCH: Duration = Duration::from_secs(3);

#[cfg(unix)] use std::os::fd::{AsRawFd,OwnedFd};
#[cfg(unix)] use tokio::net::unix::pipe;
#[cfg(unix)]
fn browser() -> Option<PathBuf> {
    let apps = ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser", "Google Chrome Canary"];
    let mac = [PathBuf::from("/Applications"), home().join("Applications")].into_iter().flat_map(|d| apps.map(|a| d.join(format!("{a}.app/Contents/MacOS/{a}"))));
    let path = std::env::var_os("PATH").unwrap_or_default();
    let names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
    mac.chain(std::env::split_paths(&path).flat_map(|d| names.map(|n| d.join(n))).collect::<Vec<_>>()).find(|p| p.is_file())
}
#[cfg(windows)]
fn browser() -> Option<PathBuf> {
    ["ProgramFiles","ProgramFiles(x86)","LOCALAPPDATA"].into_iter().filter_map(std::env::var_os).flat_map(|d|["Google/Chrome/Application/chrome.exe","Microsoft/Edge/Application/msedge.exe","BraveSoftware/Brave-Browser/Application/brave.exe"].map(|p|PathBuf::from(&d).join(p))).find(|p|p.is_file())
}

// The browser: questions with answers, words without, and what it tells by itself

type Answer = oneshot::Sender<Result<Value>>;
struct Browser { out: mpsc::UnboundedSender<String>, waiting: Mutex<HashMap<u64, Answer>>, n: AtomicU64, child: tokio::sync::Mutex<tokio::process::Child>, sessions: Mutex<HashMap<String, String>>, loads: Mutex<HashMap<String, (String, String)>>, scale: f64, png: AtomicBool }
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
            if self.out.is_closed() { bail!(said!("The browser has closed")) }
            w.insert(self.put(session, method, params), tx);
        }
        rx.await.context(said!("The browser has closed"))?
    }
}

/// Starts it and hands over the ends of its two pipes.
#[cfg(unix)]
fn spawn(bin: &Path, profile: &Path, scale: f64) -> Result<(tokio::process::Child, OwnedFd, OwnedFd)> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::create_dir_all(profile)?;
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
#[cfg(windows)]
fn spawn(bin: &Path, profile: &Path, scale: f64) -> Result<(tokio::process::Child, tokio::process::ChildStdout, tokio::process::ChildStdin)> {
    std::fs::create_dir_all(profile)?;
    let mut cmd=tokio::process::Command::new("node.exe");
    cmd.creation_flags(0x08000000).arg("-e").arg(r#"const c=require('node:child_process').spawn(process.argv[1],process.argv.slice(2),{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});process.stdin.pipe(c.stdio[3]);c.stdio[4].pipe(process.stdout);c.on('exit',()=>process.exit());process.stdin.on('end',()=>c.kill())"#).arg(bin);
    cmd.args(["--headless=new", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--disable-component-update", "--disable-default-apps", "--disable-sync", "--no-startup-window", "--autoplay-policy=user-gesture-required"]);
    // In a container there is nobody else, and Chrome refuses to run as root otherwise.
    if cfg!(test) { cmd.args(["--use-mock-keychain", "--mute-audio"]); }
    if cfg!(not(target_os = "macos")) { cmd.arg("--password-store=basic"); }
    cmd.arg(format!("--force-device-scale-factor={scale}")).arg(format!("--user-data-dir={}", profile.display())).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let mut child=cmd.spawn()?;
    let from=child.stdout.take().unwrap();let to=child.stdin.take().unwrap();
    Ok((child,from,to))
}

// Tabs

/// How a page is to be drawn. `scale` is that of the browser.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Look { pub w: u32, pub h: u32, pub dark: bool, pub scale: f64 }
/// The file in a tab. `going`: which sending to an address hasn't been answered yet; 0: none.
#[derive(Default)]
struct Leaf { target: String, session: String, url: String, title: String, loading: bool, going: u64, error: Option<String>, dialog: Value, chooser: Option<i64>, movie: Option<(u64, u64)> }
struct Tab { leaf: Leaf, look: Look, dir: PathBuf, n: u64, frame: Value, painted: bool, switching: Arc<tokio::sync::Mutex<()>>, casts: Option<String>, acked: Instant, touched: Option<Instant>, seen: Instant }
impl Tab {
    fn state(&self) -> Value {
        let l = &self.leaf;
        json!({"url": l.url, "title": l.title, "loading": l.loading, "error": l.error, "dialog": l.dialog, "movie": l.movie})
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
        let bin = browser().context(said!("Showing a page here needs Chrome, Edge, Brave or Chromium"))?;
        for _ in 0..4 {
            let b = self.start(&bin, scale)?;
            // One that found the last one still closing ends at once.
            if let Ok(Ok(_)) = tokio::time::timeout(Duration::from_secs(20), b.ask("", "Browser.getVersion", json!({}))).await {
                // Tells of windows that close.
                b.put("", "Target.setDiscoverTargets", json!({"discover": true}));
                b.put("", "Target.setAutoAttach", json!({"autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true, "filter": [{"type": "page"}]}));
                // The browser would overwrite a previous download of the same name without asking.
                // Let it finish under an opaque name before making a normal, collision-safe copy.
                b.put("", "Browser.setDownloadBehavior", json!({"behavior": "allowAndName", "downloadPath": self.home.join("incoming"), "eventsEnabled": true}));
                *slot = Some(b.clone());
                return Ok(b)
            }
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
        bail!(said!("The browser didn't start: {0}", bin.display()))
    }
    fn start(&self, bin: &Path, scale: f64) -> Result<Arc<Browser>> {
        let (child, from, to) = spawn(bin, &self.home, scale)?;
        #[cfg(unix)]
        let (mut from, mut to) = (BufReader::with_capacity(1 << 18, pipe::Receiver::from_owned_fd(from)?), pipe::Sender::from_owned_fd(to)?);
        #[cfg(windows)]
        let (mut from,mut to)=(BufReader::with_capacity(1<<18,from),to);
        let (out, mut words) = mpsc::unbounded_channel::<String>();
        let b = Arc::new(Browser { out, waiting: Mutex::default(), n: AtomicU64::new(0), child: tokio::sync::Mutex::new(child), sessions: Mutex::default(), loads: Mutex::default(), scale, png: AtomicBool::new(false) });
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
            if !known.contains_key(&t.leaf.target) { return true }
            self.hub.publish(&topic(id), Some("state"), json!({"state": null}));
            false
        });
    }

    // What the panel asks for

    /// Shows a file in a tab; one that is there already stays as it is, `again`: loads anew.
    pub async fn open(&self, id: &str, url: &str, suffix: &str, look: Look, dir: &Path, again: bool) -> Result<Value> {
        if id.is_empty() || id.len() > 100 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) { bail!("invalid tab") }
        let url = &local_url(url, suffix)?;
        let b = self.browser(look.scale).await?;
        let session = {
            // Two that ask at once get the same one.
            let _one = self.link.lock().await;
            let has = |me: &Self| me.tabs.lock().unwrap().get(id).map(|t| t.leaf.session.clone());
            match has(self) {
                Some(s) => s,
                None => {
                    let target = b.ask("", "Target.createTarget", json!({"url": "about:blank#kit"})).await?["targetId"].as_str().context(said!("The browser didn't open the page"))?.to_owned();
                    let session = b.sessions.lock().unwrap().get(&target).cloned().context(said!("The browser didn't open the page"))?;
                    let leaf = Leaf { target, session: session.clone(), ..Leaf::default() };
                    let now = Instant::now();
                    // No name is used twice: the window knows a picture by its name.
                    let n = std::time::UNIX_EPOCH.elapsed().map_or(0, |d| d.as_millis() as u64);
                    self.tabs.lock().unwrap().insert(id.into(), Tab { leaf, look, dir: dir.into(), n, frame: Value::Null, painted: false, switching: Default::default(), casts: None, acked: now, touched: None, seen: now });
                    self.prepare(&b, &session, look);
                    // An address given sooner would come to a page that isn't ready for it.
                    b.ask(&session, "Page.getFrameTree", json!({})).await?;
                    // A document that blocks its own scripts must still be visible.
                    let (me, weak, s) = (self.me.clone(), Arc::downgrade(&b), session.clone());
                    tokio::spawn(async move {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                        if let (Some(me), Some(b)) = (me.upgrade(), weak.upgrade()) { me.painted(&b, &s); }
                    });
                    session
                }
            }
        };
        self.size(id, look).await;
        let there = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(l) = tabs.get_mut(id).map(|t| &mut t.leaf) else { bail!(said!("The page has closed")) };
            let there = l.url == *url && l.error.is_none();
            if !there { l.url = url.clone(); l.title.clear(); }
            if !there || again { l.loading = true; l.error = None; }
            there
        };
        self.cast(&b, id).await;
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
        });
    }
    /// Everything a page needs before it runs.
    fn prepare(&self, b: &Browser, session: &str, look: Look) {
        for (method, params) in [
            ("Page.enable", json!({})), ("Runtime.enable", json!({})), ("Runtime.addBinding", json!({"name": "__kit"})),
            ("Page.addScriptToEvaluateOnNewDocument", json!({"source": include_str!("page.js")})),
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
        dress(&b, &t.leaf.session, look);
    }
    pub fn snapshot(&self, id: &str) -> Value { self.tabs.lock().unwrap().get(id).map_or(json!({"state": null}), |t| json!({"state": t.state(), "frame": t.frame})) }

    /// The mouse and the keys, in their order. Nobody waits for them: a page that asks something of the person answers none.
    pub async fn input(&self, id: &str, all: &[Value]) {
        let Some(b) = self.link.lock().await.clone() else { return };
        let mut tabs = self.tabs.lock().unwrap();
        let Some(t) = tabs.get_mut(id) else { return };
        let s = t.leaf.session.clone();
        for e in all {
            if e["t"] != "move" && e["t"] != "wheel" { t.touched = Some(Instant::now()); }
            for (method, params) in gesture(e) { b.put(&s, method, params); }
        }
    }
    pub async fn act(&self, id: &str, what: &str, v: &Value) -> Result<Value> {
        let Some(b) = self.link.lock().await.clone() else { return Ok(Value::Null) };
        let (s, chooser, url, failed) = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id) else { return Ok(Value::Null) };
            if what != "pause" { t.touched = Some(Instant::now()); }
            let l = &mut t.leaf;
            (l.session.clone(), if what == "files" { l.chooser.take() } else { None }, l.url.clone(), l.error.is_some())
        };
        match what {
            "reload" if failed => {
                self.with(&s, |l, _| { l.loading = true; l.error = None; });
                self.told(id);
                self.go(&b, id, &s, &url);
            }
            "reload" => { b.put(&s, "Page.reload", json!({})); }
            "dialog" => { b.ask(&s, "Page.handleJavaScriptDialog", json!({"accept": v["accept"] == true, "promptText": v["text"].as_str().unwrap_or("")})).await?; }
            "files" => if let Some(node) = chooser { b.ask(&s, "DOM.setFileInputFiles", json!({"files": v["paths"], "backendNodeId": node})).await?; },
            "pause" => { b.put(&s, "Runtime.evaluate", json!({"expression": "document.querySelectorAll('video,audio').forEach(x => x.pause())"})); }
            // A page may take what is pasted for itself; what it leaves goes where the caret is.
            "paste" => {
                let text = v["text"].as_str().unwrap_or("");
                let took = b.ask(&s, "Runtime.evaluate", json!({"returnByValue": true, "userGesture": true, "expression": format!("(t => {{ const d = new DataTransfer(); d.setData('text/plain', t); return !(document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', {{ clipboardData: d, bubbles: true, cancelable: true }})); }})({})", json!(text))})).await?;
                if took["result"]["value"] != true { b.put(&s, "Input.insertText", json!({"text": text})); }
            }
            _ => bail!(said!("What is {0}?", what)),
        }
        Ok(Value::Null)
    }
    pub async fn close(&self, id: &str) {
        let Some(t) = self.tabs.lock().unwrap().remove(id) else { return };
        for k in 0..=KEEP { let _ = std::fs::remove_file(t.dir.join(name(id, t.n.wrapping_sub(k)))); }
        if let Some(b) = self.link.lock().await.clone() { b.put("", "Target.closeTarget", json!({"targetId": t.leaf.target})); }
    }
    /// Somebody began or stopped looking.
    pub async fn tidy(&self) {
        let Some(b) = self.link.lock().await.clone() else { return };
        let ids: Vec<String> = self.tabs.lock().unwrap().keys().cloned().collect();
        futures_util::future::join_all(ids.iter().map(|id| self.cast(&b, id))).await;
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
    /// Asked to close, it ends its helpers as well.
    pub async fn shutdown(&self) {
        let Some(b) = self.link.lock().await.take() else { return };
        b.put("", "Browser.close", json!({}));
        let mut child = b.child.lock().await;
        if tokio::time::timeout(Duration::from_secs(4), child.wait()).await.is_err() { let _ = child.kill().await; }
    }

    // What the browser tells

    /// The page of a session, and the name of its tab; None: it's nobody's.
    fn with(&self, session: &str, f: impl FnOnce(&mut Leaf, bool)) -> Option<String> {
        let mut tabs = self.tabs.lock().unwrap();
        let (id, t) = tabs.iter_mut().find(|(_, t)| t.leaf.session == session)?;
        let touched = t.touched();
        f(&mut t.leaf, touched);
        Some(id.clone())
    }
    fn told(&self, id: &str) { if let Some(t) = self.tabs.lock().unwrap().get(id) { self.hub.publish(&topic(id), Some("state"), json!({"state": t.state()})); } }
    /// Order changes of visibility within one tab. A slow renderer must not hold
    /// the other tabs or the reader of the browser's answers.
    async fn cast(&self, b: &Browser, id: &str) {
        let Some(switching) = self.tabs.lock().unwrap().get(id).map(|t| t.switching.clone()) else { return };
        let _one = switching.lock().await;
        let s = {
            let mut tabs = self.tabs.lock().unwrap();
            let Some(t) = tabs.get_mut(id).filter(|t| Arc::ptr_eq(&switching, &t.switching)) else { return };
            let watched = self.hub.watched(&topic(id));
            if watched == t.casts.is_some() { return }
            t.seen = Instant::now();
            let s = &t.leaf.session;
            if watched {
                t.casts = Some(s.clone());
                b.put(s, "Page.setWebLifecycleState", json!({"state": "active"}));
                b.put(s, "Emulation.setFocusEmulationEnabled", json!({"enabled":true}));
                if t.painted { Self::screencast(b, s); }
                return
            }
            t.casts = None;
            if t.painted { b.put(s, "Page.stopScreencast", json!({})); }
            s.clone()
        };
        // Focus belongs to the renderer, freezing to the browser. Sending both
        // without an acknowledgement can leave the hidden page running.
        let release = b.ask(&s, "Emulation.setFocusEmulationEnabled", json!({"enabled": false}));
        let _ = tokio::time::timeout(Duration::from_millis(250), release).await;
        b.put(&s, "Page.setWebLifecycleState", json!({"state": "frozen"}));
    }
    fn screencast(b: &Browser, s: &str) {
        b.put(s, "Page.startScreencast", json!({"format": if b.png.load(Ordering::Relaxed) { "png" } else { "jpeg" }, "quality": 85, "maxWidth": 8000, "maxHeight": 8000, "everyNthFrame": 1}));
    }
    fn painted(&self, b: &Browser, s: &str) {
        let mut tabs = self.tabs.lock().unwrap();
        if let Some(t) = tabs.values_mut().find(|t| t.leaf.session == s && !t.painted) {
            t.painted = true;
            if t.casts.is_some() { Self::screencast(b, s); }
        }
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
                // `page.js` turns windows into links; one that came all the same has no place here.
                b.put("", "Target.closeTarget", json!({"targetId": target}));
            }
            "Target.targetDestroyed" => {
                let target = w(&p["targetId"]);
                b.sessions.lock().unwrap().remove(&target);
                let mut tabs = self.tabs.lock().unwrap();
                let Some(id) = tabs.iter().find(|(_, t)| t.leaf.target == target).map(|(id, _)| id.clone()) else { return };
                tabs.remove(&id);
                drop(tabs);
                self.hub.publish(&topic(&id), Some("state"), json!({"state": null}));
            }
            "Page.frameNavigated" if p["frame"]["parentId"].is_null() => {
                let f = &p["frame"];
                let url = format!("{}{}", w(&f["url"]), w(&f["urlFragment"]));
                let mut why = false;
                let id = self.with(s, |l, _| if f["unreachableUrl"].is_string() { l.url = w(&f["unreachableUrl"]); why = l.going == 0 && l.error.is_none(); } else if !url.starts_with("about:blank") { if l.url != url { l.title.clear(); } l.url = url; l.error = None; l.dialog = Value::Null; });
                let Some(id) = id else { return };
                // The page a browser draws in place of one that didn't come: only who sends it there is told the reason.
                if why { self.go(b, &id, s, &w(&f["unreachableUrl"])); }
                self.told(&id);
            }
            "Page.navigatedWithinDocument" => {
                let id = self.with(s, |l, _| if p["frameId"] == l.target.as_str() && l.going == 0 { l.url = w(&p["url"]); });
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
            "Inspector.targetCrashed" => if let Some(id) = self.with(s, |l, _| { l.loading = false; l.error = Some(tr!("The page crashed").into()); }) { self.told(&id); },
            "Runtime.bindingCalled" if p["name"] == "__kit" => {
                let Ok(m) = serde_json::from_str::<Value>(p["payload"].as_str().unwrap_or("")) else { return };
                if m["painted"] == true { self.painted(b, s); return }
                if let Some(title) = m["title"].as_str() {
                    if let Some(id) = self.with(s, |l, _| l.title = title.chars().take(300).collect()) { self.told(&id); }
                    return
                }
                if let (Some(w), Some(h)) = (m["movie"][0].as_u64(), m["movie"][1].as_u64()) {
                    if let Some(id) = self.with(s, |l, _| l.movie = Some((w, h))) { self.told(&id); }
                    return
                }
                let mut touched = false;
                let Some(id) = self.with(s, |_, t| touched = t) else { return };
                if touched && m["picture"].is_object() {
                    let Some((frame, dir)) = self.tabs.lock().unwrap().get(&id).map(|t| (t.leaf.target.clone(), t.dir.clone())) else { return };
                    let (b, s, hub) = (b.clone(), s.to_owned(), self.hub.clone());
                    tokio::spawn(async move {
                        let p = &m["picture"];
                        let resource = p["resource"].as_str().filter(|u| u.starts_with("https://") || u.starts_with("http://"));
                        let body = if let Some(url) = resource {
                            let r = b.ask(&s, "Page.getResourceContent", json!({"frameId":frame, "url":url})).await;
                            r.ok().filter(|r| r["base64Encoded"] == true).map(|mut r| r["content"].take())
                        } else { None };
                        let data = body.as_ref().unwrap_or(&p["data"]).as_str().unwrap_or("");
                        let menu = match embedded(&dir, data) {
                            Some(url) => json!({"menu":{"url":url, "link":p["link"], "resource":resource}}),
                            None => resource.map_or_else(|| json!({"unavailable":true}), |url| json!({"menu":{"url":url}})),
                        };
                        hub.publish(&topic(&id), None, menu);
                    });
                    return
                }
                if m["cursor"].is_string() { self.hub.publish(&topic(&id), Some("cursor"), m); } else if touched || m["failed"] == true { self.hub.publish(&topic(&id), None, m); }
            }
            "Browser.downloadWillBegin" => {
                let session = b.sessions.lock().unwrap().get(p["frameId"].as_str().unwrap_or("")).cloned().unwrap_or_default();
                let mut touched = false;
                let id = self.with(&session, |l, t| { l.loading = false; touched = t; });
                if let Some(id) = &id { self.told(id); }
                if !touched || p["url"].as_str().is_some_and(|u| u.starts_with("file:")) {
                    b.put("", "Browser.cancelDownload", json!({"guid": p["guid"]}));
                    if touched && let Some(id) = id { self.hub.publish(&topic(&id), None, json!({"download": p["url"]})); }
                    return
                }
                let Some(id) = id else { return };
                b.loads.lock().unwrap().insert(w(&p["guid"]), (id, w(&p["suggestedFilename"])));
            }
            "Browser.downloadProgress" if p["state"] != "inProgress" => {
                let guid = p["guid"].as_str().unwrap_or("");
                let Some((id, file)) = b.loads.lock().unwrap().remove(guid) else { return };
                if uuid::Uuid::parse_str(guid).is_err() || p["state"] != "completed" {
                    self.hub.publish(&topic(&id), None, json!({"downloadFailed":true}));
                    return
                }
                let (hub, from) = (self.hub.clone(), self.home.join("incoming").join(guid));
                let test = cfg!(test).then(|| self.home.join("downloads"));
                tokio::task::spawn_blocking(move || {
                    if let Some(dir) = &test { let _ = std::fs::create_dir_all(dir); }
                    let saved = crate::export::save(&from, test.as_deref(), Some(&file));
                    let _ = std::fs::remove_file(from);
                    hub.publish(&topic(&id), None, match saved { Ok(path) => json!({"file":path}), Err(_) => json!({"downloadFailed":true}) });
                });
            }
            _ => {}
        }
    }
    fn frame(&self, b: &Arc<Browser>, s: &str, p: &Value) {
        let Ok(pic) = data_encoding::BASE64.decode(p["data"].as_str().unwrap_or("").as_bytes()) else { return };
        if !b.png.load(Ordering::Relaxed) && !readable(&pic) {
            b.png.store(true, Ordering::Relaxed);
            let tabs = self.tabs.lock().unwrap();
            if tabs.values().any(|t| t.casts.as_deref() == Some(s)) {
                b.put(s, "Page.stopScreencast", json!({}));
                Self::screencast(b, s);
            }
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
    if code.contains("FILE_NOT_FOUND") { tr!("The file is no longer there") }
    else { return tr!("Couldn't open the page: {0}", code) }.into()
}
/// Keep a query or a scroll target outside the encoded path. Neither can change the origin.
fn local_url(path: &str, suffix: &str) -> Result<String> {
    let mut url = address(path)?;
    if suffix.starts_with(['?', '#']) && !suffix.chars().any(char::is_control) { url.push_str(suffix); }
    Ok(url)
}

/// Only image bytes already present in the page. A file name or extension supplied by the page is never used.
fn embedded(dir: &Path, data: &str) -> Option<String> {
    use imagesize::ImageType::*;
    use std::hash::{DefaultHasher, Hash, Hasher};
    if data.len() > 32 * 1024 * 1024 { return None }
    let bytes = data_encoding::BASE64.decode(data.as_bytes()).ok()?;
    let ext = match imagesize::image_type(&bytes).ok()? {
        Png => "png", Jpeg => "jpg", Gif => "gif", Bmp => "bmp", Webp => "webp", Heif(_) => "avif", _ => return None,
    };
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    let path = cache::made(dir, &format!("image-{:016x}.{ext}", h.finish()), || Ok(bytes)).ok()?;
    address(&path.to_string_lossy()).ok()
}

/// The address of a file.
pub fn address(path: &str) -> Result<String> {
    use std::fmt::Write;
    if !Path::new(path).is_absolute() { bail!(said!("This isn't a file: {0}", path)) }
    #[cfg(unix)]
    { Ok(path.bytes().fold("file://".into(), |mut s, b| { if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) { s.push(b as char) } else { let _ = write!(s, "%{b:02X}"); } s })) }
    #[cfg(windows)]
    Ok(path.replace(char::from(92),"/").bytes().fold("file:///".into(), |mut s, b| { if b.is_ascii_alphanumeric() || b"/:-_.~".contains(&b) { s.push(b as char) } else { let _ = write!(s, "%{b:02X}"); } s }))
}

/// One local file on a Linux clipboard, never a remote URL or a malformed escape.
pub fn file(uri: &str) -> Option<String> {
    let path = uri.strip_prefix("file://")?;
    let path = path.strip_prefix("localhost").unwrap_or(path);
    if !path.starts_with('/') { return None }
    let mut bytes = path.bytes();
    let mut out = vec![];
    while let Some(b) = bytes.next() {
        let hex = |v: u8| (v as char).to_digit(16);
        out.push(if b == b'%' { (hex(bytes.next()?)? * 16 + hex(bytes.next()?)?) as u8 } else { b });
    }
    String::from_utf8(out).ok().filter(|s| !s.contains('\0'))
}

/// The same browser controls for songs and movies. The original media stays on disk.
pub fn player(media: &Path, dir: &Path) -> Result<PathBuf> {
    let tag = if crate::view::kind(media) == Some("audio") { "audio" } else { "video" };
    let html = format!(r#"<!doctype html><meta charset=utf-8><style>html{{color-scheme:light dark}}body{{margin:0;height:100vh;display:flex;align-items:center;justify-content:center}}video{{width:100%;max-height:100vh;object-fit:contain;outline:0}}audio{{width:min(90%,560px)}}</style><{tag} data-kit controls autofocus disablepictureinpicture preload=metadata src="{}"></{tag}>"#, address(&media.to_string_lossy())?);
    let mut h = std::hash::DefaultHasher::new();
    std::hash::Hash::hash(&html, &mut h);
    cache::made(dir, &format!("{tag}-{:016x}.html", std::hash::Hasher::finish(&h)), || Ok(html.into_bytes()))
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
    #[cfg(unix)]
    fn clipboard_urls_keep_spaces_percent_and_fragments_in_the_filename() {
        for path in ["/tmp/shop #2/100%.png", "/site/ж.txt"] { assert_eq!(file(&address(path).unwrap()).as_deref(), Some(path)); }
        assert_eq!(file("file://localhost/shop").as_deref(), Some("/shop"));
        for bad in ["https://example.com", "file://elsewhere/shop", "file:///site%2", "file:///%00", "file:///%FF"] { assert_eq!(file(bad), None); }
    }
    #[test]
    fn a_path_becomes_an_address() {
        #[cfg(windows)] assert_eq!(address("C:/a b/a.html").unwrap(),"file:///C:/a%20b/a.html");
        #[cfg(unix)] assert_eq!(address("/a b/ж#1.html").unwrap(), "file:///a%20b/%D0%B6%231.html");
        for bad in ["https://x.y", "javascript:alert(1)", "chrome://settings", "a.html", ""] { assert!(address(bad).is_err(), "{bad}"); }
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
        async fn new(html: &str) -> Option<Self> {
            browser()?;
            let (dir, hub) = (tempfile::tempdir().unwrap(), Arc::new(Hub::default()));
            std::fs::write(dir.path().join("a.html"), html).unwrap();
            let (c, web) = (hub.add(1), Web::new(hub.clone(), dir.path().join("browser")));
            c.subscribe("web:t", true);
            let mut p = Self { web, c, dir, heard: vec![] };
            // Where a browser can't run at all there is nothing to try.
            if let Err(e) = p.open("a.html").await { eprintln!("браузер не открылся: {e:#}"); return None }
            p.until(|v| v["state"]["loading"] == false && v["state"]["url"].as_str().is_some_and(|u| u.ends_with("a.html"))).await;
            // The window cannot press anything before the first frame is on screen.
            if p.web.snapshot("t")["frame"].is_null() { p.until(|v| v["frame"]["w"] == 600).await; }
            Some(p)
        }
        async fn open(&mut self, file: &str) -> Result<Value> { self.web.open("t", &self.dir.path().join(file).to_string_lossy(), "", Look { w: 600, h: 400, dark: false, scale: 2.0 }, &self.dir.path().join("pics"), false).await }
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
        async fn press(&self, x: i64, y: i64) { self.button(x, y, "left").await; }
        async fn button(&self, x: i64, y: i64, button: &str) { self.web.input("t", &["move", "down", "up"].map(|t| json!({"t": t, "x": x, "y": y, "button": if t == "move" { "none" } else { button }, "n": 1}))).await; }
        async fn keys(&self, l: &[(&str, Option<&str>, i64)]) { self.web.input("t", &l.iter().map(|(k, c, m)| json!({"t": "key", "key": k, "char": c, "mods": m})).collect::<Vec<_>>()).await; }
        async fn title(&mut self, want: &str) { self.until(|v| v["state"]["title"] == want).await; }
    }
    const AT: &str = "<!doctype html><meta charset=utf-8><style>*{position:absolute;margin:0;left:0;width:200px;height:40px}html,body{width:600px;height:400px}</style>";
    #[tokio::test]
    async fn a_page_is_drawn_and_takes_the_mouse_and_the_keys() {
        let Some(mut p) = Panel::new(&format!("{AT}<style>html{{background:#08794a}}</style><input id=i style='top:0' oninput='document.title=value'><select style='top:50px' onchange='document.title=value'><option>один<option>два<option>три</select><button style='top:100px' onclick='document.title=prompt(\"имя?\",\"x\")'>b</button><button style='top:150px' onclick='window.open(\"b.html\")'>нов</button>")).await else { return };
        // Check the first one on disk, even when the window has already heard of the next.
        let pic = std::fs::read_dir(p.dir.path().join("pics")).unwrap().flatten().map(|f| f.path())
            .filter(|f| f.extension().is_some_and(|s| s == "jpg")).min().unwrap();
        let pixels = image::load_from_memory(&std::fs::read(&pic).unwrap()).unwrap().to_rgb8();
        let [red, green, blue] = pixels.get_pixel(900, 600).0;
        assert!(red < 35 && green > 90 && blue < 100, "first frame is the document, not about:blank: {red} {green} {blue}");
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
        // A window it would open is the panel's to open.
        p.press(10, 170).await;
        assert!(p.until(|v| v["link"].is_string()).await["link"].as_str().unwrap().ends_with("/b.html"));
        let left = |p: &Panel| std::fs::read_dir(p.dir.path().join("pics")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("live-")).count() as u64;
        assert!(left(&p) <= KEEP);
        p.web.close("t").await;
        assert_eq!(p.web.snapshot("t"), json!({"state": null}));
        assert_eq!(left(&p), 0);
        p.web.shutdown().await;
        assert!(p.web.link.lock().await.is_none());
    }
    #[tokio::test]
    async fn a_menu_knows_what_was_pressed_and_downloads_do_not_navigate_or_overwrite() {
        let png = resvg::tiny_skia::Pixmap::new(31, 15).unwrap().encode_png().unwrap();
        let data = data_encoding::BASE64.encode(&png);
        let Some(mut p) = Panel::new(&format!(r#"{AT}
            <a href="https://example.com/catalog?q=1#item" style="top:0">site</a>
            <a href="cover%20%231.png" download="Shop.png" style="top:50px">file</a>
            <a href="https://example.com/shop" style="top:100px"><img style="top:0" src="data:image/png;base64,{data}"></a>
            <a href="data:text/plain,second" download="order.txt" style="top:150px">text</a>
            <input id=i value="kept" style="top:200px"><button style="top:250px" onclick="document.title=i.value">check</button>"#)).await else { return };
        std::fs::write(p.dir.path().join("cover #1.png"), &png).unwrap();
        for button in ["right", "middle"] {
            p.button(20, 20, button).await;
            let menu = p.until(|v| v["menu"].is_object()).await;
            assert_eq!(menu["menu"]["url"], "https://example.com/catalog?q=1#item");
        }
        p.button(20, 120, "right").await;
        let menu = p.until(|v| v["menu"].is_object()).await;
        let clicked = &menu["menu"];
        assert_eq!(clicked["link"], "https://example.com/shop");
        let name = clicked["url"].as_str().unwrap().rsplit('/').next().unwrap();
        assert_eq!(std::fs::read(p.dir.path().join("pics").join(name)).unwrap(), png);
        p.press(20, 70).await;
        let note = p.until(|v| v["download"].is_string()).await;
        assert!(note["download"].as_str().unwrap().ends_with("/cover%20%231.png"));
        assert_eq!(note["suggested"], "Shop.png");
        let dir = p.web.home.join("downloads");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("order.txt"), "first").unwrap();
        p.press(20, 170).await;
        let message = p.until(|v| v["file"].is_string() || v["downloadFailed"] == true).await;
        assert_eq!(message["file"], json!(dir.join("order (1).txt")));
        assert_eq!(std::fs::read(dir.join("order.txt")).unwrap(), b"first");
        assert_eq!(std::fs::read(dir.join("order (1).txt")).unwrap(), b"second");
        p.press(20, 270).await;
        p.title("kept").await;
        p.web.shutdown().await;
    }

    #[tokio::test]
    async fn a_hidden_page_keeps_its_inputs_across_resizes_and_other_previews_until_reloaded() {
        let Some(mut p) = Panel::new(&format!(r#"{AT}<script>let frozen = false; document.addEventListener('freeze', () => frozen = true)</script><input id=i style="top:0" oninput="document.title=value"><button style="top:50px" onclick="document.title=(frozen?'still ':'running ')+i.value">check</button>"#)).await else { return };
        p.press(20, 20).await;
        p.keys(&[("a", Some("a"), 0)]).await;
        p.title("a").await;
        p.web.act("t", "pause", &Value::Null).await.unwrap();
        p.c.subscribe("web:t", false);
        p.web.tidy().await;
        std::fs::write(p.dir.path().join("a.html"), "<title>updated</title>").unwrap();
        let other = p.dir.path().join("b #2.html");
        std::fs::write(&other, "<title>shop</title><p id=end>End</p>").unwrap();
        let size = Look { w: 714, h: 530, dark: true, scale: 2.0 };
        let suffix = "?id=4#end";
        p.web.open("other", &other.to_string_lossy(), suffix, size, &p.dir.path().join("pics"), false).await.unwrap();
        assert!(p.web.snapshot("other")["state"]["url"].as_str().unwrap().ends_with("/b%20%232.html?id=4#end"));
        // Verify suspension while hidden, independently of restoring the input on return.
        let browser = p.web.link.lock().await.clone().unwrap();
        let session = p.web.tabs.lock().unwrap()["t"].leaf.session.clone();
        let check = json!({"expression":"({frozen, visibility:document.visibilityState, focused:document.hasFocus()})", "returnByValue":true});
        let end = Instant::now() + Duration::from_secs(2);
        loop {
            let state = browser.ask(&session, "Runtime.evaluate", check.clone()).await.unwrap();
            if state["result"]["value"]["frozen"] == true { break }
            assert!(Instant::now() < end, "hidden page kept running: {state}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        p.web.size("t", size).await;
        p.c.subscribe("web:t", true);
        p.web.tidy().await;
        p.press(20, 70).await;
        p.title("still a").await;
        p.web.act("t", "reload", &Value::Null).await.unwrap();
        p.title("updated").await;
        p.web.shutdown().await;
    }

    #[tokio::test]
    async fn links_of_a_file_are_the_panels_and_a_page_has_no_say_without_a_press() {
        let Some(mut p) = Panel::new(&format!("{AT}<title>раз</title><a style='top:0' href='b.docx'>d</a><a style='top:50px' href='https://example.com/x'>w</a><a style='top:100px' href='#here' onclick='document.title=\"тут\"'>h</a><script>setTimeout(()=>window.__kit?document.title='видит':navigator.clipboard?.writeText('чужое'),50)</script>")).await else { return };
        std::fs::write(p.dir.path().join("b.docx"), "x").unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        p.press(10, 20).await;
        assert!(p.until(|v| v["link"].is_string()).await["link"].as_str().unwrap().ends_with("/b.docx"));
        p.press(10, 70).await;
        assert_eq!(p.until(|v| v["link"].is_string()).await["link"], "https://example.com/x");
        p.press(10, 120).await;
        p.title("тут").await;
        assert!(!p.heard.iter().any(|v| v["copied"].is_string()));
        p.open("нет.html").await.unwrap();
        assert_eq!(p.until(|v| v["state"]["error"].is_string()).await["state"]["error"], "The file is no longer there");
        // Killed, it is told of, and the next page starts it anew.
        let b = p.web.link.lock().await.clone().unwrap();
        b.child.lock().await.kill().await.unwrap();
        p.until(|v| v["state"].is_null() && v.get("state").is_some()).await;
        p.open("a.html").await.unwrap();
        p.title("раз").await;
        p.web.shutdown().await;
    }
}
