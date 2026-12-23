//! One conversation model for every agent: items, status, questions, and who drives it.
use crate::{claude, codex, history, hub::Hub, state_dir, tools};
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::{BTreeSet, HashMap}, path::Path, sync::{Arc, Mutex, MutexGuard}, time::{Duration, Instant, SystemTime}};

#[derive(Clone, Serialize, Deserialize)]
pub struct Meta {
    pub id: String,
    pub agent: String,
    pub cwd: String,
    pub project: String,
    #[serde(default)]
    pub session: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub named: bool,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub updated: u64,
}

pub struct Inner {
    pub meta: Meta,
    /// idle | working | blocked
    pub status: &'static str,
    pub since: u64,
    pub items: Vec<Value>,
    pub at: HashMap<String, usize>,
    dirty: BTreeSet<usize>,
    scheduled: bool,
    pub asks: Vec<Value>,
    /// (used, window) tokens
    pub ctx: Option<(u64, u64)>,
    pub actual_model: Option<String>,
    pub claude: Option<claude::Proc>,
    pub turn: Option<String>,
    /// Model, effort or mode changed: Claude restarts on the same session before the next message.
    pub stale: bool,
    pub seen: bool,
    loaded: bool,
    used: Instant,
}

pub struct Chat {
    pub id: String,
    inner: Mutex<Inner>,
    /// One start or send at a time.
    op: tokio::sync::Mutex<()>,
    hub: Arc<Hub>,
    all: std::sync::Weak<Chats>,
}

impl Chat {
    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap()
    }
    pub fn all(&self) -> Option<Arc<Chats>> {
        self.all.upgrade()
    }

    /// Adds or replaces an item; clients hear about it within a frame or two.
    pub fn put(self: &Arc<Self>, item: Value) {
        let id = item["id"].as_str().unwrap_or("").to_owned();
        let mut i = self.lock();
        let n = match i.at.get(&id) {
            Some(n) => {
                let n = *n;
                i.items[n] = item;
                n
            }
            None => {
                i.items.push(item);
                let n = i.items.len() - 1;
                i.at.insert(id, n);
                n
            }
        };
        self.touch(&mut i, n);
    }
    /// Changes an item in place, if it's there.
    pub fn edit(self: &Arc<Self>, id: &str, f: impl FnOnce(&mut Value)) {
        let mut i = self.lock();
        if let Some(n) = i.at.get(id).copied() {
            f(&mut i.items[n]);
            self.touch(&mut i, n);
        }
    }
    pub fn append(self: &Arc<Self>, id: &str, kind: &str, delta: &str) {
        if !self.lock().at.contains_key(id) {
            self.put(json!({"id": id, "kind": kind, "text": ""}));
        }
        self.edit(id, |v| {
            if let Value::String(s) = &mut v["text"] {
                s.push_str(delta);
            }
        });
    }
    fn touch(self: &Arc<Self>, i: &mut Inner, n: usize) {
        i.dirty.insert(n);
        if !std::mem::replace(&mut i.scheduled, true) {
            let me = self.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(33)).await;
                me.flush(&mut me.lock());
            });
        }
    }
    /// Sent under the lock, so a snapshot and a patch can't pass each other.
    fn flush(&self, i: &mut Inner) {
        i.scheduled = false;
        let topic = format!("chat:{}", self.id);
        for n in std::mem::take(&mut i.dirty) {
            self.hub.publish(&topic, i.items[n]["id"].as_str(), json!({"item": i.items[n]}));
        }
    }

    pub fn state(&self, i: &Inner) -> Value {
        let m = &i.meta;
        json!({"id": m.id, "agent": m.agent, "cwd": m.cwd, "project": m.project, "session": m.session, "title": m.title, "model": m.model, "actual_model": i.actual_model,
            "effort": m.effort, "mode": m.mode, "status": i.status, "since": i.since, "updated": m.updated, "seen": i.seen, "ctx": i.ctx, "asks": i.asks})
    }
    /// The state never overtakes what was said before it: a view that sees "idle" has the whole answer.
    pub fn changed(&self) {
        let mut i = self.lock();
        self.flush(&mut i);
        let v = self.state(&i);
        drop(i);
        self.hub.publish(&format!("chat:{}", self.id), Some("\0state"), json!({"state": v}));
        if let Some(a) = self.all() {
            a.publish_list();
        }
    }
    pub fn set_status(&self, s: &'static str) {
        {
            let mut i = self.lock();
            if i.status == s {
                return;
            }
            i.status = s;
            i.since = history::ms(SystemTime::now());
            if s != "working" {
                i.seen = self.hub.watched(&format!("chat:{}", self.id)) && s == "idle";
            }
        }
        self.changed();
    }
    pub fn note(self: &Arc<Self>, kind: &str, text: &str) {
        self.put(json!({"id": uuid::Uuid::new_v4().to_string(), "kind": kind, "text": text}));
    }
    pub fn ask(&self, ask: Value) {
        self.lock().asks.push(ask);
        self.set_status("blocked");
        self.changed();
    }
    /// An answered or withdrawn question; work goes on once none is left.
    pub fn unask(&self, id: &str) -> Option<Value> {
        let (ask, left) = {
            let mut i = self.lock();
            let n = i.asks.iter().position(|a| a["id"] == id)?;
            (i.asks.remove(n), i.asks.len())
        };
        if left == 0 && self.lock().status == "blocked" {
            self.set_status("working");
        }
        self.changed();
        Some(ask)
    }
    pub fn turn_done(self: &Arc<Self>, error: Option<String>) {
        if let Some(e) = error {
            self.note("error", &e);
        }
        {
            let mut i = self.lock();
            i.turn = None;
            i.asks.clear();
            i.meta.updated = history::ms(SystemTime::now());
            // Whatever still spins was cut off with the turn.
            let open: Vec<usize> = (0..i.items.len()).filter(|n| i.items[*n]["tool"]["st"] == "run").collect();
            for n in open {
                i.items[n]["tool"]["st"] = "stopped".into();
                self.touch(&mut i, n);
            }
            if i.meta.agent == "claude"
                && !i.meta.named
                && let Some(t) = i.meta.session.as_deref().and_then(history::claude_file).and_then(|p| history::claude_title(&p))
            {
                i.meta.title = t;
            }
        }
        self.set_status("idle");
        self.changed();
        if let Some(a) = self.all() {
            a.save();
        }
    }
}

