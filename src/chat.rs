//! One conversation model for every agent: items, status, questions, and who drives it.
use crate::{attach, claude, codex, defaults, history, hub::Hub, state_dir, tools};
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::{BTreeSet, HashMap}, sync::{Arc, Mutex, MutexGuard, atomic::{AtomicBool, Ordering}}, time::{Duration, Instant, SystemTime}};

#[derive(Clone, Serialize, Deserialize)]
pub struct Meta {
    pub id: String,
    pub agent: String,
    pub cwd: String,
    pub project: String,
    #[serde(default)]
    pub session: Option<String>,
    /// The session this one began as a copy of.
    #[serde(default)]
    pub fork: Option<String>,
    /// The copy ends before this message of the other one (Codex: this turn).
    #[serde(default)]
    pub before: Option<String>,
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

/// How long an unused agent stays ready, and how many of them at once.
const REST: Duration = Duration::from_secs(20 * 60);
const READY: usize = 4;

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
    /// Sub-agents and background commands at work: {id, item, kind: agent|shell, title, now, since, back, file?}
    pub jobs: Vec<Value>,
    /// The agent's task list: {id, text, st: todo|now|done}
    pub plan: Vec<Value>,
    /// What holds the answer up: {k: retry, n, max, until, why} | {k: compact}
    pub doing: Value,
    /// Messages for after this turn: {id, text, files}
    pub queue: Vec<Value>,
    /// The person went back: Claude resumes from this record of the session.
    pub cut: Option<String>,
    /// Model, effort or mode changed: Claude restarts on the same session before the next message.
    pub stale: bool,
    pub seen: bool,
    loaded: bool,
    /// Size of the session file when it was read: another program may have added to it since.
    size: u64,
    used: Instant,
    /// How much of it a view asked for last.
    limit: usize,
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
    pub fn put(self: &Arc<Self>, mut item: Value) {
        let id = item["id"].as_str().unwrap_or("").to_owned();
        let mut i = self.lock();
        let was = i.at.get(&id).map(|n| i.items[*n]["ts"].clone()).filter(|t| !t.is_null());
        if let Some(t) = was { item["ts"] = t } else if item["ts"].is_null() { item["ts"] = history::ms(SystemTime::now()).into() }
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
            "effort": m.effort, "mode": m.mode, "status": i.status, "since": i.since, "updated": m.updated, "seen": i.seen, "named": m.named, "live": i.claude.is_some(), "ctx": i.ctx, "asks": i.asks, "jobs": i.jobs, "plan": i.plan, "doing": i.doing, "queue": i.queue})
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
    pub fn job(&self, job: Value) {
        {
            let mut i = self.lock();
            i.jobs.retain(|j| j["id"] != job["id"]);
            i.jobs.push(job);
        }
        self.changed();
    }
    pub fn job_edit(&self, id: &str, f: impl FnOnce(&mut Value)) {
        { let mut i = self.lock(); let Some(j) = i.jobs.iter_mut().find(|j| j["id"] == id) else { return }; f(j); }
        self.changed();
    }
    pub fn job_end(&self, id: &str) -> Option<Value> {
        let j = { let mut i = self.lock(); let n = i.jobs.iter().position(|j| j["id"] == id)?; i.jobs.remove(n) };
        self.changed();
        Some(j)
    }
    pub fn doing(&self, v: Value) {
        { let mut i = self.lock(); if i.doing == v { return } i.doing = v; }
        self.changed();
    }
    /// A step of a sub-agent, shown inside its row.
    pub fn kid(self: &Arc<Self>, item: &str, kid: Value) {
        self.edit(item, |i| {
            let t = &mut i["tool"];
            if t["kids"].is_null() { t["kids"] = json!([]); }
            let l = t["kids"].as_array_mut().unwrap();
            let mut new = true;
            match l.iter_mut().find(|k| k["id"] == kid["id"]) { Some(k) => { *k = kid.clone(); new = false } None => l.push(kid.clone()) }
            if l.len() > 100 { l.remove(0); }
            if new && kid["icon"] != "say" { t["steps"] = (t["steps"].as_u64().unwrap_or(0) + 1).into(); }
            t["now"] = kid["title"].clone();
        });
    }
    pub fn turn_done(self: &Arc<Self>, error: Option<Value>) {
        if let Some(mut e) = error {
            e["id"] = uuid::Uuid::new_v4().to_string().into();
            e["kind"] = "error".into();
            self.put(e);
        }
        {
            let mut i = self.lock();
            i.turn = None;
            i.asks.clear();
            i.doing = Value::Null;
            i.jobs.retain(|j| j["back"] == true);
            i.meta.updated = history::ms(SystemTime::now());
            // Whatever still spins was cut off with the turn.
            let open: Vec<usize> = (0..i.items.len()).filter(|n| i.items[*n]["tool"]["st"] == "run" && i.items[*n]["tool"]["back"] != true).collect();
            for n in open {
                i.items[n]["tool"]["st"] = "stopped".into();
                self.touch(&mut i, n);
            }
            // How long it took is told by its last item.
            if let Some(n) = i.items.len().checked_sub(1) {
                i.items[n]["end"] = i.meta.updated.into();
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
    /// The agent has nothing left to do: the next message of the queue goes.
    pub fn next(self: &Arc<Self>) {
        let (Some(all), Some(q)) = (self.all(), { let mut i = self.lock(); if i.status != "idle" || i.queue.is_empty() { None } else { Some(i.queue.remove(0)) } }) else { return };
        let me = self.clone();
        tokio::spawn(async move { let _ = all.send(&me, q["text"].as_str().unwrap_or(""), &strings(&q["files"]), None).await; });
    }
    /// The agent is gone and all it ran with it.
    pub fn gone(self: &Arc<Self>) {
        let open: Vec<String> = {
            let mut i = self.lock();
            if i.jobs.is_empty() { return }
            i.jobs.clear();
            i.items.iter().filter(|x| x["tool"]["back"] == true).filter_map(|x| x["id"].as_str().map(str::to_owned)).collect()
        };
        for id in open { self.edit(&id, |i| { i["tool"]["back"] = false.into(); i["tool"]["st"] = "stopped".into(); }); }
        self.changed();
    }
}
pub fn problem(text: impl Into<String>) -> Value {
    json!({"text": text.into()})
}
fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_owned)).collect()
}

