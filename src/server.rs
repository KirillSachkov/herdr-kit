//! The WebSocket door: a token first, then `{id, op, …}` requests and topic events.
use crate::{acp::{self, Acp}, agent::Agent, attach, catalog::{About, Catalog}, chat::Chats, claude::{self, Claude}, codex::{self, Codex}, files, git, history, hub::{Client, Hub}, lang::{self, Said}, projects::Projects, sessions::Sessions, state_dir, usage::Usage, view, watch::Watches, web::{Look, Web}, windows};
use anyhow::{Context, Result, bail};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{path::{Path, PathBuf}, sync::{Arc, atomic::{AtomicU64, Ordering}}, time::Duration};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::{Message, handshake::server::{ErrorResponse, Request, Response}, http::StatusCode};

pub struct App {
    token: String,
    hub: Arc<Hub>,
    pub chats: Arc<Chats>,
    codex: Arc<Codex>,
    watches: Watches,
    usage: Usage,
    sessions: Arc<Sessions>,
    projects: Projects,
    pub web: Arc<Web>,
    ids: AtomicU64,
    retiring: tokio::sync::RwLock<bool>,
}

impl App {
    /// Do not admit a send between the idle check and the last snapshot.
    pub fn retire(&self) -> bool {
        let Ok(mut retiring) = self.retiring.try_write() else { return false };
        *retiring = self.chats.can_retire();
        *retiring
    }

    pub fn new(token: String) -> Arc<Self> {
        let hub = Arc::new(Hub::default());
        let catalog = Catalog::new(hub.clone(), state_dir().join("catalog.json"), about());
        let codex = Codex::new(catalog.clone());
        let mut agents: Vec<(&str, Arc<dyn Agent>)> = vec![("claude", Arc::new(Claude::new(catalog.clone()))), ("codex", codex.clone())];
        for r in acp::known::ROWS { agents.push((r.id, Arc::new(Acp::new(r, catalog.clone())))); }
        Arc::new(Self { token, chats: Chats::new(hub.clone(), state_dir(), catalog, agents), codex, watches: Watches::new(hub.clone()), usage: Usage::new(), sessions: Arc::new(Sessions::new(hub.clone())), projects: Projects::new(hub.clone(), state_dir().join("projects.json")), web: Web::new(hub.clone(), state_dir().join("browser")), hub, retiring: Default::default(), ids: AtomicU64::new(1) })
    }
}

/// The agents in the order the window lists them.
fn about() -> Vec<(&'static str, About)> {
    let two: [(&str, &str, &str, fn() -> Value); 2] = [("claude", "Claude", "curl -fsSL https://claude.ai/install.sh | bash", claude::settings), ("codex", "Codex", "curl -fsSL https://chatgpt.com/codex/install.sh | sh", codex::settings)];
    let ours = two.map(|(id, name, install, now)| (id, Box::new(move || json!({"name": name, "install": install, "installed": acp::known::program(id, &["~/.local/bin"]).is_some(), "now": now()})) as About));
    ours.into_iter().chain(acp::known::ROWS.iter().map(|r| (r.id, Box::new(|| r.about()) as About))).collect()
}

