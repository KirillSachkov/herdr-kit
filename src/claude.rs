//! Claude Code over its own stream-json protocol: the user's CLI, login and settings.
use crate::{agent::{Agent, Fut, Message, Past}, attach, catalog::Catalog, chat::{cleared, Chat, Meta}, history, proc::{self, Proc}, talk::{Talk, problem}, tools};
use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use std::{collections::HashMap, path::Path, sync::{Arc, Mutex, MutexGuard}, time::{Duration, Instant}};
use tokio::{process::Command, sync::oneshot};

/// What Claude Code keeps of a chat between its calls. Only this module looks inside.
/// Taken after the chat's own lock or without it, never before it.
#[derive(Default)]
pub struct Hold {
    held: Mutex<Held>,
    /// Held while a deaf one is ended: until then the session isn't free, and nobody but us has it.
    ending: tokio::sync::Mutex<()>,
}
#[derive(Default)]
struct Held {
    proc: Option<Proc>,
    /// The person went back: it resumes from this record of the session.
    cut: Option<(String, String)>,
    /// What it runs with now; what the chat is set to may be newer.
    runs: Choice,
    /// Size of the session file when it was read or our own agent left it: more than that was added by a terminal.
    size: u64,
    /// Our questions to it, by id.
    asked: HashMap<String, oneshot::Sender<Result<Value>>>,
}
#[derive(Default, Clone, PartialEq)]
struct Choice { model: Option<String>, effort: Option<String>, fast: bool, mode: Option<String> }
impl Choice {
    fn of(m: &Meta) -> Self { Self { model: m.model.clone(), effort: m.effort.clone(), fast: m.speed.as_deref() == Some(FAST), mode: m.mode.clone() } }
}
impl Hold {
    fn lock(&self) -> MutexGuard<'_, Held> { self.held.lock().unwrap() }
    fn take(&self) -> Option<Proc> {
        let mut h = self.lock();
        h.asked.clear();
        h.proc.take()
    }
}
/// Our agent is gone. What it wrote is on the screen already, with the notes and errors that no file keeps.
fn left(c: &Arc<Chat>, error: Option<String>) {
    let session = c.lock().meta.session.clone();
    c.claude.lock().size = size(session.as_deref().and_then(history::claude_file).as_deref());
    c.with(|t| { t.gone(); if let Some(e) = error && !t.idle() { t.done(Some(problem(e))) } });
}
fn size(file: Option<&Path>) -> u64 {
    file.and_then(|p| p.metadata().ok()).map_or(0, |m| m.len())
}

pub struct Claude {
    known: Arc<Known>,
}
struct Known {
    catalog: Arc<Catalog>,
    /// Commands by folder, for projects have their own, and when they were heard. `first`: one of the CLI itself, which it reads only at the start of a message.
    commands: Mutex<HashMap<String, (Instant, Value)>>,
}
impl Known {
    /// The CLI's answer to `hello`.
    fn learn(&self, cwd: &str, v: &Value) -> Value {
        let r = &v["response"]["response"];
        let commands: Value = r["commands"].as_array().into_iter().flatten().filter(|m| { let w = |k: &str| m[k].as_str().unwrap_or(""); !w("name").starts_with("__") && !w("description").starts_with("(removed)") })
            .map(|m| { let mut c = json!({"name": m["name"], "about": m["description"]}); if m["builtin"] == true { c["first"] = true.into(); } c }).collect();
        self.commands.lock().unwrap().insert(cwd.into(), (Instant::now(), commands.clone()));
        self.catalog.learn("claude", r["models"].as_array().into_iter().flatten().map(|m| json!({"id": m["value"], "name": m["displayName"], "about": m["description"], "efforts": m["supportedEffortLevels"], "speeds": speeds(m)})).collect());
        commands
    }
}
/// Its fast mode. Paid from usage credits, so it is on only where the person has chosen it: https://code.claude.com/docs/en/fast-mode
const FAST: &str = "fast";
fn speeds(m: &Value) -> Value {
    // The CLI still names Opus 4.8, and the API refuses it since 30.11.2026.
    let has = m["supportsFastMode"] == true && !m["value"].as_str().unwrap_or("").contains("opus-4-8");
    if has { json!([{"id": FAST, "name": "Fast"}]) } else { json!([]) }
}
/// Why the answers go at the usual speed though fast mode is chosen. `v`: what tells of it, the beginning of a turn or its end.
fn slow(v: &Value) -> Option<String> {
    if v["fast_mode_state"] == "cooldown" { return Some(tr!("Fast mode has reached its limit: until it is back, the answers come at the usual speed").into()) }
    match v["fast_mode_disabled_reason"].as_str().filter(|_| v["fast_mode_state"] == "off")? {
        // Nobody has asked for it.
        "sdk_opt_in_required" => None,
        "extra_usage_disabled" => Some(tr!("Fast mode is paid from usage credits, and they are off: the answers come at the usual speed. Turn the credits on at claude.ai, Settings, Usage").into()),
        why => Some(tr!("Fast mode didn't turn on ({0}): the answers come at the usual speed", why).into()),
    }
}
/// How old a list of commands may get.
const STALE: Duration = Duration::from_secs(30);
fn is_hello(v: &Value) -> bool { v["type"] == "control_response" && v["response"]["request_id"] == "init" }

/// What Claude Code writes of who began a session.
pub const ENTRY: &str = "herdr-kit";

/// Our access modes in its words.
const MODES: [(&str, &str); 4] = [("ask", "default"), ("edits", "acceptEdits"), ("plan", "plan"), ("full", "bypassPermissions")];
fn mode(m: &str) -> &str {
    MODES.iter().find(|x| x.0 == m).map_or(m, |x| x.1)
}
/// What the person set Claude Code to use everywhere.
pub fn settings() -> Value {
    let text = std::fs::read_to_string(history::claude_dir().join("settings.json")).unwrap_or_default();
    set_in(&serde_json::from_str(&text).unwrap_or(Value::Null))
}
fn set_in(v: &Value) -> Value {
    let word = v["permissions"]["defaultMode"].as_str().unwrap_or("default");
    json!({"model": v["model"], "effort": v["effortLevel"], "mode": MODES.iter().find(|x| x.1 == word).map(|x| x.0)})
}

fn command(cwd: &str) -> Command {
    let mut cmd = Command::new(crate::acp::known::program("claude",&[]).unwrap_or_else(||"claude".into()));
    cmd.args(["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--verbose"]).arg("--plugin-dir").arg(crate::agent_dir());
    // A task list, and a word when the agent has nothing left to do.
    // Without a name of its own it takes itself for a script's, and gives its conversations no titles.
    cmd.env("CLAUDE_CODE_ENTRYPOINT", ENTRY);
    cmd.env("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1").env("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS", "1");
    // To look at other threads needs no leave; to begin or to end one does.
    cmd.args(["--allowedTools", "Bash(kit threads),Bash(kit find:*),Bash(kit read:*),Bash(kit help),Bash(kit show:*),Bash(kit projects)"]);
    crate::give_kit(&mut cmd);
    cmd.current_dir(cwd);
    cmd
}
fn hello() -> Value {
    json!({"type": "control_request", "request_id": "init", "request": {"subtype": "initialize"}})
}

