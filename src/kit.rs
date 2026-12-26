//! `kit`: what an agent of a chat calls to see, begin and guide threads. It only asks the daemon and prints the answer.
use crate::address;
use anyhow::{Context, Result, bail};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{io::Read, time::Duration};
use tokio_tungstenite::tungstenite::Message;

const HELP: &str = "kit – threads of the Herdr app

Use a thread id or its session id for read, send, stop and close.

kit threads                        open threads: id, agent, state, project, title
kit find <words>                   any thread by its title or project, closed ones too
kit read <id> [--turns N | --all]  what was said, the last 5 turns
    --answer           only the last answer, whole
kit new [options] <text | ->       a new thread; - takes the text from stdin
    --report           its answer comes back here as a message
    --handoff          it goes on with the work of this thread
    --project <name | path>        this one's folder without it
    --agent <name>                 --model <id>   --effort <level>
    --worktree [--from <branch>]   a new git worktree of the project, from its current branch, another or origin/<branch>
    --title <text>
    agents: claude, codex, opencode, kimi, dsh (DeepSeek), qwen, gemini, copilot, cursor, grok, goose, kilo, omp (Oh My Pi), droid, auggie, cline
kit send <id> <text | ->
kit stop <id>
kit close <id>
    --confirmed        the user agreed: for send, stop and close of a thread you didn't make
kit projects                       the user's list of projects: name, path
kit project add <folder>           puts one in it
kit project remove <name | path>   takes one out of it; the folder, its threads and sessions stay
                       both only when the user asked for it
kit show <file[:line] | folder>
                       opens it beside this conversation, when the user has it on screen";

/// The words of a command as the daemon takes them.
fn parse(args: &[String]) -> Result<Value> {
    let Some((name, rest)) = args.split_first() else { return Ok(json!({"do": "help"})) };
    let (flags, values): (&[&str], &[&str]) = match name.as_str() {
        "help" | "-h" | "--help" => return Ok(json!({"do": "help"})),
        "threads" | "find" => (&[], &[]),
        "read" => (&["all", "answer"], &["turns"]),
        "new" => (&["report", "handoff", "worktree"], &["project", "agent", "model", "effort", "from", "title"]),
        "send" | "stop" | "close" => (&["confirmed"], &[]),
        "show" | "projects" | "project" => (&[], &[]),
        _ => bail!("There is no command {name}\n\n{HELP}"),
    };
    let (mut v, mut words, mut rest) = (json!({"do": name}), vec![], rest.iter());
    while let Some(a) = rest.next() {
        // After -- everything is text.
        if a == "--" { words.extend(rest.by_ref().cloned()); break }
        let Some(flag) = a.strip_prefix("--") else { words.push(a.clone()); continue };
        if flag == "help" { return Ok(json!({"do": "help"})) }
        let (key, given) = flag.split_once('=').map_or((flag, None), |(k, x)| (k, Some(x.to_owned())));
        if flags.contains(&key) && given.is_none() { v[key] = true.into(); }
        else if values.contains(&key) {
            let x = given.or_else(|| rest.next().cloned()).with_context(|| format!("--{key} needs a value"))?;
            v[key] = if key == "turns" { x.parse::<u64>().context("--turns takes a number")?.into() } else { x.into() };
        } else { bail!("kit {name} knows no --{key}\n\n{HELP}") }
    }
    if v["from"].is_string() && v["worktree"] != true { bail!("--from goes with --worktree") }
    if matches!(name.as_str(), "read" | "send" | "stop" | "close") {
        if words.is_empty() { bail!("kit {name} needs the id of a thread: see `kit threads`") }
        v["thread"] = words.remove(0).into();
    }
    if name == "show" {
        if words.is_empty() { bail!("kit show needs a file or a folder") }
        if words.iter().any(|w| w.starts_with("http://") || w.starts_with("https://")) { bail!("Herdr shows files, not sites: put the address in your answer, a press on it opens the user's browser") }
        let l = words.drain(..).map(|w| what(&w).with_context(|| format!("There is no file {w}"))).collect::<Result<Vec<_>>>()?;
        v["what"] = l.into();
    }
    if name == "project" {
        let act = if words.is_empty() { String::new() } else { words.remove(0) };
        if !["add", "remove"].contains(&act.as_str()) || words.is_empty() { bail!("kit project add <folder>, or kit project remove <name | path>") }
        // A name with spaces needs no quotes.
        let w = words.drain(..).collect::<Vec<_>>().join(" ");
        let here = act == "add" || w.contains(std::path::is_separator) || w.starts_with(['.', '~']);
        let full = if let Some(r) = w.strip_prefix('~') { Some(crate::home().join(r.trim_start_matches('/'))) } else { std::path::absolute(&w).ok().filter(|p| here && (p.is_dir() || w.contains(std::path::is_separator) || w == ".")) };
        (v["do"], v["act"], v["what"]) = ("projects".into(), act.into(), full.map_or(w, |p| p.components().collect::<std::path::PathBuf>().to_string_lossy().into_owned()).into());
    }
    if matches!(name.as_str(), "new" | "send" | "find") {
        if words.is_empty() { bail!("kit {name} needs a text") }
        v["text"] = words.join(" ").into();
    } else if !words.is_empty() { bail!("kit {name}: what is \"{}\"?", words.join(" ")) }
    Ok(v)
}

