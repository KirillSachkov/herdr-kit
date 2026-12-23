//! What a tool call looks like, the same for every agent.
use crate::git::text_rows;
use serde_json::{Value, json};

pub fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max { s.into() } else { s.chars().take(max).chain(['…']).collect() }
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
        "Edit" => json!({"icon": "edit", "title": format!("Правка {p}"), "path": path, "diff": text_rows(s("old_string"), s("new_string"))}),
        "MultiEdit" => {
            let diff: Vec<Value> = i["edits"].as_array().into_iter().flatten().flat_map(|e| text_rows(e["old_string"].as_str().unwrap_or(""), e["new_string"].as_str().unwrap_or(""))).collect();
            json!({"icon": "edit", "title": format!("Правка {p}"), "path": path, "diff": diff})
        }
        "Write" => json!({"icon": "edit", "title": format!("Запись {p}"), "path": path, "diff": text_rows("", s("content"))}),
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

/// Pictures in a tool's result, as files: a view draws only those.
pub fn pictures(c: &Value) -> Vec<String> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    c.as_array().into_iter().flatten().filter(|b| b["type"] == "image").take(8).filter_map(|b| {
        let (data, kind) = (b["source"]["data"].as_str().or(b["data"].as_str())?, b["source"]["media_type"].as_str().or(b["mimeType"].as_str()).unwrap_or("image/png"));
        let mut h = DefaultHasher::new();
        data.hash(&mut h);
        let to = crate::state_dir().join("shown").join(format!("{:016x}.{}", h.finish(), match kind { "image/jpeg" => "jpg", "image/gif" => "gif", "image/webp" => "webp", _ => "png" }));
        if !to.exists() {
            std::fs::create_dir_all(to.parent()?).ok()?;
            std::fs::write(&to, data_encoding::BASE64.decode(data.as_bytes()).ok()?).ok()?;
        }
        Some(to.to_string_lossy().into_owned())
    }).collect()
}

/// Text and files of a message a person sent, from this app or another: pictures another app kept inside the session become files.
pub fn message(text: &str, content: &Value) -> Value {
    let mut m = crate::attach::split(text);
    if m["files"].as_array().is_some_and(|f| f.iter().any(|f| f["image"] == true)) { return m }
    let mut found: Vec<String> = content.as_array().into_iter().flatten().filter_map(|b| if b["type"] == "localImage" { b["path"].as_str() } else { None }).filter(|p| crate::attach::is_image(p)).map(str::to_owned).collect();
    let inline: Vec<Value> = content.as_array().into_iter().flatten().filter_map(|b| {
        let (head, data) = b["url"].as_str().or(b["image_url"].as_str())?.strip_prefix("data:")?.split_once(";base64,")?;
        Some(json!({"type": "image", "data": data, "mimeType": head}))
    }).collect();
    found.extend(pictures(content));
    found.extend(pictures(&inline.into()));
    if found.is_empty() { return m }
    // Marks that stood for the pictures: "[Image #2]" and our own word for one.
    let own: Vec<&str> = m["text"].as_str().unwrap_or("").lines().filter(|l| l.trim() != "[изображение]").collect();
    let mut t = own.join("\n");
    for n in 1..=found.len().max(20) { t = t.replace(&format!("[Image #{n}] "), "").replace(&format!("[Image #{n}]"), ""); }
    m["text"] = t.trim().into();
    if let Some(f) = m["files"].as_array_mut() { f.splice(0..0, found.iter().map(|p| json!({"path": p, "name": "Картинка", "image": true}))); }
    m
}
/// Files made from pictures inside sessions come back when they're needed: old ones needn't stay.
pub fn tidy() {
    let old = std::time::Duration::from_secs(14 * 86_400);
    for f in std::fs::read_dir(crate::state_dir().join("shown")).into_iter().flatten().flatten() {
        if f.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|e| e > old)) { let _ = std::fs::remove_file(f.path()); }
    }
}

/// What a tool answered, put on its item. `whole`: Claude's own record of the result.
pub fn answered(t: &mut Value, b: &Value, whole: &Value) {
    let own = if t["icon"] == "agent" { whole["content"].as_array().map(|_| result_text(&whole["content"])).filter(|s| !s.is_empty()) } else { None };
    t["out"] = own.unwrap_or_else(|| report(&result_text(&b["content"]))).into();
    t["st"] = if b["is_error"] == true { "error" } else { "ok" }.into();
    let read = t["path"].as_str().filter(|p| t["icon"] == "file" && crate::attach::is_image(p)).map(|p| vec![p.to_owned()]);
    let pics = read.unwrap_or_else(|| pictures(&b["content"]));
    if !pics.is_empty() { t["pics"] = pics.into(); }
}

/// The text of a tool result: a string, or blocks.
pub fn result_text(c: &Value) -> String {
    let s = match c {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(|b| b["text"].as_str().unwrap_or(if b["type"] == "image" { "[изображение]" } else { "" })).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    };
    clip(s.trim_end(), 12_000)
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
            let c = c.split_once(" -lc ").map_or(c, |x| x.1).trim_matches(['\'', '"']);
            json!({"icon": "terminal", "title": clip(c.lines().next().unwrap_or(""), 120), "detail": clip(c, 4000), "out": clip(s("aggregatedOutput").trim_end(), 12_000), "job": i["processId"]})
        }
        "fileChange" => {
            let ch: Vec<&Value> = i["changes"].as_array().into_iter().flatten().collect();
            let name = |c: &&Value| short(c["path"].as_str().unwrap_or(""), cwd);
            let mut diff = vec![];
            for c in &ch {
                if ch.len() > 1 {
                    diff.push(json!({"k": "h", "s": name(c)}));
                }
                let d = c["diff"].as_str().unwrap_or("");
                diff.extend(if d.contains("@@ -") { crate::git::rows(d).0 } else if c["kind"]["type"] == "delete" { text_rows(d, "") } else { text_rows("", d) });
            }
            diff.truncate(600);
            let title = match ch.as_slice() { [one] => format!("Правка {}", name(one)), _ => format!("Правка файлов: {}", ch.len()) };
            json!({"icon": "edit", "title": title, "path": ch.first().map(|c| &c["path"]), "diff": diff})
        }
        "mcpToolCall" => json!({"icon": "tool", "title": format!("{} · {}", s("server"), s("tool")), "detail": clip(&serde_json::to_string_pretty(&i["arguments"]).unwrap_or_default(), 2000), "out": result_text(&i["result"]["content"]), "pics": pictures(&i["result"]["content"])}),
        "webSearch" => json!({"icon": "globe", "title": clip(&format!("Поиск в сети: {}", s("query")), 160)}),
        "plan" => json!({"icon": "list", "title": "План", "detail": s("text")}),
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
    }
    #[test]
    fn an_edit_becomes_a_diff_with_a_short_path() {
        let v = claude("Edit", &json!({"file_path": "/r/src/a.rs", "old_string": "a\nb\n", "new_string": "a\nc\n"}), "/r");
        assert_eq!(v["title"], "Правка src/a.rs");
        assert_eq!(v["diff"].as_array().unwrap().len(), 4);
    }
}
