//! Codex over `codex app-server`: one process serves every Codex chat and the plan limits.
use crate::{attach, chat::{Chat, Chats, problem}, claude::clean_env, history::now, tools};
use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use std::{collections::{HashMap, HashSet}, process::Stdio, sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}}, time::Duration};
use tokio::{io::AsyncWriteExt, process::Command, sync::{mpsc, oneshot}};

struct Link {
    tx: mpsc::UnboundedSender<Value>,
    pid: i32,
    up: AtomicBool,
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, oneshot::Sender<Result<Value>>>>,
    /// Threads this process has loaded.
    open: Mutex<HashSet<String>>,
}
impl Link {
    async fn call(&self, method: &str, params: Value) -> Result<Value> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.waiting.lock().unwrap().insert(id, tx);
        self.tx.send(json!({"id": id, "method": method, "params": params}))?;
        match tokio::time::timeout(Duration::from_secs(60), rx).await {
            Ok(r) => r.context("Codex завершился")?,
            Err(_) => { self.waiting.lock().unwrap().remove(&id); bail!("Codex не ответил на {method}") }
        }
    }
}

/// A thread of a sub-agent: its work shows in the row of the call that began it.
#[derive(Clone)]
struct Kid {
    chat: Arc<Chat>,
    item: String,
    /// Began by the conversation itself, not by another sub-agent.
    first: bool,
    turn: Option<String>,
    said: String,
}

#[derive(Default)]
pub struct Server {
    kids: Mutex<HashMap<String, Kid>>,
    link: tokio::sync::Mutex<Option<Arc<Link>>>,
    /// For the calls that can't wait: an answer, the shutdown.
    now: Mutex<Option<Arc<Link>>>,
    failed: Mutex<Option<std::time::Instant>>,
}

impl Server {
    async fn link(&self, all: &Arc<Chats>) -> Result<Arc<Link>> {
        let mut slot = self.link.lock().await;
        if let Some(l) = slot.as_ref().filter(|l| l.up.load(Ordering::Relaxed)) {
            return Ok(l.clone());
        }
        // Everyone who asks would wait for it anew, one after another.
        if self.failed.lock().unwrap().is_some_and(|t| t.elapsed() < Duration::from_secs(20)) { bail!("Codex не отвечает") }
        let mut cmd = Command::new("codex");
        cmd.arg("app-server").current_dir(crate::home()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).process_group(0);
        clean_env(&mut cmd);
        let mut child = cmd.spawn().context("Не удалось запустить codex")?;
        let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
        let mut stdin = child.stdin.take().unwrap();
        tokio::spawn(async move {
            while let Some(v) = rx.recv().await {
                if stdin.write_all(format!("{v}\n").as_bytes()).await.is_err() { break }
            }
        });
        let l = Arc::new(Link { tx, pid: child.id().unwrap_or(0) as i32, up: AtomicBool::new(true), next: AtomicU64::new(1), waiting: Mutex::default(), open: Mutex::default() });
        let (me, all2) = (l.clone(), Arc::downgrade(all));
        tokio::spawn(async move {
            crate::claude::listen(&mut child, |v| {
                let Some(all) = all2.upgrade() else { return };
                if v.get("method").is_some() {
                    if v.get("id").is_some() { asked(&all, &me, &v) } else { event(&all, v["method"].as_str().unwrap_or(""), &v["params"]) }
                } else if let Some(w) = v["id"].as_u64().and_then(|id| me.waiting.lock().unwrap().remove(&id)) {
                    let _ = w.send(match v.get("error") { Some(e) => Err(anyhow!("{}", e["message"].as_str().unwrap_or("Codex: ошибка"))), None => Ok(v["result"].clone()) });
                }
            }).await;
            me.up.store(false, Ordering::Relaxed);
            me.waiting.lock().unwrap().clear();
            if let Some(all) = all2.upgrade() {
                for c in all.each() {
                    if c.lock().meta.agent != "codex" { continue }
                    c.gone();
                    if c.lock().status != "idle" { c.turn_done(Some(problem("Codex завершился"))); }
                }
            }
        });
        let hello = l.call("initialize", json!({"clientInfo": {"name": "herdr-kit", "title": "Herdr Kit", "version": env!("CARGO_PKG_VERSION")}, "capabilities": {"experimentalApi": true}}));
        if let Err(e) = tokio::time::timeout(Duration::from_secs(10), hello).await.unwrap_or_else(|_| Err(anyhow!("Codex не отвечает"))) {
            unsafe { libc::killpg(l.pid, libc::SIGKILL) };
            *self.failed.lock().unwrap() = Some(std::time::Instant::now());
            return Err(e);
        }
        l.tx.send(json!({"method": "initialized"}))?;
        // An older Codex knows no such request: then it only can't draw.
        let _ = tokio::time::timeout(Duration::from_secs(3), l.call("skills/extraRoots/set", json!({"extraRoots": [crate::agent_dir().join("skills")]}))).await;
        *slot = Some(l.clone());
        *self.now.lock().unwrap() = Some(l.clone());
        let (l2, all) = (l.clone(), Arc::downgrade(all));
        tokio::spawn(async move {
            if let (Ok(r), Some(all)) = (l2.call("model/list", json!({})).await, all.upgrade()) {
                let models: Vec<Value> = r["data"].as_array().into_iter().flatten().filter(|m| m["hidden"] != true).map(|m| json!({"id": m["model"], "name": m["displayName"], "about": m["description"],
                    "efforts": m["supportedReasoningEfforts"].as_array().into_iter().flatten().map(|e| e["reasoningEffort"].clone()).collect::<Vec<_>>()})).collect();
                all.learn("codex", "", json!({"models": models, "commands": []}));
            }
        });
        Ok(l)
    }