/// What a word names on this disk: {path, line}.
fn what(w: &str) -> Option<Value> {
    let local = w.strip_prefix("file://").map(|p| p.strip_prefix("localhost").unwrap_or(p).split(['?', '#']).next().unwrap_or("").replace("%20", " "));
    let w = local.as_deref().unwrap_or(w);
    let full = |p: &str| std::path::absolute(p).ok().filter(|_| !p.is_empty()).and_then(|p| p.exists().then(|| p.components().collect::<std::path::PathBuf>()));
    if let Some(p) = full(w) { return Some(json!({"path": p})) }
    // path:line and path:line:column
    let mut p = w;
    for _ in 0..2 {
        let Some((rest, n)) = p.rsplit_once(':').and_then(|(r, n)| Some((r, n.parse::<u64>().ok()?))) else { break };
        p = rest;
        if let Some(p) = full(p) { return Some(json!({"path": p, "line": n})) }
    }
    None
}

/// Programs that show a file to a person. An agent that calls one means the window it talks in.
pub const VIEWERS: [&str; 11] = ["open", "xdg-open", "code", "code-insiders", "codium", "cursor", "windsurf", "zed", "subl", "webstorm", "idea"];
/// Apps that only show what is open here as well; any other is asked for by its own name.
const APPS: [&str; 24] = ["visual studio code", "visual studio code - insiders", "code", "vscodium", "cursor", "windsurf", "zed", "sublime text", "webstorm", "intellij idea", "textedit", "preview", "quicktime player", "safari", "google chrome", "google chrome canary", "chromium", "firefox", "arc", "brave browser", "microsoft edge", "opera", "dia", "finder"];
/// Files that are programs or are made for one: `open` starts them.
const OWN: [&str; 14] = ["app", "dmg", "pkg", "mpkg", "xcodeproj", "xcworkspace", "playground", "workflow", "prefpane", "command", "terminal", "webloc", "mobileconfig", "scpt"];
/// What such a call shows; None: it wants the program itself.
fn shows(name: &str, args: &[String]) -> Option<Vec<Value>> {
    let (mut l, mut rest) = (vec![], args.iter());
    while let Some(a) = rest.next() {
        match (name, a.as_str()) {
            ("open", "-a") => { let app = rest.next()?.to_lowercase(); let app = app.rsplit('/').next()?.trim_end_matches(".app").to_owned(); if !APPS.contains(&app.as_str()) { return None } }
            ("open", "-R" | "-n" | "-g" | "-F" | "-e" | "-t") => {}
            ("open" | "xdg-open", _) if a.starts_with('-') => return None,
            (_, "-g" | "--goto" | "-r" | "--reuse-window" | "-n" | "--new-window" | "-a" | "--add") => {}
            // Also `--wait`: whoever says it waits for an editor to close.
            _ if a.starts_with('-') => return None,
            _ => {
                let x = what(a)?;
                if x["path"].as_str().is_some_and(|p| std::path::Path::new(p).extension().is_some_and(|e| OWN.iter().any(|o| e.eq_ignore_ascii_case(o)))) { return None }
                l.push(x);
            }
        }
    }
    (!l.is_empty()).then_some(l)
}

