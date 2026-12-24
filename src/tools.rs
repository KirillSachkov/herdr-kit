//! What a tool call looks like, the same for every agent.
use crate::{attach::{self, pictures}, git};
use serde_json::{Value, json};

pub fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max { s.into() } else { s.chars().take(max).chain(['…']).collect() }
}
/// A long output without its middle: how a command ended, and why, stands at its end.
pub fn clip_middle(s: &str) -> String {
    const HEAD: usize = 4_000;
    const TAIL: usize = 8_000;
    let n = s.chars().count();
    if n <= HEAD + TAIL { return s.into() }
    let (a, b): (String, String) = (s.chars().take(HEAD).collect(), s.chars().skip(n - TAIL).collect());
    // Whole lines on both sides of the gap, if there are any.
    let (a, b) = (a.rsplit_once('\n').map_or(&*a, |x| x.0), b.split_once('\n').map_or(&*b, |x| x.1));
    format!("{a}\n… пропущено знаков: {} …\n{b}", n - a.chars().count() - b.chars().count())
}
/// An edit of files: rows to show, and for each file how many lines came and went. The rows may be fewer.
struct Edit { rows: Vec<Value>, files: Vec<Value> }
impl Edit {
    fn of(path: &str, parts: impl IntoIterator<Item = git::Rows>) -> Self {
        let mut e = Self { rows: vec![], files: vec![] };
        let (mut add, mut del) = (0, 0);
        for p in parts { e.rows.extend(p.rows); (add, del) = (add + p.add, del + p.del); }
        if !path.is_empty() { e.files.push(json!({"path": path, "add": add, "del": del})); }
        e
    }
    fn put(mut self, t: &mut Value) {
        self.rows.truncate(600);
        (t["diff"], t["files"]) = (self.rows.into(), self.files.into());
    }
    fn with(self, title: String, path: &str) -> Value {
        let mut t = json!({"icon": "edit", "title": title, "path": path});
        self.put(&mut t);
        t
    }
}
fn short(path: &str, cwd: &str) -> String {
    path.strip_prefix(cwd).map(|p| p.trim_start_matches('/')).filter(|p| !p.is_empty()).unwrap_or(path).into()
}