    pub async fn open(&self, all: &Arc<Chats>, c: &Arc<Chat>) -> Result<()> {
        let l = self.link(all).await?;
        let m = c.lock().meta.clone();
        let config = json!({"tools.update_plan.enabled": true});
        if let Some(s) = &m.session {
            if !l.open.lock().unwrap().contains(s) {
                l.call("thread/resume", json!({"threadId": s, "cwd": m.cwd, "excludeTurns": true, "config": config})).await?;
                l.open.lock().unwrap().insert(s.clone());
            }
            return Ok(());
        }
        let r = match &m.fork {
            Some(from) => l.call("thread/fork", json!({"threadId": from, "beforeTurnId": m.before, "cwd": m.cwd, "excludeTurns": true, "config": config})).await?,
            None => l.call("thread/start", json!({"cwd": m.cwd, "model": m.model, "config": config})).await?,
        };
        let id = r["thread"]["id"].as_str().context("thread/start: нет id")?.to_owned();
        l.open.lock().unwrap().insert(id.clone());
        let mut i = c.lock();
        i.actual_model = r["model"].as_str().map(str::to_owned);
        i.meta.session = Some(id);
        Ok(())
    }

    /// Whether this server drives a thread: then nobody else adds to it behind our back.
    pub fn drives(&self, session: &str) -> bool {
        self.now.lock().unwrap().as_ref().is_some_and(|l| l.up.load(Ordering::Relaxed) && l.open.lock().unwrap().contains(session))
    }
    /// Lets another program take the thread.
    pub async fn release(&self, session: &str) {
        let Some(l) = self.now.lock().unwrap().clone() else { return };
        if l.open.lock().unwrap().remove(session) {
            let _ = l.call("thread/unsubscribe", json!({"threadId": session})).await;
        }
    }

    /// Skills Codex sees in a folder; a message calls one as `$name`.
    pub async fn skills(&self, all: &Arc<Chats>, cwd: &str) -> Result<Value> {
        let r = self.link(all).await?.call("skills/list", json!({"cwds": [cwd]})).await?;
        Ok(r["data"].as_array().into_iter().flatten().flat_map(|d| d["skills"].as_array().into_iter().flatten()).filter(|s| s["enabled"] != false)
            .map(|s| json!({"name": s["name"], "about": s["interface"]["shortDescription"].as_str().or(s["description"].as_str())})).collect())
    }