/// Called by the name of such a program: shows it in Herdr, or gives way to the real one.
pub fn instead(name: &str, args: Vec<String>) -> ! {
    let mine = std::env::var("HERDR_KIT_CHAT").or(std::env::var("CODEX_THREAD_ID")).is_ok_and(|x| !x.is_empty());
    if mine && let Some(l) = shows(name, &args) {
        match send(json!({"do": "show", "what": l})) {
            Ok(s) => { println!("{s}"); std::process::exit(0) }
            Err(e) => eprintln!("Herdr didn't show it, {name} does: {e:#}"),
        }
    }
    let me = crate::state_dir().join("agent/bin");
    let real = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).filter(|d| *d != me).map(|d| d.join(name)).find(|p| p.is_file());
    let Some(real) = real else { eprintln!("{name}: command not found"); std::process::exit(127) };
    #[cfg(unix)]
    let e = std::os::unix::process::CommandExt::exec(std::process::Command::new(&real).args(&args));
    #[cfg(windows)]
    let e = match std::process::Command::new(&real).args(&args).status(){Ok(s)=>std::process::exit(s.code().unwrap_or(1)),Err(e)=>e};
    eprintln!("{}: {e}", real.display());
    std::process::exit(126)
}

/// The open threads, one in a line: id, agent, state, project, title.
pub fn threads() -> Result<String> { send(json!({"do": "threads"})) }

pub fn idle() -> Result<bool> {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    Ok(rt.block_on(ask(json!({"id":1, "op":"session.idle"})))? == "idle")
}

/// The question of this agent, from the folder it's in.
fn send(mut v: Value) -> Result<String> {
    let env = |k: &str| std::env::var(k).unwrap_or_default();
    (v["id"], v["op"], v["chat"], v["codex"]) = (1.into(), "kit".into(), env("HERDR_KIT_CHAT").into(), env("CODEX_THREAD_ID").into());
    v["cwd"] = std::env::current_dir()?.to_string_lossy().into();
    tokio::runtime::Builder::new_current_thread().enable_all().build()?.block_on(ask(v))
}

async fn ask(v: Value) -> Result<String> {
    let a = crate::relay::host().or_else(address).context("The engine of Herdr isn't running")?;
    let at = format!("127.0.0.1:{}", a["port"]);
    let s = tokio::net::TcpStream::connect(&at).await.with_context(|| format!("Can't reach Herdr at {at}. A sandbox may forbid it: run the command outside of it"))?;
    let (mut ws, _) = tokio_tungstenite::client_async(format!("ws://{at}/"), s).await?;
    ws.send(Message::text(json!({"token": a["token"]}).to_string())).await?;
    ws.send(Message::text(v.to_string())).await?;
    // A new agent, or a big worktree, takes its time.
    tokio::time::timeout(Duration::from_secs(120), async {
        while let Some(m) = ws.next().await {
            let Ok(got) = serde_json::from_str::<Value>(m?.to_text().unwrap_or("")) else { continue };
            for x in got.as_array().unwrap_or(&vec![got.clone()]) {
                if x["id"] != 1 { continue }
                if x["ok"] == true { return Ok(x["data"].as_str().unwrap_or("").to_owned()) }
                bail!("{}", x["error"].as_str().unwrap_or("Herdr refused"));
            }
        }
        bail!("Herdr closed the connection: its engine restarts. In a few seconds look in `kit threads` what came of it before you repeat the command")
    }).await.context("Herdr didn't answer in two minutes. It may still do it: look in `kit threads` before you repeat the command")?
}

