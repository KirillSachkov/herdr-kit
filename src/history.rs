//! Past sessions, read (never written) from the agents' own files.
use crate::{home, tools};
use serde_json::{Value, json};
use std::{collections::HashMap, fs::File, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}, sync::Mutex, time::{SystemTime, UNIX_EPOCH}};

/// Session files reach hundreds of megabytes; a chat shows its end.
const TAIL: u64 = 24 * 1024 * 1024;

pub fn ms(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// The main checkout a folder belongs to, so worktrees group under their project.
pub fn project_of(cwd: &str) -> String {
    let mut p = Path::new(cwd);
    loop {
        let g = p.join(".git");
        if g.is_dir() {
            return p.to_string_lossy().into();
        }
        if let Ok(s) = std::fs::read_to_string(&g)
            && let Some((main, _)) = s.trim_start_matches("gitdir:").trim().split_once("/.git/worktrees/")
        {
            return main.into();
        }
        match p.parent() {
            Some(up) if up != Path::new("/") && up != home() => p = up,
            _ => break,
        }
    }
    // A removed Claude Code worktree still names its repository.
    cwd.split_once("/.claude/worktrees/").map_or(cwd, |x| x.0).into()
}

pub fn projects_dir() -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| home().join(".claude")).join("projects")
}

pub fn claude_file(session: &str) -> Option<PathBuf> {
    std::fs::read_dir(projects_dir()).ok()?.flatten().map(|d| d.path().join(format!("{session}.jsonl"))).find(|p| p.is_file())
}

fn chunk(path: &Path, from_end: bool, len: u64) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let size = f.metadata().ok()?.len();
    if from_end && size > len {
        f.seek(SeekFrom::Start(size - len)).ok()?;
    }
    let mut b = Vec::new();
    f.take(len).read_to_end(&mut b).ok()?;
    let mut s = String::from_utf8_lossy(&b).into_owned();
    if from_end && size > len {
        s = s.split_once('\n').map(|x| x.1.to_owned()).unwrap_or_default();
    }
    Some(s)
}

/// What the person typed, or None for the records Claude Code writes on its own.
fn typed(o: &Value) -> Option<String> {
    if o["type"] != "user" || o["isMeta"] == true || o["isSidechain"] == true || o["isCompactSummary"] == true {
        return None;
    }
    let c = &o["message"]["content"];
    let s = match c {
        Value::String(s) => s.clone(),
        Value::Array(a) => {
            if a.iter().any(|b| b["type"] == "tool_result") {
                return None;
            }
            // A picture of ours has its path next to it.
            let pictures = a.iter().any(|b| b["text"].as_str().is_some_and(|t| t.contains("[Изображение: /")));
            let own = |s: &&str| !s.trim_start().starts_with("<system-reminder>");
            a.iter().filter_map(|b| if b["type"] == "image" { if pictures { None } else { Some("[изображение]") } } else { b["text"].as_str() }).filter(own).collect::<Vec<_>>().join("\n")
        }
        _ => return None,
    };
    let t = s.trim();
    let noise = ["<command-", "<local-command", "<task-notification", "<system-reminder", "[Request interrupted", "Caveat:"];
    (!t.is_empty() && !noise.iter().any(|n| t.starts_with(n))).then(|| t.to_owned())
}

type Listed = (u64, Option<Value>);
static SEEN: Mutex<Option<HashMap<PathBuf, Listed>>> = Mutex::new(None);

pub fn claude_title(path: &Path) -> Option<String> {
    let tail = chunk(path, true, 512 * 1024)?;
    let last = |kind: &str, field: &str| {
        tail.lines().rev().find(|l| l.contains(kind)).and_then(|l| serde_json::from_str::<Value>(l).ok()).filter(|o| o["type"] == kind).and_then(|o| o[field].as_str().map(str::to_owned))
    };
    last("custom-title", "customTitle").or_else(|| last("ai-title", "aiTitle"))
}

fn claude_entry(path: &Path, at: u64) -> Option<Value> {
    let head = chunk(path, false, 256 * 1024)?;
    let (mut cwd, mut first, mut entry) = (None, None, Value::Null);
    for l in head.lines().filter(|l| l.contains("\"cwd\"") || l.contains("\"user\"")) {
        let Ok(o) = serde_json::from_str::<Value>(l) else { continue };
        cwd = cwd.or_else(|| o["cwd"].as_str().map(str::to_owned));
        first = first.or_else(|| typed(&o));
        if entry.is_null() { entry = o["entrypoint"].clone(); }
        if cwd.is_some() && first.is_some() {
            break;
        }
    }
    let cwd = cwd?;
    let first = first.map(|f| crate::attach::split(&f)["text"].as_str().unwrap_or("").to_owned()).map(|f| if f.is_empty() { "Файлы".into() } else { f });
    let title = claude_title(path).or_else(|| first.map(|f| tools::clip(f.lines().next().unwrap_or(""), 80)))?;
    Some(json!({"agent": "claude", "session": path.file_stem()?.to_str()?, "title": title, "project": project_of(&cwd), "cwd": cwd, "updated": at, "entry": entry}))
}

/// Newest Claude Code sessions. Unchanged files answer from memory.
pub fn claude_sessions(limit: usize, keep: impl Fn(&Value) -> bool) -> Vec<Value> {
    let mut files: Vec<(u64, PathBuf)> = std::fs::read_dir(projects_dir())
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|d| std::fs::read_dir(d.path()).ok())
        .flat_map(|d| d.flatten())
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|e| Some((ms(e.metadata().ok()?.modified().ok()?), e.path())))
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let mut out = vec![];
    for (at, p) in files {
        if out.len() >= limit {
            break;
        }
        let known = SEEN.lock().unwrap().get_or_insert_default().get(&p).filter(|(t, _)| *t == at).map(|x| x.1.clone());
        let entry = known.unwrap_or_else(|| {
            let e = claude_entry(&p, at);
            SEEN.lock().unwrap().get_or_insert_default().insert(p, (at, e.clone()));
            e
        });
        out.extend(entry.filter(&keep));
    }
    out
}

