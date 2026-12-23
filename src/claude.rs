//! Claude Code over its own stream-json protocol: the user's CLI, login and settings.
use crate::{attach, chat::{Chat, Chats}, history, tools};
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{collections::HashMap, process::Stdio, sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}}, time::Duration};
use tokio::{io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader}, process::Command, sync::mpsc};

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
    /// Ends the agent and waits until it let go of the session.
    pub async fn end(self) {
        let up = self.up.clone();
        drop(self);
        for _ in 0..100 {
            if !up.load(Ordering::Relaxed) { break }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}
impl Drop for Proc {
    fn drop(&mut self) {
        if self.alive() {
            unsafe { libc::killpg(self.pid, libc::SIGTERM) };
        }
    }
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
    cmd.args(["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--verbose"]);
    clean_env(&mut cmd);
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
        _ if history::claude_file(&session).is_some() => { cmd.args(["--resume", &session]); }
        Some(from) => { cmd.args(["--resume", from, "--fork-session", "--session-id", &session]); }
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
    let (chat, all, out) = (Arc::downgrade(c), Arc::downgrade(all), child.stdout.take().unwrap());
    tokio::spawn(async move {
        let mut lines = BufReader::with_capacity(1 << 16, out).lines();
        let mut m = Mapper::default();
        while let Ok(Some(l)) = lines.next_line().await {
            let (Some(c), Ok(v)) = (chat.upgrade(), serde_json::from_str::<Value>(&l)) else { continue };
            if v["type"] == "control_response" && v["response"]["request_id"] == "init" {
                let cwd = c.lock().meta.cwd.clone();
                if let Some(a) = all.upgrade() { a.learn("claude", &cwd, about(&v)); }
                continue;
            }
            m.on(&c, &v);
        }
        let _ = child.wait().await;
        up.store(false, Ordering::Relaxed);
        let Some(c) = chat.upgrade() else { return };
        // Ours to clear only if no newer process took over.
        let mine = { let mut i = c.lock(); let mine = i.claude.as_ref().is_some_and(|p| p.pid == pid); if mine { i.claude = None } mine };
        if mine && c.lock().status != "idle" {
            let e = err.lock().unwrap().trim().to_owned();
            c.turn_done(Some(if e.is_empty() { "Claude Code завершился".into() } else { e }));
        }
    });
    Ok(())
}

pub async fn send(c: &Arc<Chat>, text: &str, files: &[String]) -> Result<()> {
    let mut content = vec![json!({"type": "text", "text": attach::join(text, files)})];
    for p in files.iter().filter(|p| attach::is_image(p)) {
        content.extend(attach::block(p).await);
    }
    let i = c.lock();
    i.claude.as_ref().context("Claude Code не запущен")?.write(json!({"type": "user", "message": {"role": "user", "content": content}, "parent_tool_use_id": null, "session_id": i.meta.session}))
}

pub fn interrupt(c: &Arc<Chat>) -> Result<()> {
    let i = c.lock();
    let Some(p) = &i.claude else { bail!("Агент не запущен") };
    p.write(json!({"type": "control_request", "request_id": uuid::Uuid::new_v4().to_string(), "request": {"subtype": "interrupt"}}))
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
}
impl Mapper {
    fn on(&mut self, c: &Arc<Chat>, v: &Value) {
        let sub = v["parent_tool_use_id"].as_str();
        match v["type"].as_str().unwrap_or("") {
            "stream_event" if sub.is_none() => self.stream(c, &v["event"]),
            "assistant" => self.assistant(c, v, sub),
            "user" if sub.is_none() => {
                for b in v["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_result") {
                    c.edit(b["tool_use_id"].as_str().unwrap_or(""), |i| {
                        i["tool"]["out"] = tools::result_text(&b["content"]).into();
                        i["tool"]["st"] = if b["is_error"] == true { "error" } else { "ok" }.into();
                    });
                }
            }
            "control_request" => ask(c, v),
            "control_cancel_request" => { c.unask(v["request_id"].as_str().unwrap_or("")); }
            "system" => match v["subtype"].as_str().unwrap_or("") {
                "init" => {
                    c.lock().actual_model = v["model"].as_str().map(str::to_owned);
                    // A turn the CLI began itself (a background task reported back).
                    c.set_status("working");
                    c.changed();
                }
                "compact_boundary" => c.note("note", "Контекст сжат"),
                _ => {}
            },
            "result" => {
                if let Some(w) = v["modelUsage"].as_object().and_then(|m| m.values().filter_map(|u| u["contextWindow"].as_u64()).max()) {
                    let mut i = c.lock();
                    i.ctx = i.ctx.map(|x| (x.0, w));
                }
                let stopped = v["terminal_reason"].as_str().is_some_and(|r| r.starts_with("aborted"));
                let bad = v["is_error"] == true && !stopped;
                let text = v["result"].as_str().filter(|s| !s.is_empty()).map(str::to_owned).or_else(|| v["errors"][0].as_str().map(str::to_owned));
                if stopped { c.note("note", "Остановлено"); }
                c.turn_done(bad.then(|| text.unwrap_or_else(|| "Ход завершился ошибкой".into())));
            }
            _ => {}
        }
    }
    fn stream(&mut self, c: &Arc<Chat>, e: &Value) {
        let n = e["index"].as_u64().unwrap_or(0);
        match e["type"].as_str().unwrap_or("") {
            "message_start" => {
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
        for (n, b) in v["message"]["content"].as_array().into_iter().flatten().enumerate() {
            match (b["type"].as_str().unwrap_or(""), sub) {
                ("tool_use", Some(parent)) => c.edit(parent, |i| {
                    let t = tools::claude(b["name"].as_str().unwrap_or(""), &b["input"], &cwd);
                    i["tool"]["steps"] = (i["tool"]["steps"].as_u64().unwrap_or(0) + 1).into();
                    i["tool"]["now"] = t["title"].clone();
                }),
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