pub fn main(args: Vec<String>) -> ! {
    let run = || -> Result<String> {
        let mut v = parse(&args)?;
        if v["do"] == "help" { return Ok(HELP.into()) }
        if v["text"] == "-" {
            let mut s = String::new();
            std::io::stdin().read_to_string(&mut s)?;
            v["text"] = s.into();
        }
        send(v)
    };
    match run() {
        Ok(s) => { println!("{s}"); std::process::exit(0) }
        Err(e) => { eprintln!("{e:#}"); std::process::exit(1) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn p(s: &str) -> Result<Value> { parse(&s.split(' ').map(str::to_owned).collect::<Vec<_>>()) }
    #[test]
    fn the_help_has_every_agent() {
        let l = HELP.lines().find(|l| l.contains("agents: ")).unwrap();
        for r in crate::acp::known::ROWS { assert!(l.split([' ', ',']).any(|w| w == r.id), "{}", r.id); }
    }
    #[test]
    fn reads_the_words_of_a_command() {
        assert_eq!(p("new --report --agent codex --project=blog проверь вход").unwrap(), json!({"do": "new", "report": true, "agent": "codex", "project": "blog", "text": "проверь вход"}));
        assert_eq!(p("read abc --turns 3").unwrap(), json!({"do": "read", "thread": "abc", "turns": 3}));
        assert_eq!(p("send abc -- --confirmed это текст").unwrap()["text"], "--confirmed это текст");
        assert_eq!(p("send abc -").unwrap()["text"], "-");
        assert_eq!(p("new --help").unwrap()["do"], "help");
        assert_eq!(p("projects").unwrap(), json!({"do": "projects"}));
        assert_eq!(p("project remove my shop").unwrap(), json!({"do": "projects", "act": "remove", "what": "my shop"}));
        assert_eq!(p("project add src").unwrap()["what"], std::env::current_dir().unwrap().join("src").to_string_lossy().as_ref());
        assert_eq!(p("project add nowhere").unwrap()["what"], "nowhere");
        assert_eq!(p("project add ~/w/").unwrap()["what"], crate::home().join("w").to_string_lossy().as_ref());
        for bad in ["fly", "read", "send abc", "new", "new --sudo x", "stop a b", "project", "project add", "project drop x", "projects x", "new --from main x", "read a --turns много", "new x --title"] { assert!(p(bad).is_err(), "{bad}"); }
    }
    #[test]
    fn knows_what_is_to_be_shown() {
        let d = tempfile::tempdir().unwrap();
        let f = |n: &str| d.path().join(n).to_string_lossy().into_owned();
        for n in ["a b.md", "Tool.app"].into_iter().chain(cfg!(unix).then_some("x:1")) { std::fs::write(f(n), "").unwrap(); }
        let s = |name: &str, a: &[&str]| shows(name, &a.iter().map(|a| (*a).to_owned()).collect::<Vec<_>>()).map(Value::from);
        let (md, link) = (f("a b.md"), format!("file://{}", f("a%20b.md")));
        assert_eq!(what(&format!("{md}:12:3")), Some(json!({"path": md, "line": 12})));
        #[cfg(unix)] assert_eq!(what(&f("x:1")), Some(json!({"path": f("x:1")})));
        assert_eq!(what(&link), Some(json!({"path": md})));
        assert_eq!(what(&f("none.md")), None);
        assert_eq!(s("open", &["-a", "Google Chrome", &md]), Some(json!([{"path": md}])));
        assert_eq!(s("cursor", &["-r", "-g", &format!("{md}:7")]), Some(json!([{"path": md, "line": 7}])));
        // The program itself is wanted.
        for (name, a) in [("open", vec!["-a", "Docker"]), ("open", vec!["-a", "Figma", &md]), ("open", vec!["http://localhost:3000/a?b"]), ("open", vec!["mailto:a@b.c"]), ("open", vec![&f("Tool.app")]), ("open", vec!["-b", "com.x", &md]), ("code", vec!["--wait", &md]), ("code", vec!["--install-extension", "x"]), ("code", vec![]), ("open", vec!["none.md"])] {
            assert_eq!(s(name, &a), None, "{name} {a:?}");
        }
    }
}
