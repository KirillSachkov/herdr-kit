//! The live list of threads: every Claude Code and Codex session on this Mac, newest first.
//! A window gets the last known list at once, then changes as the agents write.
use crate::{chat::Chats, codex::{self, Codex}, history, hub::Hub, state_dir};
use notify::{RecursiveMode, Watcher};
use serde_json::{Value, json};
use std::{collections::{HashMap, HashSet}, path::{Path, PathBuf}, sync::{Arc, Mutex, OnceLock}, time::Duration};
use tokio::sync::Notify;

const LIMIT: usize = 200;

#[derive(Default)]
struct Dirty { claude: bool, codex: bool }

pub struct Sessions {
    hub: Arc<Hub>,
    last: Mutex<Value>,
    codex: Mutex<Vec<Value>>,
    dirty: Mutex<Dirty>,
    wake: Notify,
    watcher: OnceLock<Option<notify::RecommendedWatcher>>,
}

fn cache() -> PathBuf { state_dir().join("sessions.json") }

/// Scratch folders are where scripts and tests run agents, not projects.
fn scratch(p: &str) -> bool {
    ["/tmp/", "/private/tmp", "/private/var/", "/var/folders/"].iter().any(|d| p.starts_with(d)) || p == "/tmp"
}

/// What scripts ran with `claude -p` is not a conversation, unless it's a chat of ours.
fn talked(x: &Value, ours: &HashSet<String>) -> bool {
    // What a chat's agent runs in its shell takes our name with it.
    x["entry"] != "sdk-cli" && x["entry"] != crate::claude::ENTRY || x["session"].as_str().is_some_and(|s| ours.contains(s))
}

/// One list from both agents: only projects that still exist, times to the minute so a
/// busy agent doesn't redraw the list with every line it writes.
fn merge(all: Vec<Value>, limit: usize, live: &HashMap<String, history::Live>, exists: impl Fn(&str) -> bool) -> Vec<Value> {
    let mut known: HashMap<String, bool> = HashMap::new();
    let mut l: Vec<Value> = all.into_iter().filter(|x| {
        let p = x["project"].as_str().unwrap_or("");
        !scratch(p) && *known.entry(p.to_owned()).or_insert_with(|| exists(p))
    }).collect();
    l.sort_by_key(|x| std::cmp::Reverse(x["updated"].as_u64()));
    l.truncate(limit);
    for x in &mut l {
        x["updated"] = (x["updated"].as_u64().unwrap_or(0) / 60_000 * 60_000).into();
        if let Some(v) = x["session"].as_str().and_then(|s| live.get(s)) {
            x["live"] = json!({"pid": v.pid, "app": v.app, "busy": v.busy});
            if let Some(n) = &v.name { x["title"] = n.clone().into(); }
        }
    }
    l
}

impl Sessions {
    pub fn new(hub: Arc<Hub>) -> Self {
        let last = std::fs::read_to_string(cache()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!([]));
        Self { hub, last: Mutex::new(last), codex: Mutex::default(), dirty: Mutex::new(Dirty { claude: true, codex: true }), wake: Notify::new(), watcher: OnceLock::new() }
    }

    /// What is known now; a fresh read follows on the topic.
    pub fn open(self: &Arc<Self>) -> Value {
        self.watcher.get_or_init(|| self.watch().inspect_err(|e| eprintln!("sessions: {e}")).ok());
        self.wake.notify_one();
        self.last.lock().unwrap().clone()
    }

    /// Folders of the projects in the list.
    pub fn projects(&self) -> Vec<String> {
        self.last.lock().unwrap().as_array().into_iter().flatten().filter_map(|x| x["project"].as_str().map(str::to_owned)).collect()
    }