    /// Forgets a turn and all after it.
    pub async fn rewind(&self, c: &Arc<Chat>, turn: &str) -> Result<()> {
        let l = self.now.lock().unwrap().clone().context("Codex не запущен")?;
        let s = c.lock().meta.session.clone().context("Чат ещё пуст")?;
        if l.call("thread/revert", json!({"threadId": s, "beforeTurnId": turn})).await.is_ok() { return Ok(()) }
        // Threads of the older kind can't be cut, only copied.
        let cwd = c.lock().meta.cwd.clone();
        let r = l.call("thread/fork", json!({"threadId": s, "beforeTurnId": turn, "cwd": cwd, "excludeTurns": true})).await?;
        let id = r["thread"]["id"].as_str().context("thread/fork: нет id")?.to_owned();
        l.open.lock().unwrap().insert(id.clone());
        c.lock().meta.session = Some(id);
        Ok(())
    }
    pub async fn compact(&self, c: &Arc<Chat>) -> Result<()> {
        let l = self.now.lock().unwrap().clone().context("Codex не запущен")?;
        let s = c.lock().meta.session.clone();
        l.call("thread/compact/start", json!({"threadId": s})).await.map(|_| ())
    }
    pub async fn stop_job(&self, c: &Arc<Chat>, job: &Value) -> Result<()> {
        let l = self.now.lock().unwrap().clone().context("Codex не запущен")?;
        if job["kind"] == "agent" {
            let turn = self.kids.lock().unwrap().get(job["id"].as_str().unwrap_or("")).and_then(|k| k.turn.clone()).context("Уже закончилось")?;
            return l.call("turn/interrupt", json!({"threadId": job["id"], "turnId": turn})).await.map(|_| ());
        }
        let s = c.lock().meta.session.clone();
        c.job_edit(job["id"].as_str().unwrap_or(""), |j| j["stopped"] = true.into());
        l.call("thread/backgroundTerminals/terminate", json!({"threadId": s, "processId": job["id"]})).await?;
        // Codex tells of the end itself, as a rule.
        let (c, job) = (c.clone(), job.clone());
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(2)).await;
            if c.lock().jobs.iter().any(|j| j["id"] == job["id"]) { end(&c, job["item"].as_str().unwrap_or(""), "stopped"); }
        });
        Ok(())
    }

    pub async fn send(&self, c: &Arc<Chat>, id: &str, text: &str, files: &[String]) -> Result<()> {
        let l = self.now.lock().unwrap().clone().context("Codex не запущен")?;
        let (m, turn) = { let i = c.lock(); (i.meta.clone(), i.turn.clone()) };
        let mut input = vec![json!({"type": "text", "text": attach::join(text, files), "text_elements": []})];
        input.extend(files.iter().filter(|p| attach::is_image(p)).map(|p| json!({"type": "localImage", "path": p})));
        if let Some(t) = turn
            && l.call("turn/steer", json!({"threadId": m.session, "clientUserMessageId": id, "input": input, "expectedTurnId": t})).await.is_ok()
        {
            return Ok(());
        }
        let mut p = json!({"threadId": m.session, "clientUserMessageId": id, "input": input, "model": m.model, "effort": m.effort, "summary": "auto"});
        let work = json!({"type": "workspaceWrite", "writableRoots": [], "networkAccess": false, "excludeTmpdirEnvVar": false, "excludeSlashTmp": false});
        // No mode chosen: the person's own config.toml decides.
        let (approval, sandbox) = match m.mode.as_deref() {
            Some("ask") => ("untrusted", work),
            Some("edits") => ("on-request", work),
            Some("plan") => ("on-request", json!({"type": "readOnly", "networkAccess": false})),
            Some("full") => ("never", json!({"type": "dangerFullAccess"})),
            _ => ("", Value::Null),
        };
        if !approval.is_empty() {
            p["approvalPolicy"] = approval.into();
            p["sandboxPolicy"] = sandbox;
        }
        let r = l.call("turn/start", p).await?;
        c.edit(id, |i| { i["turn"] = r["turn"]["id"].clone(); i["mid"] = false.into(); });
        let mut i = c.lock();
        if i.status != "idle" {
            i.turn = r["turn"]["id"].as_str().map(str::to_owned);
        }
        Ok(())
    }

    pub async fn interrupt(&self, c: &Arc<Chat>) -> Result<()> {
        let l = self.now.lock().unwrap().clone().context("Codex не запущен")?;
        let (s, t) = { let i = c.lock(); (i.meta.session.clone(), i.turn.clone()) };
        l.call("turn/interrupt", json!({"threadId": s, "turnId": t.context("Нечего останавливать")?})).await.map(|_| ())
    }

    pub fn answer(&self, ask: &Value, a: &Value) -> Result<()> {
        let l = self.now.lock().unwrap().clone().context("Codex не запущен")?;
        let ok = a["choice"] == "allow" || a["choice"] == "always";
        let r = match ask["raw"]["method"].as_str().unwrap_or("") {
            "item/tool/requestUserInput" => {
                let m: serde_json::Map<String, Value> = a["answers"].as_object().into_iter().flatten().map(|(k, v)| (k.clone(), json!({"answers": v}))).collect();
                json!({"answers": m})
            }
            "mcpServer/elicitation/request" => json!({"action": if ok { "accept" } else { "decline" }, "content": if ok { json!({}) } else { Value::Null }, "_meta": null}),
            "item/permissions/requestApproval" => json!({"permissions": if ok { ask["raw"]["permissions"].clone() } else { json!({}) }, "scope": if a["choice"] == "always" { "session" } else { "turn" }}),
            _ => json!({"decision": match a["choice"].as_str() { Some("allow") => "accept", Some("always") => "acceptForSession", _ => "decline" }}),
        };
        l.tx.send(json!({"id": ask["raw"]["id"], "result": r}))?;
        Ok(())
    }

    pub async fn history(&self, all: &Arc<Chats>, session: &str, cwd: &str) -> Result<Vec<Value>> {
        let r = self.link(all).await?.call("thread/read", json!({"threadId": session, "includeTurns": true})).await?;
        Ok(r["thread"]["turns"].as_array().into_iter().flatten().flat_map(|t| {
            let mut first = true;
            t["items"].as_array().into_iter().flatten().filter_map(|i| {
                let mut v = item(i, cwd)?;
                if v["kind"] == "user" { if first { v["turn"] = t["id"].clone(); first = false } else { v["mid"] = true.into() } }
                Some(v)
            }).collect::<Vec<_>>()
        }).collect())
    }

    /// Newest threads, or those with `find` in their name.
    pub async fn sessions(&self, all: &Arc<Chats>, limit: usize, find: Option<&str>) -> Result<Vec<Value>> {
        let r = self.link(all).await?.call("thread/list", json!({"limit": limit, "sortKey": "updated_at", "searchTerm": find})).await?;
        Ok(r["data"].as_array().into_iter().flatten().filter_map(|t| {
            let cwd = t["cwd"].as_str()?;
            let title = t["name"].as_str().or(t["preview"].as_str()).filter(|s| !s.trim().is_empty())?;
            Some(json!({"agent": "codex", "session": t["id"], "title": tools::clip(title.trim().lines().next().unwrap_or(""), 80), "cwd": cwd, "project": crate::history::project_of(cwd), "branch": t["gitInfo"]["branch"], "created": t["createdAt"].as_u64().unwrap_or(0) * 1000, "updated": t["updatedAt"].as_u64()? * 1000}))
        }).collect())
    }

    pub async fn limits(&self, all: &Arc<Chats>) -> Result<Value> {
        self.link(all).await?.call("account/rateLimits/read", json!({})).await
    }

    pub fn shutdown(&self) {
        if let Some(l) = self.now.lock().unwrap().take().filter(|l| l.up.load(Ordering::Relaxed)) {
            unsafe { libc::killpg(l.pid, libc::SIGTERM) };
        }
    }
}

