//! herdr-kitd: one small daemon behind the `kit` mod of the Herdr app.
//! Files, git, agent chats and plan limits over a token-guarded local WebSocket.
mod attach;
mod chat;
mod claude;
mod codex;
mod defaults;
mod diagram;
mod files;
mod git;
mod history;
mod hub;
mod server;
mod sessions;
mod tools;
mod usage;
mod watch;

use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::{io::Write, os::unix::fs::OpenOptionsExt, os::unix::process::CommandExt, path::PathBuf, time::Duration};

pub fn home() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").expect("HOME"))
}

/// Where the daemon keeps its address, chat list and log. The mod is told by `ensure`.
pub fn state_dir() -> PathBuf {
    std::env::var_os("HERDR_KIT_STATE").map(PathBuf::from).unwrap_or_else(|| home().join(".local/state/herdr-kit"))
}

/// Writes through a private temp file, so readers never see half a file.
pub fn write_private(path: &std::path::Path, text: &str) -> Result<()> {
    write_atomic(path, text.as_bytes())
}
pub fn write_atomic(path: &std::path::Path, bytes: &[u8]) -> Result<()> {
    std::fs::create_dir_all(path.parent().context("no parent")?)?;
    // Its own name for each: agents that finish together save at the same moment.
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let tmp = path.with_extension(format!("tmp{}-{}", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp)?;
    f.write_all(bytes)?;
    std::fs::rename(tmp, path)?;
    Ok(())
}

/// What agents of this chat learn on top of their own skills: how to draw in it. Laid out as a Claude Code plugin; Codex reads its `skills`.
/// Only agents started here get it: elsewhere nobody would see the drawings.
pub fn agent_dir() -> PathBuf {
    let dir = state_dir().join("agent");
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        for (name, text) in [(".claude-plugin/plugin.json", include_str!("../herdr/agent/.claude-plugin/plugin.json")), ("skills/visual/SKILL.md", include_str!("../herdr/agent/skills/visual/SKILL.md"))] {
            let path = dir.join(name);
            if std::fs::read_to_string(&path).is_ok_and(|t| t == text) { continue }
            if let Err(e) = write_private(&path, text) { eprintln!("agent dir: {e:#}"); }
        }
    });
    dir
}

fn build_id() -> String {
    std::env::current_exe()
        .and_then(|p| p.metadata())
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis().to_string())
        .unwrap_or_default()
}

fn address() -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(state_dir().join("daemon.json")).ok()?).ok()
}

fn alive(a: &Value) -> bool {
    a["port"].as_u64().is_some_and(|p| {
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
    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let pid = cmd.spawn()?.id() as u64;
    for _ in 0..100 {
        std::thread::sleep(Duration::from_millis(30));
        // Another `ensure` may have won the race: any live daemon will do.
        if let Some(a) = address().filter(|a| alive(a) && (a["pid"] == pid || !a["pid"].is_null())) {
            println!("{a}");
            return Ok(());
        }
    }
    anyhow::bail!("herdr-kitd did not start; see {}", state_dir().join("daemon.log").display())
}

fn main() -> Result<()> {
    match std::env::args().nth(1).as_deref() {
        Some("ensure") => ensure(),
        Some("stop") => {
            if let Some(pid) = address().filter(alive).and_then(|a| a["pid"].as_i64()) {
                unsafe { libc::kill(pid as i32, libc::SIGTERM) };
            }
            Ok(())
        }
        Some("serve") => tokio::runtime::Builder::new_multi_thread().worker_threads(3).enable_all().build()?.block_on(serve()),
        _ => {
            println!("herdr-kitd {}\n\nensure  print the daemon's address, starting it if needed\nserve   run in the foreground\nstop    end the daemon and its agents", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
    }
}

/// A Mac lets a program open 256 files; every agent, window and git takes some.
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
    room();
    // One daemon per state folder: the lock goes with the process, even after a crash.
    std::fs::create_dir_all(state_dir())?;
    let lock = std::fs::File::create(state_dir().join("daemon.lock"))?;
    if unsafe { libc::flock(std::os::fd::AsRawFd::as_raw_fd(&lock), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        anyhow::bail!("already running");
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let app = server::App::new(token.clone());
    write_private(
        &state_dir().join("daemon.json"),
        &json!({"pid": std::process::id(), "port": listener.local_addr()?.port(), "token": token, "build": build_id()}).to_string(),
    )?;
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    tokio::select! {
        r = server::run(app.clone(), listener) => r?,
        _ = term.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
    app.chats.shutdown().await;
    let _ = std::fs::remove_file(state_dir().join("daemon.json"));
    drop(lock);
    Ok(())
}
