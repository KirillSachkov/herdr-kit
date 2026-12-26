//! What runs because of an agent. A shell it starts is in a process group of its own, so a signal to the agent's group passes it by:
//! the tree is looked at while the agent lives, and written down, so that a daemon that comes after a crash finds what the last one left.
//! What an agent put outside of its tree on purpose (`nohup … &`) isn't its own any more and stays.
use serde::{Deserialize, Serialize};
use std::{collections::{HashMap, HashSet}, path::{Path, PathBuf}, sync::Mutex, time::Duration};

/// One process and no other: a pid alone is soon given to somebody else.
#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug, Serialize, Deserialize)]
pub struct Who { pid: i32, start: u64 }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Agent { who: Who, kin: Vec<Who> }

static AGENTS: Mutex<Vec<Agent>> = Mutex::new(vec![]);
fn file() -> PathBuf { crate::state_dir().join("agents.json") }

#[cfg(target_os = "macos")]
fn look(pid: i32) -> Option<(Who, i32)> {
    let mut i: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = size_of::<libc::proc_bsdinfo>() as i32;
    let got = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, (&raw mut i).cast(), size) };
    (got == size && i.pbi_status != libc::SZOMB).then(|| (Who { pid, start: i.pbi_start_tvsec * 1_000_000 + i.pbi_start_tvusec }, i.pbi_ppid as i32))
}
#[cfg(target_os = "macos")]
fn pids() -> Vec<i32> {
    let mut l = vec![0i32; unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) }.max(0) as usize + 64];
    let n = unsafe { libc::proc_listallpids(l.as_mut_ptr().cast(), (l.len() * 4) as i32) };
    l.truncate(n.max(0) as usize);
    l
}
#[cfg(not(target_os = "macos"))]
fn look(pid: i32) -> Option<(Who, i32)> {
    let s = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    // The name comes in brackets and may hold anything, also brackets: what follows the last one is the state, the parent, and 18th after it the start.
    let l: Vec<&str> = s[s.rfind(')')? + 1..].split_whitespace().collect();
    (!["Z", "X"].contains(l.first()?)).then_some((Who { pid, start: l.get(19)?.parse().ok()? }, l[1].parse().ok()?))
}
#[cfg(not(target_os = "macos"))]
fn pids() -> Vec<i32> {
    std::fs::read_dir("/proc").into_iter().flatten().flatten().filter_map(|e| e.file_name().to_str()?.parse().ok()).collect()
}

/// Everything started by these, however deep. Never this daemon: an agent may have started it.
fn under(roots: &[i32]) -> Vec<Who> {
    let mut of: HashMap<i32, Vec<Who>> = HashMap::new();
    for (w, up) in pids().into_iter().filter_map(look) { of.entry(up).or_default().push(w); }
    let (mut out, mut next, me) = (vec![], roots.to_vec(), std::process::id() as i32);
    while let Some(p) = next.pop() {
        for w in of.remove(&p).into_iter().flatten().filter(|w| w.pid != me) { next.push(w.pid); out.push(w); }
    }
    out.sort();
    out
}
impl Who {
    fn alive(&self) -> bool { look(self.pid).is_some_and(|x| x.0 == *self) }
    fn signal(&self, s: i32) { if self.alive() { unsafe { libc::kill(self.pid, s) }; } }
}

