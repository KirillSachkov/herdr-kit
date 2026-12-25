//! Agents that speak ACP (agentclientprotocol.com), each a program for one chat, on the person's own login and settings.
//! What differs between them is in the table `known`; what they say becomes the conversation in `mapper`; what was said is kept in `journal`, for they keep it each in its own way.
use crate::{agent::{Agent, Fut, Message, NotNow, Past}, attach, catalog::Catalog, chat::{Chat, Leg, Meta}, claude::after_plan, talk::{Talk, problem}};
use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use std::{collections::HashMap, path::PathBuf, sync::{Arc, Mutex, MutexGuard, atomic::{AtomicBool, Ordering}}, time::{Duration, Instant}};
use tokio::process::Command;
mod aide;
mod journal;
pub mod known;
mod mapper;
mod offer;
mod wire;
use known::{Row, Way};
use mapper::{Leave, Mapper};
use offer::{Offer, Set};
use wire::{Refused, Said, Wire};

/// What an agent keeps of a chat between its calls. Only this module looks inside.
/// Taken after the chat's own lock or without it, never before it.
#[derive(Default)]
pub struct Hold {
    held: Mutex<Held>,
    /// Held while a deaf one is ended.
    ending: tokio::sync::Mutex<()>,
}
#[derive(Default)]
struct Held {
    wire: Option<Arc<Wire>>,
    can: Value,
    /// The one it has open. The chat has it as its own once something was said in it.
    session: Option<String>,
    said: bool,
    /// It knows where it is: see `attach::aside`.
    briefed: bool,
    offer: Offer,
    /// What the session began with: what "nothing chosen" goes back to.
    usual: Offer,
    /// What it runs with now; what the chat is set to may be newer. And the mode it was started for.
    runs: Choice,
    began: Option<String>,
    /// The question to it that this turn is.
    turn: Option<u64>,
    /// The person wants it to end.
    stopping: bool,
    /// Its questions that wait for the person: their ids there, by ours.
    asked: HashMap<String, Value>,
    /// A session is being opened: what is told anew meanwhile isn't news.
    anew: Option<Box<(Talk, Mapper)>>,
    /// What a terminal added since, not in the journal yet.
    extra: Vec<Value>,
    /// Something came after the end of the turn, and is about to be written down.
    late: bool,
}
#[derive(Default, Clone, PartialEq)]
struct Choice { model: Option<String>, effort: Option<String>, mode: Option<String> }
impl Choice {
    fn of(m: &Meta) -> Self { Self { model: m.model.clone(), effort: m.effort.clone(), mode: m.mode.clone() } }
}
impl Hold {
    fn lock(&self) -> MutexGuard<'_, Held> { self.held.lock().unwrap() }
    fn wire(&self) -> Result<Arc<Wire>> { self.lock().wire.clone().context(said!("The agent isn't running")) }
    fn take(&self) -> Held { let mut h = self.lock(); let extra = std::mem::take(&mut h.extra); let was = std::mem::take(&mut *h); h.extra = extra; was }
}
impl Held {
    fn able(&self, what: &str) -> bool { !self.can["sessionCapabilities"][what].is_null() }
    /// Its session has nothing in it: nobody will look for it.
    fn blank(&self) -> Option<&String> { self.session.as_ref().filter(|_| !self.said && self.able("delete")) }
}
impl Drop for Hold {
    /// One made ready for a chat that never came.
    fn drop(&mut self) {
        let h = std::mem::take(&mut *self.lock());
        if let (Some(w), Some(s), Ok(rt)) = (h.wire.clone(), h.blank().cloned(), tokio::runtime::Handle::try_current()) {
            rt.spawn(async move { let _ = w.ask("session/delete", json!({"sessionId": s}), 5).await; });
        }
    }
}

