//! The chats: who drives each one, what reaches the views, and the order in which messages go.
use crate::{acp, agent::{Agent, Message, Past}, attach, catalog::Catalog, claude, history::{self, now}, hub::{Client, Hub}, talk::{Talk, problem}, tools};
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use crate::workspaces::{self, Reference, Workspace, Workspaces};
use serde_json::{Value, json};
mod legs;
mod outline;
mod threads;
pub use legs::{Leg, Next};
pub use threads::plain;
use std::{collections::{HashMap, HashSet}, path::PathBuf, sync::{Arc, Mutex, MutexGuard, RwLock, atomic::{AtomicBool, AtomicU64, Ordering}}, time::{Duration, Instant}};

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Meta {
    pub id: String,
    pub agent: String,
    pub cwd: String,
    pub project: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace: Option<Reference>,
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
    /// How fast it answers, by the agent's own word; "default": as usual. None: as the agent is set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    /// What the mode was before "plan": an accepted plan goes back to it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unplanned: Option<String>,
    /// Of the last turn from here; 0 for one only looked at.
    #[serde(default)]
    pub updated: u64,
    /// How that turn ended (ok | error | stopped; "working" while it goes) and how its answer began, for the list.
    #[serde(default)]
    pub end: String,
    #[serde(default)]
    pub line: String,
    /// The message that began that turn.
    #[serde(default)]
    pub asked: Option<String>,
    /// When it was made here.
    #[serde(default)]
    pub made: u64,
    /// Sessions it went on from: the person cleared it, and the agent began a new one.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub past: Vec<String>,
    /// The agents that had this chat before, the first one first; the first message of the one of now; and the one chosen to go on after it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub legs: Vec<Leg>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<Next>,
    /// When it was put among the open threads, 0 for one that isn't there; and when it was put away.
    #[serde(default)]
    pub open: u64,
    #[serde(default)]
    pub closed: u64,
    /// The thread that gave it a task, and whether that one still waits for the answer.
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub owes: bool,
    /// The parent knows how the last turn ended: it broke off, so the answer is still to come. Or there is nothing to tell of it.
    #[serde(default)]
    pub told: bool,
    /// The parent has the answer, but a command goes on here: the turn it wakes the agent for belongs to the answer.
    #[serde(default)]
    pub more: bool,
    /// The thread whose agent made it, and whether it goes on with the work of that one.
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default)]
    pub handoff: bool,
    /// What waits in `Talk`, as it was when this was written.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    queue: Vec<Value>,
}
impl Meta {
    /// Keep the previous sessions searchable, without resuming any of them on a later agent switch.
    pub fn retire(&mut self, old: Option<String>) {
        (self.fork, self.before, self.since) = (None, None, None);
        let legs = std::mem::take(&mut self.legs).into_iter().filter(|l| !l.theirs).map(|l| l.session);
        self.past.extend(legs.chain(old));
    }
    /// The error its last turn ended with: no file of an agent has it. None once a terminal went on after it.
    fn broke(&self, items: &[Value]) -> Option<Value> {
        let mut asked = items.iter().rev().filter(|i| i["kind"] == "user" && i["mid"] != true).map(|i| i["id"].as_str());
        let last = asked.next().flatten() == self.asked.as_deref() || !asked.any(|id| id == self.asked.as_deref());
        (self.end == "error" && last).then(|| json!({"id": "broke", "kind": "error", "text": self.line, "ts": self.updated}))
    }
    /// A copy that hasn't begun: all there is to it is what it's a copy of, and what the person wrote and didn't send.
    fn copy(&self) -> Option<&str> { self.fork.as_deref().filter(|_| self.end.is_empty()) }
}

/// How long an unsent copy is kept.
const COPY: u64 = 30 * 86_400_000;
/// How long an unused agent stays ready, and how many of them at once.
const REST: Duration = Duration::from_secs(20 * 60);
const READY: usize = 4;

pub struct Inner {
    pub meta: Meta,
    pub talk: Talk,
    loaded: bool,
    /// The agent has more of it than is here: a session too big to keep.
    cut: bool,
    /// Replaced when a reload changes the boundary with the journal.
    history: Arc<()>,
    used: Instant,
    /// How much of it a view asked for last.
    limit: usize,
    /// The last item the parent was told of.
    told: Option<String>,
    /// The message the person went back to just now: the session may still have it.
    undone: Option<String>,
    /// Changed items are on their way to the views.
    scheduled: bool,
}

impl Inner {
    /// There is more of it than is here.
    pub fn cut(&self) -> bool { self.cut }
}

pub struct Chat {
    pub id: String,
    inner: Mutex<Inner>,
    /// One start or send at a time.
    op: tokio::sync::Mutex<()>,
    /// The one of now, as `meta` says.
    agent: RwLock<Arc<dyn Agent>>,
    /// Claude Code's own: a process for each chat.
    pub claude: claude::Hold,
    /// The same of an agent that speaks ACP.
    pub acp: acp::Hold,
    hub: Arc<Hub>,
    all: std::sync::Weak<Chats>,
}

impl Chat {
    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap()
    }
    fn agent(&self) -> Arc<dyn Agent> { self.agent.read().unwrap().clone() }
    fn drive(&self, a: Arc<dyn Agent>) { *self.agent.write().unwrap() = a; }
    pub fn check_workspace(&self, a: &Value) -> Result<()> {
        if a.get("workspace").is_some() && workspaces::reference(&a["workspace"])? != self.lock().meta.workspace {
            bail!(workspaces::stale())
        }
        Ok(())
    }
    pub fn workspace(&self, m: &Meta) -> Result<Option<Workspace>> {
        let Some(r) = &m.workspace else { return Ok(None) };
        let w = self.all.upgrade().context(workspaces::stale())?.workspaces.resolve(r)?;
        if m.cwd != w.cwd()? || m.to.is_some() || m.fork.is_some() || !m.legs.is_empty() { bail!(workspaces::stale()) }
        self.agent().workspace(m.mode.as_deref())?;
        Ok(Some(w))
    }
    // Also check before rewinding a turn or parking a message. Local images
    // are read by the adapter itself, outside its tool sandbox.
    fn check_message(&self, files: &[String]) -> Result<()> {
        let m = {
            let i = self.lock();
            if i.meta.workspace.is_none() { return Ok(()) }
            i.meta.clone()
        };
        if let Some(w) = self.workspace(&m)? {
            for path in files { w.readable(std::path::Path::new(path))?; }
        }
        Ok(())
    }
    fn topic(&self) -> String { format!("chat:{}", self.id) }

    /// The only way to change a conversation: views, the list and the disk hear of it from here.
    pub fn with<T>(self: &Arc<Self>, f: impl FnOnce(&mut Talk) -> T) -> T {
        let mut i = self.lock();
        let r = f(&mut i.talk);
        let news = i.talk.news();
        if !i.talk.idle() { i.meta.told = false; }
        if news.alone {
            // Cut off by the end of the daemon, it has to look like that.
            i.meta.end = "working".into();
            if std::mem::take(&mut i.meta.more) && i.meta.parent.is_some() { i.meta.owes = true; }
        }
        if news.over {
            (i.used, i.meta.updated) = (Instant::now(), now());
            (i.meta.end, i.meta.line) = (i.talk.end().into(), i.talk.line());
            i.meta.told = i.talk.only_shrunk();
        }
        if news.whole {
            i.talk.changes();
            self.hub.renew(&self.topic(), self.snapshot(&i, &[]));
        }
        if news.state {
            self.tell(&mut i);
        } else if i.talk.dirty() && !std::mem::replace(&mut i.scheduled, true) {
            let me = self.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(33)).await;
                me.flush(&mut me.lock());
            });
        }
        let free = news.next || news.over && news.free && i.meta.to.is_some();
        // The end of a job may wake the agent once more: another one takes over only if it doesn't.
        let later = !free && news.free && i.meta.to.is_some();
        drop(i);
        if news.over {
            let me = self.clone();
            // Titles are read from files that may be big.
            tokio::task::spawn_blocking(move || {
                let meta = me.lock().meta.clone();
                if let Some(t) = me.agent().title(&meta) { me.name(&t); }
                if let Some(a) = me.all.upgrade() { a.save(); }
            });
        } else if (news.keep || news.alone) && let Some(a) = self.all.upgrade() {
            tokio::task::spawn_blocking(move || a.save());
        }
        if free { self.next(); }
        if later {
            let me = self.clone();
            tokio::spawn(async move { tokio::time::sleep(threads::SETTLE).await; me.next(); });
        }
        if (news.over || news.state) && self.due() { self.answer_back(); }
        r
    }
    /// The agent goes on in another mode than it was set to.
    pub fn set_mode(self: &Arc<Self>, m: Option<String>) {
        if std::mem::replace(&mut self.lock().meta.mode, m.clone()) != m { self.with(Talk::keep) }
    }
    /// Sent under the lock, so a snapshot and a patch can't pass each other.
    fn flush(&self, i: &mut Inner) {
        i.scheduled = false;
        let topic = self.topic();
        for item in i.talk.changes() { self.hub.publish(&topic, item["id"].as_str(), json!({"item": item})); }
    }
    /// The state never overtakes what was said before it: a view that sees "idle" has the whole answer.
    fn tell(&self, i: &mut Inner) {
        self.flush(i);
        self.hub.publish(&self.topic(), Some("\0state"), json!({"state": self.state(i)}));
        if let Some(a) = self.all.upgrade() { a.mention(&self.id); }
    }
    /// `rev` only grows, over restarts too: a view tells an older state from a newer one, however late it comes.
    fn state(&self, i: &Inner) -> Value {
        static REV: std::sync::LazyLock<AtomicU64> = std::sync::LazyLock::new(|| AtomicU64::new(now() * 1000));
        let (m, mut v) = (&i.meta, i.talk.state());
        for (k, x) in [("id", json!(m.id)), ("agent", json!(m.agent)), ("cwd", json!(m.cwd)), ("project", json!(m.project)), ("workspace", json!(m.workspace)), ("session", json!(m.session)), ("title", json!(m.title)), ("model", json!(m.model)), ("effort", json!(m.effort)), ("speed", json!(m.speed)), ("mode", json!(m.mode)),
            ("updated", json!(m.updated)), ("named", json!(m.named)), ("open", json!(m.open)), ("closed", json!(m.closed)), ("parent", json!(m.parent)), ("from", json!(m.from)), ("handoff", json!(m.handoff)), ("owes", json!(m.owes)), ("fork", json!(m.fork.is_some())), ("to", json!(m.to)), ("root", m.legs.iter().find(|l| !l.theirs).map(|l| format!("{}:{}", l.agent, l.session)).into()), ("legs", m.legs.iter().map(|l| json!({"agent": l.agent, "session": l.session, "theirs": l.theirs, "model": l.model, "effort": l.effort, "speed": l.speed})).collect()), ("live", json!(self.agent().live(self))), ("end", json!(m.end)), ("line", if i.talk.idle() { json!(m.line) } else { json!(i.talk.line()) }), ("rev", json!(REV.fetch_add(1, Ordering::Relaxed)))] { v[k] = x; }
        v
    }
    /// A view opens it: everything at once, later changes come as patches on the same topic. `early`: what was said before the part that is here.
    fn show(&self, client: &Client, limit: usize, early: &[Value]) {
        let mut i = self.lock();
        (i.limit, i.used) = (limit, Instant::now());
        client.renew(&self.topic(), json!({"ev": self.topic(), "data": self.snapshot(&i, early)}));
    }
    fn snapshot(&self, i: &Inner, early: &[Value]) -> Value {
        let from = (early.len() + i.talk.items().len()).saturating_sub(i.limit);
        let items: Vec<&Value> = early.iter().chain(i.talk.items()).skip(from).collect();
        // How many there are on the disk alone nobody has counted yet: at least one.
        json!({"snapshot": {"state": self.state(i), "items": items, "older": from + (i.cut && early.is_empty()) as usize, "paged": true}})
    }
    /// A title the agent made up: the person's own stays.
    pub fn name(&self, title: &str) {
        let mut i = self.lock();
        if i.meta.named || i.meta.title == title { return }
        i.meta.title = title.into();
        self.tell(&mut i);
    }
    /// The turn is over and the agent free: the next message of the queue goes.
    fn next(self: &Arc<Self>) {
        if self.engaged() { return }
        let q = { let i = self.lock(); i.talk.queue.first().filter(|_| i.talk.idle()).cloned() };
        let (Some(all), Some(q)) = (self.all.upgrade(), q) else { return };
        let me = self.clone();
        tokio::spawn(async move {
            // It left the queue only if it's on the screen: else it waits there, and the person knows why.
            if let Err(e) = all.queued(&me, q["id"].as_str().unwrap_or(""), true).await { me.with(|t| if t.waits(q["id"].as_str().unwrap_or("")) { t.note("error", &format!("{e:#}")) }); }
        });
    }
}
fn there(cwd: &str) -> Result<()> {
    if !std::path::Path::new(cwd).is_dir() { bail!(said!("The folder {0} is gone", cwd)) }
    Ok(())
}
fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_owned)).collect()
}
/// The person cleared the conversation: a new one in the same place.
pub fn cleared() -> Value { json!({"id": "cleared", "kind": "note", "text": tr!("The conversation starts anew. The previous one is in the search")}) }
fn some_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()[..12].into()
}

