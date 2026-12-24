//! The chats: who drives each one, what reaches the views, and the order in which messages go.
use crate::{agent::{Agent, Message}, attach, catalog::Catalog, claude, history::{self, now}, hub::{Client, Hub}, talk::{Talk, problem}, tools};
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::{HashMap, HashSet}, path::PathBuf, sync::{Arc, Mutex, MutexGuard, atomic::{AtomicBool, AtomicU64, Ordering}}, time::{Duration, Instant}};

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
    /// Of the last turn from here; 0 for one only looked at.
    #[serde(default)]
    pub updated: u64,
    /// How that turn ended (ok | error | stopped; "working" while it goes) and how its answer began, for the list.
    #[serde(default)]
    pub end: String,
    #[serde(default)]
    pub line: String,
}

/// How long an unused agent stays ready, and how many of them at once.
const REST: Duration = Duration::from_secs(20 * 60);
const READY: usize = 4;
/// How often the list hears of a new step.
const STEP: Duration = Duration::from_millis(900);

pub struct Inner {
    pub meta: Meta,
    pub talk: Talk,
    pub seen: bool,
    loaded: bool,
    used: Instant,
    /// How much of it a view asked for last.
    limit: usize,
    /// Changed items are on their way to the views.
    scheduled: bool,
    /// What the list was last told about the step that goes on.
    line: String,
    telling: bool,
}

pub struct Chat {
    pub id: String,
    inner: Mutex<Inner>,
    /// One start or send at a time.
    op: tokio::sync::Mutex<()>,
    agent: Arc<dyn Agent>,
    /// Claude Code's own: a process for each chat.
    pub claude: claude::Hold,
    hub: Arc<Hub>,
    all: std::sync::Weak<Chats>,
}

impl Chat {
    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap()
    }
    fn topic(&self) -> String { format!("chat:{}", self.id) }

    /// The only way to change a conversation: views, the list and the disk hear of it from here.
    pub fn with<T>(self: &Arc<Self>, f: impl FnOnce(&mut Talk) -> T) -> T {
        let mut i = self.lock();
        let was = i.talk.status();
        let r = f(&mut i.talk);
        let (news, is) = (i.talk.news(), i.talk.status());
        if is != was && is != "working" { i.seen = is == "idle" && self.hub.watched(&self.topic()); }
        if news.over {
            (i.used, i.meta.updated) = (Instant::now(), now());
            (i.meta.end, i.meta.line) = (i.talk.end().into(), i.talk.line());
        }
        // A list shows the step that goes on, and steps change faster than anybody reads.
        if is != "idle" && !i.telling && i.talk.line() != i.line {
            i.telling = true;
            let me = self.clone();
            tokio::spawn(async move {
                tokio::time::sleep(STEP).await;
                { let mut i = me.lock(); (i.telling, i.line) = (false, i.talk.line()); }
                if let Some(a) = me.all.upgrade() { a.mention(&me.id); }
            });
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
        drop(i);
        if news.over {
            let me = self.clone();
            // Titles are read from files that may be big.
            tokio::task::spawn_blocking(move || {
                let meta = me.lock().meta.clone();
                if let Some(t) = me.agent.title(&meta) { me.name(&t); }
                if let Some(a) = me.all.upgrade() { a.save(); }
            });
        }
        if news.next { self.next(); }
        r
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
        for (k, x) in [("id", json!(m.id)), ("agent", json!(m.agent)), ("cwd", json!(m.cwd)), ("project", json!(m.project)), ("session", json!(m.session)), ("title", json!(m.title)), ("model", json!(m.model)), ("effort", json!(m.effort)), ("mode", json!(m.mode)),
            ("updated", json!(m.updated)), ("named", json!(m.named)), ("fork", json!(m.fork.is_some())), ("live", json!(self.agent.live(self))), ("end", json!(m.end)), ("line", if i.talk.idle() { json!(m.line) } else { json!(i.talk.line()) }), ("rev", json!(REV.fetch_add(1, Ordering::Relaxed)))] { v[k] = x; }
        v
    }
    /// A view opens it: everything at once, later changes come as patches on the same topic.
    pub fn show(&self, client: &Client, limit: usize) {
        let mut i = self.lock();
        let new = !std::mem::replace(&mut i.seen, true);
        (i.limit, i.used) = (limit, Instant::now());
        client.renew(&self.topic(), json!({"ev": self.topic(), "data": self.snapshot(&i)}));
        if new && let Some(a) = self.all.upgrade() { a.mention(&self.id); }
    }
    fn snapshot(&self, i: &Inner) -> Value {
        let from = i.talk.items().len().saturating_sub(i.limit);
        json!({"snapshot": {"state": self.state(i), "items": i.talk.items()[from..], "older": from}})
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
        let q = { let i = self.lock(); i.talk.queue.first().filter(|_| i.talk.idle()).cloned() };
        let (Some(all), Some(q)) = (self.all.upgrade(), q) else { return };
        let me = self.clone();
        tokio::spawn(async move {
            // It left the queue only if it's on the screen: else it waits there, and the person knows why.
            if let Err(e) = all.queued(&me, q["id"].as_str().unwrap_or(""), true).await { me.with(|t| if t.waits(q["id"].as_str().unwrap_or("")) { t.note("error", &format!("{e:#}")) }); }
        });
    }
}
fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_owned)).collect()
}
fn some_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()[..12].into()
}