pub struct Live {
    pub pid: i64,
    /// What it runs in: "cli", "orca", ...
    pub app: String,
    pub busy: bool,
    /// The name Claude Code or the person gave it; a made-up one ("home-3f") is left out.
    pub name: Option<String>,
}

/// Sessions some program has open right now, by session id.
pub fn claude_live() -> HashMap<String, Live> {
    let dir = projects_dir().with_file_name("sessions");
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| serde_json::from_str::<Value>(&std::fs::read_to_string(e.path()).ok()?).ok())
        .filter_map(|o| {
            let name = o["name"].as_str().filter(|_| o["nameSource"] == "auto" || o["nameSource"] == "user").map(str::to_owned);
            let app = o["entrypoint"].as_str().unwrap_or("cli").to_owned();
            Some((o["sessionId"].as_str()?.to_owned(), Live { pid: o["pid"].as_i64()?, app, busy: o["status"] == "busy", name }))
        })
        .filter(|(_, l)| unsafe { libc::kill(l.pid as i32, 0) } == 0)
        .collect()
}

pub fn claude_items(path: &Path, cwd: &str) -> Vec<Value> {
    chunk(path, true, TAIL).map(|s| claude_parse(&s, cwd)).unwrap_or_default()
}

fn claude_parse(text: &str, cwd: &str) -> Vec<Value> {
    let mut items: Vec<Value> = vec![];
    let mut at: HashMap<String, usize> = HashMap::new();
    for l in text.lines() {
        // The bulk of a session file is bookkeeping: skip it without parsing.
        if !l.contains("\"type\":\"user\"") && !l.contains("\"type\":\"assistant\"") && !l.contains("compact_boundary") {
            continue;
        }
        let Ok(o) = serde_json::from_str::<Value>(l) else { continue };
        if o["isSidechain"] == true {
            continue;
        }
        let ts = &o["timestamp"];
        if o["subtype"] == "compact_boundary" {
            items.push(json!({"id": o["uuid"], "kind": "note", "text": "Контекст сжат"}));
        } else if let Some(t) = typed(&o) {
            let m = crate::attach::split(&t);
            items.push(json!({"id": o["uuid"], "kind": "user", "text": m["text"], "files": m["files"], "ts": ts}));
        } else if let Some(blocks) = o["message"]["content"].as_array() {
            for (n, b) in blocks.iter().enumerate() {
                let id = format!("{}:{n}", o["uuid"].as_str().unwrap_or(""));
                match b["type"].as_str() {
                    Some("text") if o["type"] == "assistant" => items.push(json!({"id": id, "kind": "text", "text": b["text"], "ts": ts})),
                    Some("thinking") if b["thinking"].as_str().is_some_and(|t| !t.is_empty()) => items.push(json!({"id": id, "kind": "think", "text": b["thinking"], "ts": ts})),
                    Some("tool_use") => {
                        let mut t = tools::claude(b["name"].as_str().unwrap_or(""), &b["input"], cwd);
                        t["st"] = "ok".into();
                        let id = b["id"].as_str().unwrap_or("").to_owned();
                        at.insert(id.clone(), items.len());
                        items.push(json!({"id": id, "kind": "tool", "tool": t, "ts": ts}));
                    }
                    Some("tool_result") => {
                        if let Some(i) = b["tool_use_id"].as_str().and_then(|i| at.get(i)) {
                            let t = &mut items[*i]["tool"];
                            t["out"] = tools::result_text(&b["content"]).into();
                            if b["is_error"] == true {
                                t["st"] = "error".into();
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    items
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_session_becomes_a_conversation_without_the_noise() {
        let s = [
            r#"{"type":"user","uuid":"m","isMeta":true,"message":{"content":"Caveat"}}"#,
            r#"{"type":"user","uuid":"u","message":{"content":[{"type":"text","text":"<system-reminder>x</system-reminder>"},{"type":"text","text":"привет"}]}}"#,
            r#"{"type":"assistant","uuid":"a","message":{"content":[{"type":"text","text":"ок"},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}]}}"#,
            r#"{"type":"assistant","uuid":"s","isSidechain":true,"message":{"content":[{"type":"text","text":"субагент"}]}}"#,
            r#"{"type":"user","uuid":"r","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"нет","is_error":true}]}}"#,
            r#"{"broken"#,
        ]
        .join("\n");
        let i = claude_parse(&s, "/r");
        assert_eq!(i.iter().map(|x| x["kind"].as_str().unwrap()).collect::<Vec<_>>(), ["user", "text", "tool"]);
        assert_eq!((i[0]["text"].as_str(), i[2]["tool"]["out"].as_str(), i[2]["tool"]["st"].as_str()), (Some("привет"), Some("нет"), Some("error")));
    }
    #[test]
    fn a_worktree_belongs_to_its_repository() {
        let d = tempfile::tempdir().unwrap();
        let (main, wt) = (d.path().join("main"), d.path().join("wt/sub"));
        std::fs::create_dir_all(main.join(".git/worktrees/x")).unwrap();
        std::fs::create_dir_all(&wt).unwrap();
        std::fs::write(d.path().join("wt/.git"), format!("gitdir: {}/.git/worktrees/x\n", main.display())).unwrap();
        assert_eq!(project_of(wt.to_str().unwrap()), main.to_str().unwrap());
        assert_eq!(project_of("/gone/repo/.claude/worktrees/feat"), "/gone/repo");
    }
}
