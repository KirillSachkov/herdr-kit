//! Claude Code over its own stream-json protocol: the user's CLI, login and settings.
use crate::{attach, chat::{Chat, Chats, problem}, history, tools};
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{collections::HashMap, process::Stdio, sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}}, time::Duration};
use tokio::{io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader}, process::{Child, Command}, sync::mpsc, time::Instant};

/// Dropping it ends the agent's whole process group.
pub struct Proc {
    tx: mpsc::UnboundedSender<Value>,
    pid: i32,
    up: Arc<AtomicBool>,
}
impl Proc {
    pub fn alive(&self) -> bool {
        self.up.load(Ordering::Relaxed)
    }
    fn write(&self, v: Value) -> Result<()> {
        self.tx.send(v).ok().context("Claude Code завершился")
    }
}
impl Proc {
    /// Ends the agent and waits until it let go of the session: two of them in one would spoil it.
    pub async fn end(self) {
        let up = self.up.clone();
        drop(self);
        for _ in 0..140 {
            if !up.load(Ordering::Relaxed) { break }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}
impl Drop for Proc {
    fn drop(&mut self) {
        if self.alive() {
            unsafe { libc::killpg(self.pid, libc::SIGTERM) };
            // Some are too stuck to be asked.
            let (up, pid) = (self.up.clone(), self.pid);
            if let Ok(rt) = tokio::runtime::Handle::try_current() {
                rt.spawn(async move {
                    tokio::time::sleep(Duration::from_secs(4)).await;
                    if up.load(Ordering::Relaxed) { unsafe { libc::killpg(pid, libc::SIGKILL) }; }
                });
            }
        }
    }
}

/// Gives every message a program prints to `on`, until it ends. Its end counts, not its output's: a command it left behind may hold that open.
/// What isn't JSON or even text is skipped.
pub async fn listen(child: &mut Child, mut on: impl FnMut(Value)) {
    let mut out = BufReader::with_capacity(1 << 16, child.stdout.take().unwrap());
    let (mut line, mut over) = (vec![], None);
    loop {
        // What it said just before the end is still to be read.
        let last = over.unwrap_or_else(|| Instant::now() + Duration::from_secs(3600));
        tokio::select! {
            n = out.read_until(b'\n', &mut line) => if !matches!(n, Ok(1..)) { break },
            _ = child.wait(), if over.is_none() => { over = Some(Instant::now() + Duration::from_secs(1)); continue }
            _ = tokio::time::sleep_until(last) => if over.is_some() { break } else { continue },
        }
        if let Ok(v) = serde_json::from_slice(&line) { on(v) }
        line.clear();
    }
    let _ = child.wait().await;
}

/// The agent must not think it runs inside the terminal or app that started the daemon.
pub fn clean_env(c: &mut Command) {
    const OWN: [&str; 5] = ["CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT", "CLAUDE_AGENT_SDK_VERSION", "CLAUDE_CODE_ENTRYPOINT"];
    const PREFIX: [&str; 9] = ["HC_", "ORCA_", "CLAUDE_CODE_SESSION", "CLAUDE_CODE_CHILD", "CLAUDE_CODE_MESSAGING", "CLAUDE_CODE_EXECPATH", "CLAUDE_CODE_STARTER", "CLAUDE_CODE_ARTIFACT", "CLAUDE_CODE_EMIT"];
    for (k, _) in std::env::vars_os() {
        let k = k.to_string_lossy().into_owned();
        if OWN.contains(&k.as_str()) || PREFIX.iter().any(|p| k.starts_with(p)) {
            c.env_remove(k);
        }
    }
}

fn mode(m: &str) -> &str {
    match m { "ask" => "default", "edits" => "acceptEdits", "full" => "bypassPermissions", m => m }
}

fn command(cwd: &str) -> Command {
    let mut cmd = Command::new("claude");
    cmd.args(["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--verbose"]).arg("--plugin-dir").arg(crate::agent_dir());
    clean_env(&mut cmd);
    // A task list, and a word when the agent has nothing left to do.
    cmd.env("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1").env("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS", "1");
    cmd.current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).process_group(0);
    cmd
}
fn hello() -> Value {
    json!({"type": "control_request", "request_id": "init", "request": {"subtype": "initialize"}})
}
/// Models and commands out of the answer to `hello`.
fn about(v: &Value) -> Value {
    let r = &v["response"]["response"];
    json!({
        "models": r["models"].as_array().into_iter().flatten().map(|m| json!({"id": m["value"], "name": m["displayName"], "about": m["description"], "efforts": m["supportedEffortLevels"]})).collect::<Vec<_>>(),
        "commands": r["commands"].as_array().into_iter().flatten().map(|m| json!({"name": m["name"], "about": m["description"]})).collect::<Vec<_>>(),
    })
}
/// Asks the CLI what it offers in a folder, without a conversation.
pub async fn ask_about(cwd: &str) -> Result<Value> {
    let mut child = command(cwd).kill_on_drop(true).spawn().context("Не удалось запустить claude")?;
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(format!("{}\n", hello()).as_bytes()).await?;
    let mut lines = BufReader::with_capacity(1 << 16, child.stdout.take().unwrap()).lines();
    let read = async {
        while let Some(l) = lines.next_line().await? {
            let v: Value = serde_json::from_str(&l).unwrap_or(Value::Null);
            if v["type"] == "control_response" { return Ok(about(&v)) }
        }
        bail!("Claude Code не ответил")
    };
    tokio::time::timeout(Duration::from_secs(20), read).await?
}

pub async fn start(all: &Arc<Chats>, c: &Arc<Chat>) -> Result<()> {
    let (meta, old) = { let mut i = c.lock(); i.stale = false; (i.meta.clone(), i.claude.take()) };
    if let Some(old) = old { old.end().await }
    let mut cmd = command(&meta.cwd);
    cmd.args(["--include-partial-messages", "--permission-prompt-tool", "stdio", "--thinking-display", "summarized"]);
    if let Some(m) = &meta.model { cmd.args(["--model", m]); }
    if let Some(e) = &meta.effort { cmd.args(["--effort", e]); }
    if let Some(m) = &meta.mode {
        cmd.args(["--permission-mode", mode(m)]);
        if m == "full" { cmd.arg("--allow-dangerously-skip-permissions"); }
    }
    let session = meta.session.clone().unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    match &meta.fork {
        _ if history::claude_file(&session).is_some() => {
            cmd.args(["--resume", &session]);
            if let Some(p) = c.lock().cut.take() { cmd.args(["--resume-session-at", &p]); }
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
    let mut child = cmd.spawn().context("Не удалось запустить claude")?;
    let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
    let up = Arc::new(AtomicBool::new(true));
    let mut stdin = child.stdin.take().unwrap();
    tokio::spawn(async move {
        while let Some(v) = rx.recv().await {
            if stdin.write_all(format!("{v}\n").as_bytes()).await.is_err() { break }
        }
    });
    let err = Arc::new(Mutex::new(String::new()));
    let (mut stderr, tail) = (child.stderr.take().unwrap(), err.clone());
    tokio::spawn(async move {
        let mut b = [0u8; 4096];
        while let Ok(n @ 1..) = stderr.read(&mut b).await {
            let mut t = tail.lock().unwrap();
            t.push_str(&String::from_utf8_lossy(&b[..n]));
            if t.len() > 8192 {
                let cut = (t.len() - 4096..t.len()).find(|n| t.is_char_boundary(*n)).unwrap_or(0);
                t.drain(..cut);
            }
        }
    });
    let pid = child.id().unwrap_or(0) as i32;
    {
        let mut i = c.lock();
        i.meta.session = Some(session);
        i.claude = Some(Proc { tx: tx.clone(), pid, up: up.clone() });
    }
    tx.send(hello())?;
    let (chat, all) = (Arc::downgrade(c), Arc::downgrade(all));
    tokio::spawn(async move {
        let mut m = Mapper::default();
        listen(&mut child, |v| {
            let Some(c) = chat.upgrade() else { return };
            if v["type"] == "control_response" && v["response"]["request_id"] == "init" {
                let cwd = c.lock().meta.cwd.clone();
                if let Some(a) = all.upgrade() { a.learn("claude", &cwd, about(&v)); }
                return;
            }
            m.on(&c, &v);
        }).await;
        up.store(false, Ordering::Relaxed);
        let Some(c) = chat.upgrade() else { return };
        // Ours to clear only if no newer process took over.
        let mine = { let mut i = c.lock(); let mine = i.claude.as_ref().is_some_and(|p| p.pid == pid); if mine { i.claude = None } mine };
        if mine { c.gone(); }
        if mine && c.lock().status != "idle" {
            let e = err.lock().unwrap().trim().to_owned();
            c.turn_done(Some(problem(if e.is_empty() { "Claude Code завершился".into() } else { e })));
        }
    });
    Ok(())
}

/// `mid`: into the turn that is going, at its next step.
pub async fn send(c: &Arc<Chat>, id: &str, text: &str, files: &[String], mid: bool) -> Result<()> {
    let mut content = vec![json!({"type": "text", "text": attach::join(text, files)})];
    for p in files.iter().filter(|p| attach::is_image(p)) {
        content.extend(attach::block(p).await);
    }
    let i = c.lock();
    let mut m = json!({"type": "user", "uuid": id, "message": {"role": "user", "content": content}, "parent_tool_use_id": null, "session_id": i.meta.session});
    if mid { m["priority"] = "next".into(); }
    i.claude.as_ref().context("Claude Code не запущен")?.write(m)
}
fn control(c: &Arc<Chat>, request: Value) -> Result<()> {
    let i = c.lock();
    let Some(p) = &i.claude else { bail!("Агент не запущен") };
    p.write(json!({"type": "control_request", "request_id": uuid::Uuid::new_v4().to_string(), "request": request}))
}
pub fn stop_job(c: &Arc<Chat>, id: &str) -> Result<()> {
    control(c, json!({"subtype": "stop_task", "task_id": id}))
}

pub fn interrupt(c: &Arc<Chat>) -> Result<()> {
    control(c, json!({"subtype": "interrupt", "cancel_queued": true}))
}

pub fn answer(c: &Arc<Chat>, ask: &Value, a: &Value) -> Result<()> {
    let input = &ask["raw"]["input"];
    let r = if !a["answers"].is_null() {
        // Claude keys the answers by the question's text.
        let given: HashMap<&str, String> = ask["questions"].as_array().into_iter().flatten().filter_map(|q| {
            let v = a["answers"][q["id"].as_str()?].as_array()?;
            Some((q["text"].as_str()?, v.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")))
        }).collect();
        json!({"behavior": "allow", "updatedInput": {"questions": input["questions"], "answers": given}})
    } else {
        match a["choice"].as_str() {
            Some("allow") => json!({"behavior": "allow", "updatedInput": input}),
            Some("always") => json!({"behavior": "allow", "updatedInput": input, "updatedPermissions": ask["raw"]["permission_suggestions"]}),
            _ => json!({"behavior": "deny", "message": a["message"].as_str().filter(|s| !s.is_empty()).unwrap_or("Пользователь отклонил действие")}),
        }
    };
    let i = c.lock();
    i.claude.as_ref().context("Claude Code не запущен")?.write(json!({"type": "control_response", "response": {"subtype": "success", "request_id": ask["id"], "response": r}}))
}

/// Protocol records → chat items.
#[derive(Default)]
struct Mapper {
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
}
fn thousands(v: &Value) -> Option<u64> {
    v.as_u64().map(|n| n.div_ceil(1000))
}
impl Mapper {
    fn on(&mut self, c: &Arc<Chat>, v: &Value) {
        let sub = v["parent_tool_use_id"].as_str().map(|s| self.under.get(s).cloned().unwrap_or_else(|| s.to_owned()));
        let sub = sub.as_deref();
        match v["type"].as_str().unwrap_or("") {
            "stream_event" if sub.is_none() => self.stream(c, &v["event"]),
            "assistant" => self.assistant(c, v, sub),
            "user" if sub.is_none() => {
                for b in v["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_result") {
                    // What went to the background answers at once and works on.
                    c.edit(b["tool_use_id"].as_str().unwrap_or(""), |i| if i["tool"]["back"] != true { tools::answered(&mut i["tool"], b, &v["tool_use_result"]); i["end"] = history::now().into(); });
                }
                if let (Some(id), Some(f)) = (v["tool_use_result"]["backgroundTaskId"].as_str(), v["tool_use_result"]["backgroundOutputPath"].as_str()) { c.job_edit(id, |j| j["file"] = f.into()); }
                let new = { let mut i = c.lock(); tools::plan_after(&mut i.plan, &v["tool_use_result"]) };
                if new { c.changed(); }
            }
            "user" => for b in v["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_result") {
                c.edit(sub.unwrap_or(""), |i| if let Some(k) = i["tool"]["kids"].as_array_mut().into_iter().flatten().find(|k| k["id"] == b["tool_use_id"]) { k["st"] = if b["is_error"] == true { "error" } else { "ok" }.into(); });
            },
            "control_request" => ask(c, v),
            "control_cancel_request" => { c.unask(v["request_id"].as_str().unwrap_or("")); }
            "system" => match v["subtype"].as_str().unwrap_or("") {
                "init" => {
                    c.lock().actual_model = v["model"].as_str().map(str::to_owned);
                    // A turn the CLI began itself (a background task reported back).
                    c.set_status("working");
                    c.changed();
                }
                "compact_boundary" => {
                    c.doing(Value::Null);
                    let m = &v["compact_metadata"];
                    c.note("note", &match (thousands(&m["pre_tokens"]), thousands(&m["post_tokens"])) { (Some(a), Some(b)) => format!("Контекст сжат: {a} → {b} тыс."), _ => "Контекст сжат".into() });
                }
                "status" => {
                    if v["status"] == "compacting" { c.doing(json!({"k": "compact"})) } else if c.lock().doing["k"] == "compact" { c.doing(Value::Null) }
                    if v["compact_result"] == "failed" { c.note("note", &format!("Сжать контекст не вышло. {}", v["compact_error"].as_str().unwrap_or("")).trim()); }
                }
                "api_retry" => {
                    let why = match v["error_status"].as_u64() { None => "Нет связи", Some(429) => "Слишком много запросов", Some(500..) => "Сервер перегружен", _ => "Ошибка запроса" };
                    c.doing(json!({"k": "retry", "n": v["attempt"], "max": v["max_retries"], "until": history::now() + v["retry_delay_ms"].as_u64().unwrap_or(0), "why": why}));
                }
                "model_refusal_fallback" if v["scope"] != "local" => {
                    c.lock().actual_model = v["fallback_model"].as_str().map(str::to_owned);
                    c.note("note", &format!("Модель сменилась: {} → {}", v["original_model"].as_str().unwrap_or(""), v["fallback_model"].as_str().unwrap_or("")));
                }
                // The last word about a turn: nothing of it is left, not even a message sent on the way.
                "session_state_changed" if v["state"] == "idle" => { if c.lock().status != "idle" { c.turn_done(None); } if !self.held { c.next(); } }
                s => self.task(c, s, v),
            },
            "rate_limit_event" => self.limit = v["rate_limit_info"]["resetsAt"].as_u64().filter(|_| v["rate_limit_info"]["status"] == "rejected").map(|s| s * 1000),
            "result" => {
                if let Some(w) = v["modelUsage"].as_object().and_then(|m| m.values().filter_map(|u| u["contextWindow"].as_u64()).max()) {
                    let mut i = c.lock();
                    i.ctx = i.ctx.map(|x| (x.0, w));
                }
                let stopped = v["terminal_reason"].as_str().is_some_and(|r| r.starts_with("aborted"));
                let bad = v["is_error"] == true && !stopped;
                let text = v["result"].as_str().filter(|s| !s.is_empty()).map(str::to_owned).or_else(|| v["errors"][0].as_str().map(str::to_owned));
                if stopped { c.note("note", "Остановлено"); }
                let said = self.failed.take();
                self.held = stopped || bad;
                c.turn_done((bad || said.is_some() && !stopped).then(|| {
                    let (why, words) = said.unwrap_or_default();
                    match why.as_str() {
                        "authentication_failed" | "oauth_org_not_allowed" => json!({"why": "login", "text": "Claude Code вышел из аккаунта. Открой терминал и выполни /login"}),
                        "rate_limit" => json!({"why": "limit", "until": self.limit, "text": if self.limit.is_some() { "Лимит Claude исчерпан".into() } else { words }}),
                        _ => problem(text.filter(|t| !t.is_empty()).unwrap_or(if words.is_empty() { "Ход завершился ошибкой".into() } else { words })),
                    }
                }));
            }
            _ => {}
        }
    }
    /// Sub-agents and commands: https://docs.claude.com/en/api/agent-sdk/typescript calls them tasks.
    fn task(&mut self, c: &Arc<Chat>, what: &str, v: &Value) {
        let (id, item) = (v["task_id"].as_str().unwrap_or(""), v["tool_use_id"].as_str().unwrap_or(""));
        match what {
            "task_started" if v["ambient"] != true && v["skip_transcript"] != true => {
                let (back, agent) = (v["is_backgrounded"] == true, v["task_type"] == "local_agent");
                c.edit(item, |i| { i["tool"]["job"] = id.into(); i["tool"]["back"] = back.into(); });
                c.job(json!({"id": id, "item": item, "kind": if agent { "agent" } else { "shell" }, "title": v["description"], "since": history::now(), "back": back, "file": v["output_file"]}));
            }
            "task_progress" => {
                c.job_edit(id, |j| { j["now"] = v["description"].clone(); if let Some(n) = v["usage"]["total_tokens"].as_u64() { j["tokens"] = n.into(); } });
            }
            "task_updated" if v["patch"]["is_backgrounded"] == true => self.back(c, id),
            "background_tasks_changed" => {
                let live: Vec<&str> = v["tasks"].as_array().into_iter().flatten().filter_map(|t| t["task_id"].as_str()).collect();
                let known: Vec<(String, bool)> = c.lock().jobs.iter().filter_map(|j| Some((j["id"].as_str()?.to_owned(), j["back"] == true))).collect();
                for (id, back) in &known {
                    if !back && live.contains(&id.as_str()) { self.back(c, id) }
                }
            }
            "task_notification" => {
                let job = c.job_end(id);
                let item = job.as_ref().and_then(|j| j["item"].as_str()).unwrap_or(item).to_owned();
                let out = v["output_file"].as_str().filter(|_| job.as_ref().is_some_and(|j| j["kind"] == "shell")).and_then(|f| history::tail(std::path::Path::new(f), 12_000));
                c.edit(&item, |i| {
                    let t = &mut i["tool"];
                    if t["back"] != true { return }
                    t["back"] = false.into();
                    t["st"] = match v["status"].as_str() { Some("failed") => "error", Some("stopped") => "stopped", _ => "ok" }.into();
                    t["out"] = out.unwrap_or_else(|| tools::clip(v["summary"].as_str().unwrap_or(""), 12_000)).into();
                    i["end"] = history::now().into();
                });
            }
            _ => {}
        }
    }
    fn back(&self, c: &Arc<Chat>, id: &str) {
        c.job_edit(id, |j| j["back"] = true.into());
        let item = c.lock().jobs.iter().find(|j| j["id"] == id).and_then(|j| j["item"].as_str().map(str::to_owned));
        if let Some(i) = item { c.edit(&i, |i| { i["tool"]["back"] = true.into(); i["tool"]["st"] = "run".into(); }); }
    }
    fn stream(&mut self, c: &Arc<Chat>, e: &Value) {
        let n = e["index"].as_u64().unwrap_or(0);
        match e["type"].as_str().unwrap_or("") {
            "message_start" => {
                if c.lock().doing["k"] == "retry" { c.doing(Value::Null) }
                self.msg = e["message"]["id"].as_str().unwrap_or("").into();
                self.streamed.insert(self.msg.clone());
                self.blocks.clear();
                let u = &e["message"]["usage"];
                let used: u64 = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter().filter_map(|k| u[k].as_u64()).sum();
                if used > 0 {
                    let mut i = c.lock();
                    let w = i.ctx.map_or(0, |x| x.1);
                    i.ctx = Some((used, w));
                }
            }
            "content_block_start" => {
                let b = &e["content_block"];
                match b["type"].as_str().unwrap_or("") {
                    "text" => { self.blocks.insert(n, (format!("{}:{n}", self.msg), "text")); }
                    "thinking" => { self.blocks.insert(n, (format!("{}:{n}", self.msg), "think")); }
                    "tool_use" => {
                        let (id, name) = (b["id"].as_str().unwrap_or(""), b["name"].as_str().unwrap_or(""));
                        let mut t = tools::claude(name, &json!({}), "");
                        t["st"] = "run".into();
                        c.put(json!({"id": id, "kind": "tool", "tool": t}));
                    }
                    _ => {}
                }
            }
            "content_block_delta" => if let Some((id, kind)) = self.blocks.get(&n) {
                if let Some(t) = e["delta"]["text"].as_str().or(e["delta"]["thinking"].as_str()).filter(|t| !t.is_empty()) {
                    c.append(id, kind, t);
                }
            },
            _ => {}
        }
    }
    fn assistant(&mut self, c: &Arc<Chat>, v: &Value, sub: Option<&str>) {
        let cwd = c.lock().meta.cwd.clone();
        let mid = v["message"]["id"].as_str().unwrap_or("");
        if let (Some(e), None) = (v["error"].as_str(), sub) {
            self.failed = Some((e.into(), v["message"]["content"][0]["text"].as_str().unwrap_or("").into()));
            return;
        }
        for (n, b) in v["message"]["content"].as_array().into_iter().flatten().enumerate() {
            match (b["type"].as_str().unwrap_or(""), sub) {
                ("tool_use", Some(parent)) => {
                    let t = tools::claude(b["name"].as_str().unwrap_or(""), &b["input"], &cwd);
                    if t["icon"] == "agent" { self.under.insert(b["id"].as_str().unwrap_or("").into(), parent.into()); }
                    c.kid(parent, json!({"id": b["id"], "icon": t["icon"], "title": t["title"], "path": t["path"], "st": "run"}));
                }
                ("text", Some(parent)) => c.kid(parent, json!({"id": format!("{mid}:{n}"), "icon": "say", "title": tools::clip(b["text"].as_str().unwrap_or("").trim(), 400), "st": "ok"})),
                ("tool_use", None) => {
                    let mut t = tools::claude(b["name"].as_str().unwrap_or(""), &b["input"], &cwd);
                    t["st"] = "run".into();
                    c.put(json!({"id": b["id"], "kind": "tool", "tool": t}));
                }
                // Only what wasn't streamed: messages the CLI makes itself.
                ("text", None) if !self.streamed.contains(mid) => c.put(json!({"id": format!("{mid}:{n}"), "kind": "text", "text": b["text"]})),
                _ => {}
            }
        }
    }
}

fn ask(c: &Arc<Chat>, v: &Value) {
    let (id, r) = (&v["request_id"], &v["request"]);
    let i = &r["input"];
    if r["subtype"] != "can_use_tool" {
        // The CLI waits for these: say no rather than hang. It expects silence for request_user_dialog.
        if r["subtype"] != "request_user_dialog"
            && let Some(p) = &c.lock().claude
        {
            let _ = p.write(json!({"type": "control_response", "response": {"subtype": "error", "request_id": id, "error": "not supported by herdr-kit"}}));
        }
        return;
    }
    let name = r["tool_name"].as_str().unwrap_or("");
    let q = if name == "AskUserQuestion" {
        let qs: Vec<Value> = i["questions"].as_array().into_iter().flatten().enumerate().map(|(n, q)| json!({"id": n.to_string(), "header": q["header"], "text": q["question"], "multi": q["multiSelect"], "options": q["options"]})).collect();
        json!({"id": id, "kind": "question", "questions": qs, "raw": {"input": i}})
    } else {
        let t = tools::claude(name, i, &c.lock().meta.cwd);
        let plan = name == "ExitPlanMode";
        let mut choices = vec![json!({"id": "allow", "label": if plan { "Принять план" } else { "Разрешить" }})];
        if !plan && r["permission_suggestions"].as_array().is_some_and(|s| !s.is_empty()) {
            choices.push(json!({"id": "always", "label": "Всегда"}));
        }
        choices.push(json!({"id": "deny", "label": if plan { "Доработать" } else { "Отклонить" }}));
        json!({"id": id, "kind": "tool", "title": if plan { "План готов".into() } else { t["title"].clone() }, "detail": if plan { i["plan"].clone() } else { t["detail"].clone() },
            "markdown": plan, "diff": t["diff"], "choices": choices, "raw": {"input": i, "permission_suggestions": r["permission_suggestions"]}})
    };
    c.ask(q);
}