fn item(i: &Value, cwd: &str) -> Option<Value> {
    let mut v = shape(i, cwd)?;
    if let Some(t) = i["completedAtMs"].as_u64().or(i["startedAtMs"].as_u64()) { v["ts"] = t.into(); }
    Some(v)
}
fn shape(i: &Value, cwd: &str) -> Option<Value> {
    let id = &i["id"];
    match i["type"].as_str()? {
        "userMessage" => {
            let all = i["content"].as_array()?;
            // A picture of ours has its path in the text.
            let ours = all.iter().any(|c| c["text"].as_str().is_some_and(|t| t.contains("[Изображение: /")));
            let t = all.iter().filter(|c| !ours || c["type"] == "text").map(|c| match c["type"].as_str() { Some("text") => c["text"].as_str().unwrap_or("").to_owned(), Some("skill" | "mention") => format!("${}", c["name"].as_str().unwrap_or("")), _ => "[изображение]".into() }).collect::<Vec<_>>().join("\n");
            let m = tools::message(&t, &i["content"]);
            Some(json!({"id": i["clientId"].as_str().or(id.as_str()), "kind": "user", "text": m["text"], "files": m["files"]}))
        }
        "agentMessage" => Some(json!({"id": id, "kind": "text", "text": i["text"]})),
        "reasoning" => {
            let t = i["summary"].as_array()?.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n\n");
            (!t.is_empty()).then(|| json!({"id": id, "kind": "think", "text": t}))
        }
        "contextCompaction" => Some(json!({"id": id, "kind": "note", "text": "Контекст сжат"})),
        _ => tools::codex(i, cwd).map(|t| json!({"id": id, "kind": "tool", "tool": t})),
    }
}