pub struct Chats {
    pub hub: Arc<Hub>,
    map: Mutex<HashMap<String, Arc<Chat>>>,
    pub codex: codex::Server,
    /// Models and commands by agent, as the CLI last reported them.
    pub catalog: Mutex<Value>,
    me: std::sync::Weak<Chats>,
}

impl Chats {
    pub fn new(hub: Arc<Hub>) -> Arc<Self> {
        let read = |f: &str| std::fs::read_to_string(state_dir().join(f)).ok();
        let metas: Vec<Meta> = read("chats.json").and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        let catalog = read("catalog.json").and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!({}));
        let all = Arc::new_cyclic(|me| Self { hub, map: Mutex::default(), codex: codex::Server::default(), catalog: Mutex::new(catalog), me: me.clone() });
        for m in metas {
            all.insert(m);
        }
        let me = Arc::downgrade(&all);
        tokio::spawn(async move {
            // An agent nobody has used for a while gives its memory back; its session stays on disk.
            loop {
                tokio::time::sleep(Duration::from_secs(60)).await;
                let Some(all) = me.upgrade() else { return };
                for c in all.each() {
                    let mut i = c.lock();
                    if i.status == "idle" && i.claude.is_some() && i.used.elapsed() > Duration::from_secs(20 * 60) {
                        i.claude = None;
                    }
                }
            }
        });
        all
    }
    fn insert(&self, meta: Meta) -> Arc<Chat> {
        let c = Arc::new(Chat {
            id: meta.id.clone(),
            inner: Mutex::new(Inner {
                since: meta.updated, meta, status: "idle", items: vec![], at: HashMap::new(), dirty: BTreeSet::new(), scheduled: false, asks: vec![], ctx: None,
                actual_model: None, claude: None, turn: None, stale: false, seen: true, loaded: false, used: Instant::now(),
            }),
            op: Default::default(),
            hub: self.hub.clone(),
            all: self.me.clone(),
        });
        self.map.lock().unwrap().insert(c.id.clone(), c.clone());
        c
    }
    pub fn each(&self) -> Vec<Arc<Chat>> {
        self.map.lock().unwrap().values().cloned().collect()
    }
    pub fn get(&self, id: &str) -> Result<Arc<Chat>> {
        self.map.lock().unwrap().get(id).cloned().context("Чат не найден")
    }
    pub fn by_session(&self, s: &str) -> Option<Arc<Chat>> {
        self.each().into_iter().find(|c| c.lock().meta.session.as_deref() == Some(s))
    }
    pub fn list(&self) -> Value {
        let mut v: Vec<Value> = self.each().iter().map(|c| c.state(&c.lock())).collect();
        v.sort_by_key(|c| std::cmp::Reverse(c["updated"].as_u64()));
        v.into()
    }
    pub fn publish_list(&self) {
        self.hub.publish("chats", Some("list"), self.list());
    }
    pub fn save(&self) {
        let metas: Vec<Meta> = self.each().iter().map(|c| c.lock().meta.clone()).filter(|m| m.session.is_some()).collect();
        if let Err(e) = serde_json::to_string_pretty(&metas).map_err(Into::into).and_then(|s| crate::write_private(&state_dir().join("chats.json"), &s)) {
            eprintln!("save chats: {e}");
        }
    }
    pub fn learn(&self, agent: &str, v: Value) {
        let text = {
            let mut c = self.catalog.lock().unwrap();
            c[agent] = v;
            self.hub.publish("catalog", Some("all"), c.clone());
            c.to_string()
        };
        let _ = crate::write_private(&state_dir().join("catalog.json"), &text);
    }

    /// A new chat, or the one that already has `session`.
    pub fn create(&self, a: &Value) -> Result<Arc<Chat>> {
        let s = |k: &str| a[k].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
        let session = s("session");
        if let Some(c) = session.as_deref().and_then(|s| self.by_session(s)) {
            return Ok(c);
        }
        let (agent, cwd) = (s("agent").context("agent")?, s("cwd").context("cwd")?);
        if !["claude", "codex"].contains(&agent.as_str()) {
            bail!("Агент {agent} пока не поддержан");
        }
        let c = self.insert(Meta {
            id: uuid::Uuid::new_v4().simple().to_string()[..12].into(), project: history::project_of(&cwd), agent, cwd, named: false,
            title: s("title").unwrap_or_default(), model: s("model"), effort: s("effort"), mode: s("mode"),
            updated: a["updated"].as_u64().unwrap_or_else(|| history::ms(SystemTime::now())), session,
        });
        self.save();
        self.publish_list();
        Ok(c)
    }

    /// Reads the past from disk the first time a chat is opened.
    pub async fn load(&self, c: &Arc<Chat>) -> Result<()> {
        let _one = c.op.lock().await;
        let (meta, loaded) = { let i = c.lock(); (i.meta.clone(), i.loaded) };
        if loaded {
            return Ok(());
        }
        let items = match (&meta.session, meta.agent.as_str()) {
            (Some(s), "claude") => match history::claude_file(s) {
                Some(p) => tokio::task::spawn_blocking(move || history::claude_items(&p, &meta.cwd)).await?,
                None => vec![],
            },
            (Some(s), "codex") => self.codex.history(&self.me.upgrade().context("closing")?, s, &meta.cwd).await?,
            _ => vec![],
        };
        let mut i = c.lock();
        if i.items.is_empty() {
            i.at = items.iter().enumerate().filter_map(|(n, v)| Some((v["id"].as_str()?.to_owned(), n))).collect();
            i.items = items;
        }
        i.loaded = true;
        Ok(())
    }

    /// Everything a view needs at once; later changes come as patches on the same topic.
    pub fn snapshot(&self, c: &Arc<Chat>, client: &crate::hub::Client, limit: usize) {
        let mut i = c.lock();
        i.seen = true;
        i.used = Instant::now();
        let from = i.items.len().saturating_sub(limit);
        client.push(None, json!({"ev": format!("chat:{}", c.id), "data": {"snapshot": {"state": c.state(&i), "items": i.items[from..], "older": from}}}));
    }

    async fn start(&self, c: &Arc<Chat>) -> Result<()> {
        let all = self.me.upgrade().context("closing")?;
        if c.lock().meta.agent == "codex" {
            return self.codex.open(&all, c).await;
        }
        let ready = { let i = c.lock(); i.claude.as_ref().is_some_and(|p| p.alive()) && !i.stale };
        if ready { Ok(()) } else { claude::start(&all, c).await }
    }
    /// Starts the agent ahead of the first message, so it answers sooner.
    pub async fn warm(&self, c: &Arc<Chat>) -> Result<()> {
        let _one = c.op.lock().await;
        self.start(c).await
    }

    pub async fn send(&self, c: &Arc<Chat>, text: &str, images: &[String]) -> Result<()> {
        if text.trim().is_empty() && images.is_empty() {
            return Ok(());
        }
        let _one = c.op.lock().await;
        self.free(c)?;
        self.start(c).await?;
        {
            let mut i = c.lock();
            i.loaded = true;
            i.used = Instant::now();
            i.meta.updated = history::ms(SystemTime::now());
            if i.meta.title.is_empty() {
                i.meta.title = tools::clip(text.trim().lines().next().unwrap_or("Изображение"), 60);
            }
        }
        let shown = images.iter().fold(text.to_owned(), |t, p| format!("{t}\n[{}]", Path::new(p).file_name().unwrap_or_default().to_string_lossy()));
        let id = uuid::Uuid::new_v4().to_string();
        c.put(json!({"id": id, "kind": "user", "text": shown.trim(), "ts": history::ms(SystemTime::now())}));
        c.set_status("working");
        let sent = if c.lock().meta.agent == "codex" { self.codex.send(c, text, images).await } else { claude::send(c, text, images) };
        if let Err(e) = sent {
            c.turn_done(Some(format!("Не отправлено: {e}")));
            return Err(e);
        }
        self.save();
        Ok(())
    }
    /// Two programs writing one session corrupt it: refuse while another one has it open.
    fn free(&self, c: &Arc<Chat>) -> Result<()> {
        let i = c.lock();
        if i.claude.is_some() || i.meta.agent != "claude" {
            return Ok(());
        }
        if i.meta.session.as_ref().is_some_and(|s| history::claude_live().contains_key(s)) {
            bail!("Эта сессия открыта в другом приложении (терминал или Orca). Закрой её там, и чат продолжит разговор.");
        }
        Ok(())
    }

    pub async fn stop(&self, c: &Arc<Chat>) -> Result<()> {
        if c.lock().meta.agent == "codex" { self.codex.interrupt(c).await } else { claude::interrupt(c) }
    }
    pub async fn answer(&self, c: &Arc<Chat>, a: &Value) -> Result<()> {
        let ask = c.unask(a["ask"].as_str().unwrap_or("")).context("На этот вопрос уже ответили")?;
        if c.lock().meta.agent == "codex" { self.codex.answer(&ask, a) } else { claude::answer(c, &ask, a) }
    }
    pub fn set(&self, c: &Arc<Chat>, a: &Value) -> Result<()> {
        {
            let mut i = c.lock();
            let v = |k: &str| a.get(k).map(|v| v.as_str().filter(|s| !s.is_empty()).map(str::to_owned));
            if let Some(Some(t)) = v("title") {
                (i.meta.title, i.meta.named) = (t, true);
            }
            let mut stale = false;
            if let Some(m) = v("model") { i.meta.model = m; stale = true }
            if let Some(m) = v("effort") { i.meta.effort = m; stale = true }
            if let Some(m) = v("mode") { i.meta.mode = m; stale = true }
            i.stale |= stale;
        }
        self.save();
        c.changed();
        Ok(())
    }
    /// Takes the chat off the list and ends its agent. The session file stays.
    pub async fn close(&self, c: &Arc<Chat>) -> Result<()> {
        if c.lock().status != "idle" {
            let _ = self.stop(c).await;
        }
        self.map.lock().unwrap().remove(&c.id);
        c.lock().claude = None;
        self.save();
        self.publish_list();
        Ok(())
    }
    pub async fn shutdown(&self) {
        self.save();
        for c in self.each() {
            c.lock().claude = None;
        }
        self.codex.shutdown();
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}
