//! Past sessions, read (never written) from the agents' own files.
use crate::{agent::Past, attach, home, tools};
use serde_json::{Value, json};
use std::{collections::HashMap, fs::File, io::{BufRead, Read, Seek, SeekFrom}, path::{Path, PathBuf}, sync::Mutex, time::{SystemTime, UNIX_EPOCH}};

/// Session files reach hundreds of megabytes; a chat shows its end.
const TAIL: u64 = 24 * 1024 * 1024;

pub fn now() -> u64 {
    ms(std::time::SystemTime::now())
}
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

pub fn claude_dir() -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| home().join(".claude"))
}
pub fn projects_dir() -> PathBuf {
    claude_dir().join("projects")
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

/// The lines of a file's last `len` bytes, one by one: a long conversation is too big to hold as text.
fn lines(path: &Path, len: u64) -> Option<impl Iterator<Item = String>> {
    let mut f = File::open(path).ok()?;
    let from = f.metadata().ok()?.len().saturating_sub(len);
    f.seek(SeekFrom::Start(from)).ok()?;
    let mut f = std::io::BufReader::new(f);
    let mut b = vec![];
    if from > 0 { f.read_until(b'\n', &mut b).ok()?; }
    Some(std::iter::from_fn(move || {
        b.clear();
        (f.read_until(b'\n', &mut b).ok()? > 0).then(|| String::from_utf8_lossy(&b).into_owned())
    }))
}

/// The end of a command's output.
pub fn tail(path: &Path, len: u64) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let size = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(size.saturating_sub(len))).ok()?;
    let mut b = Vec::new();
    f.read_to_end(&mut b).ok()?;
    Some(String::from_utf8_lossy(&b).trim_start_matches('\u{fffd}').to_owned())
}

/// What the person typed, without the pictures, or None for the records Claude Code writes on its own.
fn typed(o: &Value) -> Option<String> {
    if o["type"] != "user" || o["isMeta"] == true || o["isSidechain"] == true || o["isCompactSummary"] == true {
        return None;
    }
    let c = &o["message"]["content"];
    if c.as_array().is_some_and(|a| a.iter().any(|b| b["type"] == "tool_result")) { return None }
    let s = attach::words(c)?;
    let t = s.trim();
    let noise = ["<command-", "<local-command", "<task-notification", "<system-reminder", "[Request interrupted", "Caveat:"];
    (!noise.iter().any(|n| t.starts_with(n))).then(|| t.to_owned())
}

type Listed = (u64, Option<Value>);
static SEEN: Mutex<Option<HashMap<PathBuf, Listed>>> = Mutex::new(None);

pub fn claude_title(path: &Path) -> Option<String> { title_in(&chunk(path, true, 512 * 1024)?) }
fn title_in(tail: &str) -> Option<String> {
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
    let first = first.map(|f| attach::split(crate::chat::plain(&f))["text"].as_str().unwrap_or("").to_owned()).map(|f| if f.is_empty() { tr!("Files").into() } else { f });
    let tail = chunk(path, true, 512 * 1024).unwrap_or_default();
    // The branch it was on last; HEAD says there was none.
    let branch = tail.lines().rev().find_map(|l| l.split_once("\"gitBranch\":\"")?.1.split_once('"')).map(|x| x.0).filter(|b| !b.is_empty() && *b != "HEAD");
    let title = title_in(&tail).or_else(|| first.map(|f| tools::clip(f.lines().next().unwrap_or("").trim_start_matches(['#', ' ']), 80)))?;
    Some(json!({"agent": "claude", "session": path.file_stem()?.to_str()?, "title": title, "project": project_of(&cwd), "cwd": cwd, "updated": at, "entry": entry, "branch": branch}))
}