/// The thread an item of a conversation gave to a new sub-agent.
fn born(i: &Value) -> Option<&str> {
    match (i["type"].as_str()?, i["kind"].as_str(), i["tool"].as_str()) {
        ("subAgentActivity", Some("started"), _) => i["agentThreadId"].as_str(),
        ("collabAgentToolCall", _, Some("spawnAgent")) => i["receiverThreadIds"][0].as_str(),
        _ => None,
    }
}
/// Work that outlived its turn, or a sub-agent, is over.
fn end(c: &Arc<Chat>, item: &str, st: &str) {
    let job = c.lock().jobs.iter().find(|j| j["item"] == item).and_then(|j| j["id"].as_str().map(str::to_owned));
    if let Some(j) = job { c.job_end(&j); }
    c.edit(item, |i| { i["tool"]["back"] = false.into(); i["tool"]["st"] = st.into(); i["end"] = now().into(); });
}
/// What happens in the thread of a sub-agent.
fn kid(all: &Arc<Chats>, thread: &str, k: Kid, method: &str, p: &Value) {
    let c = &k.chat;
    let keep = |f: &dyn Fn(&mut Kid)| if let Some(k) = all.codex.kids.lock().unwrap().get_mut(thread) { f(k) };
    match method {
        "turn/started" => {
            let t = p["turn"]["id"].as_str().map(str::to_owned);
            keep(&|k| k.turn = t.clone());
            if !k.first { return }
            let mut title = String::new();
            c.edit(&k.item, |i| { i["tool"]["st"] = "run".into(); title = i["tool"]["title"].as_str().unwrap_or("").trim_start_matches("Субагент: ").into(); });
            let back = c.lock().status == "idle";
            if back { c.edit(&k.item, |i| i["tool"]["back"] = true.into()); }
            c.job(json!({"id": thread, "item": k.item, "kind": "agent", "title": title, "since": now(), "back": back}));
        }
        "turn/completed" => {
            keep(&|k| k.turn = None);
            if !k.first { return }
            let (st, out) = match p["turn"]["status"].as_str() {
                Some("interrupted") => ("stopped", k.said),
                Some("failed") => ("error", p["turn"]["error"]["message"].as_str().unwrap_or("").to_owned()),
                _ => ("ok", k.said),
            };
            c.edit(&k.item, |i| i["tool"]["out"] = tools::clip(&out, 12_000).into());
            end(c, &k.item, st);
        }
        "item/started" | "item/completed" => {
            let i = &p["item"];
            if let Some(t) = born(i) { all.codex.kids.lock().unwrap().entry(t.into()).or_insert_with(|| Kid { first: false, turn: None, said: String::new(), ..k.clone() }); }
            let cwd = c.lock().meta.cwd.clone();
            let Some(v) = item(i, &cwd) else { return };
            let text = v["text"].as_str().unwrap_or("").trim();
            if v["kind"] == "tool" {
                let t = &v["tool"];
                c.kid(&k.item, json!({"id": v["id"], "icon": t["icon"], "title": t["title"], "path": t["path"], "st": if method == "item/started" { json!("run") } else { t["st"].clone() }}));
                if let Some(title) = t["title"].as_str() { c.job_edit(thread, |j| j["now"] = title.into()); }
            } else if v["kind"] == "text" && !text.is_empty() {
                if i["phase"] == "final_answer" || k.first { keep(&|k| k.said = text.into()); }
                if i["phase"] != "final_answer" { c.kid(&k.item, json!({"id": v["id"], "icon": "say", "title": tools::clip(text, 400), "st": "ok"})); }
            }
        }
        _ => {}
    }
}