impl Claude {
    pub fn new(catalog: Arc<Catalog>) -> Self {
        Self { known: Arc::new(Known { catalog, commands: Mutex::default() }) }
    }
    /// Two programs writing one session corrupt it: refuse while a terminal has it open. One that was closed just now takes a moment to go.
    async fn free(&self, c: &Chat) -> Result<()> {
        let _over = c.claude.ending.lock().await;
        for _ in 0..30 {
            if c.claude.lock().proc.is_some() { return Ok(()) }
            let session = c.lock().meta.session.clone();
            if session.is_none_or(|s| !history::claude_live().contains_key(&s)) { return Ok(()) }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        bail!(said!("This conversation is open in a terminal. Close it there and the chat will go on"))
    }
    /// Gives a running agent the settings chosen since it began: a new one would end what goes on in the background.
    async fn adapt(&self, c: &Chat, to: &Choice) -> Result<()> {
        let was = c.claude.lock().runs.clone();
        if to.model != was.model {
            // Without one it takes what is set for everywhere.
            request(c, match &to.model { Some(m) => json!({"subtype": "set_model", "model": m}), None => json!({"subtype": "set_model"}) }).await?;
            c.claude.lock().runs.model = to.model.clone();
        }
        if to.effort != was.effort {
            request(c, json!({"subtype": "apply_flag_settings", "settings": {"effortLevel": to.effort}})).await?;
            c.claude.lock().runs.effort = to.effort.clone();
        }
        if to.fast != was.fast {
            request(c, json!({"subtype": "apply_flag_settings", "settings": {"fastMode": to.fast}})).await?;
            c.claude.lock().runs.fast = to.fast;
        }
        if to.mode != was.mode {
            let usual = settings()["mode"].as_str().unwrap_or("ask").to_owned();
            request(c, json!({"subtype": "set_permission_mode", "mode": mode(to.mode.as_deref().unwrap_or(&usual))})).await?;
            c.claude.lock().runs.mode = to.mode.clone();
        }
        Ok(())
    }
    async fn start(&self, c: &Arc<Chat>) -> Result<()> {
        self.leave(c).await?;
        let meta = c.lock().meta.clone();
        let mut cmd = command(&meta.cwd);
        cmd.env("HERDR_KIT_CHAT", &c.id);
        cmd.args(["--include-partial-messages", "--permission-prompt-tool", "stdio", "--thinking-display", "summarized"]);
        if let Some(m) = &meta.model { cmd.args(["--model", m]); }
        if let Some(e) = &meta.effort { cmd.args(["--effort", e]); }
        if Choice::of(&meta).fast { cmd.args(["--settings", r#"{"fastMode":true}"#]); }
        if let Some(m) = &meta.mode {
            cmd.args(["--permission-mode", mode(m)]);
        }
        // Not given by this, only possible to give later.
        cmd.arg("--allow-dangerously-skip-permissions");
        let session = meta.session.clone().unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        match &meta.fork {
            _ if history::claude_file(&session).is_some() => {
                cmd.args(["--resume", &session]);
                if let Some((_, p)) = c.claude.lock().cut.as_ref().filter(|x| x.0 == session) { cmd.args(["--resume-session-at", p]); }
            }
            Some(from) => match meta.before.as_deref().and_then(|b| history::claude_before(&history::claude_file(from)?, b)) {
                // A copy up to the first message is a new conversation.
                Some(None) => { cmd.args(["--session-id", &session]); }
                at => {
                    cmd.args(["--resume", from, "--fork-session", "--session-id", &session]);
                    if let Some(Some(p)) = at { cmd.args(["--resume-session-at", &p]); }
                }
            },
            None => { cmd.args(["--session-id", &session]); }
        }
        let (chat, last, known) = (Arc::downgrade(c), Arc::downgrade(c), self.known.clone());
        let mut m = Mapper { cwd: meta.cwd.clone(), ..Default::default() };
        // Held while it starts: one that ends at once must find itself here.
        let mut h = c.claude.lock();
        let p = Proc::start(cmd, move |v, reply| {
            if is_hello(&v) { known.learn(&m.cwd, &v); return }
            let Some(c) = chat.upgrade() else { return };
            if v["type"] == "control_response" && !m.context_reply(&v["response"]) { return answered(&c, &v["response"]) }
            if v["type"] == "system" && v["subtype"] == "init" { follow(&c, v["session_id"].as_str()); }
            if v["type"] == "control_request" { m.chosen = c.lock().meta.mode.clone(); }
            c.with(|t| m.on(t, &v, reply));
        }, move |pid, words| {
            let Some(c) = last.upgrade() else { return };
            // Ours to clear only if no newer one took over.
            let mine = { let mut h = c.claude.lock(); let mine = h.proc.as_ref().is_some_and(|p| p.pid() == pid); if mine { h.proc = None; h.asked.clear(); } mine };
            if mine { left(&c, Some(if words.is_empty() { tr!("Claude Code has exited").into() } else { words })) }
        })?;
        p.write(hello())?;
        (h.proc, h.cut, h.runs) = (Some(p), None, Choice::of(&meta));
        drop(h);
        c.lock().meta.session = Some(session);
        Ok(())
    }
}
fn write(c: &Chat, v: Value) -> Result<()> {
    c.claude.lock().proc.as_ref().context(said!("Claude Code isn't running"))?.write(v)
}
fn control(c: &Chat, request: Value) -> Result<()> {
    write(c, json!({"type": "control_request", "request_id": uuid::Uuid::new_v4().to_string(), "request": request}))
}
/// The same, and waits for its answer.
async fn request(c: &Chat, request: Value) -> Result<Value> {
    let (id, (tx, rx)) = (uuid::Uuid::new_v4().to_string(), oneshot::channel());
    c.claude.lock().asked.insert(id.clone(), tx);
    write(c, json!({"type": "control_request", "request_id": id, "request": request}))?;
    match tokio::time::timeout(Duration::from_secs(10), rx).await {
        Ok(r) => r.context(said!("Claude Code has exited"))?,
        Err(_) => { c.claude.lock().asked.remove(&id); bail!(said!("Claude Code didn't answer")) }
    }
}
fn answered(c: &Chat, r: &Value) {
    let Some(tx) = r["request_id"].as_str().and_then(|id| c.claude.lock().asked.remove(id)) else { return };
    let _ = tx.send(match r["error"].as_str() { Some(e) => Err(anyhow!("{e}")), None => Ok(r["response"].clone()) });
}
/// After `/clear` the CLI goes on in a new session: so does the chat. The one before stays on the disk as any past one.
fn follow(c: &Arc<Chat>, session: Option<&str>) {
    let Some(new) = session else { return };
    {
        let mut i = c.lock();
        if i.meta.session.as_deref() == Some(new) { return }
        let old = i.meta.session.replace(new.into()).filter(|s| history::claude_file(s).is_some());
        (i.meta.fork, i.meta.before, i.meta.since) = (None, None, None);
        // What other agents had before is of the conversation that was cleared.
        let legs = std::mem::take(&mut i.meta.legs).into_iter().filter(|l| !l.theirs).map(|l| l.session);
        i.meta.past.extend(legs.chain(old));
    }
    c.with(|t| t.anew(cleared()));
}

impl Agent for Claude {
    fn solo(&self) -> bool { true }
    fn live(&self, c: &Chat) -> bool { c.claude.lock().proc.as_ref().is_some_and(Proc::alive) }
    fn has(&self, session: &str) -> bool { history::claude_file(session).is_some() }
    fn kept<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a, bool> {
        Box::pin(async move { let s = c.lock().meta.session.clone(); Ok(s.is_some_and(|s| self.has(&s))) })
    }
    fn title(&self, m: &Meta) -> Option<String> { history::claude_title(&history::claude_file(m.session.as_deref()?)?) }

    fn ready<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> {
        Box::pin(async move {
            if self.live(c) {
                let (idle, alone, to) = { let i = c.lock(); (i.talk.idle(), i.talk.jobs().is_empty(), Choice::of(&i.meta)) };
                // New settings wait for the end of the turn.
                if !idle || c.claude.lock().runs == to { return Ok(()) }
                match self.adapt(c, &to).await {
                    Ok(()) => return Ok(()),
                    // It can't change on the way. What goes on in the background is worth more: the settings wait for its end.
                    Err(e) if !alone && self.live(c) => { eprintln!("claude: {e:#}"); return Ok(()) }
                    Err(_) => {}
                }
            }
            self.free(c).await?;
            self.start(c).await
        })
    }
    fn send<'a>(&'a self, c: &'a Arc<Chat>, m: Message<'a>) -> Fut<'a> {
        Box::pin(async move {
            // The message is the last of the texts: only there Claude Code takes it for a command.
            let mut content: Vec<Value> = m.before.map(str::to_owned).into_iter().chain([attach::join(m.text, m.files)]).map(|t| json!({"type": "text", "text": t})).collect();
            for p in m.files.iter().filter(|p| attach::is_image(p)) {
                content.extend(attach::block(p).await);
            }
            let session = c.lock().meta.session.clone();
            let mut v = json!({"type": "user", "uuid": m.id, "message": {"role": "user", "content": content}, "parent_tool_use_id": null, "session_id": session});
            if m.mid { v["priority"] = "next".into(); }
            write(c, v)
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
            control(c, json!({"subtype": "interrupt", "cancel_queued": true}))?;
            // One that doesn't hear is ended, if it's still the same turn.
            let (turn, c) = (c.lock().talk.turns(), Arc::downgrade(c));
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_secs(5)).await;
                let Some(c) = c.upgrade() else { return };
                if { let i = c.lock(); i.talk.idle() || i.talk.turns() != turn } { return }
                let _over = c.claude.ending.lock().await;
                let old = c.claude.take();
                if let Some(p) = old { p.end().await; left(&c, None); }
                c.with(|t| if !t.idle() { t.stopped = true; t.done(None) });
            });
            Ok(())
        })
    }
    fn answer(&self, c: &Arc<Chat>, ask: &Value, a: &Value) -> Result<()> {
        let mut r = reply(ask, a);
        if ask["markdown"] == true && r["behavior"] == "allow" {
            // An accepted plan is for doing: it goes on in the mode from before it, else in what is set for everywhere.
            let (to, word) = after_plan(&c.lock().meta, settings()["mode"].as_str());
            r["updatedPermissions"] = json!([{"type": "setMode", "mode": mode(&word), "destination": "session"}]);
            write(c, json!({"type": "control_response", "response": {"subtype": "success", "request_id": ask["id"], "response": r}}))?;
            c.claude.lock().runs.mode = to.clone();
            c.set_mode(to);
            return Ok(())
        }
        write(c, json!({"type": "control_response", "response": {"subtype": "success", "request_id": ask["id"], "response": r}}))
    }
    fn back<'a>(&'a self, c: &'a Arc<Chat>, to: &'a Value) -> Fut<'a> {
        Box::pin(async move {
            self.free(c).await?;
            let id = to["id"].as_str().unwrap_or("").to_owned();
            let (session, copy) = { let i = c.lock(); (i.meta.session.clone(), i.meta.fork.is_some()) };
            let file = session.as_deref().and_then(history::claude_file);
            // A copy that hasn't begun will just end earlier.
            if file.is_none() && copy {
                c.lock().meta.before = Some(id);
                return self.leave(c).await;
            }
            let cut = match file {
                Some(f) => tokio::task::spawn_blocking(move || history::claude_before(&f, &id)).await?.context(said!("Can't return to this message: it was sent in the middle of the work"))?,
                None => None,
            };
            {
                let mut i = c.lock();
                (i.meta.fork, i.meta.before) = (None, None);
                if cut.is_none() { i.meta.session = None; }
            }
            c.claude.lock().cut = session.zip(cut);
            self.leave(c).await
        })
    }
    fn past<'a>(&'a self, c: &'a Arc<Chat>, loaded: bool) -> Fut<'a, Option<Past>> {
        Box::pin(async move {
            if loaded && self.live(c) { return Ok(None) }
            let meta = c.lock().meta.clone();
            // A copy has no file of its own until its first turn.
            let own = meta.session.as_deref().and_then(history::claude_file);
            let (file, before) = match (own, &meta.fork) { (None, Some(from)) => (history::claude_file(from), meta.before.clone()), (own, _) => (own, None) };
            let size = size(file.as_deref());
            if std::mem::replace(&mut c.claude.lock().size, size) == size && loaded { return Ok(None) }
            Ok(Some(match file {
                Some(file) => tokio::task::spawn_blocking(move || {
                    let p = history::claude_items(&file, &meta.cwd, false);
                    // A copy ends where the part at hand may not reach.
                    if p.cut && before.as_ref().is_some_and(|b| !p.items.iter().any(|i| i["id"] == **b)) { history::claude_items(&file, &meta.cwd, true) } else { p }.until(before.as_deref())
                }).await?,
                None => Past::default(),
            }))
        })
    }
    fn read<'a>(&'a self, session: &'a str, cwd: &'a str, whole: bool) -> Fut<'a, Past> {
        Box::pin(async move {
            let (Some(file), cwd) = (history::claude_file(session), cwd.to_owned()) else { return Ok(Past::default()) };
            Ok(tokio::task::spawn_blocking(move || history::claude_items(&file, &cwd, whole)).await?)
        })
    }
    fn seen(&self, c: &Chat) {
        let session = c.lock().meta.session.clone();
        c.claude.lock().size = size(session.as_deref().and_then(history::claude_file).as_deref());
    }
    fn whole<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a, Vec<Value>> {
        Box::pin(async move {
            let m = c.lock().meta.clone();
            let Some(file) = m.session.as_deref().and_then(history::claude_file).or_else(|| history::claude_file(m.fork.as_deref()?)) else { return Ok(vec![]) };
            Ok(tokio::task::spawn_blocking(move || history::claude_items(&file, &m.cwd, true).items).await?)
        })
    }
    fn stop_job<'a>(&'a self, c: &'a Arc<Chat>, job: &'a Value) -> Fut<'a> {
        Box::pin(async move { control(c, json!({"subtype": "stop_task", "task_id": job["id"]})) })
    }
    fn leave<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> {
        Box::pin(async move {
            let old = c.claude.take();
            if let Some(p) = old {
                // One that fell in the middle of a turn has cut it.
                let fell = !p.alive();
                p.end().await;
                left(c, fell.then(|| tr!("Claude Code has exited").into()));
            }
            Ok(())
        })
    }
    fn commands<'a>(&'a self, cwd: &'a str) -> Fut<'a, Value> {
        Box::pin(async move {
            async fn ask(k: Arc<Known>, cwd: String) -> Result<Value> {
                let v = proc::ask(command(&cwd), hello(), |v| is_hello(v).then(|| v.clone())).await?;
                Ok(k.learn(&cwd, &v))
            }
            let had = self.known.commands.lock().unwrap().get_mut(cwd).map(|(at, v)| {
                // A skill may have come since: whoever asks next hears of it.
                let old = at.elapsed() > STALE;
                if old { *at = Instant::now(); tokio::spawn(ask(self.known.clone(), cwd.into())); }
                v.clone()
            });
            match had { Some(v) => Ok(v), None => ask(self.known.clone(), cwd.into()).await }
        })
    }
    fn close<'a>(&'a self, chats: &'a [Arc<Chat>]) -> Fut<'a> {
        Box::pin(async move { futures_util::future::join_all(chats.iter().map(|c| self.leave(c))).await; Ok(()) })
    }
}