/// {icon, title, detail?, path?, diff?, quiet?} for a Claude Code tool. Quiet: the task list over the field shows it.
pub fn claude(name: &str, i: &Value, cwd: &str) -> Value {
    let s = |k: &str| i[k].as_str().unwrap_or("");
    let path = [s("file_path"), s("notebook_path"), s("path")].into_iter().find(|p| !p.is_empty()).unwrap_or("");
    let p = short(path, cwd);
    match name {
        "Bash" => json!({"icon": "terminal", "title": clip([s("description"), s("command"), "Команда"].into_iter().find(|t| !t.is_empty()).unwrap_or(""), 120), "detail": clip(s("command"), 4000)}),
        "Read" => json!({"icon": "file", "title": format!("Чтение {p}"), "path": path}),
        "Edit" => Edit::of(path, [git::text_rows(s("old_string"), s("new_string"))]).with(format!("Правка {p}"), path),
        "MultiEdit" => {
            Edit::of(path, i["edits"].as_array().into_iter().flatten().map(|e| git::text_rows(e["old_string"].as_str().unwrap_or(""), e["new_string"].as_str().unwrap_or("")))).with(format!("Правка {p}"), path)
        }
        "Write" => Edit::of(path, [git::text_rows("", s("content"))]).with(format!("Запись {p}"), path),
        // `md`: words for the person, not data; it stands in the conversation by itself.
        "ExitPlanMode" => json!({"icon": "list", "title": "План", "md": true, "detail": clip(s("plan"), 40_000)}),
        "AskUserQuestion" => {
            let qs: Vec<&str> = i["questions"].as_array().into_iter().flatten().filter_map(|q| q["question"].as_str()).collect();
            json!({"icon": "list", "title": clip(&match qs.as_slice() { [one] => format!("Вопрос: {one}"), _ => format!("Вопросы: {}", qs.len()) }, 160), "detail": qs.join("\n")})
        }
        "Grep" | "Glob" => json!({"icon": "search", "title": clip(&format!("Поиск {}", s("pattern")), 120), "detail": p}),
        "WebSearch" => json!({"icon": "globe", "title": clip(&format!("Поиск в сети: {}", s("query")), 160)}),
        "WebFetch" => json!({"icon": "globe", "title": clip(s("url"), 160)}),
        "Task" | "Agent" => json!({"icon": "agent", "title": clip(&format!("Субагент: {}", s("description")), 160), "detail": clip(s("prompt"), 4000)}),
        "TaskCreate" => json!({"icon": "list", "quiet": true, "title": clip(&format!("Новая задача: {}", s("subject")), 160)}),
        "TaskUpdate" => json!({"icon": "list", "quiet": true, "title": format!("Задача {}: {}", s("taskId"), match s("status") { "completed" => "готова", "in_progress" => "в работе", "deleted" => "убрана", _ => "изменена" })}),
        "TaskList" | "TaskGet" => json!({"icon": "list", "quiet": true, "title": "Список задач"}),
        "TaskStop" => json!({"icon": "tool", "title": "Остановить фоновую задачу"}),
        "SendMessage" => json!({"icon": "agent", "title": clip(&format!("Сообщение субагенту: {}", if s("summary").is_empty() { s("message") } else { s("summary") }), 160), "detail": clip(s("message"), 4000)}),
        "ToolSearch" => json!({"icon": "search", "title": "Поиск инструментов", "detail": s("query")}),
        "Skill" => json!({"icon": "tool", "title": format!("Скилл {}", s("skill"))}),
        "TodoWrite" => {
            let list: Vec<String> = i["todos"].as_array().into_iter().flatten().map(|t| format!("{} {}", if t["status"] == "completed" { "✓" } else if t["status"] == "in_progress" { "→" } else { "·" }, t["content"].as_str().unwrap_or(""))).collect();
            json!({"icon": "list", "quiet": true, "title": "План", "detail": list.join("\n")})
        }
        _ => {
            let title = name.strip_prefix("mcp__").map(|n| n.replace("__", " · ")).unwrap_or_else(|| name.into());
            json!({"icon": "tool", "title": title, "detail": if i.as_object().is_some_and(|o| !o.is_empty()) { clip(&serde_json::to_string_pretty(i).unwrap_or_default(), 2000) } else { String::new() }})
        }
    }
}

fn mark(st: &str) -> &'static str {
    match st { "completed" => "done", "in_progress" | "inProgress" => "now", _ => "todo" }
}
/// A task list after a tool call of Claude, from what the tool answered: whole lists and single changes alike.
pub fn plan_after(plan: &mut Vec<Value>, r: &Value) -> bool {
    if let Some(l) = r["newTodos"].as_array() {
        *plan = l.iter().enumerate().map(|(n, t)| json!({"id": n.to_string(), "text": t["content"], "st": mark(t["status"].as_str().unwrap_or(""))})).collect();
    } else if let (Some(id), Some(t)) = (r["task"]["id"].as_str(), r["task"]["subject"].as_str()) {
        if plan.iter().any(|p| p["id"] == id) { return false }
        plan.push(json!({"id": id, "text": t, "st": "todo"}));
    } else if let (Some(id), Some(st)) = (r["taskId"].as_str(), r["statusChange"]["to"].as_str()) {
        if st == "deleted" { plan.retain(|p| p["id"] != id) } else if let Some(p) = plan.iter_mut().find(|p| p["id"] == id) { p["st"] = mark(st).into() }
    } else { return false }
    true
}
pub fn plan_codex(steps: &Value) -> Vec<Value> {
    steps.as_array().into_iter().flatten().enumerate().map(|(n, t)| json!({"id": n.to_string(), "text": t["step"], "st": mark(t["status"].as_str().unwrap_or(""))})).collect()
}

