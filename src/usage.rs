//! Plan limits, asked of the official CLIs: no keys or keychain are read here.
use crate::{claude, codex::Codex, history::ms, hub::Hub};
use anyhow::Result;
use serde_json::{Value, json};
use std::{sync::Mutex, time::SystemTime};

pub struct Usage {
    last: Mutex<Value>,
    busy: tokio::sync::Mutex<()>,
}

fn window(name: &str, percent: &Value, resets: Value) -> Option<Value> {
    Some(json!({"name": name, "percent": percent.as_f64()?, "resets": resets}))
}

fn claude_windows(r: &Value) -> Vec<Value> {
    let rl = &r["rate_limits"];
    if let Some(l) = rl["limits"].as_array().filter(|l| !l.is_empty()) {
        return l.iter().filter_map(|l| {
            let scope = l["scope"]["model"]["display_name"].as_str().or(l["scope"]["surface"].as_str());
            let name = match (l["kind"].as_str()?, scope) { ("session", _) => "5 ч", ("weekly_all", _) => "Неделя", (_, Some(s)) => s, (k, _) => k };
            window(name, &l["percent"], l["resets_at"].clone())
        }).collect();
    }
    [("five_hour", "5 ч"), ("seven_day", "Неделя")].iter().filter_map(|(k, n)| window(n, &rl[k]["utilization"], rl[k]["resets_at"].clone())).collect()
}

fn codex_windows(r: &Value) -> Vec<Value> {
    let one = json!({"codex": r["rateLimits"]});
    let all = r["rateLimitsByLimitId"].as_object().filter(|m| !m.is_empty()).or(one.as_object());
    let mut out = vec![];
    for (id, s) in all.into_iter().flatten() {
        for w in [&s["primary"], &s["secondary"]] {
            let span = match w["windowDurationMins"].as_u64() { Some(m) if m >= 10_000 => "Неделя".to_owned(), Some(m) if m >= 1440 => format!("{} дн", m / 1440), Some(m) => format!("{} ч", m / 60), None => "Лимит".into() };
            let name = if id == "codex" { span } else { format!("{} · {span}", s["limitName"].as_str().unwrap_or(id)) };
            out.extend(window(&name, &w["usedPercent"], w["resetsAt"].as_u64().map_or(Value::Null, |t| (t * 1000).into())));
        }
    }
    out
}

/// The last numbers, so a new window shows them at once.
fn cache() -> std::path::PathBuf {
    crate::state_dir().join("usage.json")
}

impl Usage {
    pub fn new() -> Self {
        Self { last: Mutex::new(std::fs::read_to_string(cache()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!({"at": 0, "claude": null, "codex": null}))), busy: Default::default() }
    }
    pub fn last(&self) -> Value {
        self.last.lock().unwrap().clone()
    }
    /// Fresh numbers at most every `age` ms; a failed read keeps the old ones and says so.
    pub async fn read(&self, codex: &Codex, hub: &Hub, age: u64) -> Value {
        let _one = self.busy.lock().await;
        let old = self.last();
        let now = ms(SystemTime::now());
        if now.saturating_sub(old["at"].as_u64().unwrap_or(0)) < age {
            return old;
        }
        let (a, b) = tokio::join!(claude::limits(), codex.limits());
        let make = |r: Result<Value>, f: fn(&Value) -> Vec<Value>, k: &str| match r {
            Ok(v) => json!({"windows": f(&v), "at": now}),
            Err(e) => { let mut o = if old[k].is_object() { old[k].clone() } else { json!({"windows": []}) }; o["error"] = e.to_string().into(); o }
        };
        let v = json!({"at": now, "claude": make(a, claude_windows, "claude"), "codex": make(b, codex_windows, "codex")});
        *self.last.lock().unwrap() = v.clone();
        let _ = crate::cache::write(&cache(), v.to_string());
        hub.publish("usage", Some("all"), v.clone());
        v
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn both_shapes_become_windows() {
        let c = claude_windows(&json!({"rate_limits": {"limits": [{"kind": "session", "percent": 15, "resets_at": "x"}, {"kind": "weekly_scoped", "percent": 3, "scope": {"model": {"display_name": "Fable"}}}]}}));
        assert_eq!((c[0]["name"].as_str(), c[1]["name"].as_str()), (Some("5 ч"), Some("Fable")));
        let x = codex_windows(&json!({"rateLimits": {"primary": {"usedPercent": 7, "windowDurationMins": 10080, "resetsAt": 5}, "secondary": null}}));
        assert_eq!(x, [json!({"name": "Неделя", "percent": 7.0, "resets": 5000})]);
    }
}