fn event(all: &Arc<Chats>, method: &str, p: &Value) {
    if method == "account/rateLimits/updated" {
        all.hub.publish("limits-hint", None, Value::Null);
        return;
    }
    let Some(thread) = p["threadId"].as_str() else { return };
    let Some(c) = all.by_session(thread) else {
        let k = all.codex.kids.lock().unwrap().get(thread).cloned();
        match k {
            Some(k) if method == "serverRequest/resolved" => resolved(&k.chat, p),
            Some(k) => kid(all, thread, k, method, p),
            None => {}
        }
        return;
    };
    // An answer goes on: the hitch is over.
    if (method.starts_with("item/") || method == "turn/completed") && c.lock().doing["k"] == "retry" { c.doing(Value::Null) }
    let id = p["itemId"].as_str().unwrap_or("");
    let delta = p["delta"].as_str().unwrap_or("");
    match method {
        "turn/started" => {
            c.lock().turn = p["turn"]["id"].as_str().map(str::to_owned);
            c.set_status("working");
        }
        "turn/completed" => {
            let (stopped, e) = (p["turn"]["status"] == "interrupted", &p["turn"]["error"]);
            if stopped { c.note("note", "Остановлено"); }
            // Commands that still run stay with the conversation, and so do sub-agents.
            let left: Vec<(String, Value)> = {
                let i = c.lock();
                i.items.iter().rev().take_while(|x| x["kind"] != "user" || x["mid"] == true).filter(|x| x["tool"]["st"] == "run" && (x["tool"]["job"].is_string() || i.jobs.iter().any(|j| j["item"] == x["id"]))).filter_map(|x| Some((x["id"].as_str()?.to_owned(), x.clone()))).collect()
            };
            for (id, x) in &left {
                c.edit(id, |i| i["tool"]["back"] = true.into());
                match x["tool"]["job"].as_str() {
                    Some(j) => c.job(json!({"id": j, "item": id, "kind": "shell", "title": x["tool"]["title"], "since": x["ts"], "back": true})),
                    None => { let j = c.lock().jobs.iter().find(|j| j["item"] == id.as_str()).and_then(|j| j["id"].as_str().map(str::to_owned)); if let Some(j) = j { c.job_edit(&j, |j| j["back"] = true.into()) } }
                }
            }
            if left.iter().any(|(_, x)| x["tool"]["job"].is_string()) { tokio::spawn(terminals(all.clone(), c.clone())); }
            c.turn_done((!e.is_null()).then(|| match e["codexErrorInfo"].as_str() {
                Some("usageLimitExceeded") => json!({"why": "limit", "text": "Лимит Codex исчерпан"}),
                Some("unauthorized") => json!({"why": "login", "text": "Codex вышел из аккаунта. Открой терминал и выполни codex login"}),
                _ => problem(e["message"].as_str().unwrap_or("Ошибка Codex")),
            }));
            if !stopped && e.is_null() { c.next(); }
        }
        "turn/plan/updated" => { c.lock().plan = tools::plan_codex(&p["plan"]); c.changed(); }
        "model/rerouted" => {
            c.lock().actual_model = p["toModel"].as_str().map(str::to_owned);
            c.note("note", &format!("Модель сменилась: {} → {}", p["fromModel"].as_str().unwrap_or(""), p["toModel"].as_str().unwrap_or("")));
        }
        "item/started" if p["item"]["type"] == "contextCompaction" => c.doing(json!({"k": "compact"})),
        // Our own message is already on screen.
        "item/started" | "item/completed" if p["item"]["type"] != "userMessage" => {
            let (i, cwd) = (&p["item"], c.lock().meta.cwd.clone());
            if i["type"] == "contextCompaction" { c.doing(Value::Null); }
            if let Some(t) = born(i) {
                let id = i["id"].as_str().unwrap_or("").to_owned();
                let new = { let mut k = all.codex.kids.lock().unwrap(); let new = !k.contains_key(t); k.entry(t.into()).or_insert(Kid { chat: c.clone(), item: id.clone(), first: true, turn: None, said: String::new() }); new };
                // The call is over at once, the sub-agent isn't: its own thread tells its end.
                if !new || c.lock().at.contains_key(&id) { return }
            }
            let job = if method == "item/completed" { c.lock().jobs.iter().find(|j| j["item"] == i["id"]).cloned() } else { None };
            if let Some(mut v) = item(i, &cwd) {
                if (method == "item/started" || born(i).is_some()) && v["kind"] == "tool" { v["tool"]["st"] = "run".into(); }
                if job.as_ref().is_some_and(|j| j["stopped"] == true) { v["tool"]["st"] = "stopped".into(); }
                if v["kind"] == "tool" || v["text"].as_str().is_some_and(|t| !t.is_empty()) { c.put(v); }
            }
            if let Some(j) = job.as_ref().and_then(|j| j["id"].as_str()) { c.job_end(j); }
        }
        "item/agentMessage/delta" => c.append(id, "text", delta),
        "item/reasoning/summaryTextDelta" => c.append(id, "think", delta),
        "item/reasoning/summaryPartAdded" if p["summaryIndex"].as_u64().unwrap_or(0) > 0 => c.append(id, "think", "\n\n"),
        "item/commandExecution/outputDelta" => c.edit(id, |v| {
            let s = format!("{}{delta}", v["tool"]["out"].as_str().unwrap_or(""));
            let from = s.char_indices().rev().nth(12_000).map_or(0, |x| x.0);
            v["tool"]["out"] = s[from..].into();
        }),
        "thread/tokenUsage/updated" => {
            let u = &p["tokenUsage"];
            c.lock().ctx = Some((u["last"]["totalTokens"].as_u64().unwrap_or(0), u["modelContextWindow"].as_u64().unwrap_or(0)));
            c.changed();
        }
        "thread/name/updated" => {
            let mut i = c.lock();
            if let (false, Some(n)) = (i.meta.named, p["threadName"].as_str()) { i.meta.title = n.into(); }
            drop(i);
            c.changed();
        }
        // One it gives up on comes again with the end of the turn.
        "error" if p["willRetry"] == true => c.doing(json!({"k": "retry", "why": p["error"]["message"].as_str().unwrap_or("Нет связи")})),
        "serverRequest/resolved" => resolved(&c, p),
        _ => {}
    }
}