fn keep(l: &[Agent]) {
    if let Err(e) = serde_json::to_string(l).map_err(Into::into).and_then(|s| crate::cache::write(&file(), s)) { eprintln!("agents.json: {e:#}"); }
}
pub fn begun(pid: i32) {
    let Some((who, _)) = look(pid) else { return };
    let mut l = AGENTS.lock().unwrap();
    l.push(Agent { who, kin: vec![] });
    keep(&l);
}
impl Agent {
    fn observe(&mut self, scan: impl FnOnce(i32) -> Vec<Who>) -> bool {
        if !self.who.alive() { return false }
        let next = scan(self.who.pid);
        // The parent can die during the scan. Its children have a new parent
        // by then, so a partial tree must not replace the last complete one.
        if self.kin == next || !self.who.alive() { return false }
        self.kin = next;
        true
    }
}
/// Looks at the trees anew: one that ends by itself takes the way to its children with it.
pub fn see() {
    let mut l = AGENTS.lock().unwrap();
    let mut new = false;
    for a in l.iter_mut() { new |= a.observe(|pid| under(&[pid])); }
    if new { keep(&l) }
}
/// Every second while an agent runs; about a millisecond each time.
pub async fn watch() {
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let _ = tokio::task::spawn_blocking(see).await;
    }
}
/// The agent is gone: ends what it left. Blocks for up to a second.
pub fn over(pid: i32) {
    let kin = {
        let l = AGENTS.lock().unwrap();
        let Some(n) = l.iter().position(|a| a.who.pid == pid) else { return };
        l[n].kin.clone()
    };
    end(kin, Duration::from_secs(1));
    let mut l = AGENTS.lock().unwrap();
    l.retain(|a| a.who.pid != pid);
    keep(&l);
}
/// Asks them to end, then makes them, with what they started meanwhile.
fn end(l: Vec<Who>, wait: Duration) {
    for w in &l { w.signal(libc::SIGTERM); }
    let till = std::time::Instant::now() + wait;
    while l.iter().any(Who::alive) {
        if std::time::Instant::now() > till {
            let left: Vec<Who> = l.into_iter().filter(Who::alive).collect();
            let all: HashSet<Who> = under(&left.iter().map(|w| w.pid).collect::<Vec<_>>()).into_iter().chain(left).collect();
            for w in all { w.signal(libc::SIGKILL); }
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}
/// Agents of a daemon that crashed still work, seen by nobody, and hold their sessions.
pub fn orphans() { bury(&file()) }
fn bury(file: &Path) {
    let l: Vec<Agent> = std::fs::read_to_string(file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let me = std::process::id() as i32;
    let all: HashSet<Who> = l.into_iter().flat_map(|a| {
        let now = if a.who.alive() { under(&[a.who.pid]) } else { vec![] };
        now.into_iter().chain(a.kin).chain([a.who])
    }).filter(|w| w.pid != me).collect();
    end(all.into_iter().collect(), Duration::from_millis(1500));
    let _ = std::fs::remove_file(file);
}

#[test]
fn a_parent_dying_during_a_scan_keeps_the_last_known_children() {
    let mut parent = std::process::Command::new("sleep").arg("10").spawn().unwrap();
    let who = look(parent.id() as i32).unwrap().0;
    let known = Who { pid: 1234, start: 1 };
    let mut agent = Agent { who, kin: vec![] };
    assert!(agent.observe(|_| vec![known]));
    let changed = agent.observe(|_| {
        parent.kill().unwrap();
        parent.wait().unwrap();
        vec![]
    });
    assert!(!changed);
    assert_eq!(agent.kin, [known]);
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::process::{Child, Command};
    /// A program with a child in a group of its own, as agents start their shells.
    fn family() -> (Child, Who) {
        let c = Command::new("sh").args(["-c", "set -m; sleep 300 & wait"]).spawn().unwrap();
        for _ in 0..200 {
            if let [k] = under(&[c.id() as i32])[..] && unsafe { libc::getpgid(k.pid) } == k.pid { return (c, k) }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("no child in a group of its own");
    }
    #[test]
    fn what_a_crashed_daemon_left_ends_and_a_pid_given_to_another_is_not_touched() {
        let ((mut a, kid), (mut b, other)) = (family(), family());
        let f = tempfile::tempdir().unwrap().keep().join("agents.json");
        let (wa, wb) = (look(a.id() as i32).unwrap().0, look(b.id() as i32).unwrap().0);
        // The second one has the pid of an agent, but began at another time.
        let old = |w: Who| Who { start: w.start - 1, ..w };
        std::fs::write(&f, serde_json::to_string(&[Agent { who: wa, kin: vec![] }, Agent { who: old(wb), kin: vec![old(other)] }]).unwrap()).unwrap();
        let bury_and_wait = std::thread::spawn({ let f = f.clone(); move || bury(&f) });
        a.wait().unwrap();
        bury_and_wait.join().unwrap();
        assert!(!kid.alive() && wb.alive() && other.alive() && !f.exists());
        other.signal(libc::SIGKILL);
        let _ = (b.kill(), b.wait());
    }
}