pub struct Chats {
    pub hub: Arc<Hub>,
    map: Mutex<HashMap<String, Arc<Chat>>>,
    pub codex: codex::Server,
    /// Models and commands by agent, as the CLI last reported them.
    catalog: Mutex<Value>,
    /// Claude's commands by folder: projects have their own.
    commands: Mutex<HashMap<String, Value>>,
    /// An agent started while the first message is being written, and what it was started with.
    spare: Mutex<Option<(String, Arc<Chat>)>>,
    asked: AtomicBool,
    telling: AtomicBool,
    saving: Mutex<()>,
    me: std::sync::Weak<Chats>,
}

impl Chats {
    pub fn new(hub: Arc<Hub>) -> Arc<Self> {
        let read = |f: &str| std::fs::read_to_string(state_dir().join(f)).ok();
        let metas: Vec<Meta> = read("chats.json").map(|s| serde_json::from_str(&s).unwrap_or_else(|e| {
            // Not ours to lose: put aside, the list starts anew.
            eprintln!("chats.json: {e}");
            let _ = std::fs::rename(state_dir().join("chats.json"), state_dir().join("chats.broken.json"));
            vec![]
        })).unwrap_or_default();
        let catalog = read("catalog.json").and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!({}));
        let all = Arc::new_cyclic(|me| Self { hub, map: Mutex::default(), codex: codex::Server::default(), catalog: Mutex::new(catalog), commands: Mutex::default(), spare: Mutex::default(), asked: AtomicBool::new(false), telling: AtomicBool::new(false), saving: Mutex::new(()), me: me.clone() });
        for m in metas {
            all.insert(m);
        }
        let me = Arc::downgrade(&all);
        tokio::spawn(async move {
            let _ = tokio::task::spawn_blocking(crate::tools::tidy).await;
            loop {
                tokio::time::sleep(Duration::from_secs(60)).await;
                let Some(all) = me.upgrade() else { return };
                all.rest();
            }
        });
        all
    }
    /// An agent nobody has used for a while gives its memory back, and so does the conversation: both are on disk.
    /// However many chats were opened, only the last few keep an agent ready.
    fn rest(&self) {
        let mut idle: Vec<_> = self.each().into_iter().filter(|c| {
            let i = c.lock();
            i.status == "idle" && i.jobs.is_empty() && i.queue.is_empty() && i.asks.is_empty()
        }).map(|c| { let used = c.lock().used; (used, c) }).collect();
        idle.sort_by_key(|(used, _)| std::cmp::Reverse(*used));
        let mut ready = 0;
        for (used, c) in idle {
            let old = used.elapsed() > REST;
            let mut i = c.lock();
            if i.claude.is_some() {
                ready += 1;
                if old || ready > READY { i.claude = None }
            }
            if old && i.loaded && i.claude.is_none() && i.meta.session.is_some() && !self.hub.watched(&format!("chat:{}", c.id)) {
                (i.items, i.at, i.loaded, i.size) = (vec![], HashMap::new(), false, 0);
                i.dirty.clear();
            }
        }
    }
    fn insert(&self, meta: Meta) -> Arc<Chat> {
        let c = self.make(meta);
        self.map.lock().unwrap().insert(c.id.clone(), c.clone());
        c
    }
    fn make(&self, meta: Meta) -> Arc<Chat> {
        Arc::new(Chat {
            id: meta.id.clone(),
            inner: Mutex::new(Inner {
                since: meta.updated, meta, status: "idle", items: vec![], at: HashMap::new(), dirty: BTreeSet::new(), scheduled: false, asks: vec![], ctx: None,
                actual_model: None, claude: None, turn: None, jobs: vec![], plan: vec![], doing: Value::Null, queue: vec![], cut: None, stale: false, seen: true, loaded: false, size: 0, used: Instant::now(), limit: 200,
            }),
            op: Default::default(),
            hub: self.hub.clone(),
            all: self.me.clone(),
        })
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
    /// Soon: with many agents at work it changes many times a second, and it's told to every part of the window.
    pub fn publish_list(&self) {
        if self.telling.swap(true, Ordering::Relaxed) { return }
        let me = self.me.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(60)).await;
            let Some(all) = me.upgrade() else { return };
            all.telling.store(false, Ordering::Relaxed);
            all.hub.publish("chats", Some("list"), all.list());
        });
    }
    pub fn save(&self) {
        // The last to write has the newest.
        let _one = self.saving.lock().unwrap();
        let metas: Vec<Meta> = self.each().iter().map(|c| c.lock().meta.clone()).filter(|m| m.session.is_some()).collect();
        if let Err(e) = serde_json::to_string_pretty(&metas).map_err(Into::into).and_then(|s| crate::write_private(&state_dir().join("chats.json"), &s)) {
            eprintln!("save chats: {e}");
        }
    }
    /// What the agents offer, and what the person set them to use.
    pub fn catalog(&self) -> Value {
        let mut c = self.catalog.lock().unwrap().clone();
        for a in ["claude", "codex"] { c[a]["now"] = defaults::read(a); }
        // The list of models changes with the CLI: asked once in a run of the daemon.
        if !self.asked.swap(true, Ordering::Relaxed) && let Some(me) = self.me.upgrade() {
            tokio::spawn(async move {
                let home = crate::home().to_string_lossy().into_owned();
                match claude::ask_about(&home).await { Ok(v) => me.learn("claude", &home, v), Err(e) => eprintln!("claude: {e:#}") }
            });
        }
        c
    }
    /// Slash commands of Claude or skills of Codex in a folder.
    pub async fn commands(&self, agent: &str, cwd: &str) -> Result<Value> {
        if agent == "codex" { return self.codex.skills(&self.me.upgrade().context("closing")?, cwd).await }
        if let Some(v) = self.commands.lock().unwrap().get(cwd) { return Ok(v.clone()) }
        let v = claude::ask_about(cwd).await?;
        self.learn("claude", cwd, v.clone());
        Ok(v["commands"].clone())
    }
    pub fn learn(&self, agent: &str, cwd: &str, v: Value) {
        if !cwd.is_empty() { self.commands.lock().unwrap().insert(cwd.into(), v["commands"].clone()); }
        let text = {
            let mut c = self.catalog.lock().unwrap();
            c[agent] = json!({"models": v["models"]});
            c.to_string()
        };
        self.hub.publish("catalog", Some("all"), self.catalog());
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
        let meta = Meta {
            id: uuid::Uuid::new_v4().simple().to_string()[..12].into(), project: history::project_of(&cwd), agent, cwd, named: false,
            title: s("title").unwrap_or_default(), model: s("model"), effort: s("effort"), mode: s("mode"), fork: s("fork"), before: s("before"),
            updated: a["updated"].as_u64().unwrap_or_else(|| history::ms(SystemTime::now())), session,
        };
        let spare = { let mut s = self.spare.lock().unwrap(); if s.as_ref().is_some_and(|(k, _)| *k == Self::key(&meta)) { s.take() } else { None } };
        let c = match spare {
            Some((_, c)) => { c.lock().meta.title = meta.title; self.map.lock().unwrap().insert(c.id.clone(), c.clone()); c }
            None => self.insert(meta),
        };
        self.save();
        self.publish_list();
        Ok(c)
    }
    /// A started agent fits another chat only if everything it was started with is the same.
    fn key(m: &Meta) -> String {
        json!([m.agent, m.cwd, m.model, m.effort, m.mode, m.session, m.fork, m.before]).to_string()
    }
    /// The person began to write: Claude Code takes a second or two to start, so it starts now.
    pub async fn prepare(&self, a: &Value) -> Result<()> {
        let s = |k: &str| a[k].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
        let cwd = s("cwd").context("cwd")?;
        if a["agent"] != "claude" { return Ok(()) }
        let c = self.make(Meta {
            id: uuid::Uuid::new_v4().simple().to_string()[..12].into(), project: history::project_of(&cwd), agent: "claude".into(), cwd, session: None, fork: None, before: None, title: String::new(),
            named: false, model: s("model"), effort: s("effort"), mode: s("mode"), updated: history::ms(SystemTime::now()),
        });
        let key = Self::key(&c.lock().meta);
        if self.spare.lock().unwrap().as_ref().is_some_and(|(k, c)| *k == key && c.lock().claude.as_ref().is_some_and(|p| p.alive())) { return Ok(()) }
        let me = self.me.upgrade().context("closing")?;
        claude::start(&me, &c).await?;
        *self.spare.lock().unwrap() = Some((key, c.clone()));
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(300)).await;
            let mut s = me.spare.lock().unwrap();
            if s.as_ref().is_some_and(|(_, x)| Arc::ptr_eq(x, &c)) { *s = None; }
        });
        Ok(())
    }

    /// Reads the past from disk the first time a chat is opened, and again when another program added to it.
    pub async fn load(&self, c: &Arc<Chat>) -> Result<()> {
        let _one = c.op.lock().await;
        let (mut meta, loaded, ours, size) = { let i = c.lock(); (i.meta.clone(), i.loaded, i.claude.is_some() || i.status != "idle", i.size) };
        let file = |s: &Option<String>| s.as_deref().and_then(history::claude_file);
        // A copy has no file of its own until its first turn.
        if meta.fork.is_some() && (meta.session.is_none() || meta.agent == "claude" && file(&meta.session).is_none()) { meta.session = meta.fork.clone(); }
        let now = file(&meta.session).and_then(|p| p.metadata().ok()).map_or(0, |m| m.len());
        let same = if meta.agent == "claude" { now == size } else { meta.session.as_deref().is_none_or(|s| self.codex.drives(s)) };
        if loaded && (ours || same) {
            return Ok(());
        }
        let before = meta.before.clone().filter(|_| meta.session == meta.fork);
        let (mut items, plan) = match (&meta.session, meta.agent.as_str()) {
            (Some(s), "claude") => match history::claude_file(s) {
                Some(p) => tokio::task::spawn_blocking(move || history::claude_items(&p, &meta.cwd)).await?,
                None => Default::default(),
            },
            (Some(s), "codex") => (self.codex.history(&self.me.upgrade().context("closing")?, s, &meta.cwd).await?, vec![]),
            _ => Default::default(),
        };
        if let Some(n) = before.and_then(|b| items.iter().position(|i| i["id"] == b.as_str() || i["turn"] == b.as_str())) { items.truncate(n) }
        let mut i = c.lock();
        if i.items.is_empty() || loaded {
            i.at = items.iter().enumerate().filter_map(|(n, v)| Some((v["id"].as_str()?.to_owned(), n))).collect();
            i.items = items;
            i.plan = plan;
        }
        (i.loaded, i.size) = (true, now);
        Ok(())
    }

    /// Everything a view needs at once; later changes come as patches on the same topic.
    pub fn snapshot(&self, c: &Arc<Chat>, client: &crate::hub::Client, limit: usize) {
        c.lock().limit = limit;
        let mut i = c.lock();
        i.seen = true;
        i.used = Instant::now();
        let from = i.items.len().saturating_sub(limit);
        let topic = format!("chat:{}", c.id);
        client.renew(&topic, json!({"ev": topic, "data": {"snapshot": {"state": c.state(&i), "items": i.items[from..], "older": from}}}));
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

    /// Boxed: a queued message is sent from the end of the turn before it.
    pub fn send<'a>(&'a self, c: &'a Arc<Chat>, text: &'a str, files: &'a [String], instead: Option<&'a str>) -> std::pin::Pin<Box<dyn Future<Output = Result<()>> + Send + 'a>> {
        Box::pin(self.sending(c, text, files, instead))
    }
    async fn sending(&self, c: &Arc<Chat>, text: &str, files: &[String], instead: Option<&str>) -> Result<()> {
        if text.trim().is_empty() && files.is_empty() {
            return Ok(());
        }
        let _one = c.op.lock().await;
        self.free(c)?;
        if let Some(id) = instead { self.rewind(c, id).await?; }
        self.start(c).await?;
        {
            let mut i = c.lock();
            if i.status == "idle" && i.plan.iter().all(|p| p["st"] == "done") { i.plan.clear(); }
            i.loaded = true;
            i.used = Instant::now();
            i.meta.updated = history::ms(SystemTime::now());
            if i.meta.title.is_empty() {
                i.meta.title = tools::clip(text.trim().lines().next().filter(|l| !l.is_empty()).unwrap_or("Файлы"), 60);
            }
        }
        let shown = attach::split(&attach::join(text, files));
        let id = uuid::Uuid::new_v4().to_string();
        // Joined to a turn already going: there is no place of its own to go back to.
        let mid = c.lock().status != "idle";
        c.put(json!({"id": id, "kind": "user", "text": shown["text"], "files": shown["files"], "mid": mid}));
        c.set_status("working");
        let sent = if c.lock().meta.agent == "codex" { self.codex.send(c, &id, text, files).await } else { claude::send(c, &id, text, files, mid).await };
        if let Err(e) = sent {
            c.turn_done(Some(problem(format!("Не отправлено: {e}"))));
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

    /// Forgets a message and all that came after it. The files on disk stay as they are.
    async fn rewind(&self, c: &Arc<Chat>, id: &str) -> Result<()> {
        if c.lock().status != "idle" {
            self.stop(c).await?;
            for _ in 0..100 { if c.lock().status == "idle" { break } tokio::time::sleep(Duration::from_millis(100)).await; }
            if c.lock().status != "idle" { bail!("Агент ещё работает. Останови его и отправь снова") }
        }
        let (n, turn, session, agent) = { let i = c.lock(); let n = *i.at.get(id).context("Это сообщение уже убрано")?; (n, i.items[n]["turn"].as_str().map(str::to_owned), i.meta.session.clone(), i.meta.agent.clone()) };
        let own = session.as_deref().is_some_and(|s| agent == "codex" || history::claude_file(s).is_some());
        if !own && c.lock().meta.fork.is_some() {
            // A copy that hasn't begun: it will just end earlier.
            let old = { let mut i = c.lock(); i.meta.before = Some(if agent == "codex" { turn.context("К этому сообщению вернуться нельзя")? } else { id.to_owned() }); i.claude.take() };
            if let Some(p) = old { p.end().await }
        } else if agent == "codex" {
            self.start(c).await?;
            self.codex.rewind(c, &turn.context("К этому сообщению вернуться нельзя")?).await?;
        } else {
            let file = session.as_deref().and_then(history::claude_file);
            let before = match file { Some(f) => { let id = id.to_owned(); tokio::task::spawn_blocking(move || history::claude_before(&f, &id)).await?.context("К этому сообщению вернуться нельзя: оно ушло посреди работы")? } None => None };
            let old = { let mut i = c.lock(); (i.meta.fork, i.meta.before) = (None, None); if before.is_none() { i.meta.session = None; } i.cut = before; i.claude.take() };
            c.gone();
            if let Some(p) = old { p.end().await }
        }
        {
            let mut i = c.lock();
            i.items.truncate(n);
            i.at.retain(|_, x| *x < n);
            i.dirty.retain(|x| *x < n);
            i.plan.clear();
            let from = n.saturating_sub(i.limit);
            self.hub.renew(&format!("chat:{}", c.id), json!({"snapshot": {"state": c.state(&i), "items": i.items[from..], "older": from}}));
        }
        Ok(())
    }
    pub async fn compact(&self, c: &Arc<Chat>) -> Result<()> {
        if c.lock().meta.agent != "codex" { return self.send(c, "/compact", &[], None).await }
        let _one = c.op.lock().await;
        self.free(c)?;
        self.start(c).await?;
        self.codex.compact(c).await
    }
    /// The message waits for the end of the turn, or goes now if there's none.
    pub async fn later(&self, c: &Arc<Chat>, text: &str, files: &[String]) -> Result<()> {
        if c.lock().status == "idle" { return self.send(c, text, files, None).await }
        c.lock().queue.push(json!({"id": uuid::Uuid::new_v4().to_string(), "text": text, "files": files}));
        c.changed();
        Ok(())
    }
    /// Takes a waiting message out: to send it now, to edit it or to drop it.
    pub async fn queued(&self, c: &Arc<Chat>, id: &str, now: bool) -> Result<Value> {
        let q = { let mut i = c.lock(); let n = i.queue.iter().position(|q| q["id"] == id).context("Уже отправлено")?; i.queue.remove(n) };
        c.changed();
        if now { self.send(c, q["text"].as_str().unwrap_or(""), &strings(&q["files"]), None).await?; }
        Ok(q)
    }
    /// A sub-agent or a background command: what it printed, or its end.
    pub async fn job(&self, c: &Arc<Chat>, id: &str, stop: bool) -> Result<Value> {
        let (job, agent) = { let i = c.lock(); (i.jobs.iter().find(|j| j["id"] == id).cloned().context("Уже закончилось")?, i.meta.agent.clone()) };
        if stop {
            if agent == "codex" { self.codex.stop_job(c, &job).await?; } else { claude::stop_job(c, id)?; }
            return Ok(Value::Null);
        }
        let own = { let i = c.lock(); job["item"].as_str().and_then(|x| i.at.get(x)).and_then(|n| i.items[*n]["tool"]["out"].as_str().map(str::to_owned)) };
        let text = match job["file"].as_str() { Some(f) => { let f = std::path::PathBuf::from(f); tokio::task::spawn_blocking(move || history::tail(&f, 24_000)).await?.unwrap_or_default() } None => own.unwrap_or_default() };
        Ok(json!({"text": text}))
    }
    /// Where a text occurs in the whole conversation, loaded in a view or not: [{id, from_end}]
    pub async fn find(&self, c: &Arc<Chat>, q: &str) -> Result<Value> {
        let q = q.to_lowercase();
        if q.trim().is_empty() { return Ok(json!([])) }
        // A copy: reading megabytes takes a while, and the agent goes on writing.
        let items = c.lock().items.clone();
        Ok(tokio::task::spawn_blocking(move || {
        let has = |v: &Value| v.as_str().is_some_and(|s| s.to_lowercase().contains(&q));
        items.iter().enumerate().filter(|(_, x)| has(&x["text"]) || has(&x["tool"]["title"]) || has(&x["tool"]["detail"]) || has(&x["tool"]["out"])).map(|(n, x)| json!({"id": x["id"], "from_end": items.len() - n})).collect()
        }).await?)
    }

    pub async fn stop(&self, c: &Arc<Chat>) -> Result<()> {
        if c.lock().meta.agent == "codex" { return self.codex.interrupt(c).await }
        claude::interrupt(c)?;
        // One that doesn't hear is ended. `since` tells the same turn from a new one.
        let (since, c) = (c.lock().since, Arc::downgrade(c));
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(5)).await;
            let Some(c) = c.upgrade() else { return };
            let old = { let mut i = c.lock(); if i.status == "idle" || i.since != since { return } i.claude.take() };
            if let Some(p) = old { p.end().await }
            c.gone();
            c.turn_done(None);
        });
        Ok(())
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
    /// Lets go of the conversation, so that a terminal can go on with it. The chat stays known.
    pub async fn release(&self, c: &Arc<Chat>) -> Result<Value> {
        let _one = c.op.lock().await;
        if c.lock().status != "idle" {
            let _ = self.stop(c).await;
        }
        let (agent, session, proc) = { let mut i = c.lock(); (i.meta.agent.clone(), i.meta.session.clone(), i.claude.take()) };
        if let Some(p) = proc { p.end().await }
        if let (Some(s), "codex") = (&session, agent.as_str()) { self.codex.release(s).await }
        if c.lock().status != "idle" { c.turn_done(None); }
        c.gone();
        let begun = !c.lock().items.is_empty();
        Ok(json!({"session": session.filter(|_| begun)}))
    }
    pub async fn shutdown(&self) {
        self.save();
        self.spare.lock().unwrap().take();
        let agents: Vec<_> = self.each().iter().filter_map(|c| c.lock().claude.take()).collect();
        self.codex.shutdown();
        futures_util::future::join_all(agents.into_iter().map(claude::Proc::end)).await;
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}