pub struct Acp { row: &'static Row, known: Arc<Known> }
/// What is known of an agent, whichever chat it was heard in.
pub struct Known {
    catalog: Arc<Catalog>,
    /// Commands by folder: projects have their own.
    commands: Mutex<HashMap<String, Value>>,
    /// What each program answers to `--version`, by the program and its age.
    versions: Mutex<HashMap<(PathBuf, u64), String>>,
    aide: aide::Seat,
    looked: AtomicBool,
    found: Mutex<Option<(Instant, Vec<Value>)>>,
    finding: tokio::sync::Mutex<()>,
}

/// Rules that make an agent ask, which by itself allows what its settings say.
fn rules(row: &Row, version: &str) -> Vec<(&'static str, String)> {
    let old = json!({"edit": "ask", "bash": "ask"}).to_string();
    if row.id == "kilo" { return vec![("KILO_PERMISSION", json!({"edit": "ask", "bash": "ask", "question": "deny"}).to_string())] }
    // Each of the two refuses to start, or doesn't listen, with the rules of the other.
    if known::older(version, "2.0.0") { return vec![("OPENCODE_PERMISSION", old)] }
    let ask = |what: &str| json!({"action": what, "resource": "*", "effect": "ask"});
    let mut all: Value = std::env::var("OPENCODE_CONFIG_CONTENT").ok().and_then(|s| serde_json::from_str(&s).ok()).filter(Value::is_object).unwrap_or(json!({}));
    let mut l = all["permissions"].as_array().cloned().unwrap_or_default();
    l.extend([ask("shell"), ask("edit")]);
    all["permissions"] = l.into();
    vec![("OPENCODE_CONFIG_CONTENT", all.to_string())]
}

impl Known {
    async fn version(&self, program: &PathBuf) -> String {
        let age = std::fs::canonicalize(program).and_then(|p| p.metadata()).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
        let key = (program.clone(), age);
        if let Some(v) = self.versions.lock().unwrap().get(&key) { return v.clone() }
        let out = tokio::time::timeout(Duration::from_secs(15), Command::new(program).arg("--version").kill_on_drop(true).output()).await;
        let v = out.ok().and_then(Result::ok).map(|o| String::from_utf8_lossy(&o.stdout).lines().rev().find_map(|l| l.split_whitespace().find(|w| w.trim_start_matches('v').starts_with(|c: char| c.is_ascii_digit()) && w.contains('.')).map(str::to_owned)).unwrap_or_default()).unwrap_or_default();
        if !v.is_empty() { self.versions.lock().unwrap().insert(key, v.clone()); }
        v
    }
    /// Starts the agent and says hello. Its answer is what it can do.
    async fn open(&self, row: &'static Row, cwd: &str, chat: Option<&str>, way: Option<&Way>, on: impl FnMut(Said, &dyn Fn(Value)) + Send + 'static, over: impl FnOnce(i32, String) + Send + 'static) -> Result<(Arc<Wire>, Value)> {
        let program = row.program().with_context(|| said!("{0} isn't installed. To install: {1}", row.name, row.install))?;
        let mut cmd = Command::new(&program);
        cmd.args(row.args).envs(row.env.iter().copied()).current_dir(cwd);
        for k in row.unset { cmd.env_remove(k); }
        if let Some((k, v)) = way.and_then(|w| w.env) { cmd.env(k, v); }
        if way.is_some_and(|w| w.rules) { cmd.envs(rules(row, &self.version(&program).await)); }
        crate::give_kit(&mut cmd);
        // What it's written in may live beside it, and not on the PATH the daemon was given.
        if let Some(dir) = program.parent() {
            let path = cmd.as_std().get_envs().find(|e| e.0 == "PATH").and_then(|e| e.1).map(ToOwned::to_owned).unwrap_or_default();
            if let Ok(p) = std::env::join_paths(std::env::split_paths(&path).chain([dir.to_owned()])) { cmd.env("PATH", p); }
        }
        if let Some(id) = chat { cmd.env("HERDR_KIT_CHAT", id); }
        let w = Wire::start(row.name, cmd, on, over)?;
        let init = w.ask("initialize", json!({"protocolVersion": 1, "clientInfo": {"name": "herdr-kit", "title": "Herdr", "version": env!("CARGO_PKG_VERSION")},
            "clientCapabilities": {"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false, "elicitation": {"form": {}}, "session": {"configOptions": {"boolean": {}}, "compaction": {}, "notices": {}}}}), 45).await;
        let init = match init { Ok(v) => v, Err(e) => { w.end().await; return Err(plain(row, e)) } };
        let has = init["agentInfo"]["version"].as_str().unwrap_or("");
        if known::older(has, row.from) { w.end().await; bail!(said!("{0} {1} is too old, at least {2} is needed. To update: {3}", row.name, has, row.from, row.install)) }
        Ok((w, init))
    }
    /// `began`: it's what a new session offers, its settings of now with it.
    fn learn(&self, row: &Row, o: &Offer, began: bool) {
        if o.is_empty() { return }
        let (now, efforts) = (o.now("model"), o.choices("effort"));
        let was = self.catalog.read()[row.id].clone();
        let models: Value = o.choices("model").into_iter().map(|mut m| {
            // How hard it may think is told of the chosen one only: of the others it's remembered.
            m["efforts"] = if m["id"].as_str() == now.as_deref() { efforts.iter().map(|e| e["id"].clone()).collect() } else { was["models"].as_array().into_iter().flatten().find(|x| x["id"] == m["id"]).map(|x| x["efforts"].clone()).unwrap_or_default() };
            m
        }).collect();
        // Its settings of now are those it began with, not what a chat was switched to.
        let next = json!({"models": models, "now": if began { json!({"model": now, "effort": o.now("effort"), "mode": row.ours(o.now("mode").as_deref(), |k| o.now(k))}) } else { was["now"].clone() }});
        self.catalog.tell(row.id, next);
    }
}
/// The reason, for a person.
fn plain(row: &Row, e: anyhow::Error) -> anyhow::Error {
    match e.downcast_ref::<Refused>() { Some(r) => { let f = mapper::failure(&r.0, row); anyhow!(crate::lang::Said { text: f["text"].as_str().unwrap_or("").into(), code: (f["why"] == "login").then_some("login") }) } None => e }
}
fn login(e: &anyhow::Error) -> bool { e.downcast_ref::<Refused>().is_some_and(|r| r.0["code"] == -32000) }

/// The agent is gone in the middle of its work, or was let go.
fn left(row: &Row, c: &Arc<Chat>, was: &Held, error: Option<String>) {
    c.with(|t| {
        t.gone();
        if t.idle() { return }
        if let Some(e) = error { t.done(Some(problem(e))) }
        if let Some(s) = &was.session && was.turn.is_some() { journal::add(row.id, s, t.latest().iter(), Some(&t.plan)); }
    });
}
/// What the agent said in a chat, in the order it said it.
fn heard(row: &'static Row, known: &Arc<Known>, c: &Arc<Chat>, m: &mut Mapper, s: Said, reply: &dyn Fn(Value)) {
    match s {
        Said::Tells("session/update", p) => {
            let u = &p["update"];
            {
                let mut h = c.acp.lock();
                // Of a session within this one: its work is told by the call that began it.
                if h.session.is_some() && p["sessionId"].as_str() != h.session.as_deref() { return }
                if let Some(a) = &mut h.anew && u["sessionUpdate"] != "available_commands_update" { return a.1.on(&mut a.0, u) }
            }
            let late = c.with(|t| { m.on(t, u); t.idle() && t.dirty() });
            if late { afterwards(row, c); }
            news(row, known, c, m);
        }
        Said::Tells(method, p) => c.with(|t| m.aside(t, method, p)),
        Said::Asks(id, method, p) => {
            let leave = { let h = c.acp.lock(); if h.stopping { None } else { Some(()) } }.map(|_| Leave::of(c.lock().meta.mode.as_deref())).unwrap_or_default();
            let r = c.with(|t| {
                let r = m.asked(t, method, p, leave, row);
                if let Err(Some(q)) = &r {
                    c.acp.lock().asked.insert(q["id"].as_str().unwrap_or("").into(), id.clone());
                    t.ask(q.clone());
                }
                r
            });
            match r { Ok(v) => reply(wire::result(id, v)), Err(None) => reply(wire::unknown(id)), Err(Some(_)) => {} }
        }
        Said::Answers(n, r) => {
            // The session is known from here on: what comes next is already of it.
            if let Ok(Some(s)) = r.map(|r| r["sessionId"].as_str()) { c.acp.lock().session = Some(s.into()); }
            let (session, stopping) = { let mut h = c.acp.lock(); if h.turn != Some(n) { return } h.turn = None; h.asked.clear(); (h.session.clone(), std::mem::take(&mut h.stopping)) };
            let cut = json!({"stopReason": "cancelled"});
            c.with(|t| {
                // However it calls it, it was the person who ended it.
                mapper::over(t, m, if stopping { Ok(&cut) } else { r }, row);
                if let Some(s) = &session { journal::add(row.id, s, t.latest().iter(), Some(&t.plan)); }
            });
        }
    }
}
/// Said after the end of the turn: it goes to the journal in a moment, whole.
fn afterwards(row: &'static Row, c: &Arc<Chat>) {
    { let mut h = c.acp.lock(); if !h.said || std::mem::replace(&mut h.late, true) { return } }
    let c = Arc::downgrade(c);
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let Some(c) = c.upgrade() else { return };
        let i = c.lock();
        let mut h = c.acp.lock();
        h.late = false;
        if let Some(s) = h.session.as_ref().filter(|_| i.talk.idle()) { journal::add(row.id, s, i.talk.latest().iter(), None); }
    });
}
/// The model it answers with.
fn shown(c: &Arc<Chat>) {
    let m = c.acp.lock().offer.now("model");
    c.with(|t| if m.is_some() && t.model != m { t.model = m; t.changed(); });
}
/// What else the agent said of itself on the way.
fn news(row: &'static Row, known: &Arc<Known>, c: &Arc<Chat>, m: &mut Mapper) {
    let n = std::mem::take(&mut m.news);
    if let Some(l) = n.commands { known.commands.lock().unwrap().insert(m.cwd.clone(), l); }
    if let Some(t) = n.title { c.name(&t); }
    if n.mode.is_none() && n.options.is_none() { return }
    let to = {
        let mut h = c.acp.lock();
        let was = h.offer.now("mode");
        if let Some(l) = &n.options { h.offer.renew(l); }
        if let Some(m) = &n.mode { h.offer.moded(m); }
        // Only one that changed by itself: ours are asked for with the chat's mode in place already.
        h.offer.now("mode").filter(|_| was != h.offer.now("mode")).map(|t| (t, row.ours(h.offer.now("mode").as_deref(), |k| h.offer.now(k))))
    };
    if n.options.is_some() { let o = c.acp.lock().offer.clone(); known.learn(row, &o, false); shown(c); }
    let Some((theirs, ours)) = to else { return };
    let meta = c.lock().meta.clone();
    if meta.mode.as_deref().and_then(|x| row.way(x)).is_some_and(|w| w.mode == theirs || w.mode.is_empty()) { return }
    let next = match ours { Some(o) => Some(o.into()), None if theirs == "plan" => Some("plan".into()), None if meta.mode.as_deref() == Some("plan") => after_plan(&meta, None).0, None => return };
    c.acp.lock().runs.mode = next.clone();
    c.set_mode(next);
}

impl Acp {
    pub fn new(row: &'static Row, catalog: Arc<Catalog>) -> Self {
        Self { row, known: Arc::new(Known { catalog, commands: Mutex::default(), versions: Mutex::default(), aide: Default::default(), looked: AtomicBool::new(false), found: Mutex::default(), finding: Default::default() }) }
    }
    /// The mode of the chat as this agent has it: one it lacks gives way to a stricter one, and never to a freer one.
    fn fit(&self, c: &Arc<Chat>) -> Result<()> {
        let mode = c.lock().meta.mode.clone();
        let Some(m) = mode.as_deref().filter(|m| self.row.way(m).is_none()) else { return Ok(()) };
        if self.row.way("ask").is_none() { bail!(said!("{0} has no \"Ask first\" mode: it decides itself what is allowed. Choose another access for it below the field", self.row.name)) }
        eprintln!("{}: no mode {m}", self.row.id);
        c.set_mode(Some("ask".into()));
        Ok(())
    }
    fn way(&self, mode: &Option<String>) -> Option<&'static Way> { mode.as_deref().and_then(|m| self.row.way(m)) }
    /// Only a new start takes these.
    fn born(&self, mode: &Option<String>) -> (Option<(&'static str, &'static str)>, bool) { self.way(mode).map_or((None, false), |w| (w.env, w.rules)) }

    async fn choose(&self, c: &Arc<Chat>, what: &str, value: &str) -> Result<bool> {
        let (w, s, set) = { let h = c.acp.lock(); (h.wire.clone().context(said!("The agent isn't running"))?, h.session.clone().context(said!("The session isn't open"))?, h.offer.set(what, value)) };
        let Some(set) = set else { return Ok(false) };
        let r = match &set {
            Set::Already => return Ok(true),
            Set::Option(id, v) => { let mut v = v.clone(); (v["sessionId"], v["configId"]) = (s.into(), id.clone().into()); w.ask("session/set_config_option", v, 30).await }
            Set::Model(m) => w.ask("session/set_model", json!({"sessionId": s, "modelId": m}), 30).await,
            Set::Mode(m) => w.ask("session/set_mode", json!({"sessionId": s, "modeId": m}), 30).await,
        }.map_err(|e| plain(self.row, e))?;
        let mut h = c.acp.lock();
        h.offer.renew(&r["configOptions"]);
        h.offer.chosen(&set);
        drop(h);
        shown(c);
        Ok(true)
    }
    /// Gives the session what the chat is set to.
    async fn adapt(&self, c: &Arc<Chat>, to: &Choice) -> Result<()> {
        let (was, usual) = { let h = c.acp.lock(); (h.runs.clone(), h.usual.clone()) };
        if to.model != was.model && let Some(m) = to.model.clone().or_else(|| usual.now("model")) {
            if !self.choose(c, "model", &m).await? && to.model.is_some() { bail!(said!("{0} doesn't know the model {1}. Choose another one", self.row.name, m)) }
            c.acp.lock().runs.model = to.model.clone();
        }
        // Each model has its own: what this one can't is left as it is.
        if (to.effort != was.effort || to.model != was.model) && let Some(e) = to.effort.clone().or_else(|| usual.now("effort")) { self.choose(c, "effort", &e).await?; }
        c.acp.lock().runs.effort = to.effort.clone();
        if to.mode != was.mode {
            let way = self.way(&to.mode);
            let mode = way.map(|w| w.mode.to_owned()).or_else(|| usual.now("mode")).filter(|m| !m.is_empty());
            // To go on with more freedom than was given is worse than not to go on.
            if let Some(m) = mode && !self.choose(c, "mode", &m).await? && way.is_some_and(|w| !w.rules && w.id != "full") { bail!(said!("{0} has no such access mode: it lacks \"{1}\"", self.row.name, m)) }
            if let Some((k, v)) = way.and_then(|w| w.set) { self.choose(c, k, v).await?; }
            c.acp.lock().runs.mode = to.mode.clone();
        }
        Ok(())
    }
    async fn start(&self, c: &Arc<Chat>) -> Result<()> {
        self.leave(c).await?;
        let meta = c.lock().meta.clone();
        let (row, known, chat, last) = (self.row, self.known.clone(), Arc::downgrade(c), Arc::downgrade(c));
        let mut m = Mapper::new(&meta.cwd);
        let (wire, init) = self.known.open(row, &meta.cwd, Some(&c.id), self.way(&meta.mode), move |s, reply| if let Some(c) = chat.upgrade() { heard(row, &known, &c, &mut m, s, reply) }, move |pid, words| {
            let Some(c) = last.upgrade() else { return };
            // Ours to clear only if no newer one took over.
            let was = { let mine = c.acp.lock().wire.as_ref().is_some_and(|w| w.pid() == pid); mine.then(|| c.acp.take()) };
            if let Some(was) = was { left(row, &c, &was, Some(words)) }
        }).await?;
        {
            let mut h = c.acp.lock();
            (h.wire, h.can) = (Some(wire), init["agentCapabilities"].clone());
            h.can["steers"] = (init["_meta"]["steering"]["supported"] == true || h.can["_meta"]["steering"]["supported"] == true).into();
            h.began = meta.mode.clone();
            (h.session, h.said, h.briefed, h.turn, h.stopping, h.runs) = (None, false, false, None, false, Choice::default());
        }
        if let Err(e) = self.enter(c, &meta).await {
            self.leave(c).await?;
            return Err(plain(row, e));
        }
        Ok(())
    }
    /// The session of the chat, or a new one with the settings of the chat.
    async fn enter(&self, c: &Arc<Chat>, meta: &Meta) -> Result<()> {
        if let Some(s) = &meta.session {
            match self.resume(c, s, &meta.cwd).await {
                Ok(()) => {}
                Err(e) if login(&e) || !c.acp.wire()?.alive() => return Err(e),
                // It forgot the session, or can't go on with any: a new one hears what was said.
                Err(e) => { eprintln!("{}: {e:#}", self.row.id); retell(c, None); }
            }
        } else if let Some(from) = &meta.fork {
            let whole = meta.before.is_none() && c.acp.lock().able("fork");
            let r = if whole { c.acp.wire()?.ask("session/fork", json!({"sessionId": from, "cwd": meta.cwd, "mcpServers": []}), 60).await } else { Err(anyhow!("part")) };
            match r {
                Ok(r) if r["sessionId"].is_string() => {
                    let id = r["sessionId"].as_str().unwrap_or("");
                    journal::copy(self.row.id, from, id);
                    self.opened(c, &r, true);
                    let mut i = c.lock();
                    (i.meta.session, i.meta.fork) = (Some(id.into()), None);
                }
                _ => retell(c, None),
            }
        }
        // Where an empty session can be taken away again, it's ready before the first message.
        if c.acp.lock().session.is_none() { if !c.acp.lock().able("delete") { return Ok(()) } self.fresh(c).await?; }
        let to = Choice::of(&c.lock().meta);
        self.adapt(c, &to).await
    }
    fn opened(&self, c: &Arc<Chat>, r: &Value, said: bool) {
        let mut h = c.acp.lock();
        h.offer = Offer::of(r);
        (h.usual, h.said, h.briefed) = (h.offer.clone(), said, said);
        drop(h);
        shown(c);
    }
    async fn fresh(&self, c: &Arc<Chat>) -> Result<()> {
        let cwd = c.lock().meta.cwd.clone();
        let r = c.acp.wire()?.ask("session/new", json!({"cwd": cwd, "mcpServers": []}), 90).await?;
        if !r["sessionId"].is_string() { bail!(said!("{0} didn't open a session", self.row.name)) }
        self.opened(c, &r, false);
        let offer = c.acp.lock().offer.clone();
        self.known.learn(self.row, &offer, true);
        Ok(())
    }
    async fn resume(&self, c: &Arc<Chat>, session: &str, cwd: &str) -> Result<()> {
        let (w, how) = {
            let mut h = c.acp.lock();
            let how = if h.able("resume") { "session/resume" } else if h.can["loadSession"] == true { "session/load" } else { bail!(said!("it can't continue sessions")) };
            (h.session, h.anew) = (Some(session.into()), Some(Box::new((Talk::new(0), Mapper::new(cwd)))));
            (h.wire.clone().context(said!("The agent isn't running"))?, how)
        };
        let r = w.ask(how, json!({"sessionId": session, "cwd": cwd, "mcpServers": []}), 90).await;
        let anew = c.acp.lock().anew.take();
        let r = match r { Ok(r) => r, Err(e) => { c.acp.lock().session = None; return Err(e) } };
        self.opened(c, &r, true);
        if let Some(x) = anew.and_then(|a| a.0.ctx) { c.with(|t| if t.ctx.is_none() { t.ctx = Some(x); t.changed(); }); }
        // From here on nobody else writes it.
        let extra = std::mem::take(&mut c.acp.lock().extra);
        journal::add(self.row.id, session, extra.iter(), None);
        journal::away(self.row.id, session, false);
        Ok(())
    }
    /// What was said in a session, and what of it a terminal added since the journal was written.
    async fn told(&self, session: &str, cwd: &str, whole: bool) -> Result<(Past, Vec<Value>)> {
        let id = self.row.id;
        let have = journal::read(id, session, whole);
        if have.is_some() && !journal::is_away(id, session) { return Ok((have.unwrap_or_default(), vec![])) }
        let told = self.known.aide.with(self.row, &self.known, async |a| a.told(session, cwd).await).await;
        match (have, told) {
            (None, told) => {
                journal::add(id, session, told.map_err(|e| plain(self.row, e))?.iter(), None);
                // It isn't ours: whoever began it may go on with it.
                journal::away(id, session, true);
                Ok((journal::read(id, session, whole).unwrap_or_default(), vec![]))
            }
            (Some(p), told) => {
                let extra = told.inspect_err(|e| eprintln!("{id}: {e:#}")).ok().and_then(|l| journal::later(&p.items, l))
                    .unwrap_or_else(|| vec![json!({"id": "away", "kind": "note", "text": tr!("{0} doesn't show what was said in the terminal", self.row.name)})]);
                Ok((p, extra))
            }
        }
    }
}
/// The agent can't go back in its session, or has lost it: a new one takes over, and is told what was said, as another agent would be.
fn retell(c: &Chat, until: Option<String>) {
    let mut i = c.lock();
    let empty = i.talk.items().iter().all(|i| i["kind"] != "user");
    let m = &mut i.meta;
    let was = m.session.take().map(|s| (s, false)).or_else(|| Some((m.fork.take()?, true)));
    let (before, since) = (m.before.take(), m.since.take());
    (m.fork, m.named) = (None, m.named || !m.title.is_empty());
    let Some((session, theirs)) = was.filter(|_| !empty) else { return };
    m.legs.push(Leg { agent: m.agent.clone(), session, model: m.model.clone(), effort: m.effort.clone(), speed: m.speed.clone(), since, until: until.or(before), theirs });
}

impl Agent for Acp {
    fn solo(&self) -> bool { true }
    fn heavy(&self) -> bool { true }
    fn hears_why(&self) -> bool { false }
    fn live(&self, c: &Chat) -> bool { c.acp.lock().wire.as_ref().is_some_and(|w| w.alive()) }
    fn has(&self, session: &str) -> bool { journal::has(self.row.id, session) }
    fn kept<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a, bool> {
        Box::pin(async move {
            let s = c.lock().meta.session.clone();
            if s.is_some() && self.row.again.is_empty() { bail!(said!("{0} can't open a conversation by its number in a terminal", self.row.name)) }
            if let Some(s) = &s { journal::away(self.row.id, s, true); }
            Ok(s.is_some())
        })
    }
    fn ready<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> {
        Box::pin(async move {
            if c.lock().talk.idle() { self.fit(c)?; }
            if self.live(c) {
                let (idle, to) = { let i = c.lock(); (i.talk.idle(), Choice::of(&i.meta)) };
                let (runs, began, open) = { let h = c.acp.lock(); (h.runs.clone(), h.began.clone(), h.session.is_some()) };
                // New settings wait for the end of the turn.
                if !idle || open && runs == to { return Ok(()) }
                if self.born(&began) == self.born(&to.mode) { return if open { self.adapt(c, &to).await } else { Ok(()) } }
            }
            let _over = c.acp.ending.lock().await;
            self.start(c).await
        })
    }
    fn send<'a>(&'a self, c: &'a Arc<Chat>, m: Message<'a>) -> Fut<'a> {
        Box::pin(async move {
            let row = self.row;
            if m.mid {
                if c.acp.lock().turn.is_some() && self.steer(c, &m).await? { return Ok(()) }
                // The turn ended just now. Stopped, it put the message back into the queue; else this is the first of a new one.
                if !c.with(|t| { let here = t.item(m.id).is_some(); if here { t.begin(); } here }) { return Ok(()) }
            }
            c.acp.lock().stopping = false;
            if c.acp.lock().session.is_none() {
                self.fresh(c).await.map_err(|e| plain(row, e))?;
                c.acp.lock().runs = Choice::default();
                let to = Choice::of(&c.lock().meta);
                self.adapt(c, &to).await?;
            }
            let compact = m.text.trim() == "/compact";
            let text = if compact { row.compact } else { m.text };
            let (w, session, pictures, brief) = {
                let mut h = c.acp.lock();
                // A command has to stand alone.
                let brief = !h.briefed && !text.starts_with('/');
                h.briefed |= brief;
                (h.wire.clone().context(said!("The agent isn't running"))?, h.session.clone().context(said!("The session isn't open"))?, h.can["promptCapabilities"]["image"] == true, brief)
            };
            let content = blocks(text, m.files, m.before, brief, pictures).await;
            let item = c.lock().talk.item(m.id).cloned();
            journal::add(row.id, &session, item.iter(), None);
            let n = w.number();
            let stopped = {
                let mut h = c.acp.lock();
                h.said = true;
                if !h.stopping { h.turn = Some(n); }
                std::mem::take(&mut h.stopping)
            };
            c.lock().meta.session = Some(session.clone());
            // Stopped before it was heard.
            if stopped { c.with(|t| { t.taken(m.id); t.stopped = true; t.note("note", tr!("Stopped")); t.done(None) }); return Ok(()) }
            if let Err(e) = w.say(n, "session/prompt", json!({"sessionId": session, "prompt": content})) { c.acp.lock().turn = None; return Err(e) }
            c.with(|t| { t.taken(m.id); if compact { t.doing(json!({"k": "compact"})); } });
            Ok(())
        })
    }
    fn stop<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> {
        Box::pin(async move {
            // Already gone, and nobody told of the end.
            if !self.live(c) {
                self.leave(c).await?;
                c.with(|t| if !t.idle() { t.stopped = true; t.done(None) });
                return Ok(())
            }
            let (w, session, asked) = { let mut h = c.acp.lock(); h.stopping = true; (h.wire.clone(), h.session.clone(), std::mem::take(&mut h.asked)) };
            let Some(w) = w else { return Ok(()) };
            // What it asks is answered first: it waits for that and hears nothing else.
            for (id, theirs) in asked { if let Some(q) = c.with(|t| t.unask(&id)) { w.answer(&theirs, mapper::answer(&q, None))?; } }
            let cancel = move |w: &Wire| session.as_ref().map_or(Ok(()), |s| w.tell("session/cancel", json!({"sessionId": s})));
            cancel(&w)?;
            let (turn, row, c) = (c.lock().talk.turns(), self.row, Arc::downgrade(c));
            tokio::spawn(async move {
                // OpenCode misses a word that comes between two steps. One that doesn't hear is ended, if it's still the same turn.
                for wait in [600, 900, 1500, 2000] {
                    tokio::time::sleep(Duration::from_millis(wait)).await;
                    let Some(c) = c.upgrade() else { return };
                    let over = { let i = c.lock(); i.talk.idle() || i.talk.turns() != turn };
                    if over { return }
                    let _ = cancel(&w);
                }
                let Some(c) = c.upgrade() else { return };
                let _over = c.acp.ending.lock().await;
                let was = c.acp.take();
                if let Some(w) = &was.wire { w.end().await; }
                c.with(|t| {
                    t.gone();
                    if !t.idle() { t.stopped = true; t.note("note", tr!("Stopped")); t.done(None) }
                    if let Some(s) = &was.session { journal::add(row.id, s, t.latest().iter(), Some(&t.plan)); }
                });
            });
            Ok(())
        })
    }
    fn answer(&self, c: &Arc<Chat>, ask: &Value, a: &Value) -> Result<()> {
        let id = c.acp.lock().asked.remove(ask["id"].as_str().unwrap_or("")).context(said!("The agent no longer waits for an answer"))?;
        if ask["markdown"] == true && a["choice"] != "deny" {
            // An accepted plan is for doing, in the mode from before it.
            let (to, _) = after_plan(&c.lock().meta, None);
            c.set_mode(to);
        }
        c.acp.wire()?.answer(&id, mapper::answer(ask, Some(a)))
    }
    fn compact<'a>(&'a self, _: &'a Arc<Chat>) -> Fut<'a, bool> {
        Box::pin(async move { if self.row.compact.is_empty() { bail!(said!("{0} can't compact a conversation on request", self.row.name)) } Ok(false) })
    }
    fn back<'a>(&'a self, c: &'a Arc<Chat>, to: &'a Value) -> Fut<'a> {
        Box::pin(async move {
            let id = to["id"].as_str().unwrap_or("").to_owned();
            self.leave(c).await?;
            let mut i = c.lock();
            // A copy that hasn't begun will just end earlier.
            if i.meta.session.is_none() && i.meta.fork.is_some() { i.meta.before = Some(id); return Ok(()) }
            let first = i.meta.since.as_deref() == Some(&id) || i.meta.legs.is_empty() && !i.cut() && i.talk.items().iter().find(|x| x["kind"] == "user").is_some_and(|x| x["id"] == id.as_str());
            if first { (i.meta.session, i.meta.since) = (None, None); return Ok(()) }
            drop(i);
            retell(c, Some(id));
            Ok(())
        })
    }
    fn past<'a>(&'a self, c: &'a Arc<Chat>, loaded: bool) -> Fut<'a, Option<Past>> {
        Box::pin(async move {
            let meta = c.lock().meta.clone();
            let (session, before) = match (&meta.session, &meta.fork) { (Some(s), _) => (s, None), (None, Some(f)) => (f, meta.before.as_deref()), _ => return Ok((!loaded).then(Past::default)) };
            if loaded && (self.live(c) || !journal::is_away(self.row.id, session)) { return Ok(None) }
            if self.live(c) { return Ok(Some(journal::read(self.row.id, session, false).unwrap_or_default())) }
            let (mut p, extra) = self.told(session, &meta.cwd, false).await?;
            if meta.session.is_some() {
                let mut h = c.acp.lock();
                if loaded && h.extra.len() == extra.len() { return Ok(None) }
                h.extra = extra.clone();
            }
            // A copy ends where the part at hand may not reach.
            if p.cut && before.is_some_and(|b| !p.items.iter().any(|i| i["id"] == b)) { p = journal::read(self.row.id, session, true).unwrap_or_default(); }
            p.items.extend(extra);
            Ok(Some(p.until(before)))
        })
    }
    fn whole<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a, Vec<Value>> {
        Box::pin(async move {
            let m = c.lock().meta.clone();
            let Some(s) = m.session.or(m.fork) else { return Ok(vec![]) };
            let mut l = journal::read(self.row.id, &s, true).unwrap_or_default().items;
            l.extend(c.acp.lock().extra.iter().cloned());
            Ok(l)
        })
    }
    fn read<'a>(&'a self, session: &'a str, cwd: &'a str, whole: bool) -> Fut<'a, Past> {
        Box::pin(async move { let (mut p, extra) = self.told(session, cwd, whole).await?; p.items.extend(extra); Ok(p) })
    }
    fn stop_job<'a>(&'a self, _: &'a Arc<Chat>, _: &'a Value) -> Fut<'a> { Box::pin(async { bail!(said!("This agent can only be stopped as a whole")) }) }
    fn leave<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> {
        Box::pin(async move {
            let was = c.acp.take();
            let Some(w) = was.wire.clone() else { return Ok(()) };
            let fell = !w.alive();
            if !fell && let Some(s) = was.blank() { let _ = w.ask("session/delete", json!({"sessionId": s}), 3).await; }
            w.end().await;
            left(self.row, c, &was, fell.then(|| tr!("{0} has exited", self.row.name)));
            Ok(())
        })
    }
    fn commands<'a>(&'a self, cwd: &'a str) -> Fut<'a, Value> {
        Box::pin(async move {
            if let Some(v) = self.known.commands.lock().unwrap().get(cwd) { return Ok(v.clone()) }
            // Those of the project come with the first session in it; until then, those it has everywhere.
            let bare = aide::place().to_string_lossy().into_owned();
            if let Some(v) = self.known.commands.lock().unwrap().get(&bare) { return Ok(v.clone()) }
            let l = self.known.aide.with(self.row, &self.known, async |a| a.commands(self.row).await).await.map_err(|e| plain(self.row, e))?;
            self.known.commands.lock().unwrap().insert(bare, l.clone());
            Ok(l)
        })
    }
    fn look<'a>(&'a self, model: Option<&'a str>) -> Fut<'a> {
        Box::pin(async move {
            // Its models change with it: asked once in a run of the daemon, and of each one how hard it thinks.
            if model.is_none() && self.known.looked.load(Ordering::Relaxed) { return Ok(()) }
            let o = self.known.aide.with(self.row, &self.known, async |a| a.offer(self.row, model).await.cloned()).await.map_err(|e| plain(self.row, e))?;
            self.known.looked.store(true, Ordering::Relaxed);
            match model { None => self.known.learn(self.row, &o, true), Some(m) if o.now("model").as_deref() == Some(m) => self.known.catalog.efforts(self.row.id, m, o.choices("effort").iter().map(|e| e["id"].clone()).collect()), _ => {} }
            Ok(())
        })
    }
    fn found<'a>(&'a self) -> Fut<'a, Vec<Value>> {
        Box::pin(async move {
            if self.row.program().is_none() { return Ok(vec![]) }
            let last = |old: u64| self.known.found.lock().unwrap().as_ref().filter(|x| x.0.elapsed() < Duration::from_secs(old)).map(|x| x.1.clone());
            if let Some(l) = last(60) { return Ok(l) }
            let (row, known) = (self.row, self.known.clone());
            let asked = tokio::spawn(async move {
                let _one = known.finding.lock().await;
                if known.found.lock().unwrap().as_ref().is_some_and(|x| x.0.elapsed() < Duration::from_secs(60)) { return }
                match known.aide.with(row, &known, async |a| a.sessions(row).await).await {
                    Ok(l) => *known.found.lock().unwrap() = Some((Instant::now(), l)),
                    Err(e) => { eprintln!("{}: {e:#}", row.id); known.found.lock().unwrap().get_or_insert((Instant::now(), vec![])); }
                }
            });
            // The search doesn't wait for a slow one: it's there for the next letter.
            let _ = tokio::time::timeout(Duration::from_millis(2500), asked).await;
            Ok(last(3600).unwrap_or_default())
        })
    }
    fn close<'a>(&'a self, chats: &'a [Arc<Chat>]) -> Fut<'a> {
        Box::pin(async move { tokio::join!(futures_util::future::join_all(chats.iter().map(|c| self.leave(c))), self.known.aide.close()); Ok(()) })
    }
}
impl Acp {
    /// Into the turn that goes on, at its next step, where the agent can.
    /// False: there is no such turn any more.
    async fn steer(&self, c: &Arc<Chat>, m: &Message<'_>) -> Result<bool> {
        let (w, session, able, pictures) = { let h = c.acp.lock(); (h.wire.clone().context(said!("The agent isn't running"))?, h.session.clone(), h.can["steers"] == true, h.can["promptCapabilities"]["image"] == true) };
        if !able || m.text.starts_with('/') { return Err(NotNow.into()) }
        let r = w.ask("_session/steering", json!({"sessionId": session, "prompt": blocks(m.text, m.files, None, false, pictures).await}), 20).await;
        let how = r.ok().and_then(|r| r["outcome"].as_str().map(str::to_owned)).unwrap_or_default();
        if how == "injected" { c.with(|t| t.taken(m.id)); return Ok(true) }
        // It says the turn is over: the word of that is on its way.
        if how == "promptRequired" { for _ in 0..40 { if c.acp.lock().turn.is_none() { return Ok(false) } tokio::time::sleep(Duration::from_millis(50)).await; } }
        Err(NotNow.into())
    }
}
/// A message as ACP has it. The words of the person come after what was said before them, and what the agent has to know of its place after both.
async fn blocks(text: &str, files: &[String], before: Option<&str>, brief: bool, pictures: bool) -> Vec<Value> {
    let mut l: Vec<Value> = before.map(str::to_owned).into_iter().chain([attach::join(text, files)]).chain(brief.then(|| attach::aside(&crate::brief()))).map(|t| json!({"type": "text", "text": t})).collect();
    if pictures { for p in files.iter().filter(|p| attach::is_image(p)) { if let Some(b) = attach::block(p).await { l.push(json!({"type": "image", "data": b["source"]["data"], "mimeType": b["source"]["media_type"]})); } } }
    l
}
