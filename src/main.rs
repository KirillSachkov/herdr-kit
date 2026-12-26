//! herdr-kitd: one small daemon behind the `kit` mod of the Herdr app.
//! Files, git, agent chats and plan limits over a token-guarded local WebSocket.
#[macro_use]
mod lang;
mod acp;
mod agent;
mod attach;
mod cache;
mod catalog;
mod chat;
mod claude;
mod codex;
mod diagram;
mod files;
mod git;
mod history;
mod hub;
#[cfg(unix)]
mod kin;
#[cfg(windows)]
#[path="kin_windows.rs"] mod kin;
mod kit;
mod office;
mod proc;
mod projects;
mod server;
mod sessions;
mod setup;
mod update;
mod talk;
mod tools;
mod tokens;
mod usage;
mod view;
mod watch;
mod web;
mod windows;

use anyhow::{Context, Result};
use serde_json::{Value, json};
#[cfg(unix)] use std::os::unix::process::CommandExt;
#[cfg(windows)] use std::os::windows::process::CommandExt;
use std::{path::PathBuf,time::Duration};
/// Native paths passed to Git or a Markdown view use forward slashes.
pub fn display_path(p:&std::path::Path)->String {
    let path=p.to_string_lossy();
    #[cfg(windows)] {
        let s=path.replace('\\',"/");
        if let Some(unc)=s.strip_prefix("//?/UNC/"){return format!("//{unc}")}
        s.strip_prefix("//?/").unwrap_or(&s).to_owned()
    }
    #[cfg(unix)] {path.into_owned()}
}
fn process_alive(pid:u32)->bool{
 #[cfg(unix)] {unsafe {libc::kill(pid as i32,0)==0}}
 #[cfg(windows)] {kin::alive(pid)}
}

pub fn home() -> PathBuf {
    PathBuf::from(std::env::var_os(if cfg!(windows) {"USERPROFILE"} else {"HOME"}).expect("home directory"))
}

/// Where the daemon keeps its address, chat list and log. The mod is told by `ensure`.
pub fn state_dir() -> PathBuf {
    // Tests make pictures and chats too: not among the person's own.
    if cfg!(test) { return std::env::temp_dir().join(format!("herdr-kit-test-{}", std::process::id())) }
    std::env::var_os("HERDR_KIT_STATE").map(PathBuf::from).unwrap_or_else(|| home().join(".local/state/herdr-kit"))
}

/// What agents of this chat learn on top of their own skills: how to draw in it, and to work with its threads. Laid out as a Claude Code plugin; Codex reads its `skills`.
/// Only agents started here get it: elsewhere nobody would see the drawings.
pub fn agent_dir() -> PathBuf {
    let dir = state_dir().join("agent");
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        for (name, text) in [(".claude-plugin/plugin.json", include_str!("../herdr/agent/.claude-plugin/plugin.json")), ("skills/visual/SKILL.md", include_str!("../herdr/agent/skills/visual/SKILL.md")), ("skills/threads/SKILL.md", include_str!("../herdr/agent/skills/threads/SKILL.md")), ("skills/show/SKILL.md", include_str!("../herdr/agent/skills/show/SKILL.md"))] {
            let path = dir.join(name);
            if std::fs::read_to_string(&path).is_ok_and(|t| t == text) { continue }
            if let Err(e) = cache::write(&path, text) { eprintln!("agent dir: {e:#}"); }
        }
        // `kit` is this same program: they never differ in what they know. So is what opens files for a person: see `kit::instead`.
        let (bin, me) = (dir.join("bin"), std::env::current_exe().unwrap_or_default());
        let _ = std::fs::create_dir_all(&bin);
        #[cfg(windows)]
        {
            let to = bin.join("kit.exe");
            let tmp = bin.join("kit-new.exe");
            let _=std::fs::remove_file(&tmp);
            if std::fs::hard_link(&me, &tmp).or_else(|_| std::fs::copy(&me, &tmp).map(|_| ())).is_ok() {
                let _ = std::fs::rename(tmp, to);
            }
        }
        #[cfg(unix)]
        for name in ["kit"].into_iter().chain(kit::VIEWERS) {
            let to = bin.join(name);
            if std::fs::read_link(&to).ok().as_ref() == Some(&me) { continue }
            let _ = std::fs::remove_file(&to).or(Ok(())).and_then(|_| std::os::unix::fs::symlink(&me, &to)).inspect_err(|e| eprintln!("{name}: {e}"));
        }
    });
    dir
}