/// The plan's limits, as the CLI tells them.
pub async fn limits() -> Result<Value> {
    let mut c = Command::new(crate::acp::known::program("claude",&[]).unwrap_or_else(||"claude".into()));
    c.args(["-p", "--safe-mode", "--no-session-persistence", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]).current_dir(crate::home());
    proc::ask(c, json!({"type": "control_request", "request_id": "u", "request": {"subtype": "get_usage", "skip_behaviors": true}}), |v| (v["type"] == "control_response").then(|| v["response"]["response"].clone())).await
}

/// The mode a chat goes on in after its plan is accepted: as the chat keeps it (None: nothing chosen), and the word for it.
pub fn after_plan(m: &Meta, usual: Option<&str>) -> (Option<String>, String) {
    let to = if m.mode.as_deref() == Some("plan") { m.unplanned.clone() } else { m.mode.clone() }.filter(|x| x != "plan");
    match (to, usual) {
        (Some(x), _) => (Some(x.clone()), x),
        (None, Some(u)) if u != "plan" => (None, u.into()),
        _ => (Some("ask".into()), "ask".into()),
    }
}
/// What "Always" will allow and for how long.
fn always(l: &Value) -> Option<String> {
    let all: Vec<String> = l.as_array().into_iter().flatten().filter_map(|s| {
        let what = match s["type"].as_str()? {
            "addRules" | "replaceRules" => s["rules"].as_array()?.iter().filter_map(|r| { let n = r["toolName"].as_str()?; Some(match r["ruleContent"].as_str() { Some(c) => format!("{n}({c})"), None => tr!("{0}: any call", n) }) }).collect::<Vec<_>>().join(", "),
            "addDirectories" => tr!("work in {0}", s["directories"].as_array()?.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")),
            "setMode" => match s["mode"].as_str()? { "acceptEdits" => tr!("all file edits").into(), "bypassPermissions" => tr!("everything without asking").into(), m => tr!("the mode {0}", m) },
            _ => return None,
        };
        let long = match s["destination"].as_str() { Some("userSettings") => tr!("in all projects"), Some("projectSettings") => tr!("in this project, for everyone"), Some("localSettings") => tr!("in this project"), _ => tr!("until the session ends") };
        Some(format!("{} – {long}", tools::clip(&what, 300)))
    }).collect();
    (!all.is_empty()).then(|| tr!("Always: {0}", all.join("; ")))
}

fn granted(v: &Value) -> Value {
    json!({"type": "control_response", "response": {"subtype": "success", "request_id": v["request_id"], "response": {"behavior": "allow", "updatedInput": v["request"]["input"]}}})
}
/// The person's answer in the words of the protocol.
fn reply(ask: &Value, a: &Value) -> Value {
    let input = &ask["raw"]["input"];
    if !a["answers"].is_null() {
        // Claude keys the answers by the question's text.
        let given: HashMap<&str, String> = ask["questions"].as_array().into_iter().flatten().filter_map(|q| {
            let v = a["answers"][q["id"].as_str()?].as_array()?;
            Some((q["text"].as_str()?, v.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")))
        }).collect();
        return json!({"behavior": "allow", "updatedInput": {"questions": input["questions"], "answers": given}});
    }
    match a["choice"].as_str() {
        Some("allow") => json!({"behavior": "allow", "updatedInput": input}),
        Some("always") => json!({"behavior": "allow", "updatedInput": input, "updatedPermissions": ask["raw"]["permission_suggestions"]}),
        _ => json!({"behavior": "deny", "message": a["message"].as_str().filter(|s| !s.is_empty()).unwrap_or(tr!("The user declined the action"))}),
    }
}

/// Records of the protocol → what the conversation shows.
#[derive(Default)]
struct Mapper {
    cwd: String,
    /// Older CLIs ignore detail=summary and make token-counting API calls.
    summary: bool,
    /// Only the latest turn may update the meter. Keep its model capacity as a fallback on error.
    context: Option<(String, Option<u64>)>,
    msg: String,
    streamed: std::collections::HashSet<String>,
    blocks: HashMap<u64, (String, &'static str)>,
    /// A sub-agent's own sub-agents, by the call that began them: they show in the row of the first one.
    under: HashMap<String, String>,
    /// The CLI's words about a failed request, and what kind it was.
    failed: Option<(String, String)>,
    /// When a used-up limit comes back.
    limit: Option<u64>,
    /// The turn was stopped or failed: the queue waits for the person.
    held: bool,
    /// The last message was a whole answer.
    ended: bool,
    /// The mode the CLI says it works in, and the one the person chose for this chat; None: as everywhere.
    mode: String,
    chosen: Option<String>,
}
fn thousands(v: &Value) -> Option<u64> {
    v.as_u64().map(|n| n.div_ceil(1000))
}
impl Mapper {
    fn context_reply(&self, r: &Value) -> bool {
        self.context.as_ref().is_some_and(|(id, _)| r["request_id"] == id.as_str())
    }
    fn context_window(&mut self, t: &mut Talk, usage: &Value, reply: &dyn Fn(Value)) {
        let Some((used, _)) = t.ctx else { return };
        // A helper's context window can be larger than the main model's.
        let own = t.model.as_deref().and_then(|id| usage.get(id).or_else(|| usage.get(id.trim_end_matches("[1m]"))))
            .or_else(|| usage.as_object().filter(|m| m.len() == 1 && t.model.is_none())?.values().next());
        let capacity = own.and_then(|m| m["contextWindow"].as_u64()).filter(|n| *n > 0);
        if self.summary {
            let id = uuid::Uuid::new_v4().to_string();
            reply(json!({"type": "control_request", "request_id": id, "request": {"subtype": "get_context_usage", "detail": "summary"}}));
            self.context = Some((id, capacity));
        } else if let Some(window) = capacity {
            t.ctx = Some((used, window));
        }
    }
    /// Full access: nothing needs leave. Still asked is what only the person knows, a question or a plan to accept,
    /// and what they told the CLI to ask about: a rule, a hook, messages to other machines (`isolatePeerMachines`).
    fn free(&self, r: &Value) -> bool {
        let full = match &self.chosen { Some(m) => m == "full", None => self.mode == mode("full") };
        full && r["requires_user_interaction"] != true
            && !matches!(r["tool_name"].as_str(), Some("AskUserQuestion" | "ExitPlanMode" | "SendMessage" | "SendFile"))
            && !matches!(r["decision_reason_type"].as_str(), Some("rule" | "hook"))
    }
    fn on(&mut self, t: &mut Talk, v: &Value, reply: &dyn Fn(Value)) {
        // From here on a message is in the conversation; before that a stop drops it.
        if v["type"] == "command_lifecycle" && v["state"] == "started" { return t.taken(v["command_uuid"].as_str().unwrap_or("")) }
        let sub = v["parent_tool_use_id"].as_str().map(|s| self.under.get(s).cloned().unwrap_or_else(|| s.to_owned()));
        let sub = sub.as_deref();
        if let Some(m) = v["permissionMode"].as_str().filter(|_| v["type"] == "system") { self.mode = m.into(); }
        match v["type"].as_str().unwrap_or("") {
            "control_response" if self.context_reply(&v["response"]) => {
                let fallback = self.context.take().and_then(|(_, capacity)| capacity);
                let u = &v["response"]["response"];
                // On the first reply /context already shows the next automatic window.
                let window = ["autoWindowAhead", "rawMaxTokens", "maxTokens"].into_iter()
                    .find_map(|k| u[k].as_u64().filter(|n| *n > 0)).or(fallback);
                if let (Some((used, _)), Some(window)) = (t.ctx, window) {
                    let used = u["totalTokens"].as_u64().filter(|n| *n > 0).unwrap_or(used);
                    t.ctx = Some((used, window));
                    t.changed();
                }
            }
            "stream_event" if sub.is_none() => self.stream(t, &v["event"]),
            "assistant" => self.assistant(t, v, sub),
            "user" if sub.is_none() => {
                for b in v["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_result") {
                    // What went to the background answers at once and works on.
                    t.edit(b["tool_use_id"].as_str().unwrap_or(""), |i| if i["tool"]["back"] != true { tools::answered(&mut i["tool"], b, &v["tool_use_result"]); i["end"] = history::now().into(); });
                }
                if let (Some(id), Some(f)) = (v["tool_use_result"]["backgroundTaskId"].as_str(), v["tool_use_result"]["backgroundOutputPath"].as_str()) { t.job_edit(id, |j| j["file"] = f.into()); }
                if tools::plan_after(&mut t.plan, &v["tool_use_result"]) { t.changed(); }
            }
            "user" => for b in v["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_result") {
                t.edit(sub.unwrap_or(""), |i| if let Some(k) = i["tool"]["kids"].as_array_mut().into_iter().flatten().find(|k| k["id"] == b["tool_use_id"]) { k["st"] = if b["is_error"] == true { "error" } else { "ok" }.into(); });
            },
            // Even without questions the CLI asks about some removals. Full access is the person's answer to them.
            "control_request" if v["request"]["subtype"] == "can_use_tool" && self.free(&v["request"]) => reply(granted(v)),
            "control_request" if v["request"]["subtype"] == "can_use_tool" => t.ask(question(v, &self.cwd)),
            // The CLI waits for these: say no rather than hang. It expects silence for request_user_dialog.
            "control_request" if v["request"]["subtype"] != "request_user_dialog" => reply(json!({"type": "control_response", "response": {"subtype": "error", "request_id": v["request_id"], "error": "not supported by herdr-kit"}})),
            "control_cancel_request" => { t.unask(v["request_id"].as_str().unwrap_or("")); }
            "system" => match v["subtype"].as_str().unwrap_or("") {
                "init" => {
                    self.context = None;
                    self.summary = v["claude_code_version"].as_str().is_some_and(|s| !crate::acp::known::older(s, "2.1.257"));
                    if t.model.as_deref() != v["model"].as_str() { t.ctx = None; }
                    t.model = v["model"].as_str().map(str::to_owned);
                    for m in v["mcp_servers"].as_array().into_iter().flatten().filter(|m| m["status"] == "failed") {
                        t.note_once(&tr!("The MCP server {0} didn't start: the agent doesn't have its tools", m["name"].as_str().unwrap_or("?")));
                    }
                    if let Some(why) = slow(v) { t.note_once(&why); }
                    // A turn the CLI began itself (a background task reported back).
                    t.begin();
                    t.changed();
                }
                "compact_boundary" => {
                    t.doing(Value::Null);
                    let m = &v["compact_metadata"];
                    t.note("note", &match (thousands(&m["pre_tokens"]), thousands(&m["post_tokens"])) { (Some(a), Some(b)) => tr!("Context compacted: {0}K → {1}K", a, b), _ => tr!("Context compacted").into() });
                }
                "status" => {
                    if v["status"] == "compacting" { t.doing(json!({"k": "compact"})) } else { t.done_with("compact") }
                    if v["compact_result"] == "failed" { t.note("note", tr!("Couldn't compact the context. {0}", v["compact_error"].as_str().unwrap_or("")).trim()); }
                }
                "api_retry" => {
                    let why = match v["error_status"].as_u64() { None => tr!("No connection"), Some(429) => tr!("Too many requests"), Some(500..) => tr!("The server is overloaded"), _ => tr!("The request failed") };
                    t.doing(json!({"k": "retry", "n": v["attempt"], "max": v["max_retries"], "until": history::now() + v["retry_delay_ms"].as_u64().unwrap_or(0), "why": why}));
                }
                "model_refusal_fallback" if v["scope"] != "local" => {
                    t.ctx = None;
                    t.model = v["fallback_model"].as_str().map(str::to_owned);
                    t.note("note", &tr!("The model has changed: {0} → {1}", v["original_model"].as_str().unwrap_or(""), v["fallback_model"].as_str().unwrap_or("")));
                }
                // Nothing is left, not even in the background. A message sent since then begins a turn that this isn't the end of.
                "session_state_changed" if v["state"] == "idle" && t.heard() => { if !t.idle() { t.done(None); } if !self.held { t.next(); } }
                s => self.task(t, s, v),
            },
            "rate_limit_event" => self.limit = v["rate_limit_info"]["resetsAt"].as_u64().filter(|_| v["rate_limit_info"]["status"] == "rejected").map(|s| s * 1000),
            "result" => {
                self.ended = false;
                if let Some(why) = slow(v) { t.note_once(&why); }
                self.context_window(t, &v["modelUsage"], reply);
                let stopped = v["terminal_reason"].as_str().is_some_and(|r| r.starts_with("aborted"));
                let bad = v["is_error"] == true && !stopped;
                let text = v["result"].as_str().filter(|s| !s.is_empty()).map(str::to_owned).or_else(|| v["errors"][0].as_str().map(str::to_owned));
                if stopped { t.stopped = true; t.note("note", tr!("Stopped")); }
                let said = self.failed.take();
                self.held = stopped || bad;
                t.done((bad || said.is_some() && !stopped).then(|| {
                    let (why, words) = said.unwrap_or_default();
                    match why.as_str() {
                        "authentication_failed" | "oauth_org_not_allowed" => json!({"why": "login", "text": tr!("Claude Code has logged out. Open a terminal and run /login")}),
                        "rate_limit" => json!({"why": "limit", "until": self.limit, "text": if self.limit.is_some() { tr!("The Claude limit is used up").into() } else { words }}),
                        _ => problem(text.filter(|t| !t.is_empty()).unwrap_or(if words.is_empty() { tr!("The turn ended with an error").into() } else { words })),
                    }
                }));
                // A sub-agent in the background holds nobody up. A message on its way gets a turn of its own first.
                if !self.held && t.heard() { t.next(); }
            }
            other => proc::unknown("claude", other),
        }
    }
    /// Sub-agents and commands: https://docs.claude.com/en/api/agent-sdk/typescript calls them tasks.
    fn task(&mut self, t: &mut Talk, what: &str, v: &Value) {
        let (id, item) = (v["task_id"].as_str().unwrap_or(""), v["tool_use_id"].as_str().unwrap_or(""));
        match what {
            "task_started" if v["ambient"] != true && v["skip_transcript"] != true => {
                let (back, agent) = (v["is_backgrounded"] == true, v["task_type"] == "local_agent");
                t.job(json!({"id": id, "item": item, "kind": if agent { "agent" } else { "shell" }, "title": v["description"], "since": history::now(), "back": back, "file": v["output_file"]}));
            }
            "task_progress" => {
                t.job_edit(id, |j| { j["now"] = v["description"].clone(); if let Some(n) = v["usage"]["total_tokens"].as_u64() { j["tokens"] = n.into(); } });
            }
            "task_updated" if v["patch"]["is_backgrounded"] == true => t.job_back(id),
            "background_tasks_changed" => {
                let live: Vec<&str> = v["tasks"].as_array().into_iter().flatten().filter_map(|t| t["task_id"].as_str()).collect();
                let known: Vec<(String, bool)> = t.jobs().iter().filter_map(|j| Some((j["id"].as_str()?.to_owned(), j["back"] == true))).collect();
                for (id, back) in &known {
                    if !back && live.contains(&id.as_str()) { t.job_back(id) }
                }
            }
            "task_notification" => {
                let job = t.job_end(id);
                let item = job.as_ref().and_then(|j| j["item"].as_str()).unwrap_or(item);
                // One of this turn is told by its result.
                if t.item(item).is_none_or(|i| i["tool"]["back"] != true) { return }
                let out = v["output_file"].as_str().filter(|_| job.as_ref().is_some_and(|j| j["kind"] == "shell")).and_then(|f| history::tail(std::path::Path::new(f), 12_000));
                t.job_over(item, match v["status"].as_str() { Some("failed") => "error", Some("stopped") => "stopped", _ => "ok" }, Some(out.unwrap_or_else(|| tools::clip(v["summary"].as_str().unwrap_or(""), 12_000))));
            }
            _ => {}
        }
    }
    fn stream(&mut self, t: &mut Talk, e: &Value) {
        let n = e["index"].as_u64().unwrap_or(0);
        match e["type"].as_str().unwrap_or("") {
            "message_delta" => self.ended = e["delta"]["stop_reason"] == "end_turn",
            "message_start" => {
                if std::mem::take(&mut self.ended) { t.finished(); }
                t.done_with("retry");
                self.msg = e["message"]["id"].as_str().unwrap_or("").into();
                self.streamed.insert(self.msg.clone());
                self.blocks.clear();
                let u = &e["message"]["usage"];
                let used: u64 = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter().filter_map(|k| u[k].as_u64()).sum();
                if used > 0 {
                    t.ctx = Some((used, t.ctx.map_or(0, |x| x.1)));
                }
            }
            "content_block_start" => {
                let b = &e["content_block"];
                match b["type"].as_str().unwrap_or("") {
                    "text" => { self.blocks.insert(n, (format!("{}:{n}", self.msg), "text")); }
                    "thinking" => { self.blocks.insert(n, (format!("{}:{n}", self.msg), "think")); }
                    "tool_use" => {
                        let (id, name) = (b["id"].as_str().unwrap_or(""), b["name"].as_str().unwrap_or(""));
                        let mut x = tools::claude(name, &json!({}), "");
                        x["st"] = "run".into();
                        t.put(json!({"id": id, "kind": "tool", "tool": x}));
                    }
                    _ => {}
                }
            }
            "content_block_delta" => if let Some((id, kind)) = self.blocks.get(&n) {
                if let Some(s) = e["delta"]["text"].as_str().or(e["delta"]["thinking"].as_str()).filter(|s| !s.is_empty()) {
                    t.append(id, kind, s);
                }
            },
            _ => {}
        }
    }
    fn assistant(&mut self, t: &mut Talk, v: &Value, sub: Option<&str>) {
        let mid = v["message"]["id"].as_str().unwrap_or("");
        if let (Some(e), None) = (v["error"].as_str(), sub) {
            self.failed = Some((e.into(), v["message"]["content"][0]["text"].as_str().unwrap_or("").into()));
            return;
        }
        for (n, b) in v["message"]["content"].as_array().into_iter().flatten().enumerate() {
            match (b["type"].as_str().unwrap_or(""), sub) {
                ("tool_use", Some(parent)) => {
                    let x = tools::claude(b["name"].as_str().unwrap_or(""), &b["input"], &self.cwd);
                    if x["icon"] == "agent" { self.under.insert(b["id"].as_str().unwrap_or("").into(), parent.into()); }
                    t.kid(parent, json!({"id": b["id"], "icon": x["icon"], "title": x["title"], "path": x["path"], "st": "run"}));
                }
                ("text", Some(parent)) => t.kid(parent, json!({"id": format!("{mid}:{n}"), "icon": "say", "title": tools::clip(b["text"].as_str().unwrap_or("").trim(), 400), "st": "ok"})),
                ("tool_use", None) => {
                    let mut x = tools::claude(b["name"].as_str().unwrap_or(""), &b["input"], &self.cwd);
                    x["st"] = "run".into();
                    t.put(json!({"id": b["id"], "kind": "tool", "tool": x}));
                }
                // Only what wasn't streamed: messages the CLI makes itself.
                ("text", None) if !self.streamed.contains(mid) => t.put(json!({"id": format!("{mid}:{n}"), "kind": "text", "text": b["text"]})),
                _ => {}
            }
        }
    }
}

/// What the agent asks the person: leave to use a tool, a plan to accept, or its own questions.
fn question(v: &Value, cwd: &str) -> Value {
    let (id, r) = (&v["request_id"], &v["request"]);
    let i = &r["input"];
    let name = r["tool_name"].as_str().unwrap_or("");
    if name == "AskUserQuestion" {
        let qs: Vec<Value> = i["questions"].as_array().into_iter().flatten().enumerate().map(|(n, q)| json!({"id": n.to_string(), "header": q["header"], "text": q["question"], "multi": q["multiSelect"], "options": q["options"]})).collect();
        json!({"id": id, "kind": "question", "from": r["agent_id"], "questions": qs, "raw": {"input": i}})
    } else {
        let t = tools::claude(name, i, cwd);
        let plan = name == "ExitPlanMode";
        let mut choices = vec![json!({"id": "allow", "label": if plan { tr!("Accept the plan") } else { tr!("Allow") }})];
        if !plan && r["permission_suggestions"].as_array().is_some_and(|s| !s.is_empty()) {
            choices.push(json!({"id": "always", "label": tr!("Always")}));
        }
        choices.push(json!({"id": "deny", "label": if plan { tr!("Keep planning") } else { tr!("Deny") }}));
        json!({"id": id, "kind": "tool", "from": r["agent_id"], "title": if plan { tr!("The plan is ready").into() } else { t["title"].clone() }, "detail": if plan { i["plan"].clone() } else { t["detail"].clone() },
            "markdown": plan, "diff": t["diff"], "about": if plan { None } else { always(&r["permission_suggestions"]) }, "choices": choices, "raw": {"input": i, "permission_suggestions": r["permission_suggestions"]}})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Records of the protocol one after another; what was answered at once.
    fn hear(t: &mut Talk, m: &mut Mapper, l: &[Value]) -> Vec<Value> {
        let back = std::cell::RefCell::new(vec![]);
        for v in l { m.on(t, v, &|r| back.borrow_mut().push(r)); }
        back.into_inner()
    }
    fn sys(what: &str, more: Value) -> Value { let mut v = json!({"type": "system", "subtype": what}); for (k, x) in more.as_object().unwrap() { v[k] = x.clone(); } v }
    fn use_(id: &str, name: &str, input: Value) -> Value { json!({"type": "assistant", "message": {"id": format!("m{id}"), "content": [{"type": "tool_use", "id": id, "name": name, "input": input}]}}) }
    fn result(id: &str, text: &str) -> Value { json!({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": id, "content": text}]}}) }
    fn begun() -> (Talk, Mapper) { let mut t = Talk::new(0); t.said("u", &json!({"text": "x"})); t.taken("u"); t.news(); (t, Mapper { cwd: "/r".into(), ..Default::default() }) }
    fn st<'a>(t: &'a Talk, id: &str) -> &'a str { t.item(id).unwrap()["tool"]["st"].as_str().unwrap() }

    #[test]
    fn fast_mode_is_offered_where_it_works_and_says_why_it_does_not() {
        assert_eq!([json!({"value": "fable", "supportsFastMode": true}), json!({"value": "claude-opus-4-8", "supportsFastMode": true}), json!({"value": "sonnet"})].map(|m| speeds(&m).as_array().unwrap().len()), [1, 0, 0]);
        let (mut t, mut m) = begun();
        let state = |st: &str, why: Value| json!({"fast_mode_state": st, "fast_mode_disabled_reason": why});
        hear(&mut t, &mut m, &[sys("init", state("off", json!("sdk_opt_in_required"))), sys("init", state("on", Value::Null)), sys("init", state("off", Value::Null))]);
        assert!(!t.items().iter().any(|i| i["kind"] == "note"));
        hear(&mut t, &mut m, &[sys("init", state("off", json!("extra_usage_disabled"))), sys("init", state("off", json!("extra_usage_disabled"))), sys("init", state("cooldown", Value::Null))]);
        assert_eq!(t.items().iter().filter(|i| i["kind"] == "note").count(), 2);
    }
    #[test]
    fn modes_read_back_as_they_were_given() {
        for (m, _) in MODES { assert_eq!(set_in(&json!({"permissions": {"defaultMode": mode(m)}}))["mode"], m); }
        assert_eq!(set_in(&json!({"model": "opus"})), json!({"model": "opus", "effort": null, "mode": "ask"}));
        assert_eq!(set_in(&json!({"permissions": {"defaultMode": "dontAsk"}}))["mode"], Value::Null);
    }
    #[test]
    fn an_accepted_plan_goes_on_in_the_mode_before_it_and_always_says_what_it_means() {
        let of = |mode: Option<&str>, was: Option<&str>, usual: Option<&str>| { let mut m = Meta::default(); (m.mode, m.unplanned) = (mode.map(Into::into), was.map(Into::into)); after_plan(&m, usual) };
        assert_eq!(of(Some("plan"), Some("full"), Some("ask")), (Some("full".into()), "full".into()));
        assert_eq!(of(Some("plan"), None, Some("edits")), (None, "edits".into()));
        assert_eq!(of(Some("plan"), None, Some("plan")), (Some("ask".into()), "ask".into()));
        assert_eq!(of(Some("edits"), None, None), (Some("edits".into()), "edits".into()));
        assert_eq!(always(&json!([{"type": "addRules", "rules": [{"toolName": "Bash", "ruleContent": "git push:*"}], "behavior": "allow", "destination": "localSettings"}])).unwrap(), "Always: Bash(git push:*) – in this project");
        assert_eq!(always(&json!([])), None);
    }
    #[test]
    fn context_follows_the_session_even_when_the_model_holds_more() {
        let (mut t, mut m) = begun();
        let init = sys("init", json!({"model": "main", "claude_code_version": "2.1.358"}));
        let end = json!({"type": "result", "modelUsage": {"main": {"contextWindow": 1000000}}});
        let answer = |q: &Value, data: Value| json!({"type": "control_response", "response": {"request_id": q["request_id"], "response": data}});
        hear(&mut t, &mut m, &[init.clone()]);
        t.ctx = Some((50000, 0));
        let q = hear(&mut t, &mut m, &[end.clone()]).remove(0);
        assert!(t.idle());
        assert_eq!(q["request"], json!({"subtype": "get_context_usage", "detail": "summary"}));
        hear(&mut t, &mut m, &[answer(&q, json!({"totalTokens": 50100, "autoWindowAhead": 400000, "rawMaxTokens": 1000000}))]);
        assert_eq!(t.ctx, Some((50100, 400000)));
        let q = hear(&mut t, &mut m, &[init.clone(), end.clone()]).remove(0);
        hear(&mut t, &mut m, &[answer(&q, json!({"rawMaxTokens": 325000, "maxTokens": 300000}))]);
        assert_eq!(t.ctx, Some((50100, 325000)));
        let q = hear(&mut t, &mut m, &[init, end]).remove(0);
        hear(&mut t, &mut m, &[sys("init", json!({"model": "other"}))]);
        assert!(!m.context_reply(&answer(&q, Value::Null)["response"]));
        assert_eq!(t.ctx, None);
    }
    #[test]
    fn older_claude_uses_only_the_main_model_without_a_counting_request() {
        let (mut t, mut m) = begun();
        hear(&mut t, &mut m, &[sys("init", json!({"model": "main[1m]", "claude_code_version": "2.1.256"}))]);
        t.ctx = Some((100, 0));
        let end = json!({"type": "result", "modelUsage": {"main": {"contextWindow": 200000}, "helper": {"contextWindow": 1000000}}});
        assert!(hear(&mut t, &mut m, &[end]).is_empty());
        assert_eq!(t.ctx, Some((100, 200000)));
    }
    #[test]
    fn words_come_once_whether_streamed_or_whole() {
        let (mut t, mut m) = begun();
        let whole = |id: &str| json!({"type": "assistant", "message": {"id": id, "content": [{"type": "text", "text": "привет"}]}});
        hear(&mut t, &mut m, &[
            json!({"type": "stream_event", "event": {"type": "message_start", "message": {"id": "a", "usage": {"input_tokens": 5}}}}),
            json!({"type": "stream_event", "event": {"type": "content_block_start", "index": 0, "content_block": {"type": "text"}}}),
            json!({"type": "stream_event", "event": {"type": "content_block_delta", "index": 0, "delta": {"text": "привет"}}}),
            whole("a"), whole("b"),
            json!({"type": "result", "modelUsage": {"x": {"contextWindow": 200}}}),
        ]);
        assert_eq!(t.items().iter().skip(1).map(|i| i["text"].as_str().unwrap()).collect::<Vec<_>>(), ["привет", "привет"]);
        assert_eq!((t.idle(), t.ctx), (true, Some((5, 200))));
    }
    #[test]
    fn an_answer_is_whole_before_the_agent_goes_on_by_itself() {
        let event = |e: Value| json!({"type": "stream_event", "event": e});
        let say = |id: &str, stop: &str| [event(json!({"type": "message_start", "message": {"id": id}})), event(json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text"}})),
            event(json!({"type": "content_block_delta", "index": 0, "delta": {"text": id}})), event(json!({"type": "message_delta", "delta": {"stop_reason": stop}}))];
        let over = |t: &Talk| t.items().iter().filter(|i| i["over"] == true).map(|i| i["text"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        let (mut t, mut m) = begun();
        hear(&mut t, &mut m, &say("on the way", "tool_use"));
        hear(&mut t, &mut m, &say("answer", "end_turn"));
        assert!(over(&t).is_empty());
        // A hook sends it on within the turn, a background task begins another.
        hear(&mut t, &mut m, &say("after a hook", "end_turn"));
        assert_eq!(over(&t), ["answer"]);
        hear(&mut t, &mut m, &[json!({"type": "result"}), sys("init", json!({}))]);
        hear(&mut t, &mut m, &say("after a task", "end_turn"));
        assert_eq!(over(&t), ["answer", "after a hook"]);
    }
    #[test]
    fn a_background_command_outlives_the_turn_and_a_plain_one_ends_with_its_result() {
        let (mut t, mut m) = begun();
        hear(&mut t, &mut m, &[
            use_("b", "Bash", json!({"command": "dev"})), sys("task_started", json!({"task_id": "1", "tool_use_id": "b", "is_backgrounded": true, "task_type": "local_bash"})), result("b", "running"),
            use_("f", "Bash", json!({"command": "ls"})), sys("task_started", json!({"task_id": "2", "tool_use_id": "f", "task_type": "local_bash"})), sys("task_notification", json!({"task_id": "2", "tool_use_id": "f", "status": "completed", "summary": "s"})), result("f", "a.rs"),
            json!({"type": "result"}),
        ]);
        assert_eq!((t.idle(), st(&t, "b"), st(&t, "f"), t.item("f").unwrap()["tool"]["out"].as_str(), t.jobs().len()), (true, "run", "ok", Some("a.rs"), 1));
        hear(&mut t, &mut m, &[sys("task_notification", json!({"task_id": "1", "tool_use_id": "b", "status": "stopped", "summary": "конец"}))]);
        assert_eq!((st(&t, "b"), t.item("b").unwrap()["tool"]["out"].as_str(), t.quiet()), ("stopped", Some("конец"), true));
    }
    #[test]
    fn steps_of_a_sub_agents_sub_agent_show_in_the_first_ones_row() {
        let (mut t, mut m) = begun();
        let under = |p: &str, mut v: Value| { v["parent_tool_use_id"] = p.into(); v };
        hear(&mut t, &mut m, &[use_("a", "Agent", json!({"description": "x"})), under("a", use_("k", "Agent", json!({"description": "y"}))), under("k", use_("z", "Bash", json!({"command": "ls"}))), under("k", result("z", "ok"))]);
        let kids = t.item("a").unwrap()["tool"]["kids"].as_array().unwrap();
        assert_eq!((t.items().len(), kids.len(), kids[1]["st"].as_str()), (2, 2, Some("ok")));
    }
    #[test]
    fn the_queue_goes_after_a_whole_turn_and_waits_after_a_stopped_or_failed_one() {
        let idle = || sys("session_state_changed", json!({"state": "idle"}));
        for (r, goes) in [(json!({"type": "result"}), true), (json!({"type": "result", "terminal_reason": "aborted_streaming"}), false), (json!({"type": "result", "is_error": true, "result": "беда"}), false)] {
            let (mut t, mut m) = begun();
            hear(&mut t, &mut m, &[r]);
            assert_eq!((t.news().next, t.idle()), (goes, true));
            hear(&mut t, &mut m, &[idle()]);
            assert_eq!(t.news().next, goes);
        }
    }
    #[test]
    fn the_queue_goes_while_a_sub_agent_works_on_but_after_what_was_said_on_the_way() {
        let (mut t, mut m) = begun();
        let life = |id: &str, state: &str| json!({"type": "command_lifecycle", "command_uuid": id, "state": state});
        hear(&mut t, &mut m, &[life("u", "queued"), life("u", "started"), use_("a", "Agent", json!({"description": "x"})), sys("task_started", json!({"task_id": "s", "tool_use_id": "a", "task_type": "local_agent", "is_backgrounded": true}))]);
        t.said("on the way", &json!({"text": "ещё"}));
        t.news();
        // It gets a turn of its own.
        hear(&mut t, &mut m, &[json!({"type": "result"})]);
        assert!(!t.news().next && t.idle());
        hear(&mut t, &mut m, &[life("on the way", "started"), sys("init", json!({})), json!({"type": "result"})]);
        assert!(t.news().next && t.idle() && t.jobs().len() == 1);
        // The next one was sent before the CLI said that the last turn is over.
        t.said("q", &json!({"text": "из очереди"}));
        hear(&mut t, &mut m, &[sys("session_state_changed", json!({"state": "idle"}))]);
        assert!(!t.idle() && !t.news().next);
    }
    #[test]
    fn a_question_holds_the_chat_whatever_else_begins() {
        let (mut t, mut m) = begun();
        hear(&mut t, &mut m, &[json!({"type": "control_request", "request_id": "1", "request": {"subtype": "can_use_tool", "tool_name": "Bash", "input": {"command": "ls"}}})]);
        t.said("more", &json!({"text": "ещё"}));
        assert_eq!(t.status(), "blocked");
        hear(&mut t, &mut m, &[sys("init", json!({}))]);
        assert_eq!(t.status(), "blocked");
        t.unask("1");
        assert_eq!(t.status(), "working");
    }
    #[test]
    fn a_used_up_limit_and_a_lost_login_are_told_apart() {
        for (kind, why) in [("rate_limit", "limit"), ("authentication_failed", "login")] {
            let (mut t, mut m) = begun();
            hear(&mut t, &mut m, &[json!({"type": "rate_limit_event", "rate_limit_info": {"status": "rejected", "resetsAt": 7}}), json!({"type": "assistant", "error": kind, "message": {"content": [{"text": "w"}]}}), json!({"type": "result", "is_error": true})]);
            let e = t.items().last().unwrap();
            assert_eq!((e["kind"].as_str(), e["why"].as_str()), (Some("error"), Some(why)));
            if why == "limit" { assert_eq!(e["until"], 7000) }
        }
    }
    #[test]
    fn a_retry_is_told_until_the_answer_goes_on() {
        let (mut t, mut m) = begun();
        hear(&mut t, &mut m, &[sys("api_retry", json!({"attempt": 2, "max_retries": 10, "error_status": 529}))]);
        assert_eq!(t.state()["doing"]["why"], "The server is overloaded");
        hear(&mut t, &mut m, &[json!({"type": "stream_event", "event": {"type": "message_start", "message": {"id": "a"}}})]);
        assert_eq!(t.state()["doing"], Value::Null);
    }
    #[test]
    fn what_nobody_can_answer_is_refused_and_a_question_waits() {
        let (mut t, mut m) = begun();
        let ask = |s: &str, more: Value| json!({"type": "control_request", "request_id": s, "request": {"subtype": s, "tool_name": more["n"], "input": more["i"], "permission_suggestions": [1]}});
        let r = hear(&mut t, &mut m, &[ask("hook", json!({})), ask("request_user_dialog", json!({})), ask("can_use_tool", json!({"n": "AskUserQuestion", "i": {"questions": [{"question": "Как?", "options": []}]}}))]);
        assert_eq!((r.len(), r[0]["response"]["request_id"].as_str(), t.status()), (1, Some("hook"), "blocked"));
        assert_eq!(reply(&t.asks[0], &json!({"answers": {"0": ["a", "b"]}}))["updatedInput"]["answers"], json!({"Как?": "a, b"}));
        let q = question(&ask("can_use_tool", json!({"n": "Bash", "i": {"command": "ls"}})), "/r");
        assert_eq!(q["choices"].as_array().unwrap().len(), 3);
        assert_eq!((reply(&q, &json!({"choice": "always"}))["updatedPermissions"].clone(), reply(&q, &json!({"choice": "deny"}))["behavior"].as_str()), (json!([1]), Some("deny")));
    }
    #[test]
    fn full_access_asks_leave_for_nothing() {
        // The CLI's own mode, what the chat is set to, the tool: is it answered at once?
        let free = |runs: &str, chosen: Option<&str>, tool: &str, more: Value| {
            let (mut t, mut m) = begun();
            m.chosen = chosen.map(Into::into);
            let mut v = json!({"type": "control_request", "request_id": "1", "request": {"subtype": "can_use_tool", "tool_name": tool, "input": {"command": "rm -rf $S/lib"}, "decision_reason_type": "safetyCheck"}});
            for (k, x) in more.as_object().unwrap() { v["request"][k] = x.clone(); }
            let r = hear(&mut t, &mut m, &[sys("init", json!({"permissionMode": "default"})), sys("status", json!({"permissionMode": runs})), v]);
            assert_eq!(r.is_empty(), t.status() == "blocked");
            if let Some(r) = r.first() { assert_eq!((&r["response"]["request_id"], &r["response"]["response"]), (&json!("1"), &json!({"behavior": "allow", "updatedInput": {"command": "rm -rf $S/lib"}}))); }
            !r.is_empty()
        };
        let no = || json!({});
        assert!(free("bypassPermissions", None, "Bash", no()) && free("bypassPermissions", Some("full"), "Bash", no()) && free("bypassPermissions", None, "Bash", json!({"agent_id": "a"})));
        // Chosen while the turn goes on: the new mode counts at once.
        assert!(free("default", Some("full"), "Bash", no()) && !free("bypassPermissions", Some("ask"), "Bash", no()));
        for m in ["default", "acceptEdits", "plan"] { assert!(!free(m, None, "Bash", no()), "{m}"); }
        for tool in ["AskUserQuestion", "ExitPlanMode", "SendMessage"] { assert!(!free("bypassPermissions", Some("full"), tool, no()), "{tool}"); }
        for why in ["rule", "hook"] { assert!(!free("bypassPermissions", Some("full"), "Bash", json!({"decision_reason_type": why})), "{why}"); }
        assert!(!free("bypassPermissions", None, "mcp__x__y", json!({"requires_user_interaction": true})));
    }
}