pub struct Chats {
    hub: Arc<Hub>,
    file: PathBuf,
    map: Mutex<HashMap<String, Arc<Chat>>>,
    agents: Vec<(&'static str, Arc<dyn Agent>)>,
    catalog: Arc<Catalog>,
    /// An agent started while the first message is being written, and what it was started with.
    spare: Mutex<Option<(String, Arc<Chat>)>>,
    asked: AtomicBool,
    /// Chats whose change the list hasn't told yet.
    news: Mutex<HashSet<String>>,
    saving: Mutex<bool>,
    me: std::sync::Weak<Chats>,
}

impl Chats {
    pub fn new(hub: Arc<Hub>, dir: PathBuf, catalog: Arc<Catalog>, agents: Vec<(&'static str, Arc<dyn Agent>)>) -> Arc<Self> {
        let file = dir.join("chats.json");
        let metas: Vec<Meta> = std::fs::read_to_string(&file).ok().map(|s| serde_json::from_str(&s).unwrap_or_else(|e| {
            // Not ours to lose: put aside, the list starts anew.
            eprintln!("chats.json: {e}");
            let _ = std::fs::rename(&file, dir.join("chats.broken.json"));
            vec![]
        })).unwrap_or_default();
        let all = Arc::new_cyclic(|me| Self { hub, file, map: Mutex::default(), agents, catalog, spare: Mutex::default(), asked: AtomicBool::new(false), news: Mutex::default(), saving: Mutex::new(false), me: me.clone() });
        for mut m in metas {
            // Opened and never spoken in: there is no session behind it, only a name.
            if m.end.is_empty() && m.agent == "claude" && m.session.as_deref().and_then(history::claude_file).is_none() { continue }
            // The daemon went in the middle of a turn: the person has to know that nobody finished it.
            if m.end == "working" { (m.end, m.line) = ("error".into(), "Прервано: движок перезапустился".into()); }
            if let Err(e) = all.make(m).map(|c| all.insert(c)) { eprintln!("chats.json: {e}"); }
        }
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
        let mut idle: Vec<_> = self.each().into_iter().filter_map(|c| { let i = c.lock(); let used = i.used; let q = i.talk.quiet(); drop(i); q.then_some((used, c)) }).collect();
        idle.sort_by_key(|(used, _)| std::cmp::Reverse(*used));
        let mut ready = 0;
        for (used, c) in idle {
            let old = used.elapsed() > after;
            if c.agent.live(&c) {
                ready += 1;
                if old || ready > READY {
                    tokio::spawn(async move {
                        // A message sent right now waits until it has let go of the session.
                        let Ok(_one) = c.op.try_lock() else { return };
                        if c.lock().talk.quiet() { let _ = c.agent.leave(&c).await; }
                    });
                }
            } else if old && !self.hub.watched(&c.topic()) {
                let mut i = c.lock();
                if i.loaded && i.meta.session.is_some() { i.talk.load(vec![], vec![]); i.loaded = false; }
            }
        }
    }
    fn agent(&self, name: &str) -> Result<Arc<dyn Agent>> {
        self.agents.iter().find(|a| a.0 == name).map(|a| a.1.clone()).with_context(|| format!("Агент {name} пока не поддержан"))
    }
    fn insert(&self, c: Arc<Chat>) -> Arc<Chat> {
        self.map.lock().unwrap().insert(c.id.clone(), c.clone());
        c
    }
    fn make(&self, meta: Meta) -> Result<Arc<Chat>> {
        Ok(Arc::new(Chat {
            id: meta.id.clone(), agent: self.agent(&meta.agent)?, claude: Default::default(), op: Default::default(), hub: self.hub.clone(), all: self.me.clone(),
            inner: Mutex::new(Inner { talk: Talk::new(meta.updated), meta, seen: true, loaded: false, used: Instant::now(), limit: 200, scheduled: false, line: String::new(), telling: false }),
        }))
    }
    fn each(&self) -> Vec<Arc<Chat>> {
        self.map.lock().unwrap().values().cloned().collect()
    }
    pub fn get(&self, id: &str) -> Result<Arc<Chat>> {
        self.map.lock().unwrap().get(id).cloned().context("Чат не найден")
    }
    /// Sessions that are chats of ours.
    pub fn sessions(&self) -> HashSet<String> {
        self.each().iter().filter_map(|c| c.lock().meta.session.clone()).collect()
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
    pub fn save(&self) {
        // The last to write has the newest. What ends because the daemon does was cut off: that's already written.
        let over = self.saving.lock().unwrap();
        if *over { return }
        let metas: Vec<Meta> = self.each().iter().map(|c| c.lock().meta.clone()).filter(|m| m.session.is_some()).collect();
        if let Err(e) = serde_json::to_string_pretty(&metas).map_err(Into::into).and_then(|s| crate::cache::write(&self.file, s)) {
            eprintln!("save chats: {e}");
        }
    }
    /// What the agents offer, and what the person set them to use.
    pub fn catalog(&self) -> Value {
        // The list of models changes with the CLI: asked once in a run of the daemon. A server tells it by itself.
        if !self.asked.swap(true, Ordering::Relaxed) {
            for (name, a) in self.agents.iter().filter(|a| a.1.solo()).cloned() {
                tokio::spawn(async move { if let Err(e) = a.commands(&crate::home().to_string_lossy()).await { eprintln!("{name}: {e:#}") } });
            }
        }
        self.catalog.read()
    }
    /// Slash commands of Claude or skills of Codex in a folder.
    pub async fn commands(&self, agent: &str, cwd: &str) -> Result<Value> {
        self.agent(agent)?.commands(cwd).await
    }

    /// A new chat, or the one that already has `session`.
    pub fn create(&self, a: &Value) -> Result<Arc<Chat>> {
        let session = a["session"].as_str().filter(|s| !s.is_empty());
        if let Some(c) = session.and_then(|s| self.each().into_iter().find(|c| c.lock().meta.session.as_deref() == Some(s))) {
            return Ok(c);
        }
        let c = self.make(Self::meta(a)?)?;
        let key = Self::key(&c.lock().meta);
        let spare = { let mut s = self.spare.lock().unwrap(); if s.as_ref().is_some_and(|(k, _)| *k == key) { s.take() } else { None } };
        let c = self.insert(match spare { Some((_, x)) => { x.lock().meta.title = c.lock().meta.title.clone(); x } None => c });
        self.save();
        self.mention(&c.id);
        Ok(c)
    }
    fn meta(a: &Value) -> Result<Meta> {
        let s = |k: &str| a[k].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
        let (agent, cwd) = (s("agent").context("agent")?, s("cwd").context("cwd")?);
        Ok(Meta {
            id: some_id(), project: history::project_of(&cwd), agent, cwd, named: false, session: s("session"), title: s("title").unwrap_or_default(),
            model: s("model"), effort: s("effort"), mode: s("mode"), fork: s("fork"), before: s("before"), end: String::new(), line: String::new(), updated: a["updated"].as_u64().unwrap_or_else(now),
        })
    }
    /// A started agent fits another chat only if everything it was started with is the same.
    fn key(m: &Meta) -> String {
        json!([m.agent, m.cwd, m.model, m.effort, m.mode, m.session, m.fork, m.before]).to_string()
    }
    /// The person began to write: an agent of its own takes a second or two to start, so it starts now.
    pub async fn prepare(&self, a: &Value) -> Result<()> {
        let c = self.make(Self::meta(&json!({"agent": a["agent"], "cwd": a["cwd"], "model": a["model"], "effort": a["effort"], "mode": a["mode"]}))?)?;
        let key = Self::key(&c.lock().meta);
        if !c.agent.solo() || self.spare.lock().unwrap().as_ref().is_some_and(|(k, c)| *k == key && c.agent.live(c)) { return Ok(()) }
        c.agent.ready(&c).await?;
        *self.spare.lock().unwrap() = Some((key, c.clone()));
        let me = self.me.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(300)).await;
            let Some(me) = me.upgrade() else { return };
            let mut s = me.spare.lock().unwrap();
            if s.as_ref().is_some_and(|(_, x)| Arc::ptr_eq(x, &c)) { *s = None; }
        });
        Ok(())
    }

