//! What a tool call looks like, the same for every agent.
use crate::git::text_rows;
use serde_json::{Value, json};

pub fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max { s.into() } else { s.chars().take(max).chain(['…']).collect() }
}
fn short(path: &str, cwd: &str) -> String {
    path.strip_prefix(cwd).map(|p| p.trim_start_matches('/')).filter(|p| !p.is_empty()).unwrap_or(path).into()
}

/// {icon, title, detail?, path?, diff?} for a Claude Code tool.
pub fn claude(name: &str, i: &Value, cwd: &str) -> Value {
    let s = |k: &str| i[k].as_str().unwrap_or("");
    let path = [s("file_path"), s("notebook_path"), s("path")].into_iter().find(|p| !p.is_empty()).unwrap_or("");
    let p = short(path, cwd);
    match name {
        "Bash" => json!({"icon": "terminal", "title": clip(if s("description").is_empty() { s("command") } else { s("description") }, 120), "detail": clip(s("command"), 4000)}),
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
        "Skill" => json!({"icon": "tool", "title": format!("Скилл {}", s("skill"))}),
        "TodoWrite" => {
            let list: Vec<String> = i["todos"].as_array().into_iter().flatten().map(|t| format!("{} {}", if t["status"] == "completed" { "✓" } else if t["status"] == "in_progress" { "→" } else { "·" }, t["content"].as_str().unwrap_or(""))).collect();
            json!({"icon": "list", "title": "План", "detail": list.join("\n")})
        }
        _ => {
            let title = name.strip_prefix("mcp__").map(|n| n.replace("__", " · ")).unwrap_or_else(|| name.into());
            json!({"icon": "tool", "title": title, "detail": if i.as_object().is_some_and(|o| !o.is_empty()) { clip(&serde_json::to_string_pretty(i).unwrap_or_default(), 2000) } else { String::new() }})
        }
    }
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
            json!({"icon": "terminal", "title": clip(c.lines().next().unwrap_or(""), 120), "detail": clip(c, 4000), "out": clip(s("aggregatedOutput").trim_end(), 12_000)})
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
        "mcpToolCall" => json!({"icon": "tool", "title": format!("{} · {}", s("server"), s("tool")), "detail": clip(&serde_json::to_string_pretty(&i["arguments"]).unwrap_or_default(), 2000), "out": result_text(&i["result"]["content"])}),
        "webSearch" => json!({"icon": "globe", "title": clip(&format!("Поиск в сети: {}", s("query")), 160)}),
        "plan" => json!({"icon": "list", "title": "План", "detail": s("text")}),
        "collabAgentToolCall" => json!({"icon": "agent", "title": "Субагент", "detail": clip(s("prompt"), 2000)}),
        "imageView" => json!({"icon": "file", "title": format!("Просмотр {}", short(s("path"), cwd))}),
        "contextCompaction" => json!({"icon": "tool", "title": "Контекст сжат"}),
        _ => return None,
    };
    v["st"] = st.into();
    Some(v)
}

#[cfg(test)]
mod tests {
    use super::*;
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