fn resolved(c: &Arc<Chat>, p: &Value) {
    let id = format!("cx{}", p["requestId"]);
    if c.lock().asks.iter().any(|a| a["id"] == id.as_str()) { c.unask(&id); }
}
/// Drops the commands that ended with their turn from those that go on after it.
async fn terminals(all: Arc<Chats>, c: Arc<Chat>) {
    let Some(l) = all.codex.now.lock().unwrap().clone() else { return };
    let s = c.lock().meta.session.clone();
    let Ok(r) = l.call("thread/backgroundTerminals/list", json!({"threadId": s})).await else { return };
    let live: Vec<&str> = r["data"].as_array().into_iter().flatten().filter_map(|t| t["processId"].as_str()).collect();
    let over: Vec<String> = c.lock().jobs.iter().filter(|j| j["kind"] == "shell" && !live.contains(&j["id"].as_str().unwrap_or(""))).filter_map(|j| j["item"].as_str().map(str::to_owned)).collect();
    for i in over { end(&c, &i, "stopped"); }
}

fn asked(all: &Arc<Chats>, l: &Link, v: &Value) {
    let (method, p) = (v["method"].as_str().unwrap_or(""), &v["params"]);
    let raw = json!({"id": v["id"], "method": method, "permissions": p["permissions"]});
    let id = format!("cx{}", v["id"]);
    let ask = |title: String, detail: Value, diff: Value, always: bool| {
        let mut ch = vec![json!({"id": "allow", "label": "Разрешить"})];
        if always { ch.push(json!({"id": "always", "label": "На всю сессию"})); }
        ch.push(json!({"id": "deny", "label": "Отклонить"}));
        json!({"id": id, "kind": "tool", "title": title, "detail": detail, "diff": diff, "choices": ch, "raw": raw})
    };
    let Some(c) = p["threadId"].as_str().and_then(|t| all.by_session(t).or_else(|| all.codex.kids.lock().unwrap().get(t).map(|k| k.chat.clone()))) else {
        // Nobody can answer for a thread without a chat: refuse, don't hang it.
        let _ = l.tx.send(json!({"id": v["id"], "error": {"code": -32601, "message": "no chat for this thread"}}));
        return;
    };
    let q = match method {
        "item/commandExecution/requestApproval" => ask(p["reason"].as_str().unwrap_or("Выполнить команду?").into(), p["command"].clone(), Value::Null, true),
        "item/fileChange/requestApproval" => {
            let i = c.lock();
            let t = p["itemId"].as_str().and_then(|x| i.at.get(x)).map(|n| i.items[*n]["tool"].clone()).unwrap_or(Value::Null);
            ask(t["title"].as_str().unwrap_or("Изменить файлы?").into(), p["reason"].clone(), t["diff"].clone(), true)
        }
        "item/permissions/requestApproval" => ask("Дать дополнительные права?".into(), p["reason"].clone(), Value::Null, true),
        "mcpServer/elicitation/request" => ask(format!("Запрос от {}", p["serverName"].as_str().unwrap_or("MCP")), p["message"].clone(), Value::Null, false),
        "item/tool/requestUserInput" => {
            let qs: Vec<Value> = p["questions"].as_array().into_iter().flatten().map(|q| json!({"id": q["id"], "header": q["header"], "text": q["question"], "multi": false, "options": q["options"]})).collect();
            json!({"id": id, "kind": "question", "questions": qs, "raw": raw})
        }
        _ => {
            let _ = l.tx.send(json!({"id": v["id"], "error": {"code": -32601, "message": "not supported by herdr-kit"}}));
            return;
        }
    };
    c.ask(q);
}