pub struct Chats {
    pub workspaces: Workspaces,
    hub: Arc<Hub>,
    file: PathBuf,
    map: Mutex<HashMap<String, Arc<Chat>>>,
    agents: Vec<(&'static str, Arc<dyn Agent>)>,
    catalog: Arc<Catalog>,
    /// One bounded read-ahead buffer shared by all history readers.
    history: Mutex<Option<Arc<outline::History>>>,
    /// An agent started while the first message is being written, and what it was started with.
    spare: Mutex<Option<(String, Arc<Chat>)>>,
    /// Which of them is wanted: they may be ready in another order.
    wanted: AtomicU64,
    asked: AtomicBool,
    /// Chats whose change the list hasn't told yet.
    news: Mutex<HashSet<String>>,
    saving: Mutex<bool>,
    me: std::sync::Weak<Chats>,
}

impl Chats {
    pub fn new(hub: Arc<Hub>, dir: PathBuf, catalog: Arc<Catalog>, agents: Vec<(&'static str, Arc<dyn Agent>)>) -> Arc<Self> {
        let file = dir.join("chats.json");
        let metas = std::fs::read(&file).map(|s| {
            let (l, bad) = readable(&s);
            // Not ours to lose: the whole file is put aside as it was, and the rest of it goes on.
            if bad > 0 {
                eprintln!("chats.json: {bad} unreadable");
                let _ = std::fs::copy(&file, dir.join(format!("chats.broken-{}.json", now())));
            }
            l
        }).unwrap_or_default();
        let all = Arc::new_cyclic(|me| Self { workspaces: Workspaces::new(dir.join("workspaces.json"), hub.clone()), hub, file, map: Mutex::default(), agents, catalog, history: Mutex::default(), spare: Mutex::default(), wanted: AtomicU64::new(0), asked: AtomicBool::new(false), news: Mutex::default(), saving: Mutex::new(false), me: me.clone() });
        for mut m in metas {
            if m.made == 0 { m.made = now(); }
            if let Some(from) = m.copy() {
                // Put away before anything was said in it.
                if m.closed > 0 { continue }
                // Its draft is kept by its id, for as long as there is something to copy.
                if now().saturating_sub(m.made) > COPY || !all.agent(&m.agent).is_ok_and(|a| a.has(from)) { continue }
            // Opened and never spoken in: there is no session behind it, only a name.
            } else if m.end.is_empty() && m.legs.is_empty() && m.past.is_empty() && m.agent == "claude" && m.session.as_deref().and_then(history::claude_file).is_none() { continue }
            // The daemon went in the middle of a turn: the person has to know that nobody finished it.
            if m.end == "working" { (m.end, m.line) = ("error".into(), tr!("Interrupted: the engine restarted").into()); }
            if let Err(e) = all.make(m).map(|c| all.insert(c)) { eprintln!("chats.json: {e}"); }
        }
        all.settle();
        let me = Arc::downgrade(&all);
        tokio::spawn(async move {
            let _ = tokio::task::spawn_blocking(attach::tidy).await;
            loop {
                tokio::time::sleep(Duration::from_secs(60)).await;
                let Some(all) = me.upgrade() else { return };
                all.rest(REST);
            }
        });
        all
    }
    /// An agent nobody has used for a while gives its memory back, and so does the conversation: both are on disk.
    /// However many chats were opened, only the last few keep an agent ready.
    fn rest(&self, after: Duration) {
        self.history.lock().unwrap().take_if(|h| h.expired());
        let mut idle: Vec<_> = self.each().into_iter().filter_map(|c| { let i = c.lock(); let used = i.used; let q = i.talk.quiet(); drop(i); q.then_some((used, c)) }).collect();
        idle.sort_by_key(|(used, _)| std::cmp::Reverse(*used));
        let mut ready = 0;
        for (used, c) in idle {
            let old = used.elapsed() > after;
            if c.agent().live(&c) {
                ready += 1;
                if old || ready > READY {
                    tokio::spawn(async move {
                        // A message sent right now waits until it has let go of the session.
                        let Ok(_one) = c.op.try_lock() else { return };
                        if c.lock().talk.quiet() { let _ = c.agent().leave(&c).await; }
                    });
                }
            } else if old && !self.hub.watched(&c.topic()) {
                let mut i = c.lock();
                if i.loaded && (i.meta.session.is_some() || !i.meta.legs.is_empty()) { i.talk.load(vec![], vec![]); i.loaded = false; i.history = Arc::new(()); }
            }
        }
    }
    fn agent(&self, name: &str) -> Result<Arc<dyn Agent>> {
        self.agents.iter().find(|a| a.0 == name).map(|a| a.1.clone()).with_context(|| said!("The agent {0} isn't supported yet", name))
    }
    fn insert(&self, c: Arc<Chat>) -> Arc<Chat> {
        self.map.lock().unwrap().insert(c.id.clone(), c.clone());
        c
    }
    fn make(&self, meta: Meta) -> Result<Arc<Chat>> {
        let mut talk = Talk::new(meta.updated);
        talk.queue = meta.queue.clone();
        // One that is new has no past to read.
        let loaded = meta.session.is_none() && meta.fork.is_none() && meta.legs.is_empty();
        if loaded && !meta.past.is_empty() { talk.load(vec![cleared()], vec![]); }
        Ok(Arc::new(Chat {
            id: meta.id.clone(), agent: RwLock::new(self.agent(&meta.agent)?), claude: Default::default(), acp: Default::default(), op: Default::default(), hub: self.hub.clone(), all: self.me.clone(),
            inner: Mutex::new(Inner { talk, meta, loaded, cut: false, history: Arc::new(()), used: Instant::now(), limit: 200, told: None, undone: None, scheduled: false }),
        }))
    }
    fn each(&self) -> Vec<Arc<Chat>> {
        self.map.lock().unwrap().values().cloned().collect()
    }
    pub fn get(&self, id: &str) -> Result<Arc<Chat>> {
        self.map.lock().unwrap().get(id).cloned().context(said!("There is no such chat"))
    }
    /// Sessions that are chats of ours, or were.
    pub fn sessions(&self) -> HashSet<String> {
        self.each().iter().flat_map(|c| c.lock().meta.own().cloned().collect::<Vec<_>>()).collect()
    }
    pub fn list(&self) -> Value {
        let mut v: Vec<Value> = self.each().iter().map(|c| c.state(&c.lock())).collect();
        v.sort_by_key(|c| std::cmp::Reverse(c["updated"].as_u64()));
        v.into()
    }
    /// The list tells a chat's change soon and alone: with many agents at work it changes many times a second, and every part of the window follows it.
    fn mention(&self, id: &str) {
        let mut news = self.news.lock().unwrap();
        let told = !news.is_empty();
        news.insert(id.into());
        if told { return }
        let me = self.me.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(60)).await;
            let Some(all) = me.upgrade() else { return };
            let ids = std::mem::take(&mut *all.news.lock().unwrap());
            // A spare one isn't in the list yet.
            for c in ids.iter().filter_map(|id| all.get(id).ok()) {
                let i = c.lock();
                all.hub.publish("chats", Some(&c.id), json!({"one": c.state(&i)}));
            }
        });
    }
    /// Called with the request gate closed. Include internal deliveries between
    /// turns, but a message parked after Stop must not hold an upgrade forever.
    pub fn can_retire(&self) -> bool {
        self.each().iter().all(|c| {
            let Ok(_one) = c.op.try_lock() else { return false };
            if c.due() { return false }
            let i = c.lock();
            i.talk.at_rest() && (i.talk.queue.is_empty() || matches!(i.meta.end.as_str(), "error" | "stopped"))
        })
    }

    pub fn save(&self) {
        // The last to write has the newest. What ends because the daemon does was cut off: that's already written.
        let over = self.saving.lock().unwrap();
        if *over { return }
        let metas: Vec<Meta> = self.each().iter().map(|c| { let i = c.lock(); Meta { queue: i.talk.owed(), ..i.meta.clone() } }).filter(|m| m.session.is_some() || m.fork.is_some() || !m.legs.is_empty() || !m.past.is_empty()).collect();
        if let Err(e) = serde_json::to_string_pretty(&metas).map_err(Into::into).and_then(|s| crate::cache::write_down(&self.file, s)) {
            eprintln!("save chats: {e}");
        }
    }
    /// What the agents offer, and what the person set them to use.
    pub fn catalog(&self) -> Value {
        // The list of models changes with the CLI: asked once in a run of the daemon. A server tells it by itself.
        if !self.asked.swap(true, Ordering::Relaxed) {
            for (name, a) in self.agents.iter().filter(|a| a.1.solo() && !a.1.heavy()).cloned() {
                tokio::spawn(async move { if let Err(e) = a.commands(&crate::home().to_string_lossy()).await { eprintln!("{name}: {e:#}") } });
            }
        }
        self.catalog.read()
    }
    /// A person chose an agent, or a model of it: what it offers may have changed since.
    pub async fn look(&self, agent: &str, model: Option<&str>) -> Result<()> { self.agent(agent)?.look(model).await }
    /// The sessions the agents themselves remember, each asked at the same time.
    pub async fn found(&self) -> Vec<Value> {
        futures_util::future::join_all(self.agents.iter().map(|a| a.1.found())).await.into_iter().flat_map(|l| l.unwrap_or_default()).collect()
    }
    /// The chats of agents that keep no list of their own on the disk, as the list of threads has them.
    pub fn rows(&self) -> Vec<Value> {
        self.each().iter().filter(|c| c.agent().heavy()).filter_map(|c| { let i = c.lock(); let m = &i.meta; Some(json!({"agent": m.agent, "session": m.session.as_ref()?, "cwd": m.cwd, "project": m.project, "title": m.title, "updated": m.updated})) }).collect()
    }
    /// Slash commands of Claude or skills of Codex in a folder.
    pub async fn commands(&self, agent: &str, cwd: &str) -> Result<Value> {
        self.agent(agent)?.commands(cwd).await
    }

    /// A new chat, or the one that already has `session`. It joins the open threads unless `open` is false; a number there is its place among them.
    pub fn create(&self, a: &Value) -> Result<Arc<Chat>> {
        let workspace = workspaces::reference(&a["workspace"])?;
        let session = a["session"].as_str().filter(|s| !s.is_empty());
        if let Some(c) = session.and_then(|s| self.each().into_iter().find(|c| { let m = &c.lock().meta; m.session.as_deref() == Some(s) || m.legs.iter().any(|l| !l.theirs && l.session == s) })) {
            c.check_workspace(a)?;
            if a["open"] != false { self.open_up(&c); }
            return Ok(c);
        }
        if session.is_some_and(|s| self.each().iter().any(|c| {
            let i = c.lock();
            i.meta.workspace.is_some() && i.meta.past.iter().any(|x| x == s)
        })) { bail!(workspaces::incompatible()) }
        let mut meta = Self::meta(a)?;
        if let Some(r) = workspace {
            if session.is_some() || meta.fork.is_some() || a["of"].is_string() || a["tree"].is_string() { bail!(workspaces::incompatible()) }
            let w = self.workspaces.resolve(&r)?;
            if meta.cwd != w.cwd()? { bail!(workspaces::stale()) }
            self.agent(&meta.agent)?.workspace(meta.mode.as_deref())?;
            meta.workspace = Some(r);
        }
        if let Some(fork) = meta.fork.as_deref()
            && self.each().iter().any(|c| { let i = c.lock(); i.meta.workspace.is_some() && (i.meta.session.as_deref() == Some(fork) || i.meta.past.iter().any(|x| x == fork)) }) {
            bail!(workspaces::incompatible())
        }
        // A copy of a chat that more than one agent had: `leg` says whose part it ends in.
        if let Some(of) = a["of"].as_str().and_then(|id| self.get(id).ok()) {
            let of = of.lock().meta.clone();
            if of.workspace.is_some() { bail!(workspaces::incompatible()) }
            if !of.legs.is_empty() && let Some(c) = of.copied(a["leg"].as_u64().map_or(of.legs.len(), |n| n as usize), meta.before.take()) {
                meta = Meta { id: meta.id, project: meta.project, cwd: meta.cwd, title: meta.title, made: meta.made, open: meta.open, updated: meta.updated, ..c };
            }
        }
        // What was said in a folder that is gone can still be read.
        if session.is_none() { there(&meta.cwd)?; }
        let c = self.make(meta)?;
        let key = Self::key(&c.lock().meta);
        // One still on its way comes too late.
        self.wanted.fetch_add(1, Ordering::Relaxed);
        let spare = { let mut s = self.spare.lock().unwrap(); if s.as_ref().is_some_and(|(k, _)| *k == key) { s.take() } else { None } };
        let c = self.insert(match spare { Some((_, x)) => { let m = c.lock().meta.clone(); let mut i = x.lock(); (i.meta.title, i.meta.open, i.meta.made, i.meta.updated) = (m.title, m.open, m.made, m.updated); drop(i); x } None => c });
        self.save();
        self.mention(&c.id);
        Ok(c)
    }
    fn meta(a: &Value) -> Result<Meta> {
        let s = |k: &str| a[k].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
        let (agent, cwd) = (s("agent").context("agent")?, s("cwd").context("cwd")?);
        Ok(Meta {
            id: some_id(), project: history::project_of(&cwd), agent, cwd, session: s("session"), title: s("title").unwrap_or_default(),
            model: s("model"), effort: s("effort"), speed: s("speed"), mode: s("mode"), fork: s("fork"), before: s("before"), made: now(), open: if a["open"] == false { 0 } else { a["open"].as_u64().filter(|n| *n > 0).unwrap_or_else(now) }, updated: a["updated"].as_u64().unwrap_or_else(now), ..Default::default()
        })
    }
    /// A started agent fits another chat only if everything it was started with is the same.
    fn key(m: &Meta) -> String {
        json!([m.agent, m.cwd, m.workspace, m.model, m.effort, m.speed, m.mode, m.session, m.fork, m.before]).to_string()
    }
    /// The person began to write: an agent of its own takes a second or two to start, so it starts now.
    pub async fn prepare(&self, a: &Value) -> Result<()> {
        if let Some(r) = workspaces::reference(&a["workspace"])? {
            self.wanted.fetch_add(1, Ordering::Relaxed);
            drop(self.spare.lock().unwrap().take());
            let w = self.workspaces.resolve(&r)?;
            if a["cwd"] != w.cwd()? { bail!(workspaces::stale()) }
            self.agent(a["agent"].as_str().unwrap_or(""))?.workspace(a["mode"].as_str())?;
            return Ok(())
        }
        let c = self.make(Self::meta(&json!({"agent": a["agent"], "cwd": a["cwd"], "model": a["model"], "effort": a["effort"], "speed": a["speed"], "mode": a["mode"]}))?)?;
        let key = Self::key(&c.lock().meta);
        if !c.agent().solo() || self.spare.lock().unwrap().as_ref().is_some_and(|(k, c)| *k == key && c.agent().live(c)) { return Ok(()) }
        let n = self.wanted.fetch_add(1, Ordering::Relaxed) + 1;
        // Nobody will want the last one: it ends here.
        drop(self.spare.lock().unwrap().take());
        self.ready(&c).await?;
        let last = Arc::downgrade(&c);
        {
            let mut spare = self.spare.lock().unwrap();
            if self.wanted.load(Ordering::Relaxed) != n { return Ok(()) }
            *spare = Some((key, c));
        }
        let me = self.me.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(300)).await;
            let Some(me) = me.upgrade() else { return };
            let mut s = me.spare.lock().unwrap();
            if s.as_ref().is_some_and(|(_, x)| std::ptr::eq(Arc::as_ptr(x), last.as_ptr())) { *s = None; }
        });
        Ok(())
    }

    /// Reads the past from disk the first time a chat is opened, and again when a terminal went on with it.
    pub async fn load(&self, c: &Arc<Chat>) -> Result<()> {
        let _one = c.op.lock().await;
        self.fill(c).await
    }
    /// With `op` held.
    async fn fill(&self, c: &Arc<Chat>) -> Result<()> {
        let loaded = { let i = c.lock(); if i.loaded && !i.talk.idle() { return Ok(()) } i.loaded };
        let Some(mut past) = c.agent().past(c, loaded).await? else { return Ok(()) };
        let meta = c.lock().meta.clone();
        self.join(&meta, &mut past, false).await;
        let mut i = c.lock();
        // What is here may be only a word about a trouble.
        if loaded || i.talk.items().is_empty() || !past.items.is_empty() {
            i.talk.load(past.items, past.plan);
            if let Some(e) = i.meta.broke(i.talk.items()) { i.talk.put(e); }
        }
        (i.loaded, i.cut, i.history) = (true, past.cut, Arc::new(()));
        self.hub.renew(&c.topic(), c.snapshot(&i, &[]));
        Ok(())
    }
    pub async fn show(&self, c: &Arc<Chat>, client: &Client, limit: usize) {
        let more = { let i = c.lock(); i.cut && limit > i.talk.items().len() };
        let early = if more { self.early(c).await.unwrap_or_else(|e| { eprintln!("{e:#}"); vec![] }) } else { vec![] };
        c.show(client, limit, &early);
    }
    /// What was said before the part that is here. Only history paging
    /// caches a small interval of this journal.
    async fn early(&self, c: &Arc<Chat>) -> Result<Vec<Value>> {
        let (mut p, meta) = (Past { items: c.agent().whole(c).await?, ..Past::default() }, c.lock().meta.clone());
        self.join(&meta, &mut p, true).await;
        // Finding the boundary and dropping large tool outputs must not
        // hold the conversation lock while the agent is writing.
        let first = c.lock().talk.items().first().map(|f| f["id"].clone());
        Ok(tokio::task::spawn_blocking(move || {
            let mut all = p.items;
            let n = first.and_then(|id| all.iter().position(|x| x["id"] == id)).unwrap_or(0);
            all.truncate(n);
            all
        }).await?)
    }
    /// Starts the agent ahead of the first message, so it answers sooner.
    pub async fn warm(&self, c: &Arc<Chat>) -> Result<()> {
        let _one = c.op.lock().await;
        self.ready(c).await
    }
    async fn ready(&self, c: &Arc<Chat>) -> Result<()> {
        let cwd = c.lock().meta.cwd.clone();
        there(&cwd)?;
        c.agent().ready(c).await
    }

    /// `instead`: the person went back to this message of theirs and wrote it anew.
    pub async fn send(&self, c: &Arc<Chat>, text: &str, files: &[String], instead: Option<&str>) -> Result<()> {
        if text.trim().is_empty() && files.is_empty() { return Ok(()) }
        self.open()?;
        c.check_message(files)?;
        if text.trim() == COMPACT && instead.is_none() && c.with(|t| t.wait(waiting(COMPACT))) { self.save(); return Ok(()) }
        let _one = c.op.lock().await;
        if let Some(id) = instead { c.check_message(files)?; self.rewind(c, id).await?; }
        // It's for the next agent, and the one before isn't through.
        else if c.engaged() {
            c.with(|t| t.park(json!({"id": uuid::Uuid::new_v4().to_string(), "text": text, "files": files})));
            self.save();
            return Ok(())
        }
        self.sending(c, text, files, None).await
    }
    /// With `op` held. `waited`: the message's id in the queue, which it leaves only for the screen.
    async fn sending(&self, c: &Arc<Chat>, text: &str, files: &[String], waited: Option<&str>) -> Result<()> {
        c.check_message(files)?;
        // What is on the screen has to be all that the agent knows.
        self.fill(c).await?;
        let undone = c.lock().undone.take();
        if text.trim() != COMPACT { self.take_over(c, undone).await?; } else if c.lock().meta.new_here() { bail!(said!("Nothing to compact yet: this agent hasn't been told anything")) }
        if text.trim() == COMPACT && c.agent().compact(c).await? {
            c.with(|t| { if let Some(q) = waited { t.unqueue(q); } });
            return Ok(())
        }
        self.ready(c).await?;
        // Whatever is said in a thread, it's open.
        self.open_up(c);
        {
            let mut i = c.lock();
            (i.loaded, i.used, i.meta.updated, i.meta.end) = (true, Instant::now(), now(), "working".into());
            if i.meta.title.is_empty() {
                i.meta.title = tools::clip(plain(text).trim().lines().next().filter(|l| !l.is_empty()).unwrap_or(tr!("Files")), 60);
            }
        }
        let (shown, id) = (attach::split(&attach::join(text, files)), uuid::Uuid::new_v4().to_string());
        let leg = c.lock().meta.legs.len();
        let before = if c.lock().meta.new_here() { Some(self.told_before(c).await?) } else { None };
        if before.is_some() { c.lock().meta.since = Some(id.clone()); }
        let mid = c.with(|t| {
            if let Some(q) = waited { t.unqueue(q); }
            // Its tasks are the new one's to list anew.
            if before.is_some() { t.plan.clear(); }
            let mid = t.said(&id, &shown);
            if leg > 0 { t.edit(&id, |i| i["leg"] = leg.into()); }
            mid
        });
        if !mid { c.lock().meta.asked = Some(id.clone()); }
        if let Err(e) = c.agent().send(c, Message { id: &id, text, files, mid, before: before.as_deref() }).await {
            if before.is_some() { c.lock().meta.since = None; }
            let back = waited.map(|q| json!({"id": q, "text": text, "files": files}));
            // It makes the conversation shorter just now: the message goes when that is over.
            if e.is::<crate::agent::NotNow>() && !c.lock().talk.idle() {
                c.with(|t| t.unsaid(&id, back.unwrap_or_else(|| json!({"id": id, "text": text, "files": files}))));
                return Ok(())
            }
            c.with(|t| { match back { Some(q) => t.unsaid(&id, q), None => t.taken(&id) } t.done(Some(problem(tr!("Not sent: {0}", e)))) });
            return Err(e);
        }
        self.save();
        Ok(())
    }
    /// Ends the turn and waits for its end.
    async fn halt(&self, c: &Arc<Chat>) -> Result<()> {
        if c.lock().talk.idle() { return Ok(()) }
        self.stop(c).await?;
        for _ in 0..100 { if c.lock().talk.idle() { return Ok(()) } tokio::time::sleep(Duration::from_millis(100)).await; }
        bail!(said!("The agent is still working. Stop it and send again"))
    }
    /// A waiting message, by the person's own hand: one for the next agent ends what the one before still does.
    pub async fn now(&self, c: &Arc<Chat>, id: &str) -> Result<Value> {
        if c.engaged() { self.halt(c).await?; }
        self.queued(c, id, true).await
    }
    /// Forgets a message and all that came after it. The files on disk stay as they are.
    async fn rewind(&self, c: &Arc<Chat>, id: &str) -> Result<()> {
        self.halt(c).await?;
        let item = { let i = c.lock(); i.talk.item(id).cloned().with_context(|| if i.cut { tr!("That message is too far back to return to. Make a copy of the chat up to it") } else { tr!("That message is already gone") })? };
        let leg = item["leg"].as_u64().unwrap_or(0) as usize;
        if leg < c.lock().meta.legs.len() { self.back_to(c, leg).await?; }
        // One that never got to its agent is only on the screen.
        if !c.lock().meta.new_here() { c.agent().back(c, &item).await?; }
        let mut i = c.lock();
        if i.meta.since.as_deref() == Some(id) { i.meta.since = None; }
        i.undone = Some(id.into());
        if let Some(n) = i.talk.place(id) { i.talk.cut(n); }
        self.hub.renew(&c.topic(), c.snapshot(&i, &[]));
        Ok(())
    }
    /// A clean session in the same row. Never interrupt a job or carry a pending message across the boundary.
    pub async fn clear(&self, c: &Arc<Chat>) -> Result<()> {
        self.open()?;
        let _one = c.op.lock().await;
        {
            let i = c.lock();
            if !i.talk.quiet() || !i.talk.owed().is_empty() { bail!(said!("Finish pending work and empty the queue before clearing the conversation")) }
            if i.meta.session.is_none() && i.meta.fork.is_none() && i.meta.legs.is_empty() { bail!(said!("The chat is still empty")) }
        }
        c.agent().leave(c).await?;
        {
            let mut i = c.lock();
            let m = &mut i.meta;
            let old = m.session.take();
            m.retire(old);
            m.end.clear();
            m.line.clear();
            m.asked = None;
            m.updated = now();
            (i.loaded, i.cut, i.history, i.undone) = (true, false, Arc::new(()), None);
        }
        c.with(|t| { t.gone(); t.model = None; t.anew(cleared()); });
        self.save();
        Ok(())
    }
    /// After the turn that goes on: an agent told to do it now would drop its work.
    pub async fn compact(&self, c: &Arc<Chat>) -> Result<()> { self.later(c, COMPACT, &[]).await }
    /// The message waits for the end of the turn, or goes now if there's none.
    pub async fn later(&self, c: &Arc<Chat>, text: &str, files: &[String]) -> Result<()> {
        self.open()?;
        c.check_message(files)?;
        if c.with(|t| t.wait(json!({"id": uuid::Uuid::new_v4().to_string(), "text": text, "files": files}))) {
            // It's accepted once nothing can lose it.
            self.save();
            return Ok(())
        }
        self.send(c, text, files, None).await
    }
    /// A waiting message: sent now, or taken out to edit it or to drop it.
    pub async fn queued(&self, c: &Arc<Chat>, id: &str, now: bool) -> Result<Value> {
        if !now { return c.with(|t| t.unqueue(id)).context(said!("Already sent")) }
        self.open()?;
        let _one = c.op.lock().await;
        let q = c.lock().talk.queue.iter().find(|q| q["id"] == id).cloned().context(said!("Already sent"))?;
        self.sending(c, q["text"].as_str().unwrap_or(""), &strings(&q["files"]), Some(id)).await?;
        Ok(q)
    }
    /// A sub-agent or a background command: what it printed, or its end.
    pub async fn job(&self, c: &Arc<Chat>, id: &str, stop: bool) -> Result<Value> {
        let job = c.lock().talk.jobs().iter().find(|j| j["id"] == id).cloned().context(said!("Already finished"))?;
        if stop { return c.agent().stop_job(c, &job).await.map(|_| Value::Null) }
        let text = match job["file"].as_str() {
            Some(f) => { let f = PathBuf::from(f); tokio::task::spawn_blocking(move || history::tail(&f, 24_000)).await?.unwrap_or_default() }
            None => c.lock().talk.item(job["item"].as_str().unwrap_or("")).and_then(|i| i["tool"]["out"].as_str().map(str::to_owned)).unwrap_or_default(),
        };
        Ok(json!({"text": text}))
    }
    /// Where a text occurs in the whole conversation, loaded in a view or not: [{id, from_end}]
    pub async fn find(&self, c: &Arc<Chat>, q: &str) -> Result<Value> {
        let q = q.to_lowercase();
        if q.trim().is_empty() { return Ok(json!([])) }
        // A copy: reading megabytes takes a while, and the agent goes on writing.
        let (items, cut) = { let i = c.lock(); (i.talk.items().to_vec(), i.cut) };
        let early = if cut { self.early(c).await? } else { vec![] };
        Ok(tokio::task::spawn_blocking(move || {
            let has = |v: &Value| v.as_str().is_some_and(|s| s.to_lowercase().contains(&q));
            let all = early.len() + items.len();
            early.iter().chain(&items).enumerate().filter(|(_, x)| has(&x["text"]) || has(&x["tool"]["title"]) || has(&x["tool"]["detail"]) || has(&x["tool"]["out"])).map(|(n, x)| json!({"id": x["id"], "from_end": all - n})).collect()
        }).await?)
    }

    pub async fn stop(&self, c: &Arc<Chat>) -> Result<()> {
        // No turn to stop, only a sub-agent that asks: it hears a no.
        let asks: Vec<Value> = { let i = c.lock(); if i.talk.between() { i.talk.asks.iter().map(|a| json!({"ask": a["id"], "choice": "deny"})).collect() } else { vec![] } };
        if !asks.is_empty() {
            for a in &asks { self.answer(c, a).await?; }
            return Ok(())
        }
        c.agent().stop(c).await
    }
    pub async fn answer(&self, c: &Arc<Chat>, a: &Value) -> Result<()> {
        let ask = c.with(|t| t.unask(a["ask"].as_str().unwrap_or(""))).context(said!("This question has been answered"))?;
        c.agent().answer(c, &ask, a)?;
        // A bare no would leave it guessing.
        match a["message"].as_str().filter(|m| a["choice"] == "deny" && !m.trim().is_empty() && !c.agent().hears_why()) {
            // To the one that asked, whoever is chosen to go on.
            Some(why) => { let _one = c.op.lock().await; self.sending(c, why, &[], None).await }
            None => Ok(()),
        }
    }
    pub fn set(&self, c: &Arc<Chat>, a: &Value) -> Result<()> {
        let mut go = false;
        {
            let mut i = c.lock();
            let v = |k: &str| a.get(k).map(|v| v.as_str().filter(|s| !s.is_empty()).map(str::to_owned));
            if i.meta.workspace.is_some() && (v("agent").is_some_and(|x| x.as_ref() != Some(&i.meta.agent))
                || v("mode").is_some_and(|x| x != i.meta.mode)) { bail!(workspaces::incompatible()) }
            if let Some(Some(t)) = v("title") { (i.meta.title, i.meta.named) = (t, true); }
            // Another agent takes over with the next message; until then nothing of the one of now changes.
            if let Some(Some(agent)) = v("agent").filter(|a| a.as_ref() != Some(&i.meta.agent)) {
                self.agent(&agent)?;
                let was = i.meta.to.take().filter(|t| t.agent == agent).unwrap_or_else(|| {
                    // One that comes back works as it did here.
                    let l = i.meta.legs.iter().rev().find(|l| l.agent == agent && !l.theirs);
                    Next { model: l.and_then(|l| l.model.clone()), effort: l.and_then(|l| l.effort.clone()), speed: l.and_then(|l| l.speed.clone()), agent }
                });
                i.meta.to = Some(Next { model: v("model").unwrap_or(was.model), effort: v("effort").unwrap_or(was.effort), speed: v("speed").unwrap_or(was.speed), agent: was.agent });
            } else {
                if v("agent").is_some() { go = i.meta.to.take().is_some() && i.meta.end == "ok"; }
                if let Some(m) = v("model") { i.meta.model = m; }
                if let Some(m) = v("effort") { i.meta.effort = m; }
                if let Some(m) = v("speed") { i.meta.speed = m; }
            }
            if let Some(m) = v("mode") {
                if m.as_deref() == Some("plan") && i.meta.mode != m { i.meta.unplanned = i.meta.mode.take(); }
                i.meta.mode = m;
            }
            c.tell(&mut i);
        }
        self.save();
        // What waited for the other one goes to this one.
        if go { c.next(); }
        Ok(())
    }
    /// A changed map is a new trust boundary. History stays in the original chat.
    pub async fn revise(&self, v: &Value, remove: bool) -> Result<Value> {
        let r = workspaces::reference(&v["workspace"])?.context(workspaces::stale())?;
        let change = self.workspaces.begin(r.clone(), (!remove).then_some(v))?;
        for c in self.each() {
            if !c.lock().meta.workspace.as_ref().is_some_and(|x| x.id == r.id && x.revision == r.revision) { continue }
            let _one = c.op.lock().await;
            self.halt(&c).await?;
            c.agent().retire(&c).await?;
        }
        change.commit()
    }
    /// Lets go of the conversation, so that a terminal can go on with it. The chat stays known.
    pub async fn release(&self, c: &Arc<Chat>) -> Result<Value> {
        if c.lock().meta.workspace.is_some() {
            bail!(said!("A terminal cannot continue this workspace chat with its current permissions"))
        }
        let _one = c.op.lock().await;
        if !c.lock().talk.idle() { let _ = c.agent().stop(c).await; }
        c.agent().leave(c).await?;
        c.with(|t| { t.gone(); if !t.idle() { t.stopped = true; t.done(None) } });
        let kept = c.agent().kept(c).await?;
        let i = c.lock();
        if !kept && (!i.talk.items().is_empty() || !i.meta.end.is_empty() || i.meta.fork.is_some()) {
            bail!(said!("Nothing to continue in a terminal yet: this conversation isn't on disk. Send a message in it"));
        }
        Ok(json!({"session": i.meta.session.as_ref().filter(|_| kept)}))
    }
    /// What is accepted after the end would be lost.
    fn open(&self) -> Result<()> {
        if *self.saving.lock().unwrap() { bail!(said!("The engine is restarting. Send again in a few seconds")) }
        Ok(())
    }
    pub async fn shutdown(&self) {
        self.save();
        *self.saving.lock().unwrap() = true;
        let spare = self.spare.lock().unwrap().take().map(|(_, c)| c);
        let chats: Vec<_> = self.each().into_iter().chain(spare).collect();
        futures_util::future::join_all(self.agents.iter().map(async |(_, a)| {
            let own: Vec<_> = chats.iter().filter(|c| Arc::ptr_eq(&c.agent(), a)).cloned().collect();
            let _ = a.close(&own).await;
        })).await;
    }
}