    /// Reads the past from disk the first time a chat is opened, and again when another program added to it.
    pub async fn load(&self, c: &Arc<Chat>) -> Result<()> {
        let _one = c.op.lock().await;
        let loaded = { let i = c.lock(); if i.loaded && !i.talk.idle() { return Ok(()) } i.loaded };
        let Some(past) = c.agent.past(c, loaded).await? else { return Ok(()) };
        let mut i = c.lock();
        if i.talk.items().is_empty() || loaded { i.talk.load(past.items, past.plan); }
        i.loaded = true;
        Ok(())
    }
    /// Starts the agent ahead of the first message, so it answers sooner.
    pub async fn warm(&self, c: &Arc<Chat>) -> Result<()> {
        let _one = c.op.lock().await;
        c.agent.ready(c).await
    }

    /// `instead`: the person went back to this message of theirs and wrote it anew.
    pub async fn send(&self, c: &Arc<Chat>, text: &str, files: &[String], instead: Option<&str>) -> Result<()> {
        if text.trim().is_empty() && files.is_empty() { return Ok(()) }
        let _one = c.op.lock().await;
        if let Some(id) = instead { self.rewind(c, id).await?; }
        self.sending(c, text, files, None).await
    }
    /// With `op` held. `waited`: the message's id in the queue, which it leaves only for the screen.
    async fn sending(&self, c: &Arc<Chat>, text: &str, files: &[String], waited: Option<&str>) -> Result<()> {
        c.agent.ready(c).await?;
        {
            let mut i = c.lock();
            (i.loaded, i.used, i.meta.updated, i.meta.end) = (true, Instant::now(), now(), "working".into());
            if i.meta.title.is_empty() {
                i.meta.title = tools::clip(text.trim().lines().next().filter(|l| !l.is_empty()).unwrap_or("Файлы"), 60);
            }
        }
        let (shown, id) = (attach::split(&attach::join(text, files)), uuid::Uuid::new_v4().to_string());
        let mid = c.with(|t| { if let Some(q) = waited { t.unqueue(q); } t.said(&id, &shown) });
        if let Err(e) = c.agent.send(c, Message { id: &id, text, files, mid }).await {
            c.with(|t| t.done(Some(problem(format!("Не отправлено: {e}")))));
            return Err(e);
        }
        self.save();
        Ok(())
    }
    /// Forgets a message and all that came after it. The files on disk stay as they are.
    async fn rewind(&self, c: &Arc<Chat>, id: &str) -> Result<()> {
        if !c.lock().talk.idle() {
            c.agent.stop(c).await?;
            for _ in 0..100 { if c.lock().talk.idle() { break } tokio::time::sleep(Duration::from_millis(100)).await; }
            if !c.lock().talk.idle() { bail!("Агент ещё работает. Останови его и отправь снова") }
        }
        let item = c.lock().talk.item(id).cloned().context("Это сообщение уже убрано")?;
        c.agent.back(c, &item).await?;
        let mut i = c.lock();
        if let Some(n) = i.talk.place(id) { i.talk.cut(n); }
        self.hub.renew(&c.topic(), c.snapshot(&i));
        Ok(())
    }
    pub async fn compact(&self, c: &Arc<Chat>) -> Result<()> {
        let done = { let _one = c.op.lock().await; c.agent.compact(c).await? };
        if done { Ok(()) } else { self.send(c, "/compact", &[], None).await }
    }
    /// The message waits for the end of the turn, or goes now if there's none.
    pub async fn later(&self, c: &Arc<Chat>, text: &str, files: &[String]) -> Result<()> {
        if c.with(|t| t.wait(json!({"id": uuid::Uuid::new_v4().to_string(), "text": text, "files": files}))) { return Ok(()) }
        self.send(c, text, files, None).await
    }
    /// A waiting message: sent now, or taken out to edit it or to drop it.
    pub async fn queued(&self, c: &Arc<Chat>, id: &str, now: bool) -> Result<Value> {
        if !now { return c.with(|t| t.unqueue(id)).context("Уже отправлено") }
        let _one = c.op.lock().await;
        let q = c.lock().talk.queue.iter().find(|q| q["id"] == id).cloned().context("Уже отправлено")?;
        self.sending(c, q["text"].as_str().unwrap_or(""), &strings(&q["files"]), Some(id)).await?;
        Ok(q)
    }
    /// A sub-agent or a background command: what it printed, or its end.
    pub async fn job(&self, c: &Arc<Chat>, id: &str, stop: bool) -> Result<Value> {
        let job = c.lock().talk.jobs().iter().find(|j| j["id"] == id).cloned().context("Уже закончилось")?;
        if stop { return c.agent.stop_job(c, &job).await.map(|_| Value::Null) }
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
        let items = c.lock().talk.items().to_vec();
        Ok(tokio::task::spawn_blocking(move || {
        let has = |v: &Value| v.as_str().is_some_and(|s| s.to_lowercase().contains(&q));
        items.iter().enumerate().filter(|(_, x)| has(&x["text"]) || has(&x["tool"]["title"]) || has(&x["tool"]["detail"]) || has(&x["tool"]["out"])).map(|(n, x)| json!({"id": x["id"], "from_end": items.len() - n})).collect()
        }).await?)
    }