/// The same for an agent that takes no plugins: where the skills are and when to read them. It goes with its first message.
pub fn brief() -> String {
    let skills: Vec<String> = ["visual", "threads", "show"].iter().filter_map(|name| {
        let path = agent_dir().join("skills").join(name).join("SKILL.md");
        let text = std::fs::read_to_string(&path).ok()?;
        let about = text.lines().find_map(|l| l.strip_prefix("description: "))?.to_owned();
        Some(format!("- {}: {about}", path.display()))
    }).collect();
    format!("The user reads this conversation in the Herdr app, not in a terminal. Three guides say what is possible here. Read one when its words fit the request, before you answer:\n{}\nThis note is about the place, not a part of the request: don't mention it.", skills.join("\n"))
}

/// An agent of a chat finds `kit` on its PATH, and `kit` finds this daemon.
pub fn give_kit(cmd: &mut tokio::process::Command) {
    let rest = std::env::var_os("PATH").unwrap_or_default();
    let path = std::env::join_paths(std::iter::once(agent_dir().join("bin")).chain(std::env::split_paths(&rest))).unwrap_or(rest);
    // Many programs ask BROWSER first.
    cmd.env("PATH", path).env("HERDR_KIT_STATE", state_dir());
    #[cfg(unix)] cmd.env("BROWSER", agent_dir().join(if cfg!(target_os = "macos") { "bin/open" } else { "bin/xdg-open" }));
}

fn address() -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(state_dir().join("daemon.json")).ok()?).ok()
}

/// Whether a daemon runs: it holds the lock for as long as it lives. The address alone may be of one that crashed, and the port and the pid in it somebody else's by now.
fn held() -> bool {
    std::fs::File::open(state_dir().join("daemon.lock")).is_ok_and(|f| matches!(f.try_lock_shared(),Err(std::fs::TryLockError::WouldBlock)))
}
fn alive(a: &Value) -> bool {
    held() && a["port"].as_u64().is_some_and(|p| {
        std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], p as u16).into(), Duration::from_millis(300)).is_ok()
    })
}

/// Prints the running daemon's address, starting it if needed. The daemon outlives the window.
fn ensure() -> Result<()> {
    if let Some(a) = address().filter(alive) {
        println!("{a}");
        return Ok(());
    }
    std::fs::create_dir_all(state_dir())?;
    // Appended: a second `ensure` that loses the race must not wipe the winner's log.
    let path = state_dir().join("daemon.log");
    if path.metadata().is_ok_and(|m| m.len() > 1 << 20) {
        let _ = std::fs::remove_file(&path);
    }
    let log = std::fs::OpenOptions::new().append(true).create(true).open(path)?;
    let mut cmd = std::process::Command::new(std::env::current_exe()?);
    cmd.arg("serve").current_dir(home()).stdin(std::process::Stdio::null()).stdout(log.try_clone()?).stderr(log);
    // Its own session: closing Herdr must not end agents that are still working.
    #[cfg(windows)] cmd.creation_flags(0x08000000);
    #[cfg(unix)]
    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    cmd.spawn()?;
    for _ in 0..100 {
        std::thread::sleep(Duration::from_millis(30));
        // Another `ensure` may have won the race: any live daemon will do.
        if let Some(a) = address().filter(alive) {
            println!("{a}");
            return Ok(());
        }
    }
    lang::take();
    anyhow::bail!(said!("The engine didn't start, the reason is in {0}", state_dir().join("daemon.log").display()))
}

fn stop() {
    if let Some(pid) = address().filter(alive).and_then(|a| a["pid"].as_i64()) {
        #[cfg(unix)]
        unsafe { libc::kill(pid as i32, libc::SIGTERM) };
        #[cfg(windows)]
        let _ = std::fs::write(state_dir().join("stop"), pid.to_string());
    }
}