/// The word that makes a conversation shorter, whichever agent it is.
const COMPACT: &str = "/compact";
fn waiting(text: &str) -> Value { json!({"id": uuid::Uuid::new_v4().to_string(), "text": text, "files": []}) }
/// The chats that can be read, and how many can't: one of them must not take the others with it.
fn readable(s: &[u8]) -> (Vec<Meta>, usize) {
    match serde_json::from_slice::<Vec<Value>>(s) {
        Ok(l) => { let n = l.len(); let l: Vec<Meta> = l.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect(); let bad = n - l.len(); (l, bad) }
        Err(_) => (vec![], 1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::Fut;
    /// An agent that does as the test says.
    #[derive(Default)]
    pub(super) struct Script { pub said: Mutex<Vec<(String, bool)>>, pub broken: AtomicBool, pub live: Mutex<HashSet<String>>, left: AtomicU64, slow: AtomicU64,
        /// What is on the disk, and how much of it is too far from the end.
        pub disk: Mutex<Vec<Value>>, far: AtomicU64, reads: AtomicU64,
        /// The same for each session, once it `writes`; and what came in front of each message.
        pub files: Mutex<HashMap<String, Vec<Value>>>, pub writes: AtomicBool, pub before: Mutex<Vec<Option<String>>> }
    impl Agent for Script {
        fn solo(&self) -> bool { true }
        fn live(&self, c: &Chat) -> bool { self.live.lock().unwrap().contains(&c.id) }
        fn ready<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> {
            Box::pin(async move {
                tokio::time::sleep(Duration::from_millis(self.slow.swap(0, Ordering::Relaxed))).await;
                if self.broken.load(Ordering::Relaxed) { bail!("не запустился") }
                self.live.lock().unwrap().insert(c.id.clone());
                let n = c.lock().meta.legs.len();
                c.lock().meta.session.get_or_insert_with(|| format!("s{}{}", c.id, "+".repeat(n)));
                Ok(())
            })
        }
        fn send<'a>(&'a self, c: &'a Arc<Chat>, m: Message<'a>) -> Fut<'a> {
            self.said.lock().unwrap().push((m.text.into(), m.mid));
            self.before.lock().unwrap().push(m.before.map(str::to_owned));
            if self.writes.load(Ordering::Relaxed) { self.files.lock().unwrap().entry(c.lock().meta.session.clone().unwrap()).or_default().push(json!({"id": m.id, "kind": "user", "text": m.text})); }
            Box::pin(async { Ok(()) })
        }
        fn stop<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> { Box::pin(async move { c.with(|t| { t.stopped = true; t.done(None) }); Ok(()) }) }
        fn answer(&self, _: &Arc<Chat>, _: &Value, _: &Value) -> Result<()> { Ok(()) }
        fn back<'a>(&'a self, _: &'a Arc<Chat>, _: &'a Value) -> Fut<'a> { Box::pin(async { Ok(()) }) }
        fn read<'a>(&'a self, session: &'a str, _: &'a str, _: bool) -> Fut<'a, Past> { Box::pin(async move { Ok(Past { items: self.files.lock().unwrap().get(session).cloned().unwrap_or_default(), ..Past::default() }) }) }
        fn past<'a>(&'a self, c: &'a Arc<Chat>, loaded: bool) -> Fut<'a, Option<Past>> {
            if self.writes.load(Ordering::Relaxed) {
                return Box::pin(async move {
                    if loaded { return Ok(None) }
                    let m = c.lock().meta.clone();
                    let mut p = self.read(m.session.as_deref().or(m.fork.as_deref()).unwrap_or(""), "", true).await?;
                    if m.session.is_none() { p = p.until(m.before.as_deref()); }
                    Ok(Some(p))
                })
            }
            let far = self.far.load(Ordering::Relaxed) as usize;
            Box::pin(async move { Ok((!loaded).then(|| Past { items: self.disk.lock().unwrap()[far..].to_vec(), plan: vec![], cut: far > 0 })) })
        }
        fn whole<'a>(&'a self, _: &'a Arc<Chat>) -> Fut<'a, Vec<Value>> {
            self.reads.fetch_add(1, Ordering::Relaxed);
            Box::pin(async { Ok(self.disk.lock().unwrap().clone()) })
        }
        fn kept<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a, bool> { Box::pin(async { Ok(c.lock().meta.session.is_some() && !self.disk.lock().unwrap().is_empty()) }) }
        fn has(&self, session: &str) -> bool { session == "there" || self.files.lock().unwrap().contains_key(session) }
        fn stop_job<'a>(&'a self, _: &'a Arc<Chat>, _: &'a Value) -> Fut<'a> { Box::pin(async { Ok(()) }) }
        fn leave<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> { self.live.lock().unwrap().remove(&c.id); self.left.fetch_add(1, Ordering::Relaxed); Box::pin(async { Ok(()) }) }
        fn commands<'a>(&'a self, _: &'a str) -> Fut<'a, Value> { Box::pin(async { Ok(json!([])) }) }
        fn close<'a>(&'a self, _: &'a [Arc<Chat>]) -> Fut<'a> { Box::pin(async { Ok(()) }) }
    }
    pub(super) struct Bench { pub all: Arc<Chats>, pub agent: Arc<Script>, pub other: Arc<Script>, hub: Arc<Hub>, _dir: tempfile::TempDir }
    pub(super) fn bench() -> Bench {
        let (dir, hub, agent, other) = (tempfile::tempdir().unwrap(), Arc::new(Hub::default()), Arc::new(Script::default()), Arc::new(Script::default()));
        let catalog = Catalog::new(hub.clone(), dir.path().join("catalog.json"), vec![]);
        Bench { all: Chats::new(hub.clone(), dir.path().into(), catalog, vec![("claude", agent.clone()), ("codex", other.clone())]), agent, other, hub, _dir: dir }
    }
    #[tokio::test]
    async fn releasing_a_workspace_never_detaches_its_agent() {
        let b = bench();
        let c = b.all.make(Meta {
            id: "test".into(), agent: "codex".into(), cwd: "/shop".into(), mode: Some("edits".into()),
            workspace: Some(Reference { id: "shop".into(), revision: 1, excluded:vec![] }), session: Some("there".into()),
            ..Default::default()
        }).unwrap();
        assert!(b.all.release(&c).await.is_err());
        assert_eq!(b.other.left.load(Ordering::Relaxed), 0);
        assert_eq!(c.lock().meta.session.as_deref(), Some("there"));
    }
    impl Bench {
        pub fn chat(&self) -> Arc<Chat> { self.all.create(&json!({"agent": "claude", "cwd": "/"})).unwrap() }
        pub fn said(&self) -> Vec<String> { self.agent.said.lock().unwrap().iter().map(|x| x.0.clone()).collect() }
    }
    impl Bench {
        /// The daemon again, on what the last one left.
        pub fn again(&self) -> Arc<Chats> {
            self.again_from(&self.all)
        }
        pub fn again_from(&self, last: &Chats) -> Arc<Chats> {
            last.save();
            Chats::new(self.hub.clone(), self._dir.path().into(), Catalog::new(self.hub.clone(), self._dir.path().join("catalog.json"), vec![]), vec![("claude", self.agent.clone()), ("codex", self.other.clone())])
        }
    }
    fn texts(c: &Chat) -> Vec<String> { c.lock().talk.items().iter().map(|i| i["text"].as_str().unwrap().to_owned()).collect() }
    fn old(n: usize) -> Vec<Value> { (0..n).map(|n| json!({"id": format!("o{n}"), "kind": if n % 2 == 0 { "user" } else { "text" }, "text": format!("старое {n}")})).collect() }
    pub(super) fn queue(c: &Chat) -> usize { c.lock().talk.queue.len() }
    pub(super) async fn soon(f: impl Fn() -> bool) { for _ in 0..200 { if f() { return } tokio::time::sleep(Duration::from_millis(10)).await; } panic!("not in 2 s"); }

    #[tokio::test]
    async fn the_list_knows_how_a_chat_ended_over_a_restart() {
        let b = bench();
        let (cut, done, let_go) = (b.chat(), b.chat(), b.chat());
        for c in [&cut, &done, &let_go] { b.all.send(c, "раз", &[], None).await.unwrap(); }
        done.with(|t| t.done(None));
        *b.agent.disk.lock().unwrap() = old(1);
        b.all.release(&let_go).await.unwrap();
        let opened = b.all.create(&json!({"agent": "claude", "cwd": "/", "session": "nowhere", "updated": 0})).unwrap();
        b.all.save();
        let again = b.again();
        let end = |c: &Chat| again.get(&c.id).map(|c| c.lock().meta.end.clone()).ok();
        assert_eq!((end(&cut).as_deref(), end(&done).as_deref(), end(&let_go).as_deref(), end(&opened)), (Some("error"), Some("ok"), Some("stopped"), None));
    }
    #[tokio::test]
    async fn the_queue_outlives_the_daemon_and_goes_when_asked() {
        let b = bench();
        let c = b.chat();
        b.all.send(&c, "раз", &[], None).await.unwrap();
        for t in ["два", "три"] { b.all.later(&c, t, &["/a.rs".into()]).await.unwrap(); }
        *b.agent.disk.lock().unwrap() = old(2);
        let again = b.again();
        let c = again.get(&c.id).unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!((queue(&c), b.said().len()), (2, 1));
        // Its past was never read here: it comes first.
        let id = c.lock().talk.queue[0]["id"].as_str().unwrap().to_owned();
        again.queued(&c, &id, true).await.unwrap();
        assert_eq!((texts(&c)[..2].to_vec(), texts(&c).last().unwrap().as_str(), queue(&c)), (vec!["старое 0".to_owned(), "старое 1".into()], "два", 1));
        assert_eq!(b.said().len(), 2);
    }
    #[tokio::test]
    async fn a_cut_turn_is_told_in_the_feed_once_and_not_after_a_terminal_went_on() {
        let b = bench();
        let c = b.chat();
        b.all.send(&c, "раз", &[], None).await.unwrap();
        let asked = c.lock().meta.asked.clone().unwrap();
        *b.agent.disk.lock().unwrap() = vec![json!({"id": asked, "kind": "user", "text": "раз"}), json!({"id": "a", "kind": "text", "text": "начал"})];
        let c = b.again().get(&c.id).unwrap();
        for _ in 0..2 { c.all.upgrade().unwrap_or(b.all.clone()).load(&c).await.unwrap(); }
        assert_eq!(texts(&c), ["раз", "начал", "Interrupted: the engine restarted"]);
        assert_eq!(c.lock().talk.items()[2]["kind"], "error");
        b.agent.disk.lock().unwrap().push(json!({"id": "t", "kind": "user", "text": "из терминала"}));
        let c = b.again().get(&c.id).unwrap();
        b.all.load(&c).await.unwrap();
        assert_eq!(texts(&c), ["раз", "начал", "из терминала"]);
    }
    #[tokio::test]
    async fn an_unsent_copy_outlives_the_daemon_while_there_is_something_to_copy() {
        let b = bench();
        let copy = |of: &str| b.all.create(&json!({"agent": "claude", "cwd": "/", "fork": of, "updated": 0})).unwrap().id.clone();
        let (good, bad, stale) = (copy("there"), copy("gone"), copy("there"));
        b.all.get(&stale).unwrap().lock().meta.made -= COPY + 1000;
        let again = b.again();
        assert_eq!([&good, &bad, &stale].map(|id| again.get(id).is_ok()), [true, false, false]);
        assert_eq!(again.get(&good).unwrap().lock().meta.fork.as_deref(), Some("there"));
    }
    #[tokio::test]
    async fn a_terminal_gets_the_session_whether_the_chat_was_opened_or_not() {
        let b = bench();
        let c = b.chat();
        b.all.send(&c, "раз", &[], None).await.unwrap();
        c.with(|t| t.done(None));
        // Said, but not on the disk: nothing to go on with, and null would begin a new one.
        assert!(b.all.release(&c).await.unwrap_err().to_string().contains("isn't on disk"));
        *b.agent.disk.lock().unwrap() = old(1);
        let again = b.again();
        let c = again.get(&c.id).unwrap();
        assert_eq!(again.release(&c).await.unwrap()["session"], json!(format!("s{}", c.id)));
        b.agent.disk.lock().unwrap().clear();
        assert_eq!(b.all.release(&b.chat()).await.unwrap()["session"], Value::Null);
    }
    #[tokio::test]
    async fn an_agent_nobody_waits_for_any_more_ends_at_once() {
        let b = bench();
        let ask = |effort: &str| json!({"agent": "claude", "cwd": "/", "effort": effort});
        b.all.prepare(&ask("low")).await.unwrap();
        let first = Arc::downgrade(&b.all.spare.lock().unwrap().as_ref().unwrap().1);
        // The next one takes long, and the one after it is quicker: the last one asked for stays.
        b.agent.slow.store(200, Ordering::Relaxed);
        let (all, slow) = (b.all.clone(), ask("medium"));
        let slow = tokio::spawn(async move { all.prepare(&slow).await });
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(first.upgrade().is_none());
        b.all.prepare(&ask("high")).await.unwrap();
        slow.await.unwrap().unwrap();
        assert_eq!(b.all.spare.lock().unwrap().as_ref().unwrap().1.lock().meta.effort.as_deref(), Some("high"));
    }
    #[tokio::test]
    async fn history_cache_moves_in_either_direction_and_is_scoped_to_one_loaded_thread() {
        let b = bench();
        let data = old(6010);
        *b.agent.disk.lock().unwrap() = data.clone();
        b.agent.far.store(6000, Ordering::Relaxed);
        let create = || b.all.create(&json!({"agent":"claude","cwd":"/","session":"there"})).unwrap();
        let c = create();
        b.all.load(&c).await.unwrap();
        for start in (0..6000).step_by(200) {
            let req = if start == 0 { json!({"first":true,"limit":200}) }
                else { json!({"after":format!("o{}", start-1),"limit":200}) };
            let page = b.all.history(&c, &req).await.unwrap();
            assert_eq!(page["items"].as_array().unwrap(), &data[start..start + 200]);
            assert_eq!(page["newer"], data.len() - start - 200);
        }
        let reads = b.agent.reads.load(Ordering::Relaxed);
        assert!(reads > 1 && reads < 10);
        let x = b.all.history(&c, &json!({"before":"o1000","limit":200})).await.unwrap();
        assert_eq!(x["items"].as_array().unwrap(), &data[800..1000]);
        b.agent.disk.lock().unwrap()[999]["text"] = json!("shop");
        let other = b.all.create(&json!({"agent":"claude","cwd":"/","session":"site"})).unwrap();
        b.all.load(&other).await.unwrap();
        let y = b.all.history(&other, &json!({"before":"o1000","limit":200})).await.unwrap();
        assert_eq!(y["items"][199]["text"], "shop");
    }
    #[tokio::test]
    async fn history_pages_cross_the_disk_boundary_once_and_never_renew_the_live_feed() {
        let b = bench();
        let original = old(2640);
        *b.agent.disk.lock().unwrap() = original.clone();
        b.agent.far.store(437, Ordering::Relaxed);
        let c = b.all.create(&json!({"agent":"claude","cwd":"/","session":"there"})).unwrap();
        b.all.load(&c).await.unwrap();
        let v = b.hub.add(1);
        b.all.show(&c, &v, 3).await;
        let mut end = original.len() - 3;
        let before = format!("o{end}");
        let first = b.all.history(&c, &json!({"before":before,"limit":usize::MAX})).await.unwrap();
        c.with(|t| t.note("text", "new"));
        assert_eq!(b.all.history(&c, &json!({"before":before,"limit":usize::MAX})).await.unwrap(), first);
        assert_eq!(first["items"].as_array().unwrap().len(), 199);
        while end > 0 {
            let before = format!("o{end}");
            let page = b.all.history(&c, &json!({"before":before,"limit":120})).await.unwrap();
            let batch = page["items"].as_array().unwrap();
            assert!(!batch.is_empty() && batch.len() <= 120);
            assert_eq!(page["before"], before);
            assert_eq!(batch, &original[end - batch.len()..end]);
            end -= batch.len();
            assert_eq!(page["older"] == 0, end == 0);
        }
        assert_eq!(b.agent.reads.load(Ordering::Relaxed), 1);
        assert_eq!(b.all.history(&c, &json!({"before":"o0","limit":10})).await.unwrap()["items"], json!([]));
        assert_eq!(b.all.history(&c, &json!({"before":"o1","limit":0})).await.unwrap()["items"], json!([original[0]]));
        assert!(b.all.history(&c, &json!({"before":"gone"})).await.is_err());
        let start = b.all.history(&c, &json!({"first":true})).await.unwrap();
        assert_eq!(start["older"], 0);
        assert_eq!(start["items"].as_array().unwrap(), &original[..120]);
        let around = b.all.history(&c, &json!({"around":"o450","limit":200})).await.unwrap();
        assert_eq!(around["items"].as_array().unwrap(), &original[400..600]);
        assert_eq!(around["newer"], original.len() + 1 - 600);
        let crossing = b.all.history(&c, &json!({"after":"o421","limit":60})).await.unwrap();
        assert_eq!(crossing["items"].as_array().unwrap(), &original[422..482]);
        let last = b.all.history(&c, &json!({"after":"o2639","limit":60})).await.unwrap();
        assert_eq!(last["items"].as_array().unwrap().len(), 1);
        assert_eq!(last["newer"], 0);
        let i = c.lock();
        assert_eq!((i.limit, i.talk.items().len()), (3, original.len() - 437 + 1));
        assert_eq!(c.snapshot(&i, &[])["snapshot"]["paged"], true);
    }
    #[tokio::test]
    async fn a_part_too_far_from_the_end_is_found_and_shown_and_not_kept() {
        let b = bench();
        *b.agent.disk.lock().unwrap() = old(10);
        b.agent.far.store(6, Ordering::Relaxed);
        let c = b.all.create(&json!({"agent": "claude", "cwd": "/", "session": "there"})).unwrap();
        b.all.load(&c).await.unwrap();
        assert_eq!(b.all.find(&c, "СТАРОЕ 1").await.unwrap(), json!([{"id": "o1", "from_end": 9}]));
        let v = b.hub.add(1);
        let shown = async |limit| {
            b.all.show(&c, &v, limit).await;
            let v = serde_json::from_str::<Value>(&v.next().await.unwrap()).unwrap()[0]["data"]["snapshot"].clone();
            (v["items"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>(), v["older"].as_u64().unwrap())
        };
        assert_eq!(shown(4).await, (["o6", "o7", "o8", "o9"].map(str::to_owned).to_vec(), 1));
        let (l, older) = shown(9).await;
        assert_eq!((l[0].as_str(), l.len(), older, c.lock().talk.items().len()), ("o1", 9, 1, 4));
        assert_eq!(shown(100).await.1, 0);
    }
    #[tokio::test]
    async fn a_new_chat_needs_its_folder_and_an_old_one_only_to_go_on() {
        let b = bench();
        let gone = |more: &str| { let mut v = json!({"agent": "claude", "cwd": "/nowhere"}); if !more.is_empty() { v["session"] = more.into(); } v };
        assert_eq!(b.all.create(&gone("")).err().unwrap().to_string(), "The folder /nowhere is gone");
        let c = b.all.create(&gone("there")).unwrap();
        b.all.load(&c).await.unwrap();
        assert_eq!(b.all.send(&c, "раз", &[], None).await.unwrap_err().to_string(), "The folder /nowhere is gone");
    }
    #[tokio::test]
    async fn waiting_messages_go_one_after_each_turn_and_stay_when_the_person_stops() {
        let b = bench();
        let c = b.chat();
        b.all.send(&c, "раз", &[], None).await.unwrap();
        for t in ["два", "три"] { b.all.later(&c, t, &[]).await.unwrap(); }
        c.with(|t| { t.done(None); t.next() });
        soon(|| b.said() == ["раз", "два"]).await;
        assert!(queue(&c) == 1 && !c.lock().talk.idle());
        b.all.stop(&c).await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!((b.said().len(), queue(&c)), (2, 1));
    }
    #[tokio::test]
    async fn a_waiting_message_that_cannot_go_stays_and_says_why() {
        let b = bench();
        let c = b.chat();
        b.all.send(&c, "раз", &[], None).await.unwrap();
        b.all.later(&c, "два", &[]).await.unwrap();
        b.agent.broken.store(true, Ordering::Relaxed);
        c.with(|t| { t.done(None); t.next() });
        soon(|| c.lock().talk.items().last().unwrap()["kind"] == "error").await;
        let id = c.lock().talk.queue[0]["id"].as_str().unwrap().to_owned();
        assert!(b.all.queued(&c, &id, true).await.is_err() && c.lock().talk.waits(&id));
        b.agent.broken.store(false, Ordering::Relaxed);
        b.all.queued(&c, &id, true).await.unwrap();
        assert!(b.all.queued(&c, &id, true).await.is_err());
        assert_eq!((b.said(), queue(&c)), (vec!["раз".to_owned(), "два".into()], 0));
    }
    #[tokio::test]
    async fn a_message_sent_on_the_way_joins_the_turn_and_one_after_it_begins_a_new_one() {
        let b = bench();
        let c = b.chat();
        for t in ["раз", "по пути"] { b.all.send(&c, t, &[], None).await.unwrap(); }
        c.with(|t| t.done(None));
        b.all.later(&c, "сразу", &[]).await.unwrap();
        assert_eq!(b.agent.said.lock().unwrap().iter().map(|x| x.1).collect::<Vec<_>>(), [false, true, false]);
        let i = c.lock();
        assert_eq!((i.talk.turns(), i.meta.title.as_str()), (2, "раз"));
    }
    #[tokio::test]
    async fn going_back_forgets_what_came_after() {
        let b = bench();
        let c = b.chat();
        for t in ["раз", "два"] { b.all.send(&c, t, &[], None).await.unwrap(); c.with(|t| t.done(None)); }
        let id = c.lock().talk.items()[1]["id"].as_str().unwrap().to_owned();
        b.all.send(&c, "иначе", &[], Some(&id)).await.unwrap();
        assert_eq!(c.lock().talk.items().iter().map(|i| i["text"].as_str().unwrap().to_owned()).collect::<Vec<_>>(), ["раз", "иначе"]);
        assert!(b.all.send(&c, "x", &[], Some(&id)).await.is_err());
    }
    #[tokio::test]
    async fn only_quiet_agents_rest() {
        let b = bench();
        let l: Vec<_> = (0..3).map(|_| b.chat()).collect();
        for c in &l { b.all.send(c, "раз", &[], None).await.unwrap(); }
        l[0].with(|t| t.done(None));
        l[1].with(|t| { t.job(json!({"id": "j", "item": "x", "back": true})); t.done(None) });
        b.all.rest(Duration::ZERO);
        soon(|| !b.agent.live(&l[0])).await;
        assert!(b.agent.live(&l[1]) && b.agent.live(&l[2]) && b.agent.left.load(Ordering::Relaxed) == 1);
        // Then the conversation goes too, and is read anew when it's opened.
        b.all.rest(Duration::ZERO);
        assert!(l[0].lock().talk.items().is_empty() && !l[0].lock().loaded);
    }
    #[tokio::test]
    async fn the_list_tells_only_the_chat_that_changed_and_revisions_grow() {
        let b = bench();
        let (one, other) = (b.chat(), b.chat());
        let v = b.hub.add(1);
        tokio::time::sleep(Duration::from_millis(100)).await;
        v.subscribe("chats", true);
        let before = b.all.list().as_array().unwrap().iter().map(|c| c["rev"].as_u64().unwrap()).max().unwrap();
        for _ in 0..5 { one.with(|t| t.changed()); }
        tokio::time::sleep(Duration::from_millis(100)).await;
        let got: Value = serde_json::from_str(&v.next().await.unwrap()).unwrap();
        assert_eq!((got.as_array().unwrap().len(), got[0]["data"]["one"]["id"].as_str()), (1, Some(one.id.as_str())));
        assert!(got[0]["data"]["one"]["rev"].as_u64().unwrap() > before && one.id != other.id);
    }
    #[tokio::test]
    async fn chats_come_back_after_a_restart_and_an_unknown_agent_harms_nobody() {
        let b = bench();
        let c = b.chat();
        b.all.send(&c, "раз", &[], None).await.unwrap();
        let file = b._dir.path().join("chats.json");
        let mut l: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        let mut alien = l[0].clone();
        (alien["id"], alien["agent"]) = ("x".into(), "gemini".into());
        l.as_array_mut().unwrap().push(alien);
        std::fs::write(&file, l.to_string()).unwrap();
        let all = Chats::new(b.hub.clone(), b._dir.path().into(), Catalog::new(b.hub.clone(), b._dir.path().join("c"), vec![]), vec![("claude", b.agent.clone())]);
        assert_eq!((all.each().len(), all.get(&c.id).unwrap().lock().meta.title.clone()), (1, "раз".to_owned()));
    }
    #[tokio::test]
    async fn a_message_on_its_way_outlives_the_daemon_until_the_agent_takes_it() {
        let b = bench();
        let c = b.chat();
        for t in ["раз", "взял", "не успел"] { b.all.send(&c, t, &[], None).await.unwrap(); }
        let id = c.lock().talk.items()[1]["id"].as_str().unwrap().to_owned();
        c.with(|t| t.taken(&id));
        let again = b.again();
        let c = again.get(&c.id).unwrap();
        assert_eq!(c.lock().talk.queue.iter().map(|q| q["text"].as_str().unwrap().to_owned()).collect::<Vec<_>>(), ["не успел"]);
    }
    #[tokio::test]
    async fn clearing_preserves_the_saved_thread_and_leaves_no_context_after_restart() {
        let b = bench();
        let c = b.chat();
        b.all.send(&c, "previous", &[], None).await.unwrap();
        c.with(|t| { t.done(None); t.park(waiting("later")); });
        assert!(b.all.clear(&c).await.is_err());
        let id = c.lock().talk.queue[0]["id"].as_str().unwrap().to_owned();
        c.with(|t| { t.unqueue(&id); t.ctx = Some((500, 1000)); });
        let old = c.lock().meta.session.clone().unwrap();
        b.all.clear(&c).await.unwrap();
        assert_eq!(c.lock().talk.ctx, None);
        let again = b.again();
        let c = again.get(&c.id).unwrap();
        assert_eq!(c.lock().talk.items(), &[cleared()]);
        assert_eq!(c.lock().meta.past, [old]);
        assert!(c.lock().meta.session.is_none());
        again.set(&c, &json!({"agent": "codex"})).unwrap();
        again.send(&c, "next", &[], None).await.unwrap();
        assert!(c.lock().meta.legs.is_empty());
        assert_eq!(*b.other.before.lock().unwrap(), [None]);
    }
    #[tokio::test]
    async fn making_it_shorter_waits_for_the_end_of_the_turn() {
        let b = bench();
        let c = b.chat();
        b.all.send(&c, "раз", &[], None).await.unwrap();
        b.all.compact(&c).await.unwrap();
        b.all.send(&c, COMPACT, &[], None).await.unwrap();
        assert_eq!((b.said().len(), queue(&c)), (1, 2));
        c.with(|t| { t.done(None); t.next(); });
        soon(|| b.said().len() == 2).await;
        assert_eq!(b.said()[1], COMPACT);
    }
    #[tokio::test]
    async fn a_record_nobody_can_read_leaves_the_others_and_a_copy_of_all() {
        let b = bench();
        let c = b.chat();
        b.all.send(&c, "раз", &[], None).await.unwrap();
        let (dir, file) = (b._dir.path(), b._dir.path().join("chats.json"));
        let mut l: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        l.as_array_mut().unwrap().insert(0, json!({"id": 7}));
        std::fs::write(&file, l.to_string()).unwrap();
        let all = Chats::new(b.hub.clone(), dir.into(), Catalog::new(b.hub.clone(), dir.join("c"), vec![]), vec![("claude", b.agent.clone())]);
        assert!(all.get(&c.id).is_ok());
        assert!(std::fs::read_dir(dir).unwrap().flatten().any(|e| e.file_name().to_string_lossy().starts_with("chats.broken-")));
    }
    #[tokio::test]
    async fn a_plan_is_gone_back_from_to_the_mode_before_it() {
        let b = bench();
        let c = b.chat();
        for m in ["full", "plan", "plan"] { b.all.set(&c, &json!({"mode": m})).unwrap(); }
        assert_eq!(c.lock().meta.unplanned.as_deref(), Some("full"));
    }
}