    pub async fn stop(&self, c: &Arc<Chat>) -> Result<()> {
        c.agent.stop(c).await
    }
    pub async fn answer(&self, c: &Arc<Chat>, a: &Value) -> Result<()> {
        let ask = c.with(|t| t.unask(a["ask"].as_str().unwrap_or(""))).context("На этот вопрос уже ответили")?;
        c.agent.answer(c, &ask, a)
    }
    pub fn set(&self, c: &Arc<Chat>, a: &Value) -> Result<()> {
        {
            let mut i = c.lock();
            let v = |k: &str| a.get(k).map(|v| v.as_str().filter(|s| !s.is_empty()).map(str::to_owned));
            if let Some(Some(t)) = v("title") { (i.meta.title, i.meta.named) = (t, true); }
            if let Some(m) = v("model") { i.meta.model = m; }
            if let Some(m) = v("effort") { i.meta.effort = m; }
            if let Some(m) = v("mode") { i.meta.mode = m; }
            c.tell(&mut i);
        }
        if ["model", "effort", "mode"].iter().any(|k| a.get(*k).is_some()) { c.agent.changed(c); }
        self.save();
        Ok(())
    }
    /// Lets go of the conversation, so that a terminal can go on with it. The chat stays known.
    pub async fn release(&self, c: &Arc<Chat>) -> Result<Value> {
        let _one = c.op.lock().await;
        if !c.lock().talk.idle() { let _ = c.agent.stop(c).await; }
        c.agent.leave(c).await?;
        c.with(|t| { t.gone(); if !t.idle() { t.stopped = true; t.done(None) } });
        let i = c.lock();
        Ok(json!({"session": i.meta.session.as_ref().filter(|_| !i.talk.items().is_empty())}))
    }
    pub async fn shutdown(&self) {
        self.save();
        *self.saving.lock().unwrap() = true;
        let spare = self.spare.lock().unwrap().take().map(|(_, c)| c);
        let chats: Vec<_> = self.each().into_iter().chain(spare).collect();
        futures_util::future::join_all(self.agents.iter().map(async |(_, a)| {
            let own: Vec<_> = chats.iter().filter(|c| Arc::ptr_eq(&c.agent, a)).cloned().collect();
            let _ = a.close(&own).await;
        })).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::{Fut, Past};
    /// An agent that does as the test says.
    #[derive(Default)]
    struct Script { said: Mutex<Vec<(String, bool)>>, broken: AtomicBool, live: Mutex<HashSet<String>>, left: AtomicU64 }
    impl Agent for Script {
        fn solo(&self) -> bool { true }
        fn live(&self, c: &Chat) -> bool { self.live.lock().unwrap().contains(&c.id) }
        fn ready<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> {
            Box::pin(async move {
                if self.broken.load(Ordering::Relaxed) { bail!("не запустился") }
                self.live.lock().unwrap().insert(c.id.clone());
                c.lock().meta.session.get_or_insert_with(|| format!("s{}", c.id));
                Ok(())
            })
        }
        fn send<'a>(&'a self, _: &'a Arc<Chat>, m: Message<'a>) -> Fut<'a> { self.said.lock().unwrap().push((m.text.into(), m.mid)); Box::pin(async { Ok(()) }) }
        fn stop<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> { Box::pin(async move { c.with(|t| { t.stopped = true; t.done(None) }); Ok(()) }) }
        fn answer(&self, _: &Arc<Chat>, _: &Value, _: &Value) -> Result<()> { Ok(()) }
        fn back<'a>(&'a self, _: &'a Arc<Chat>, _: &'a Value) -> Fut<'a> { Box::pin(async { Ok(()) }) }
        fn past<'a>(&'a self, _: &'a Arc<Chat>, _: bool) -> Fut<'a, Option<Past>> { Box::pin(async { Ok(None) }) }
        fn stop_job<'a>(&'a self, _: &'a Arc<Chat>, _: &'a Value) -> Fut<'a> { Box::pin(async { Ok(()) }) }
        fn leave<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> { self.live.lock().unwrap().remove(&c.id); self.left.fetch_add(1, Ordering::Relaxed); Box::pin(async { Ok(()) }) }
        fn commands<'a>(&'a self, _: &'a str) -> Fut<'a, Value> { Box::pin(async { Ok(json!([])) }) }
        fn close<'a>(&'a self, _: &'a [Arc<Chat>]) -> Fut<'a> { Box::pin(async { Ok(()) }) }
    }
    struct Bench { all: Arc<Chats>, agent: Arc<Script>, hub: Arc<Hub>, _dir: tempfile::TempDir }
    fn bench() -> Bench {
        let (dir, hub, agent) = (tempfile::tempdir().unwrap(), Arc::new(Hub::default()), Arc::new(Script::default()));
        let catalog = Catalog::new(hub.clone(), dir.path().join("catalog.json"), vec![]);
        Bench { all: Chats::new(hub.clone(), dir.path().into(), catalog, vec![("claude", agent.clone())]), agent, hub, _dir: dir }
    }
    impl Bench {
        fn chat(&self) -> Arc<Chat> { self.all.create(&json!({"agent": "claude", "cwd": "/r"})).unwrap() }
        fn said(&self) -> Vec<String> { self.agent.said.lock().unwrap().iter().map(|x| x.0.clone()).collect() }
    }
    fn queue(c: &Chat) -> usize { c.lock().talk.queue.len() }
    async fn soon(f: impl Fn() -> bool) { for _ in 0..200 { if f() { return } tokio::time::sleep(Duration::from_millis(10)).await; } panic!("not in 2 s"); }

    #[tokio::test]
    async fn the_list_knows_how_a_chat_ended_over_a_restart() {
        let b = bench();
        let (cut, done, let_go) = (b.chat(), b.chat(), b.chat());
        for c in [&cut, &done, &let_go] { b.all.send(c, "раз", &[], None).await.unwrap(); }
        done.with(|t| t.done(None));
        b.all.release(&let_go).await.unwrap();
        let opened = b.all.create(&json!({"agent": "claude", "cwd": "/r", "session": "nowhere", "updated": 0})).unwrap();
        b.all.save();
        let again = Chats::new(b.hub.clone(), b._dir.path().into(), Catalog::new(b.hub.clone(), b._dir.path().join("catalog.json"), vec![]), vec![("claude", b.agent.clone())]);
        let end = |c: &Chat| again.get(&c.id).map(|c| c.lock().meta.end.clone()).ok();
        assert_eq!((end(&cut).as_deref(), end(&done).as_deref(), end(&let_go).as_deref(), end(&opened)), (Some("error"), Some("ok"), Some("stopped"), None));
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
}