/// One session, whatever is in it.
pub fn claude_session(id: &str) -> Option<Value> {
    let p = claude_file(id)?;
    let at = ms(p.metadata().ok()?.modified().ok()?);
    claude_entry(&p, at)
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

/// The conversation of a session file, and its task list. `whole`: from its beginning, however long it is.
pub fn claude_items(path: &Path, cwd: &str, whole: bool) -> Past {
    let Some(l) = lines(path, if whole { u64::MAX } else { TAIL }) else { return Past::default() };
    let (items, plan) = claude_parse(l, cwd);
    Past { items, plan, cut: !whole && path.metadata().is_ok_and(|m| m.len() > TAIL) }
}
/// What came right before a message in its session: None, no such message; Some(None), it was the first one.
pub fn claude_before(path: &Path, id: &str) -> Option<Option<String>> {
    let s = std::fs::read_to_string(path).ok()?;
    let mut talked = false;
    for l in s.lines().filter(|l| l.contains("\"type\":\"user\"") || l.contains("\"type\":\"assistant\"")) {
        let Ok(o) = serde_json::from_str::<Value>(l) else { continue };
        if o["uuid"] == id { return Some(o["parentUuid"].as_str().filter(|_| talked).map(str::to_owned)) }
        talked |= o["type"] == "assistant";
    }
    None
}

fn claude_parse(lines: impl Iterator<Item = impl AsRef<str>>, cwd: &str) -> (Vec<Value>, Vec<Value>) {
    let mut items: Vec<Value> = vec![];
    let mut plan: Vec<Value> = vec![];
    // Where the conversation stood when each message was written, by the record before it.
    let mut asked: HashMap<String, usize> = HashMap::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    // The message that was a whole answer: one more after it, and the agent went on by itself.
    let mut ended: Option<String> = None;
    for l in lines {
        let l = l.as_ref();
        // The bulk of a session file is bookkeeping: skip it without parsing.
        if !l.contains("\"type\":\"user\"") && !l.contains("\"type\":\"assistant\"") && !l.contains("compact_boundary") && !l.contains("\"queued_command\"") {
            continue;
        }
        let Ok(o) = serde_json::from_str::<Value>(l) else { continue };
        if o["isSidechain"] == true {
            continue;
        }
        let ts = &o["timestamp"];
        if o["subtype"] == "compact_boundary" {
            items.push(json!({"id": o["uuid"], "kind": "note", "text": tr!("Context compacted")}));
        } else if o["attachment"]["type"] == "queued_command" {
            // Sent while the agent worked.
            if o["attachment"]["commandMode"] == "prompt" && typed(&json!({"type": "user", "message": {"content": o["attachment"]["prompt"]}})).is_some() {
                let m = attach::received(&o["attachment"]["prompt"]);
                items.push(json!({"id": o["uuid"], "kind": "user", "mid": true, "text": m["text"], "files": m["files"], "ts": ts}));
            }
        } else if typed(&o).is_some() {
            let m = attach::received(&o["message"]["content"]);
            // The same place in the conversation answered twice: the person went back and wrote it anew.
            if let Some(p) = o["parentUuid"].as_str() {
                match asked.get(p) {
                    Some(n) => { items.truncate(*n); at.retain(|_, i| *i < items.len()); }
                    None => { asked.insert(p.into(), items.len()); }
                }
            }
            if plan.iter().all(|p| p["st"] == "done") { plan.clear() }
            items.push(json!({"id": o["uuid"], "kind": "user", "text": m["text"], "files": m["files"], "ts": ts}));
        } else if let Some(blocks) = o["message"]["content"].as_array() {
            if o["type"] == "assistant" {
                let id = o["message"]["id"].as_str().unwrap_or("");
                if ended.as_deref().is_some_and(|e| e != id) {
                    ended = None;
                    if let Some(i) = items.last_mut().filter(|i| i["kind"] != "user") { i["over"] = true.into(); }
                }
                if o["message"]["stop_reason"] == "end_turn" { ended = Some(id.into()); }
            }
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
                            tools::answered(&mut items[*i]["tool"], b, &o["toolUseResult"]);
                        }
                        tools::plan_after(&mut plan, &o["toolUseResult"]);
                    }
                    _ => {}
                }
            }
        }
    }
    (items, plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_long_conversation_opens_from_its_end_and_is_read_whole_when_asked() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("s.jsonl");
        let long = "слово ".repeat(2000);
        let n = TAIL as usize / long.len() + 5;
        std::fs::write(&f, (0..n).map(|n| json!({"type": "assistant", "uuid": format!("u{n}"), "message": {"id": format!("m{n}"), "role": "assistant", "content": [{"type": "text", "text": format!("{n} {long}")}]}}).to_string() + "\n").collect::<String>()).unwrap();
        let (end, all) = (claude_items(&f, "/r", false), claude_items(&f, "/r", true));
        assert!(end.cut && !all.cut && end.items.len() < n && all.items.len() == n);
        assert_eq!((end.items.last(), end.items[0]["id"].as_str()), (all.items.last(), all.items[n - end.items.len()]["id"].as_str()));
    }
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
        let (i, _) = claude_parse(s.lines(), "/r");
        assert_eq!(i.iter().map(|x| x["kind"].as_str().unwrap()).collect::<Vec<_>>(), ["user", "text", "tool"]);
        assert_eq!((i[0]["text"].as_str(), i[2]["tool"]["out"].as_str(), i[2]["tool"]["st"].as_str()), (Some("привет"), Some("нет"), Some("error")));
    }
    #[test]
    fn an_answer_ends_where_the_agent_ended_it() {
        let say = |uuid: &str, id: &str, text: &str, stop: &str| json!({"type": "assistant", "uuid": uuid, "message": {"id": id, "stop_reason": stop, "content": [{"type": "text", "text": text}]}}).to_string();
        let s = [
            r#"{"type":"user","uuid":"u","message":{"content":"раз"}}"#.into(), say("a", "m1", "смотрю", "tool_use"), say("b", "m2", "Ответ", "end_turn"), say("c", "m2", "и ещё", "end_turn"),
            r#"{"type":"user","uuid":"n","message":{"content":"<task-notification>готово</task-notification>"}}"#.into(), say("d", "m3", "Задача вернулась", "end_turn"),
            r#"{"type":"user","uuid":"v","message":{"content":"два"}}"#.into(), say("e", "m4", "Да", "end_turn"),
        ].join("\n");
        let (i, _) = claude_parse(s.lines(), "/r");
        assert_eq!(i.iter().filter(|x| x["over"] == true).map(|x| x["text"].as_str().unwrap()).collect::<Vec<_>>(), ["и ещё"]);
    }
    #[test]
    fn a_picture_from_another_app_is_shown() {
        let s = r#"{"type":"user","uuid":"u","message":{"content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"iVBORw=="}},{"type":"text","text":"[Image #1] смотри"}]}}"#;
        let (i, _) = claude_parse(s.lines(), "/r");
        let f = i[0]["files"][0]["path"].as_str().unwrap();
        assert_eq!((i[0]["text"].as_str(), i[0]["files"][0]["image"].as_bool()), (Some("смотри"), Some(true)));
        assert_eq!(std::fs::read(f).unwrap(), [0x89, b'P', b'N', b'G']);
    }
    #[test]
    fn a_message_written_anew_replaces_what_followed_it() {
        let s = [
            r#"{"type":"user","uuid":"u1","parentUuid":null,"message":{"content":"раз"}}"#,
            r#"{"type":"assistant","uuid":"a1","parentUuid":"u1","message":{"content":[{"type":"text","text":"1"}]}}"#,
            r#"{"type":"user","uuid":"u2","parentUuid":"a1","message":{"content":"два"}}"#,
            r#"{"type":"assistant","uuid":"a2","parentUuid":"u2","message":{"content":[{"type":"text","text":"2"}]}}"#,
            r#"{"type":"attachment","uuid":"q","attachment":{"type":"queued_command","commandMode":"prompt","prompt":"ещё"}}"#,
            r#"{"type":"user","uuid":"u3","parentUuid":"a1","message":{"content":"три"}}"#,
        ].join("\n");
        let text = |s: &str| claude_parse(s.lines(), "/r").0.iter().map(|x| x["text"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(text(&s), ["раз", "1", "три"]);
        assert_eq!(text(s.rsplit_once('\n').unwrap().0), ["раз", "1", "два", "2", "ещё"]);
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("s.jsonl");
        std::fs::write(&p, &s).unwrap();
        assert_eq!([claude_before(&p, "u1"), claude_before(&p, "u2"), claude_before(&p, "zz")], [Some(None), Some(Some("a1".into())), None]);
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
