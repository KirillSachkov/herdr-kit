use crate::{codex, history};
use serde_json::{Value, json};
use std::{collections::HashMap, fs::File, io::{BufRead, BufReader}, path::Path};

/// Local midnights from the window, expressed in UTC like the session timestamps.
pub fn week(days: Vec<String>, since: u64) -> anyhow::Result<Value> {
    anyhow::ensure!(days.len() == 8 && days.windows(2).all(|w| w[0] < w[1]));
    Ok(json!({
        "claude": count(&history::projects_dir(), &days, since, true),
        "codex": count(&codex::dir().join("sessions"), &days, since, false)
    }))
}

fn count(root: &Path, days: &[String], since: u64, claude: bool) -> [u64; 7] {
    let mut totals = [0u64; 7];
    let mut messages = HashMap::new();
    let files = ignore::WalkBuilder::new(root).standard_filters(false).build();
    for entry in files.flatten() {
        let path = entry.path();
        if !entry.file_type().is_some_and(|t| t.is_file()) || !path.extension().is_some_and(|e| e == "jsonl") { continue }
        if entry.metadata().ok().and_then(|m| m.modified().ok()).is_some_and(|t| history::ms(t) < since) { continue }
        let Ok(file) = File::open(path) else { continue };
        let mut previous = 0;
        let mut reader = BufReader::new(file);
        let mut line = Vec::new();
        loop {
            line.clear();
            if !matches!(reader.read_until(b'\n', &mut line), Ok(n) if n > 0) { break }
            let needle = if claude { b"\"usage\"".as_slice() } else { b"\"token_count\"" };
            if !line.windows(needle.len()).any(|s| s == needle) { continue }
            let Ok(v) = serde_json::from_slice::<Value>(&line) else { continue };
            let Some(ts) = v["timestamp"].as_str().and_then(|s| s.get(..19)) else { continue };
            let index = days.partition_point(|d| d.as_str() <= ts);
            let tokens = if claude {
                let m = &v["message"];
                let Some(id) = m["id"].as_str() else { continue };
                if v["type"] != "assistant" || !(1..=7).contains(&index) { continue }
                let u = &m["usage"];
                let n = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]
                    .iter().fold(0u64, |sum, k| sum.saturating_add(u[*k].as_u64().unwrap_or(0)));
                // A message can have a record per content block.
                let old = messages.entry(id.to_owned()).or_insert(0);
                let delta = n.saturating_sub(*old);
                *old = n.max(*old);
                delta
            } else {
                let p = &v["payload"];
                if v["type"] != "event_msg" || p["type"] != "token_count" { continue }
                // Rate limit updates may repeat the last token count.
                let Some(total) = p["info"]["total_token_usage"]["total_tokens"].as_u64() else { continue };
                let delta = total.saturating_sub(previous);
                previous = total;
                delta
            };
            if (1..=7).contains(&index) {
                totals[index - 1] = totals[index - 1].saturating_add(tokens);
            }
        }
    }
    totals
}

#[test]
fn repeats_and_midnight() {
    let dir = tempfile::tempdir().unwrap();
    let days = (1..=8).map(|d| format!("2026-01-0{d}T00:00:00")).collect::<Vec<_>>();
    let mut rows = vec![];
    for (timestamp, total) in [("2025-12-31T23:59:00Z", 50), ("2026-01-01T00:00:00Z", 70), ("2026-01-02T00:00:00Z", 70), ("2026-01-07T23:59:59Z", 90)] {
        rows.push(json!({"timestamp":timestamp,"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":total}}}}).to_string());
    }
    let message = json!({"timestamp":"2026-01-02T00:00:00Z","type":"assistant","message":{"id":"m","usage":{"input_tokens":3,"output_tokens":5,"cache_read_input_tokens":9}}});
    std::fs::write(dir.path().join("shop.jsonl"), format!("{}\n{message}\n{message}\n{{", rows.join("\n"))).unwrap();
    assert_eq!(count(dir.path(), &days, 0, true), [0,17,0,0,0,0,0]);
    assert_eq!(count(dir.path(), &days, 0, false), [20,0,0,0,0,0,20]);
}
