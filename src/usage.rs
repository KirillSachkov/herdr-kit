//! Plan limits, asked of the official CLIs: no keys or keychain are read here.
use crate::{claude, codex::Codex, history::ms, hub::Hub};
use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::{sync::Mutex, time::{Duration, SystemTime}};

pub struct Usage {
    last: Mutex<Value>,
    busy: tokio::sync::Mutex<()>,
    /// The key of a reset nobody has heard the end of.
    attempt: tokio::sync::Mutex<Option<String>>,
}

/// `plan`: the limit of the whole plan, not of one model.
fn window(name: &str, plan: bool, percent: &Value, resets: Value) -> Option<Value> {
    Some(json!({"name": name, "plan": plan, "percent": percent.as_f64()?, "resets": resets}))
}

fn claude_windows(r: &Value) -> Vec<Value> {
    let rl = &r["rate_limits"];
    if let Some(l) = rl["limits"].as_array().filter(|l| !l.is_empty()) {
        return l.iter().filter_map(|l| {
            let scope = l["scope"]["model"]["display_name"].as_str().or(l["scope"]["surface"].as_str());
            let (name, plan) = match (l["kind"].as_str()?, scope) { ("session", _) => (tr!("5h").into(), true), ("weekly_all", _) => (tr!("Week").into(), true), (_, Some(s)) => (s.to_owned(), false), (k, _) => (k.to_owned(), false) };
            window(&name, plan, &l["percent"], l["resets_at"].clone())
        }).collect();
    }
    [("five_hour", tr!("5h")), ("seven_day", tr!("Week"))].iter().filter_map(|(k, n)| window(n, true, &rl[k]["utilization"], rl[k]["resets_at"].clone())).collect()
}

fn codex_windows(r: &Value) -> Vec<Value> {
    let one = json!({"codex": r["rateLimits"]});
    let all = r["rateLimitsByLimitId"].as_object().filter(|m| !m.is_empty()).or(one.as_object());
    let mut out = vec![];
    for (id, s) in all.into_iter().flatten() {
        for w in [&s["primary"], &s["secondary"]] {
            let span = match w["windowDurationMins"].as_u64() { Some(m) if m >= 10_000 => tr!("Week").into(), Some(m) if m >= 1440 => tr!("{0}d", m / 1440), Some(m) => tr!("{0}h", m / 60), None => tr!("Limit").into() };
            let name = if id == "codex" { span } else { format!("{} · {span}", s["limitName"].as_str().unwrap_or(id)) };
            out.extend(window(&name, id == "codex", &w["usedPercent"], w["resetsAt"].as_u64().map_or(Value::Null, |t| (t * 1000).into())));
        }
    }
    out
}

/// Resets the person may use when they like. null: this Codex or this plan doesn't tell of them.
fn codex_resets(r: &Value) -> Value {
    let c = &r["rateLimitResetCredits"];
    let Some(count) = c["availableCount"].as_u64() else { return Value::Null };
    let until = c["credits"].as_array().into_iter().flatten().filter(|x| x["status"] == "available").filter_map(|x| x["expiresAt"].as_u64()).min();
    json!({"count": count, "until": until.map(|t| t * 1000)})
}
fn codex_part(r: &Value, now: u64) -> Value {
    json!({"windows": codex_windows(r), "resets": codex_resets(r), "at": now})
}
/// How much of the plan is used, all its windows together.
fn spent(part: &Value) -> f64 {
    part["windows"].as_array().into_iter().flatten().filter(|w| w["plan"] == true).filter_map(|w| w["percent"].as_f64()).sum()
}

/// The last numbers, so a new window shows them at once.
fn cache() -> std::path::PathBuf {
    crate::state_dir().join("usage.json")
}

impl Usage {
    pub fn new() -> Self {
        Self { last: Mutex::new(std::fs::read_to_string(cache()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!({"at": 0, "claude": null, "codex": null}))), busy: Default::default(), attempt: Default::default() }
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
        let make = |r: Result<Value>, f: fn(&Value, u64) -> Value, k: &str| match r {
            Ok(v) => f(&v, now),
            Err(e) => { let mut o = if old[k].is_object() { old[k].clone() } else { json!({"windows": []}) }; o["error"] = e.to_string().into(); o }
        };
        let v = json!({"at": now, "claude": make(a, |v, now| json!({"windows": claude_windows(v), "at": now}), "claude"), "codex": make(b, codex_part, "codex")});
        self.tell(hub, v)
    }
    fn tell(&self, hub: &Hub, v: Value) -> Value {
        *self.last.lock().unwrap() = v.clone();
        let _ = crate::cache::write(&cache(), v.to_string());
        hub.publish("usage", Some("all"), v.clone());
        v
    }
    /// Uses one reset of Codex and says how it ended, in the words of its protocol. Until that is known the next try goes under the same key, so it can't use up a second one.
    pub async fn reset(&self, codex: &Codex, hub: &Hub) -> Result<Value> {
        let Ok(mut attempt) = self.attempt.try_lock() else { bail!(said!("A reset is already being used")) };
        let key = attempt.get_or_insert_with(|| uuid::Uuid::new_v4().to_string()).clone();
        let end = codex.reset(&key).await?;
        *attempt = None;
        let _one = self.busy.lock().await;
        let mut v = self.last();
        let before = spent(&v["codex"]);
        // The new numbers may come a moment later than the answer.
        for n in 0..if end == "reset" { 5 } else { 1 } {
            if n > 0 { tokio::time::sleep(Duration::from_millis(400)).await }
            let Ok(r) = codex.limits().await else { continue };
            v["codex"] = codex_part(&r, ms(SystemTime::now()));
            if spent(&v["codex"]) < before { break }
        }
        self.tell(hub, v);
        Ok(json!(end))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn both_shapes_become_windows() {
        let c = claude_windows(&json!({"rate_limits": {"limits": [{"kind": "session", "percent": 15, "resets_at": "x"}, {"kind": "weekly_scoped", "percent": 3, "scope": {"model": {"display_name": "Fable"}}}]}}));
        assert_eq!((c[0]["name"].as_str(), c[1]["name"].as_str()), (Some("5h"), Some("Fable")));
        let x = codex_windows(&json!({"rateLimits": {"primary": {"usedPercent": 7, "windowDurationMins": 10080, "resetsAt": 5}, "secondary": null}}));
        assert_eq!(x, [json!({"name": "Week", "plan": true, "percent": 7.0, "resets": 5000})]);
    }
    #[test]
    fn resets_are_counted_and_the_first_to_go_is_named() {
        let credit = |status: &str, until: Value| json!({"id": "c", "status": status, "expiresAt": until});
        let r = json!({"rateLimitResetCredits": {"availableCount": 3, "credits": [credit("available", json!(9)), credit("available", json!(7)), credit("redeemed", json!(2)), credit("available", Value::Null)]}});
        assert_eq!(codex_resets(&r), json!({"count": 3, "until": 7000}));
        assert_eq!(codex_resets(&json!({"rateLimitResetCredits": {"availableCount": 0, "credits": null}})), json!({"count": 0, "until": null}));
        assert_eq!(codex_resets(&json!({"rateLimitResetCredits": null})), Value::Null);
    }
}
