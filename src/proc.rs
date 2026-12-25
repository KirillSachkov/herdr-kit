//! Programs of the agents: JSON lines both ways. All that one started ends with it.
use crate::kin;
use anyhow::{Context, Result, anyhow};
use serde_json::Value;
use std::{process::Stdio, sync::{Arc, atomic::{AtomicBool, Ordering}}, time::Duration};
use tokio::{io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader}, process::{Child, Command}, sync::mpsc, time::Instant};

/// Dropping it ends the whole group.
pub struct Proc {
    tx: mpsc::UnboundedSender<Value>,
    pid: i32,
    up: Arc<AtomicBool>,
    /// What it started is gone too.
    clear: Arc<AtomicBool>,
}
impl Proc {
    /// `on` gets every message it prints and a way to answer; `over` gets its pid and last complaints once it has ended.
    pub fn start(mut cmd: Command, mut on: impl FnMut(Value, &dyn Fn(Value)) + Send + 'static, over: impl FnOnce(i32, String) + Send + 'static) -> Result<Self> {
        clean_env(&mut cmd);
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(unix)] cmd.process_group(0);
        #[cfg(windows)] cmd.creation_flags(0x08000000).kill_on_drop(true);
        let name = cmd.as_std().get_program().to_string_lossy().into_owned();
        let mut child = cmd.spawn().with_context(|| said!("Couldn't start {0}", name))?;
        let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
        let (mut stdin, mut stderr) = (child.stdin.take().context("stdin")?, child.stderr.take().context("stderr")?);
        let me = Self { pid: child.id().context("pid")? as i32, up: Arc::new(AtomicBool::new(true)), clear: Default::default(), tx };
        #[cfg(unix)] kin::begun(me.pid);
        #[cfg(windows)] kin::begun(me.pid)?;
        tokio::spawn(async move {
            while let Some(v) = rx.recv().await {
                if stdin.write_all(format!("{v}\n").as_bytes()).await.is_err() { break }
            }
        });
        let (said, words) = tokio::sync::watch::channel(String::new());
        let complaints = tokio::spawn(async move {
            let mut b = [0u8; 4096];
            while let Ok(n @ 1..) = stderr.read(&mut b).await {
                said.send_modify(|t| {
                    t.push_str(&String::from_utf8_lossy(&b[..n]));
                    if t.len() > 8192 {
                        let cut = (t.len() - 4096..t.len()).find(|n| t.is_char_boundary(*n)).unwrap_or(0);
                        t.drain(..cut);
                    }
                });
            }
        });
        let (up, clear, pid, back) = (me.up.clone(), me.clear.clone(), me.pid, me.tx.downgrade());
        tokio::spawn(async move {
            listen(&mut child, |v| on(v, &|r| if let Some(tx) = back.upgrade() { let _ = tx.send(r); })).await;
            up.store(false, Ordering::Relaxed);
            let rest = tokio::task::spawn_blocking(move || { kin::over(pid); clear.store(true, Ordering::Relaxed); });
            // The last of them may still be on the way; what it left behind may hold them open for long.
            let _ = tokio::time::timeout(Duration::from_millis(300), complaints).await;
            let words = words.borrow().trim().to_owned();
            over(pid, words);
            let _ = rest.await;
        });
        Ok(me)
    }
    pub fn pid(&self) -> i32 {
        self.pid
    }
    pub fn alive(&self) -> bool {
        self.up.load(Ordering::Relaxed)
    }
    pub fn write(&self, v: Value) -> Result<()> {
        self.tx.send(v).ok().context(said!("The agent has exited"))
    }
    /// Asks the group to end, and makes it if it doesn't listen.
    fn stop(&self) {
        if !self.alive() { return }
        // Once it's gone nobody knows whose they were.
        #[cfg(windows)] kin::over(self.pid);
        #[cfg(unix)] {
        kin::see();
        unsafe { libc::killpg(self.pid, libc::SIGTERM) };
        let (up, pid) = (self.up.clone(), self.pid);
        if let Ok(rt) = tokio::runtime::Handle::try_current() {
            rt.spawn(async move {
                tokio::time::sleep(Duration::from_secs(4)).await;
                if up.load(Ordering::Relaxed) { unsafe { libc::killpg(pid, libc::SIGKILL) }; }
            });
        }
        }
    }
    /// Ends it and waits until it let go of its files, and what it started is gone: two agents in one session would spoil it.
    pub async fn end(&self) {
        self.stop();
        for _ in 0..140 {
            if self.clear.load(Ordering::Relaxed) { break }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}
impl Drop for Proc {
    fn drop(&mut self) {
        self.stop();
    }
}

/// One question to a program started for it: the first message `pick` takes is the answer.
pub async fn ask<T: Send + 'static>(cmd: Command, question: Value, pick: impl Fn(&Value) -> Option<T> + Send + 'static) -> Result<T> {
    let name = cmd.as_std().get_program().to_string_lossy().into_owned();
    let (tx, mut rx) = mpsc::unbounded_channel::<Result<T, String>>();
    let end = tx.clone();
    let p = Proc::start(cmd, move |v, _| if let Some(r) = pick(&v) { let _ = tx.send(Ok(r)); }, move |_, words| { let _ = end.send(Err(words)); })?;
    p.write(question)?;
    match tokio::time::timeout(Duration::from_secs(20), rx.recv()).await {
        Ok(Some(Ok(r))) => Ok(r),
        Ok(Some(Err(words))) if !words.is_empty() => Err(anyhow!("{name}: {words}")),
        _ => Err(anyhow!(said!("{0} didn't answer", name))),
    }
}

