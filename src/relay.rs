//! The public listener can disappear without closing the agents' pipes.
//! One session host per state directory owns all chat state and agent processes.
use crate::{cache, detached, server, state_dir};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{fs, time::Duration};
use tokio::{
    net::{TcpListener, TcpStream},
    time::sleep,
};

const PROTOCOL: u64 = 1;

pub fn held(name: &str) -> bool {
    fs::File::open(state_dir().join(format!("{name}.lock")))
        .is_ok_and(|f| matches!(f.try_lock_shared(), Err(fs::TryLockError::WouldBlock)))
}

pub fn host() -> Option<Value> {
    let v: Value = serde_json::from_slice(&fs::read(state_dir().join("host.json")).ok()?).ok()?;
    held("host").then_some(v)
}

fn matches(name: &str, run: &str) -> bool {
    fs::read_to_string(state_dir().join(name)).is_ok_and(|s| s == run)
}

pub fn compatible() -> bool {
    host().is_some_and(|h| h["protocol"] == PROTOCOL)
}

pub fn request(name: &str) -> Result<()> {
    if let Some(h) = host() {
        cache::write(
            &state_dir().join(name),
            h["run"].as_str().context("missing session host identity")?,
        )?;
    }
    Ok(())
}

async fn connect_host() -> Result<Value> {
    if !held("host") {
        let mut child = detached("sessions")?;
        std::thread::spawn(move || child.wait());
    }
    for _ in 0..120 {
        if let Some(h) = host() {
            ensure!(h["protocol"] == PROTOCOL, "incompatible session host");
            if TcpStream::connect(endpoint(&h)?).await.is_ok() {
                return Ok(h);
            }
        }
        sleep(Duration::from_millis(20)).await;
    }
    anyhow::bail!("session host unavailable")
}

fn endpoint(h: &Value) -> Result<std::net::SocketAddr> {
    Ok((
        [127, 0, 0, 1],
        u16::try_from(h["port"].as_u64().context("missing host port")?)?,
    )
        .into())
}

async fn listen(listener: TcpListener, h: &Value) -> Result<()> {
    let at = endpoint(h)?;
    // Keep an open handle: descriptor exhaustion must only reject new clients.
    // The host holds the exclusive lock for its whole lifetime.
    let lease = fs::File::open(state_dir().join("host.lock"))?;
    let mut tick = tokio::time::interval(Duration::from_millis(250));
    loop {
        tokio::select! {
            _ = tick.tick() => {
                if lease.try_lock_shared().is_ok() { return Ok(()) }
            }
            accepted = listener.accept() => {
                let Ok((mut client, _)) = accepted else { sleep(Duration::from_millis(100)).await; continue };
                let expected = h.clone();
                tokio::spawn(async move {
                    let Ok(mut server) = TcpStream::connect(at).await else { return };
                    // A recycled port must never get the client's token.
                    if host().as_ref() != Some(&expected) { return }
                    let _ = client.set_nodelay(true);
                    let _ = server.set_nodelay(true);
                    let _ = tokio::io::copy_bidirectional(&mut client, &mut server).await;
                });
            }
        }
    }
}

#[cfg(unix)]
async fn terminate() -> Result<()> {
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    tokio::select! { _ = term.recv() => (), _ = tokio::signal::ctrl_c() => () }
    Ok(())
}
#[cfg(windows)]
async fn terminate() -> Result<()> {
    let pid = std::process::id().to_string();
    while !matches("stop", &pid) {
        sleep(Duration::from_millis(100)).await;
    }
    Ok(())
}

pub async fn gateway() -> Result<()> {
    let _ = fs::remove_file(state_dir().join("daemon.json"));
    #[cfg(windows)]
    let _ = fs::remove_file(state_dir().join("stop"));
    let h = connect_host().await?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    cache::write(
        &state_dir().join("daemon.json"),
        json!({
            "pid": std::process::id(), "port": listener.local_addr()?.port(), "token": h["token"],
            "host": h["pid"], "protocol": PROTOCOL
        })
        .to_string(),
    )?;
    tokio::select! {
        r = listen(listener, &h) => r?,
        _ = crate::mobile::supervise() => unreachable!(),
        r = terminate() => {
            r?;
            // A plain restart keeps the host until its work ends. Explicit stop
            // and removal also set host.stop, which ends the agents immediately.
            if host().as_ref() == Some(&h) {
                request("host.retire")?;
                for _ in 0..100 {
                    if !held("host") { break }
                    if !matches("host.stop", h["run"].as_str().unwrap()) && !matches("host.retire", h["run"].as_str().unwrap()) { break }
                    sleep(Duration::from_millis(30)).await;
                }
            }
        }
    }
    let _ = fs::remove_file(state_dir().join("daemon.json"));
    Ok(())
}

pub async fn sessions() -> Result<()> {
    let _ = fs::remove_file(state_dir().join("host.json"));
    #[cfg(unix)]
    crate::kin::orphans();
    #[cfg(unix)]
    tokio::spawn(crate::kin::watch());
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let run = uuid::Uuid::new_v4().to_string();
    let app = server::App::new(token.clone());
    cache::write(
        &state_dir().join("host.json"),
        json!({
            "pid":std::process::id(), "port":listener.local_addr()?.port(), "token":token,
            "run":run, "protocol":PROTOCOL, "version":env!("CARGO_PKG_VERSION")
        })
        .to_string(),
    )?;
    let finish = async {
        let mut retiring = false;
        let mut quiet_ticks = 0;
        loop {
            sleep(Duration::from_millis(200)).await;
            if matches("host.stop", &run) {
                break;
            }
            if matches("host.retire", &run) {
                if !retiring && app.retire() {
                    break;
                }
                retiring = true;
                let _ = fs::remove_file(state_dir().join("host.retire"));
            } else if retiring {
                // Leave time for the last events and any child report to arrive.
                quiet_ticks = if app.chats.can_retire() {
                    quiet_ticks + 1
                } else {
                    0
                };
                if quiet_ticks >= 5 && app.retire() {
                    break;
                }
            }
        }
    };
    tokio::select! {
        r = server::run(app.clone(), listener) => r?,
        _ = finish => (),
        r = terminate(), if cfg!(unix) => r?,
    }
    tokio::join!(app.chats.shutdown(), app.web.shutdown());
    let _ = fs::remove_file(state_dir().join("host.json"));
    Ok(())
}