/// A sub-agent's own words, without the frame Claude Code puts around them for the main one.
pub fn report(s: &str) -> String {
    let Some((_, t)) = s.split_once("The report follows:\n") else { return s.into() };
    let t = t.rsplit_once("\nagentId: ").map_or(t, |x| x.0);
    t.lines().map(|l| l.strip_prefix("  ").unwrap_or(l)).collect::<Vec<_>>().join("\n")
}

/// What a tool answered, put on its item. `whole`: Claude's own record of the result.
pub fn answered(t: &mut Value, b: &Value, whole: &Value) {
    let own = if t["icon"] == "agent" { whole["content"].as_array().map(|_| result_text(&whole["content"])).filter(|s| !s.is_empty()) } else { None };
    t["out"] = own.unwrap_or_else(|| report(&result_text(&b["content"]))).into();
    t["st"] = if b["is_error"] == true { "error" } else { "ok" }.into();
    // What really changed: one edit may hit twelve places, and a file written anew differs in three lines.
    if let Some(l) = whole["structuredPatch"].as_array().filter(|l| !l.is_empty() && t["icon"] == "edit") {
        let patch: String = l.iter().map(|h| format!("@@ -{},{} +{},{} @@\n{}\n", h["oldStart"], h["oldLines"], h["newStart"], h["newLines"], h["lines"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n"))).collect();
        let path = t["path"].as_str().unwrap_or("").to_owned();
        Edit::of(&path, [git::rows(&patch)]).put(t);
    }
    if let Some(a) = whole["answers"].as_object().filter(|a| !a.is_empty()) {
        t["detail"] = a.iter().map(|(q, a)| format!("{q}\n→ {}", a.as_str().map_or_else(|| a.to_string(), str::to_owned))).collect::<Vec<_>>().join("\n\n").into();
        t["out"] = "".into();
    }
    // Only tells the agent that it may begin.
    if t["md"] == true { t["out"] = "".into(); }
    let read = t["path"].as_str().filter(|p| t["icon"] == "file" && attach::is_image(p)).map(|p| vec![p.to_owned()]);
    let pics = read.unwrap_or_else(|| pictures(&b["content"]));
    if !pics.is_empty() { t["pics"] = pics.into(); }
}

/// The text of a tool result: a string, or blocks.
pub fn result_text(c: &Value) -> String {
    let s = match c {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(|b| b["text"].as_str().unwrap_or(if b["type"] == "image" { attach::PICTURE } else { "" })).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    };
    clip_middle(s.trim_end())
}

/// A word of a shell without the quotes around it; those inside are the command's own.
fn unquoted(s: &str) -> String {
    let inside = |q: char| s.strip_prefix(q).and_then(|s| s.strip_suffix(q));
    match (inside('\''), inside('"')) {
        (Some(s), _) => s.replace(r"'\''", "'").replace(r#"'"'"'"#, "'"),
        (_, Some(s)) => s.replace(r#"\""#, "\"").replace(r"\$", "$"),
        _ => s.into(),
    }
}
/// A Codex item as a tool, or None when it isn't one.
pub fn codex(i: &Value, cwd: &str) -> Option<Value> {
    let s = |k: &str| i[k].as_str().unwrap_or("");
    let bad = |st: &str| matches!(st, "failed" | "declined");
    let st = if bad(s("status")) { "error" } else if s("status") == "inProgress" { "run" } else { "ok" };
    let mut v = match s("type") {
        "commandExecution" => {
            // `/bin/zsh -lc '…'` is Codex's wrapper, not the command.
            let c = s("command");
            let c = &c.split_once(" -lc ").map_or_else(|| c.to_owned(), |x| unquoted(x.1));
            json!({"icon": "terminal", "title": clip(c.lines().next().unwrap_or(""), 120), "detail": clip(c, 4000), "out": clip_middle(s("aggregatedOutput").trim_end()), "job": i["processId"]})
        }
        "fileChange" => {
            let ch: Vec<&Value> = i["changes"].as_array().into_iter().flatten().collect();
            let name = |c: &&Value| short(c["path"].as_str().unwrap_or(""), cwd);
            let mut e = Edit { rows: vec![], files: vec![] };
            for c in &ch {
                if ch.len() > 1 { e.rows.push(json!({"k": "h", "s": name(c)})); }
                let d = c["diff"].as_str().unwrap_or("");
                let one = if d.contains("@@ -") { git::rows(d) } else if c["kind"]["type"] == "delete" { git::text_rows(d, "") } else { git::text_rows("", d) };
                let one = Edit::of(c["path"].as_str().unwrap_or(""), [one]);
                e.rows.extend(one.rows);
                e.files.extend(one.files);
            }
            let title = match ch.as_slice() { [one] => format!("Правка {}", name(one)), _ => format!("Правка файлов: {}", ch.len()) };
            e.with(title, ch.first().and_then(|c| c["path"].as_str()).unwrap_or(""))
        }
        "mcpToolCall" => json!({"icon": "tool", "title": format!("{} · {}", s("server"), s("tool")), "detail": clip(&serde_json::to_string_pretty(&i["arguments"]).unwrap_or_default(), 2000), "out": result_text(&i["result"]["content"]), "pics": pictures(&i["result"]["content"])}),
        "webSearch" => json!({"icon": "globe", "title": clip(&format!("Поиск в сети: {}", s("query")), 160)}),
        "plan" => json!({"icon": "list", "title": "План", "md": true, "detail": s("text")}),
        "collabAgentToolCall" => match s("tool") {
            "spawnAgent" => json!({"icon": "agent", "title": clip(&format!("Субагент: {}", s("prompt").lines().next().unwrap_or("")), 160), "detail": clip(s("prompt"), 4000)}),
            "sendInput" | "sendMessage" | "followupTask" => json!({"icon": "agent", "title": "Сообщение субагенту", "detail": clip(s("prompt"), 4000)}),
            _ => return None,
        },
        "subAgentActivity" if s("kind") == "started" => json!({"icon": "agent", "title": format!("Субагент: {}", s("agentPath").rsplit('/').next().unwrap_or("").replace('_', " "))}),
        "imageView" => json!({"icon": "file", "title": format!("Просмотр {}", short(s("path"), cwd)), "path": s("path"), "pics": [s("path")]}),
        "imageGeneration" => json!({"icon": "image", "title": "Картинка", "detail": clip(s("revisedPrompt"), 2000), "pics": i["savedPath"].as_str().into_iter().collect::<Vec<_>>()}),
        _ => return None,
    };
    v["st"] = st.into();
    Some(v)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_task_list_follows_what_the_tools_answer() {
        let mut p = vec![];
        assert!(plan_after(&mut p, &json!({"task": {"id": "1", "subject": "a"}})) && plan_after(&mut p, &json!({"task": {"id": "2", "subject": "b"}})));
        assert!(plan_after(&mut p, &json!({"taskId": "1", "statusChange": {"from": "pending", "to": "in_progress"}})));
        assert_eq!(p, [json!({"id": "1", "text": "a", "st": "now"}), json!({"id": "2", "text": "b", "st": "todo"})]);
        plan_after(&mut p, &json!({"taskId": "1", "statusChange": {"to": "deleted"}}));
        assert!(p.len() == 1 && !plan_after(&mut p, &json!({"stdout": ""})));
        plan_after(&mut p, &json!({"newTodos": [{"content": "x", "status": "completed"}]}));
        assert_eq!(p, [json!({"id": "0", "text": "x", "st": "done"})]);
    }
    #[test]
    fn a_report_loses_its_frame() {
        assert_eq!(report("  <x>\n[Subagent hand-back] … The report follows:\n  a\n    b\nagentId: 1 (use)\n<usage>"), "a\n  b");
        assert_eq!(report("plain"), "plain");
    }
    #[test]
    fn codex_wrapper_is_not_the_command() {
        let v = codex(&json!({"type": "commandExecution", "command": "/bin/zsh -lc 'ls -la'", "status": "completed", "aggregatedOutput": "a\n"}), "/r").unwrap();
        assert_eq!((v["title"].as_str(), v["st"].as_str(), v["out"].as_str()), (Some("ls -la"), Some("ok"), Some("a")));
        let of = |c: &str| codex(&json!({"type": "commandExecution", "command": c}), "/r").unwrap()["title"].as_str().unwrap().to_owned();
        assert_eq!(of(r#"/bin/zsh -lc 'echo "a"'"#), r#"echo "a""#);
        assert_eq!(of(r#"/bin/zsh -lc 'it'\''s'"#), "it's");
        assert_eq!(of(r#"/bin/zsh -lc "echo 'a' \"b\"""#), r#"echo 'a' "b""#);
        assert_eq!(of("ls 'a b'"), "ls 'a b'");
    }
    #[test]
    fn an_edit_becomes_a_diff_with_a_short_path() {
        let v = claude("Edit", &json!({"file_path": "/r/src/a.rs", "old_string": "a\nb\n", "new_string": "a\nc\n"}), "/r");
        assert_eq!(v["title"], "Правка src/a.rs");
        assert_eq!((v["diff"].as_array().unwrap().len(), &v["files"]), (4, &json!([{"path": "/r/src/a.rs", "add": 1, "del": 1}])));
    }
    #[test]
    fn each_file_is_counted_whole_and_as_it_really_changed() {
        let v = codex(&json!({"type": "fileChange", "changes": [{"path": "/r/a", "kind": {"type": "add"}, "diff": "x\n".repeat(1000)}, {"path": "/r/b", "kind": {"type": "update"}, "diff": "@@ -1,1 +1,2 @@\n-a\n+b\n+c\n"}]}), "/r").unwrap();
        assert_eq!(v["files"], json!([{"path": "/r/a", "add": 1000, "del": 0}, {"path": "/r/b", "add": 2, "del": 1}]));
        assert!(v["diff"].as_array().unwrap().len() <= 600);
        let mut v = claude("Write", &json!({"file_path": "/r/a", "content": "1\n2\n3\n"}), "/r");
        answered(&mut v, &json!({"content": "ok"}), &json!({"structuredPatch": [{"oldStart": 2, "oldLines": 1, "newStart": 2, "newLines": 1, "lines": ["-x", "+2"]}]}));
        assert_eq!((&v["files"][0]["add"], &v["files"][0]["del"], &v["diff"][1]["o"]), (&json!(1), &json!(1), &json!(2)));
    }
    #[test]
    fn a_long_output_keeps_its_end_and_an_answer_stays_readable() {
        let s = clip_middle(&format!("{}FAILED", "ok line\n".repeat(5000)));
        assert!(s.starts_with("ok line\n") && s.ends_with("\nFAILED") && s.contains("\n… пропущено знаков: ") && s.chars().count() < 12_100);
        assert_eq!(clip_middle("a"), "a");
        let mut q = claude("AskUserQuestion", &json!({"questions": [{"question": "Какой?", "options": []}]}), "/r");
        answered(&mut q, &json!({"content": "User has answered"}), &json!({"answers": {"Какой?": "Второй"}}));
        assert_eq!((q["title"].as_str(), q["detail"].as_str(), q["out"].as_str()), (Some("Вопрос: Какой?"), Some("Какой?\n→ Второй"), Some("")));
        assert_eq!(claude("ExitPlanMode", &json!({"plan": "# Раз"}), "/r")["detail"], "# Раз");
    }
}