    fn watch(self: &Arc<Self>) -> notify::Result<notify::RecommendedWatcher> {
        let me = Arc::downgrade(self);
        let theirs = codex::dir();
        let mut w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
            let (Some(me), Ok(e)) = (me.upgrade(), e) else { return };
            if e.kind.is_access() { return }
            let codex = e.paths.iter().any(|p| p.starts_with(&theirs));
            {
                let mut d = me.dirty.lock().unwrap();
                if codex { d.codex = true } else { d.claude = true }
            }
            me.wake.notify_one();
        })?;
        let claude = history::projects_dir();
        for d in [claude.clone(), claude.with_file_name("sessions"), codex::dir().join("sessions")] {
            if d.is_dir() { w.watch(Path::new(&d), RecursiveMode::Recursive)?; }
        }
        Ok(w)
    }

    pub async fn run(self: Arc<Self>, chats: Arc<Chats>, codex: Arc<Codex>) {
        let mut asked = tokio::time::Instant::now() - Duration::from_secs(60);
        loop {
            self.wake.notified().await;
            if !self.hub.watched("sessions") { continue }
            let d = std::mem::take(&mut *self.dirty.lock().unwrap());
            // Codex answers through its own server: not more often than every 5 seconds.
            if d.codex {
                let due = asked + Duration::from_secs(5);
                if due <= tokio::time::Instant::now() {
                    asked = tokio::time::Instant::now();
                    // On its own: Claude's half shows without waiting for Codex, which may take long to start.
                    let (me, codex) = (self.clone(), codex.clone());
                    tokio::spawn(async move {
                        match codex.sessions(100, None).await {
                            Ok(l) => { *me.codex.lock().unwrap() = l; me.wake.notify_one(); }
                            Err(e) => eprintln!("codex sessions: {e:#}"),
                        }
                    });
                } else {
                    self.dirty.lock().unwrap().codex = true;
                    let me = self.clone();
                    tokio::spawn(async move { tokio::time::sleep_until(due).await; me.wake.notify_one(); });
                }
            }
            self.publish(&chats).await;
            // A burst of writes becomes one read.
            tokio::time::sleep(Duration::from_millis(1200)).await;
        }
    }

    /// Threads of any age by the words of their title or project: the list itself holds only the newest.
    /// `also`: threads wanted whatever their title, as `agent:session`: the window knows names the agents don't.
    pub async fn find(&self, chats: &Chats, codex: &Codex, q: &str, also: &[String]) -> anyhow::Result<Value> {
        let words: Vec<String> = q.to_lowercase().split_whitespace().map(str::to_owned).collect();
        let Some(long) = words.iter().max_by_key(|w| w.len()).cloned() else { return Ok(json!([])) };
        let of = |agent: &str| -> Vec<String> { also.iter().filter_map(|x| x.split_once(':')).filter(|x| x.0 == agent && !x.1.contains('/')).map(|x| x.1.to_owned()).collect() };
        let (theirs, own) = (of("codex"), of("claude"));
        let wanted: HashSet<&String> = also.iter().collect();
        let has = move |x: &Value| {
            let t = format!("{} {}", x["title"].as_str().unwrap_or(""), Path::new(x["project"].as_str().unwrap_or("")).file_name().unwrap_or_default().to_string_lossy()).to_lowercase();
            words.iter().all(|w| t.contains(w))
        };
        let (codex, named, others, claude) = tokio::join!(codex.sessions(60, Some(&long)), codex.named(&theirs), chats.found(), {
            let (has, ours) = (has.clone(), chats.sessions());
            tokio::task::spawn_blocking(move || {
                let mut l = history::claude_sessions(60, |x| talked(x, &ours) && has(x));
                l.extend(own.iter().filter_map(|id| history::claude_session(id)));
                l
            })
        });
        let mut all = claude?;
        all.extend(codex.unwrap_or_default().into_iter().filter(|x| has(x)));
        all.extend(named);
        // Our own word on a chat is newer than its agent's.
        all.extend(chats.rows().into_iter().chain(others).filter(|x| has(x) || wanted.contains(&format!("{}:{}", x["agent"].as_str().unwrap_or(""), x["session"].as_str().unwrap_or("")))));
        let mut seen = HashSet::new();
        all.retain(|x| seen.insert(format!("{}:{}", x["agent"], x["session"])));
        let all_of_them = all.len();
        Ok(merge(all, all_of_them, &HashMap::new(), |p| Path::new(p).is_dir()).into())
    }

    async fn publish(&self, chats: &Arc<Chats>) {
        let mut all = self.codex.lock().unwrap().clone();
        if all.is_empty() {
            all = self.last.lock().unwrap().as_array().into_iter().flatten().filter(|x| x["agent"] == "codex").cloned().collect();
        }
        let ours = chats.sessions();
        let Ok(list) = tokio::task::spawn_blocking(move || {
            all.extend(history::claude_sessions(LIMIT, |x| talked(x, &ours)));
            merge(all, LIMIT, &history::claude_live(), |p| Path::new(p).is_dir())
        }).await else { return };
        let v = Value::from(list);
        {
            let mut last = self.last.lock().unwrap();
            if *last == v { return }
            *last = v.clone();
        }
        let _ = crate::cache::write(&cache(), v.to_string());
        self.hub.publish("sessions", Some("all"), v);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_chat_of_ours_is_a_conversation_and_a_script_is_not() {
        let ours = HashSet::from(["a".to_owned()]);
        assert_eq!([("a", "sdk-cli"), ("b", "sdk-cli"), ("b", "cli")].map(|(s, e)| talked(&json!({"session": s, "entry": e}), &ours)), [true, false, true]);
    }
    #[test]
    fn keeps_real_projects_newest_first_and_marks_the_live_ones() {
        let s = |id: &str, p: &str, at: u64| json!({"session": id, "project": p, "updated": at, "title": "t"});
        let live = HashMap::from([("b".to_owned(), history::Live { pid: 7, app: "orca".into(), busy: true, name: Some("имя".into()) })]);
        let l = merge(vec![s("a", "/r", 60_500), s("b", "/r", 180_999), s("c", "/gone", 9), s("d", "/private/var/x", 9)], LIMIT, &live, |p| p != "/gone");
        assert_eq!(l, [
            json!({"session": "b", "project": "/r", "updated": 180_000, "title": "имя", "live": {"pid": 7, "app": "orca", "busy": true}}),
            json!({"session": "a", "project": "/r", "updated": 60_000, "title": "t"}),
        ]);
    }
}
