//! Codex over `codex app-server`: one process serves every Codex chat and the plan limits.
use crate::{attach, chat::{Chat, Chats}, claude::clean_env, tools};
use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use std::{collections::{HashMap, HashSet}, process::Stdio, sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}}, time::Duration};
use tokio::{io::{AsyncBufReadExt, AsyncWriteExt, BufReader}, process::Command, sync::{mpsc, oneshot}};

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

#[derive(Default)]
pub struct Server {
    link: tokio::sync::Mutex<Option<Arc<Link>>>,
    /// For the calls that can't wait: an answer, the shutdown.
    now: Mutex<Option<Arc<Link>>>,
}

impl Server {
    async fn link(&self, all: &Arc<Chats>) -> Result<Arc<Link>> {
        let mut slot = self.link.lock().await;
        if let Some(l) = slot.as_ref().filter(|l| l.up.load(Ordering::Relaxed)) {
            return Ok(l.clone());
        }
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
        let (me, all2, out) = (l.clone(), Arc::downgrade(all), child.stdout.take().unwrap());
        tokio::spawn(async move {
            let mut lines = BufReader::with_capacity(1 << 16, out).lines();
            while let Ok(Some(s)) = lines.next_line().await {
                let (Some(all), Ok(v)) = (all2.upgrade(), serde_json::from_str::<Value>(&s)) else { continue };
                if v.get("method").is_some() {
                    if v.get("id").is_some() { asked(&all, &me, &v) } else { event(&all, v["method"].as_str().unwrap_or(""), &v["params"]) }
                } else if let Some(w) = v["id"].as_u64().and_then(|id| me.waiting.lock().unwrap().remove(&id)) {
                    let _ = w.send(match v.get("error") { Some(e) => Err(anyhow!("{}", e["message"].as_str().unwrap_or("Codex: ошибка"))), None => Ok(v["result"].clone()) });
                }
            }
            let _ = child.wait().await;
            me.up.store(false, Ordering::Relaxed);
            me.waiting.lock().unwrap().clear();
            if let Some(all) = all2.upgrade() {
                for c in all.each() {
                    if { let i = c.lock(); i.meta.agent == "codex" && i.status != "idle" } {
                        c.turn_done(Some("Codex завершился".into()));
                    }
                }
            }
        });
        l.call("initialize", json!({"clientInfo": {"name": "herdr-kit", "title": "Herdr Kit", "version": env!("CARGO_PKG_VERSION")}, "capabilities": {"experimentalApi": true}})).await?;
        l.tx.send(json!({"method": "initialized"}))?;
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
        if let Some(s) = &m.session {
            if !l.open.lock().unwrap().contains(s) {
                l.call("thread/resume", json!({"threadId": s, "cwd": m.cwd, "excludeTurns": true})).await?;
                l.open.lock().unwrap().insert(s.clone());
            }
            return Ok(());
        }
        let r = match &m.fork {
            Some(from) => l.call("thread/fork", json!({"threadId": from, "cwd": m.cwd, "excludeTurns": true})).await?,
            None => l.call("thread/start", json!({"cwd": m.cwd, "model": m.model})).await?,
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

    pub async fn send(&self, c: &Arc<Chat>, text: &str, files: &[String]) -> Result<()> {
        let l = self.now.lock().unwrap().clone().context("Codex не запущен")?;
        let (m, turn) = { let i = c.lock(); (i.meta.clone(), i.turn.clone()) };
        let mut input = vec![json!({"type": "text", "text": attach::join(text, files), "text_elements": []})];
        input.extend(files.iter().filter(|p| attach::is_image(p)).map(|p| json!({"type": "localImage", "path": p})));
        if let Some(t) = turn
            && l.call("turn/steer", json!({"threadId": m.session, "input": input, "expectedTurnId": t})).await.is_ok()
        {
            return Ok(());
        }
        let mut p = json!({"threadId": m.session, "input": input, "model": m.model, "effort": m.effort});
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
        Ok(r["thread"]["turns"].as_array().into_iter().flatten().flat_map(|t| t["items"].as_array().into_iter().flatten()).filter_map(|i| item(i, cwd)).collect())
    }

    pub async fn sessions(&self, all: &Arc<Chats>, limit: usize) -> Result<Vec<Value>> {
        let r = self.link(all).await?.call("thread/list", json!({"limit": limit, "sortKey": "updated_at"})).await?;
        Ok(r["data"].as_array().into_iter().flatten().filter_map(|t| {
            let cwd = t["cwd"].as_str()?;
            let title = t["name"].as_str().or(t["preview"].as_str()).filter(|s| !s.trim().is_empty())?;
            Some(json!({"agent": "codex", "session": t["id"], "title": tools::clip(title.trim().lines().next().unwrap_or(""), 80), "cwd": cwd, "project": crate::history::project_of(cwd), "created": t["createdAt"].as_u64().unwrap_or(0) * 1000, "updated": t["updatedAt"].as_u64()? * 1000}))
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
            let m = attach::split(&t);
            Some(json!({"id": id, "kind": "user", "text": m["text"], "files": m["files"]}))
        }
        "agentMessage" => Some(json!({"id": id, "kind": "text", "text": i["text"]})),
        "reasoning" => {
            let t = i["summary"].as_array()?.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n\n");
            (!t.is_empty()).then(|| json!({"id": id, "kind": "think", "text": t}))
        }
        _ => tools::codex(i, cwd).map(|t| json!({"id": id, "kind": "tool", "tool": t})),
    }
}

fn event(all: &Arc<Chats>, method: &str, p: &Value) {
    if method == "account/rateLimits/updated" {
        all.hub.publish("limits-hint", None, Value::Null);
        return;
    }
    let Some(c) = p["threadId"].as_str().and_then(|t| all.by_session(t)) else { return };
    let id = p["itemId"].as_str().unwrap_or("");
    let delta = p["delta"].as_str().unwrap_or("");
    match method {
        "turn/started" => {
            c.lock().turn = p["turn"]["id"].as_str().map(str::to_owned);
            c.set_status("working");
        }
        "turn/completed" => {
            if p["turn"]["status"] == "interrupted" { c.note("note", "Остановлено"); }
            c.turn_done(p["turn"]["error"]["message"].as_str().map(str::to_owned));
        }
        // Our own message is already on screen.
        "item/started" | "item/completed" if p["item"]["type"] != "userMessage" => {
            let cwd = c.lock().meta.cwd.clone();
            if let Some(mut v) = item(&p["item"], &cwd) {
                if method == "item/started" && v["kind"] == "tool" { v["tool"]["st"] = "run".into(); }
                if v["kind"] == "tool" || v["text"].as_str().is_some_and(|t| !t.is_empty()) { c.put(v); }
            }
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
        "error" if p["willRetry"] != true => c.note("error", p["error"]["message"].as_str().unwrap_or("Ошибка Codex")),
        "serverRequest/resolved" => {
            let id = format!("cx{}", p["requestId"]);
            if c.lock().asks.iter().any(|a| a["id"] == id.as_str()) { c.unask(&id); }
        }
        _ => {}
    }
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
    let Some(c) = p["threadId"].as_str().and_then(|t| all.by_session(t)) else {
        // Nobody can answer for a thread without a chat (a sub-agent's): refuse, don't hang it.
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