pub async fn run(app: Arc<App>, l: TcpListener) -> Result<()> {
    tokio::spawn(app.sessions.clone().run(app.chats.clone(), app.codex.clone()));
    tokio::spawn(app.web.clone().rest());
    let a = app.clone();
    tokio::spawn(async move {
        loop {
            // Only while a window shows the limits.
            if a.hub.watched("usage") {
                a.usage.read(&a.codex, &a.hub, 4 * 60_000).await;
            }
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
    loop {
        let s = match l.accept().await {
            Ok((s, _)) => s,
            // Out of files, most likely: agents at work are worth more than this one window.
            Err(e) => { eprintln!("accept: {e}"); tokio::time::sleep(Duration::from_millis(200)).await; continue }
        };
        let app = app.clone();
        tokio::spawn(async move {
            let _ = client(app, s).await;
        });
    }
}

/// What the window does about an error, not only shows it.
fn code(e: &anyhow::Error) -> Option<&'static str> {
    if e.chain().any(|x| x.is::<tokio::time::error::Elapsed>()) { return Some("slow") }
    e.downcast_ref::<Said>().and_then(|s| s.code)
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |x, (a, b)| x | (a ^ b)) == 0
}

async fn client(app: Arc<App>, s: TcpStream) -> Result<()> {
    s.set_nodelay(true)?;
    // Browsers send Origin: a web page has no business here.
    #[allow(clippy::result_large_err)]
    let no_pages = |r: &Request, ok: Response| -> std::result::Result<Response, ErrorResponse> {
        if r.headers().contains_key("origin") {
            let mut e = ErrorResponse::new(None);
            *e.status_mut() = StatusCode::FORBIDDEN;
            return Err(e);
        }
        Ok(ok)
    };
    let ws = tokio::time::timeout(Duration::from_secs(5), tokio_tungstenite::accept_hdr_async(s, no_pages)).await??;
    let (mut tx, mut rx) = ws.split();
    let hello = tokio::time::timeout(Duration::from_secs(5), rx.next()).await?.context("closed")??;
    let hello: Value = serde_json::from_str(hello.to_text()?)?;
    if !same(hello["token"].as_str().unwrap_or(""), &app.token) {
        return Ok(());
    }
    // `herdr-kitd lang` changes it past the engine; the window connects anew after that.
    tokio::task::spawn_blocking(lang::take).await?;
    let id = app.ids.fetch_add(1, Ordering::Relaxed);
    let c = app.hub.add(id);
    let out = c.clone();
    // Ends by itself once the hub forgets the client, with a proper goodbye.
    tokio::spawn(async move {
        while let Some(m) = out.next().await {
            if tx.send(Message::text(m)).await.is_err() { break }
        }
        let _ = tx.close().await;
    });
    while let Some(Ok(m)) = rx.next().await {
        let Ok(text) = m.to_text() else { continue };
        let Ok(v) = serde_json::from_str::<Value>(text) else { continue };
        if v["ack"] == 1 {
            c.ack();
            continue;
        }
        let (app, c) = (app.clone(), c.clone());
        tokio::spawn(async move {
            let id = v["id"].clone();
            let r = match handle(&app, &c, v).await {
                Ok(d) => json!({"id": id, "ok": true, "data": d}),
                Err(e) => json!({"id": id, "ok": false, "error": format!("{e:#}"), "said": e.is::<Said>(), "code": code(&e)}),
            };
            c.push(None, r);
        });
    }
    app.hub.remove(id);
    app.watches.tidy();
    app.web.tidy().await;
    Ok(())
}

/// Where new checkouts go: the folder this Mac shares between its tools, else Herdr's own.
fn trees_dir() -> PathBuf {
    let shared = crate::home().join("Worktrees");
    std::env::var_os("HERDR_KIT_WORKTREES").map(PathBuf::from).unwrap_or_else(|| if shared.is_dir() { shared } else { crate::home().join(".herdr/worktrees") })
}

/// Paths the window of Windows sends: of dropped files, of its own folders.
fn landed(v: &mut Value) {
    for k in ["path", "dir", "cwd", "root", "files", "paths", "dirs"] {
        let all = match &mut v[k] { Value::Array(l) => l.iter_mut().collect(), Value::Null => continue, one => vec![one] };
        for p in all { if let Some(new) = p.as_str().map(|s| windows::here(s).into_owned()) { *p = new.into(); } }
    }
}

async fn handle(app: &Arc<App>, client: &Arc<Client>, mut v: Value) -> Result<Value> {
    let retiring = app.retiring.read().await;
    if *retiring { bail!(said!("The engine is restarting. Send again in a few seconds")) }
    if windows::is() { landed(&mut v); }
    let s = |k: &str| v[k].as_str().unwrap_or("");
    let list = |k: &str| -> Vec<String> { v[k].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_owned)).collect() };
    let root = PathBuf::from(s("root"));
    /// File work leaves the async threads free.
    async fn off<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
        tokio::task::spawn_blocking(f).await?
    }
    let look = || { let n = |k: &str| v[k].as_u64().unwrap_or(600).clamp(100, 4000) as u32; Look { w: n("width"), h: n("height"), dark: v["dark"] == true, scale: v["scale"].as_f64().unwrap_or(2.0).clamp(1.0, 4.0) } };
    let chats = &app.chats;
    if matches!(s("op"), "git.changes" | "git.diffs" | "git.commit" | "git.trees")
        && let Some(r) = crate::workspaces::reference(&v["workspace"])? {
        let w = chats.workspaces.resolve(&r)?;
        w.checkout(&root, v["files"].as_array().map_or(&[], Vec::as_slice))?;
    }
    if matches!(s("op"), "tree" | "read" | "view" | "find" | "grep")
        && let Some(r) = crate::workspaces::reference(&v["workspace"])? {
        let w = chats.workspaces.resolve(&r)?;
        if matches!(s("op"), "read" | "view") { w.readable(Path::new(s("path")))?; }
        else {
            w.readable(&root)?;
            for dir in list("dirs") { w.readable(&root.join(dir))?; }
        }
    }
    match s("op") {
        "session.idle" => Ok(json!(if chats.can_retire() { "idle" } else { "busy" })),
        "sub" => {
            client.subscribe(s("topic"), true);
            app.watches.start(s("topic")).context(said!("Couldn't watch the folder"))?;
            Ok(match s("topic") {
                "sessions" => app.sessions.open(),
                "projects" => app.projects.view(),
                "workspaces" => chats.workspaces.view()?,
                "chats" => chats.list(),
                "catalog" => chats.catalog(),
                t if t.starts_with("web:") => { app.web.tidy().await; app.web.snapshot(&t[4..]) }
                "usage" => {
                    let a = app.clone();
                    tokio::spawn(async move { a.usage.read(&a.codex, &a.hub, 4 * 60_000).await });
                    app.usage.last()
                }
                _ => Value::Null,
            })
        }
        "unsub" => { client.subscribe(s("topic"), false); app.watches.tidy(); app.web.tidy().await; Ok(Value::Null) }
        "usage.week" => {
            let days = list("days");
            let since = v["since"].as_u64().unwrap_or_default();
            off(move || crate::tokens::week(days, since)).await
        }
        "usage" => Ok(app.usage.read(&app.codex, &app.hub, 15_000).await),
        "root" => { let d = s("dir").to_owned(); Ok(json!({"top": git::top(Path::new(&d)).await, "project": history::project_of(&d)})) }
        "tree" => { let d = list("dirs"); off(move || files::tree(&root, &d)).await.context(said!("Couldn't read the folder")) }
        "find" => { let q = s("q").to_owned(); off(move || Ok(json!(files::find(&root, &q)))).await }
        "grep" => { let q = s("q").to_owned(); off(move || files::grep(&root, &q)).await.context(said!("Couldn't search the files")) }
        "read" => { let p = PathBuf::from(s("path")); let have = v["have"].as_str().map(str::to_owned); off(move || files::read(&p, have.as_deref())).await }
        "exists" => { let l = list("paths"); off(move || Ok(files::exists(&l))).await }
        "view" => {
            // Big files are read whole, and some with programs of others.
            static FEW: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
            let _turn = FEW.acquire().await?;
            view::show(PathBuf::from(s("path")), s("how"), PathBuf::from(s("dir"))).await
        }
        "leaf" => {
            let (p, d, n, w) = (PathBuf::from(s("path")), PathBuf::from(s("dir")), v["n"].as_u64().unwrap_or(0) as usize, v["width"].as_f64().unwrap_or(900.0).clamp(100.0, 3000.0));
            static FEW: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
            let turn = FEW.acquire().await?;
            off(move || { let _turn = turn; view::leaf(&p, n, w, &d) }).await.context(said!("Couldn't draw the page"))
        }
        "web.open" => app.web.open(s("tab"), s("url"), s("suffix"), look(), Path::new(s("dir")), v["again"] == true).await,
        "web.size" => { app.web.size(s("tab"), look()).await; Ok(Value::Null) }
        "web.input" => { app.web.input(s("tab"), v["l"].as_array().map_or(&[][..], |l| l)).await; Ok(Value::Null) }
        "web.do" => app.web.act(s("tab"), s("do"), &v).await,
        "web.close" => { app.web.close(s("tab")).await; Ok(Value::Null) }
        "video.frame" => {
            let frame = view::frame(Path::new(s("path")), v["at"].as_f64().unwrap_or(-1.0)).await?;
            Ok(json!({"path": frame}))
        }
        "play" => view::play(Path::new(s("path"))).await,
        "hush" => { view::hush(); Ok(Value::Null) }
        "picture" => { let (p, d) = (view::familiar(Path::new(s("path"))).await?, PathBuf::from(s("dir"))); off(move || files::picture(&p, &d)).await.context(said!("Couldn't show the picture")) }
        "diagram" => {
            let (t, d, look) = (s("source").to_owned(), PathBuf::from(s("dir")), v["look"].clone());
            // A renderer of others: whatever it does to one source, the app goes on. It can't be stopped halfway, so no more than two at a time.
            static TWO: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
            let made = async { let turn = TWO.acquire().await?; off(move || { let _turn = turn; crate::diagram::draw(&t, &look, &d) }).await };
            tokio::time::timeout(Duration::from_secs(8), made).await.context(said!("The diagram takes too long to draw"))?.context(said!("Couldn't draw the diagram"))
        }
        "write" => {
            let (p, t, e) = (PathBuf::from(s("path")), s("text").to_owned(), v["expected"].as_str().or(v["version"].as_str()).map(str::to_owned));
            if let Some(r) = crate::workspaces::reference(&v["workspace"])? {
                let all = app.chats.clone();
                return off(move || all.workspaces.save(&r, &p, &t, e.as_deref())).await
            }
            off(move || files::write(&p, &t, e.as_deref())).await
        }
        "workspaces.create" => chats.workspaces.create(&v),
        "workspaces.update" => chats.revise(&v, false).await,
        "workspaces.remove" => chats.revise(&v, true).await,
        "workspaces.find" => {
            let r = crate::workspaces::reference(&v["workspace"])?.context(crate::workspaces::stale())?;
            let (all, q) = (app.chats.clone(), s("q").to_owned());
            off(move || {
                let result = all.workspaces.resolve(&r)?.find(&q);
                all.workspaces.resolve(&r)?;
                Ok(json!(result))
            }).await
        }
        "projects.adopt" => app.projects.adopt(list("paths")).map(|_| Value::Null),
        "projects.set" => app.projects.set(s("path"), v["on"] == true).map(|_| Value::Null),
        "git.trees" => git::checkouts(&root).await.context(said!("Couldn't read the branches")),
        "git.new_tree" => Ok(json!({"path": git::new_tree(&root, &trees_dir(), s("title"), v["from"].as_str()).await?})),
        "text" => attach::text(s("text")).context(said!("Couldn't save the pasted text")),
        "clipboard" => attach::clipboard(s("board")).await.context(said!("Couldn't read the clipboard")),
        "copy" => {
            crate::export::copy(Path::new(s("path")), v["image"] == true, s("board")).await.context(said!("Couldn't copy the file"))?;
            Ok(Value::Null)
        }
        "save.copy" => {
            let path = PathBuf::from(s("path"));
            let dir = v["dir"].as_str().map(PathBuf::from);
            let name = v["name"].as_str().map(str::to_owned);
            let saved = off(move || crate::export::save(&path, dir.as_deref(), name.as_deref())).await.context(said!("Couldn't save a copy"))?;
            Ok(json!({"path": saved}))
        }
        "commands" => chats.commands(s("agent"), s("cwd")).await.context(said!("Couldn't get the agent's commands")),
        "catalog" => Ok(chats.catalog()),
        "catalog.look" => chats.look(s("agent"), v["model"].as_str()).await.map(|_| Value::Null),
        "git.changes" => git::changes(&root).await.context(said!("Couldn't read the changes")),
        "git.commit" => git::commit(&root, s("commit")).await.context(said!("Couldn't read the commit")),
        "git.diffs" => {
            let files: Vec<_> = v["files"].as_array().into_iter().flatten().filter_map(|f| Some((f["path"].as_str()?.to_owned(), f["m"] == "?"))).collect();
            git::diffs(&root, s("scope"), &files).await.context(said!("Couldn't read the changes"))
        }
        "chat.new" => {
            let mut v = v;
            if v["tree"] == "new" {
                if !v["workspace"].is_null() { bail!(crate::workspaces::incompatible()) }
                v["cwd"] = git::new_tree(Path::new(v["cwd"].as_str().context("cwd")?), &trees_dir(), v["title"].as_str().unwrap_or(""), v["from"].as_str()).await?.into();
            }
            let c = chats.create(&v)?;
            if v["session"].is_null() && v["fork"].is_null() {
                let (chats, c) = (chats.clone(), c.clone());
                tokio::spawn(async move {
                    if let Err(e) = chats.warm(&c).await { c.with(|t| t.note("error", &format!("{e:#}"))); }
                });
            }
            let m = c.lock().meta.clone();
            Ok(json!({"chat": m.id, "title": m.title, "cwd": m.cwd, "project": m.project, "agent": m.agent, "workspace": m.workspace}))
        }
        "chat.open" => {
            let c = chats.get(s("chat"))?;
            c.check_workspace(&v)?;
            // Somebody went to it, not only had it on the screen after a reload.
            if v["show"] == true { chats.open_up(&c); }
            client.subscribe(&format!("chat:{}", c.id), true);
            let loaded = chats.load(&c).await;
            chats.show(&c, client, v["limit"].as_u64().unwrap_or(120) as usize).await;
            loaded.map(|_| Value::Null).context(said!("Couldn't read the conversation"))
        }
        "chat.send" => {
            let c = chats.get(s("chat"))?;
            c.check_workspace(&v)?;
            if v["later"] == true { chats.later(&c, s("text"), &list("files")).await } else { chats.send(&c, s("text"), &list("files"), v["instead"].as_str()).await }.map(|_| Value::Null)
        }
        "chat.queue" => match s("do") {
            "now" => chats.now(&chats.get(s("chat"))?, s("of")).await,
            _ => chats.queued(&chats.get(s("chat"))?, s("of"), false).await,
        },
        "chat.job" => chats.job(&chats.get(s("chat"))?, s("of"), s("do") == "stop").await,
        "chat.clear" => chats.clear(&chats.get(s("chat"))?).await.map(|_| Value::Null),
        "chat.compact" => chats.compact(&chats.get(s("chat"))?).await.map(|_| Value::Null),
        "chat.history" => chats.history(&chats.get(s("chat"))?, &v).await,
        "chat.outline" => chats.outline(&chats.get(s("chat"))?).await,
        "chat.find" => chats.find(&chats.get(s("chat"))?, s("q")).await,
        "chat.stop" => chats.stop(&chats.get(s("chat"))?).await.map(|_| Value::Null),
        "chat.answer" => chats.answer(&chats.get(s("chat"))?, &v).await.map(|_| Value::Null),
        "chat.set" => chats.set(&chats.get(s("chat"))?, &v).map(|_| Value::Null),
        // A terminal's thread may have no chat yet: it gets one, so that it can be opened again.
        "chat.close" => {
            let c = if s("chat").is_empty() { let mut v = v.clone(); v["open"] = false.into(); chats.create(&v)? } else { chats.get(s("chat"))? };
            chats.close(&c).await.map(|_| Value::Null)
        }
        "chat.transfer" => chats.transfer(&chats.get(s("chat"))?, &v, &trees_dir()).await,
        "chat.handoff" => Ok(json!({"chat": chats.hand_off(&chats.get(s("chat"))?, s("agent")).await?})),
        "kit" => kit(app, &v).await,
        "sessions.find" => app.sessions.find(chats, &app.codex, s("q"), &list("also")).await.context(said!("Couldn't find threads")),
        "chat.release" => chats.release(&chats.get(s("chat"))?).await,
        "chat.prepare" => chats.prepare(&v).await.map(|_| Value::Null),
        op => bail!(said!("The engine doesn't know the command {0}: it's older than the window. Install it again", op)),
    }
}

