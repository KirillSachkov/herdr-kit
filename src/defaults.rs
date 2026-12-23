//! What a chat starts with when nothing is chosen in it: the person's own agent settings.
use serde_json::{Value, json};

/// Top-level `key = "value"` of a TOML file; tables start at the first `[`.
fn toml(s: &str, key: &str) -> Option<String> {
    s.lines().take_while(|l| !l.trim_start().starts_with('[')).find_map(|l| {
        let (k, v) = l.split_once('=')?;
        (k.trim() == key).then(|| v.split('#').next().unwrap_or("").trim().trim_matches(['"', '\'']).to_owned())
    })
}

fn codex(s: &str) -> Value {
    let mode = match (toml(s, "approval_policy").as_deref(), toml(s, "sandbox_mode").as_deref()) {
        (Some("never"), Some("danger-full-access")) => Some("full"),
        (Some("untrusted"), _) => Some("ask"),
        (_, Some("read-only")) => Some("plan"),
        (_, Some("workspace-write")) => Some("edits"),
        _ => None,
    };
    json!({"model": toml(s, "model"), "effort": toml(s, "model_reasoning_effort"), "mode": mode})
}

fn claude(v: &Value) -> Value {
    let mode = match v["permissions"]["defaultMode"].as_str() {
        Some("bypassPermissions") => Some("full"),
        Some("acceptEdits") => Some("edits"),
        Some("plan") => Some("plan"),
        None | Some("default") => Some("ask"),
        _ => None,
    };
    json!({"model": v["model"], "effort": v["effortLevel"], "mode": mode})
}

pub fn read(agent: &str) -> Value {
    let text = |p: &str| std::fs::read_to_string(crate::home().join(p)).unwrap_or_default();
    match agent {
        "codex" => codex(&text(".codex/config.toml")),
        _ => claude(&serde_json::from_str(&text(".claude/settings.json")).unwrap_or(Value::Null)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_what_the_agents_are_set_to() {
        let v = codex("model = \"gpt\" # best\nsandbox_mode = \"danger-full-access\"\napproval_policy = 'never'\n[x]\nmodel_reasoning_effort = \"low\"\n");
        assert_eq!(v, json!({"model": "gpt", "effort": null, "mode": "full"}));
        assert_eq!(claude(&json!({"model": "opus", "permissions": {"defaultMode": "acceptEdits"}})), json!({"model": "opus", "effort": null, "mode": "edits"}));
    }
}