/// Gives every message a program prints to `on`, until it ends. Its end counts, not its output's: a command it left behind may hold that open.
/// What isn't JSON or even text is skipped.
async fn listen(child: &mut Child, mut on: impl FnMut(Value)) {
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

/// What an agent says and nobody here understands, by its name and once in a run: after an update of the agent it tells what the window lacks.
pub fn unknown(agent: &str, what: &str) {
    static SEEN: std::sync::Mutex<std::collections::BTreeSet<String>> = std::sync::Mutex::new(std::collections::BTreeSet::new());
    if SEEN.lock().unwrap().insert(format!("{agent} {what}")) { eprintln!("{agent}: unknown message {what}"); }
}

/// The agent must not think it runs inside the terminal or app that started the daemon.
fn clean_env(c: &mut Command) {
    const OWN: [&str; 7] = ["HERDR_KIT_CHAT", "CODEX_THREAD_ID", "CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT", "CLAUDE_AGENT_SDK_VERSION", "CLAUDE_CODE_ENTRYPOINT"];
    const PREFIX: [&str; 9] = ["HC_", "ORCA_", "CLAUDE_CODE_SESSION", "CLAUDE_CODE_CHILD", "CLAUDE_CODE_MESSAGING", "CLAUDE_CODE_EXECPATH", "CLAUDE_CODE_STARTER", "CLAUDE_CODE_ARTIFACT", "CLAUDE_CODE_EMIT"];
    let ours: Vec<_> = c.as_std().get_envs().map(|(k, _)| k.to_owned()).collect();
    for (k, _) in std::env::vars_os().filter(|(k, _)| !ours.contains(k)) {
        let k = k.to_string_lossy().into_owned();
        if OWN.contains(&k.as_str()) || PREFIX.iter().any(|p| k.starts_with(p)) {
            c.env_remove(k);
        }
    }
}

#[cfg(all(test,unix))]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Mutex;
    fn sh(script: &str) -> Command {
        let mut c = Command::new("sh");
        c.args(["-c", script]);
        c
    }
    // An orphan may be a zombie until init reaps it. kill(pid, 0) still sees its PID.
    fn gone(pid: i32) -> bool {
        if unsafe { libc::kill(pid, 0) } != 0 {
            return std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
        }
        std::process::Command::new("ps").args(["-o", "stat=", "-p", &pid.to_string()]).output()
            .is_ok_and(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).trim_start().starts_with('Z'))
    }
    async fn until(f: impl Fn() -> bool) -> bool {
        for _ in 0..300 { if f() { return true } tokio::time::sleep(Duration::from_millis(20)).await; }
        false
    }
    #[tokio::test]
    async fn hears_json_and_skips_the_rest_and_tells_why_it_ended() {
        let (heard, end) = (Arc::new(Mutex::new(vec![])), Arc::new(Mutex::new(None)));
        let (h, e) = (heard.clone(), end.clone());
        let p = Proc::start(sh(r#"read l; echo "$l"; printf 'noise \377\n{"b":1}\n'; echo beda >&2; exit 3"#), move |v, _| h.lock().unwrap().push(v), move |pid, w| *e.lock().unwrap() = Some((pid, w))).unwrap();
        p.write(json!({"a": 1})).unwrap();
        assert!(until(|| end.lock().unwrap().is_some()).await && !p.alive());
        assert_eq!(*heard.lock().unwrap(), [json!({"a": 1}), json!({"b": 1})]);
        assert_eq!(*end.lock().unwrap(), Some((p.pid(), "beda".into())));
    }
    #[tokio::test]
    async fn one_that_ignores_the_end_is_killed_with_all_it_started() {
        let kid = Arc::new(Mutex::new(0));
        let k = kid.clone();
        let p = Proc::start(sh(r#"trap '' TERM; set -m; sleep 300 & echo "{\"kid\":$!}"; while :; do sleep 1; done"#), move |v, _| *k.lock().unwrap() = v["kid"].as_i64().unwrap() as i32, |_, _| {}).unwrap();
        assert!(until(|| *kid.lock().unwrap() > 0).await);
        p.end().await;
        let kid = *kid.lock().unwrap();
        assert!(!p.alive() && until(|| gone(kid)).await);
    }
    #[tokio::test]
    async fn one_that_crashes_takes_its_background_commands_with_it() {
        let kid = Arc::new(Mutex::new(0));
        let k = kid.clone();
        let p = Proc::start(sh(r#"set -m; sleep 300 & echo "{\"kid\":$!}"; wait"#), move |v, _| *k.lock().unwrap() = v["kid"].as_i64().unwrap() as i32, |_, _| {}).unwrap();
        assert!(until(|| *kid.lock().unwrap() > 0).await);
        let kid = *kid.lock().unwrap();
        assert!(!gone(kid));
        kin::see();
        assert_eq!(unsafe { libc::kill(p.pid(), libc::SIGKILL) }, 0);
        assert!(until(|| gone(kid)).await);
    }
    #[tokio::test]
    async fn a_question_gets_its_answer_or_the_reason_there_is_none() {
        let pick = |v: &Value| v["r"].as_i64();
        assert_eq!(ask(sh(r#"read l; echo '{"x":1}'; echo '{"r":7}'; sleep 300"#), json!({}), pick).await.unwrap(), 7);
        assert_eq!(ask(sh("echo net >&2; exit 1"), json!({}), pick).await.unwrap_err().to_string(), "sh: net");
        assert_eq!(ask(sh("exit 0"), json!({}), pick).await.unwrap_err().to_string(), "sh didn't answer");
    }
}

#[cfg(all(test,windows))]
mod windows_tests {
    use super::*;
    #[tokio::test]
    async fn a_native_agent_exchanges_json_and_ends_with_its_children() {
        let mut cmd = Command::new("node.exe");
        cmd.args(["-e", r#"process.stdin.once("data", data => {
          const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], {stdio:"ignore", windowsHide:true});
          console.log(JSON.stringify({child:child.pid,echo:JSON.parse(data)}));
        })"#]);
        let (tx, mut rx) = mpsc::unbounded_channel();
        let p=Proc::start(cmd,move |v,_| {let _=tx.send(v);},|_,_|{}).unwrap();
        p.write(serde_json::json!({"id":7})).unwrap();
        let answer=tokio::time::timeout(Duration::from_secs(8),rx.recv()).await.unwrap().unwrap();
        assert_eq!(answer["echo"]["id"],7);
        let child=answer["child"].as_u64().unwrap() as u32;
        assert!(kin::alive(child));
        p.end().await;
        for _ in 0..50 {
            if !kin::alive(child) {return}
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("child still running");
    }
}