/// What an agent asked for with `kit`. It's known by the chat its program was started for, or by its Codex thread.
async fn kit(app: &Arc<App>, v: &Value) -> Result<Value> {
    let s = |k: &str| v[k].as_str().unwrap_or("");
    let by = app.chats.get(s("chat")).ok().or_else(|| app.codex.owner(s("codex")));
    if by.as_ref().is_some_and(|c| c.lock().meta.workspace.is_some()) { bail!(crate::workspaces::incompatible()) }
    if by.is_none() && !(s("chat").is_empty() && s("codex").is_empty()) { bail!("This agent has no thread in Herdr: only agents of its chats have a say here") }
    if s("do") == "find" {
        let l = app.sessions.find(&app.chats, &app.codex, s("text"), &[]).await?;
        let l: Vec<String> = l.as_array().into_iter().flatten().take(40).map(|x| {
            let w = |k: &str| x[k].as_str().unwrap_or("");
            format!("{}:{}  {}  \"{}\"", w("agent"), w("session"), Path::new(w("project")).file_name().unwrap_or_default().to_string_lossy(), w("title"))
        }).collect();
        return Ok(if l.is_empty() { "Nothing found".into() } else { l.join("\n") }.into());
    }
    if s("do") == "projects" {
        let all = [app.sessions.open(), app.chats.list()];
        let used = all.iter().flat_map(|l| l.as_array().into_iter().flatten()).filter_map(|x| Some((x["project"].as_str()?.to_owned(), if x["open"].as_u64() > Some(0) { u64::MAX } else { x["updated"].as_u64().unwrap_or(0) }))).collect();
        return app.projects.kit(v, used).map(Value::from);
    }
    if s("do") == "show" {
        let (Some(c), Some(x)) = (by, v["what"].get(0)) else { bail!("This agent has no thread in Herdr") };
        let name = x["path"].as_str().unwrap_or("");
        let topic = format!("chat:{}", c.id);
        // Only the conversation on screen is followed. Over another one it would come out of nowhere.
        if !app.hub.watched(&topic) { return Ok(format!("The user has another thread on screen, so nothing was opened. Link to it in your answer, a press opens it in Herdr: {name}").into()) }
        app.hub.publish(&topic, Some("show"), json!({"show": x}));
        let more = v["what"].as_array().map_or(0, |l| l.len() - 1);
        return Ok(format!("Opened in Herdr beside the conversation: {name}{}", if more > 0 { format!("\nOne thing at a time is shown; {more} more: link to them in your answer") } else { String::new() }).into());
    }
    // The same of an agent that keeps its own list.
    if let Some((agent, id)) = s("thread").split_once(':') && acp::known::row(agent).is_some() && !app.chats.sessions().contains(id) && let Some(x) = app.chats.found().await.iter().find(|x| x["agent"] == agent && x["session"] == id) {
        app.chats.create(&json!({"agent": agent, "session": id, "cwd": x["cwd"], "title": x["title"], "updated": x["updated"], "open": false}))?;
    }
    // A Codex thread that never was a chat here: only its server knows where it belongs.
    if let Some(id) = s("thread").strip_prefix("codex:") && !app.chats.sessions().contains(id) && let Some(x) = app.codex.named(&[id.to_owned()]).await.first() {
        app.chats.create(&json!({"agent": "codex", "session": id, "cwd": x["cwd"], "title": x["title"], "updated": x["updated"], "open": false}))?;
    }
    let known = app.projects.view()["added"].as_array().into_iter().flatten().filter_map(|p| p.as_str().map(str::to_owned)).chain(app.sessions.projects()).collect();
    app.chats.kit(by, v, known, &trees_dir()).await.map(Value::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn any_agent_that_isnt_here_can_be_installed() {
        for (id, about) in about() { let a = about(); assert!(a["name"].is_string() && a["install"].as_str().is_some_and(|s| !s.is_empty()), "{id}"); }
    }
}