fn main() -> Result<()> {
    // A long-lived child must not keep the calling CLI's output pipe open.
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::{Foundation::{SetHandleInformation,HANDLE_FLAG_INHERIT}, System::Console::*};
        for id in [STD_INPUT_HANDLE,STD_OUTPUT_HANDLE,STD_ERROR_HANDLE] {
            SetHandleInformation(GetStdHandle(id),HANDLE_FLAG_INHERIT,0);
        }
    }
    // An agent calls it by other names, see `agent_dir`.
    let name = std::env::args_os().next().and_then(|a| Some(std::path::Path::new(&a).file_name()?.to_string_lossy().into_owned())).unwrap_or_default();
    let args = || std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    if name == "kit.exe" || name == "kit" { kit::main(args()) }
    if kit::VIEWERS.contains(&name.as_str()) { kit::instead(&name, args()) }
    match std::env::args().nth(1).as_deref() {
        Some("is-dir") => {anyhow::ensure!(std::env::args_os().nth(2).is_some_and(|p| PathBuf::from(p).is_dir()),"missing directory");Ok(())}
        Some("ensure") => ensure(),
        Some("update") => update::cli(std::env::args().skip(2).collect()),
        Some("stop") => {
            stop();
            Ok(())
        }
        Some("setup") => {
            let from = std::env::args().skip(2).find(|a| !a.starts_with("--")).context("herdr-kitd setup needs the folder of the mod: install.sh does this for you")?;
            setup::setup(std::path::Path::new(&from), std::env::args().any(|a| a == "--now"))
        }
        Some("remove") => {
            if let Some(a) = std::env::args().skip(2).find(|a| a != "--all" && a != "--now") { anyhow::bail!("herdr-kitd remove takes --all and --now, not {a}") }
            setup::remove(std::env::args().any(|a| a == "--all"), std::env::args().any(|a| a == "--now"))
        }
        Some("lang") => {
            if let Some(to) = std::env::args().nth(2) { lang::choose(&to)?; setup::dress()?; }
            println!("{}", match lang::choice().as_str() { "auto" => format!("{} (auto: the language of the system)", lang::now()), l => l.to_owned() });
            Ok(())
        }
        Some("--version" | "-V" | "version") => {
            println!("herdr-kitd {}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        Some("kit") => kit::main(std::env::args().skip(2).collect()),
        Some("serve") => tokio::runtime::Builder::new_multi_thread().worker_threads(3).enable_all().build()?.block_on(serve()),
        _ => {
            println!("herdr-kitd {}\n\nupdate  status, check, set, download, install, local, rollback\nensure  print the daemon's address, starting it if needed\nserve   run in the foreground\nstop    end the daemon and its agents\nkit     what agents do with threads\nsetup   <folder of the mod> [--now]  put the kit into Herdr\nremove  [--all] [--now]  take it out; --all also forgets the threads\nlang    [en|ru|auto]  the language of the window; auto is that of the system", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
    }
}

/// A Mac lets a program open 256 files; every agent, window and git takes some.
#[cfg(unix)]
fn room() {
    let mut l = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
    unsafe {
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut l) == 0 && l.rlim_cur < 8192 {
            l.rlim_cur = l.rlim_max.min(8192);
            libc::setrlimit(libc::RLIMIT_NOFILE, &l);
        }
    }
}

async fn serve() -> Result<()> {
    #[cfg(unix)] room();
    // One daemon per state folder: the lock goes with the process, even after a crash.
    std::fs::create_dir_all(state_dir())?;
    let lock = std::fs::File::create(state_dir().join("daemon.lock"))?;
    // Somebody may be looking whether it's held right now: that takes a moment.
    let take = || lock.try_lock().is_ok();
    let mut tries = 1;
    while !take() {
        // Two windows opened at once: the other one's daemon serves both.
        if tries == 20 { return Ok(()) }
        tries += 1;
        std::thread::sleep(Duration::from_millis(10));
    }
    // What a crashed one left: its address, and its agents at work.
    let _ = std::fs::remove_file(state_dir().join("daemon.json"));
    #[cfg(windows)] let _=std::fs::remove_file(state_dir().join("stop"));
    #[cfg(unix)] kin::orphans();
    #[cfg(unix)] tokio::spawn(kin::watch());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let app = server::App::new(token.clone());
    cache::write(
        &state_dir().join("daemon.json"),
        json!({"pid": std::process::id(), "port": listener.local_addr()?.port(), "token": token}).to_string(),
    )?;
    #[cfg(unix)]
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    #[cfg(windows)]
    let term = async {loop {tokio::time::sleep(Duration::from_millis(250)).await; if std::fs::read_to_string(state_dir().join("stop")).ok()==Some(std::process::id().to_string()){break}}};
    tokio::select! {
        r = server::run(app.clone(), listener) => r?,
        _ = async { #[cfg(unix)] term.recv().await; #[cfg(windows)] term.await; } => {}
        _ = tokio::signal::ctrl_c() => {}
    }
    tokio::join!(app.chats.shutdown(), app.web.shutdown());
    let _ = std::fs::remove_file(state_dir().join("daemon.json"));
    drop(lock);
    Ok(())
}
