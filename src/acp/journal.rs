//! What was said in a session of an ACP agent, as the chat showed it. The agents keep it each in its own way, and some give it to nobody;
//! with this a thread opens at once and without its agent. A line is an item; one written again takes the place of the first.
use crate::agent::Past;
use serde_json::{Value, json};
use std::{io::Write, path::PathBuf};

/// How much of the end is read to be shown.
const END: usize = 1500;
const PLAN: &str = "\0plan";

pub fn dir(agent: &str) -> PathBuf { crate::state_dir().join("acp").join(agent) }
fn file(agent: &str, session: &str) -> PathBuf {
    use std::hash::{DefaultHasher, Hash, Hasher};
    // A name of a session is the agent's to choose.
    let plain: String = session.chars().take(100).map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    let name = if plain == session { plain } else { let mut h = DefaultHasher::new(); session.hash(&mut h); format!("{plain}-{:08x}", h.finish() as u32) };
    dir(agent).join(format!("{name}.jsonl"))
}
pub fn has(agent: &str, session: &str) -> bool { file(agent, session).exists() }
/// An error is told by the chat itself, and which part of a chat it was isn't the session's to know.
pub fn add<'a>(agent: &str, session: &str, items: impl Iterator<Item = &'a Value>, plan: Option<&[Value]>) {
    let mut out = String::new();
    for i in items.filter(|i| i["kind"] != "error") {
        let mut i = i.clone();
        if let Some(o) = i.as_object_mut() { o.remove("leg"); }
        out += &format!("{i}\n");
    }
    if let Some(p) = plan { out += &format!("{}\n", json!({"id": PLAN, "plan": p})); }
    if out.is_empty() { return }
    let to = file(agent, session);
    let mut options = std::fs::OpenOptions::new();
    #[cfg(unix)] { use std::os::unix::fs::OpenOptionsExt; options.mode(0o600); }
    let done = std::fs::create_dir_all(dir(agent)).and_then(|_| options.append(true).create(true).open(&to)).and_then(|mut f| f.write_all(out.as_bytes()));
    if let Err(e) = done { eprintln!("{}: {e}", to.display()); }
}
/// None: nothing is known of this session here.
pub fn read(agent: &str, session: &str, whole: bool) -> Option<Past> {
    let bytes = std::fs::read(file(agent, session)).ok()?;
    let (mut items, mut at, mut plan) = (Vec::<Value>::new(), std::collections::HashMap::<String, usize>::new(), vec![]);
    // The last line may be cut by the end of the daemon.
    for mut v in bytes.split(|b| *b == b'\n').filter_map(|l| serde_json::from_slice::<Value>(l).ok()) {
        let id = v["id"].as_str().unwrap_or("").to_owned();
        if id == PLAN { plan = v["plan"].as_array_mut().map(std::mem::take).unwrap_or_default(); continue }
        // Nobody finished it.
        if v["tool"]["st"] == "run" { v["tool"]["st"] = "stopped".into(); }
        match at.get(&id) { Some(n) => items[*n] = v, None => { at.insert(id, items.len()); items.push(v); } }
    }
    let cut = !whole && items.len() > END;
    if cut { items.drain(..items.len() - END); }
    if plan.iter().all(|p| p["st"] == "done") { plan.clear(); }
    Some(Past { items, plan, cut })
}
pub fn copy(agent: &str, from: &str, to: &str) { let _ = std::fs::copy(file(agent, from), file(agent, to)); }
/// A terminal went on with it: what it said there is still to be read.
pub fn away(agent: &str, session: &str, on: bool) {
    let mark = file(agent, session).with_extension("away");
    let _ = if on { std::fs::create_dir_all(dir(agent)).and_then(|_| std::fs::write(mark, "")) } else { std::fs::remove_file(mark) };
}
pub fn is_away(agent: &str, session: &str) -> bool { file(agent, session).with_extension("away").exists() }

/// What a session told anew has after the last message known here. None: that message isn't in it.
pub fn later(known: &[Value], told: Vec<Value>) -> Option<Vec<Value>> {
    let user = |i: &&Value| i["kind"] == "user";
    let Some(last) = known.iter().rev().find(user) else { return Some(told) };
    let same = |a: &Value, b: &Value| a["text"].as_str().map(str::trim) == b["text"].as_str().map(str::trim);
    let n = told.iter().rposition(|i| i["kind"] == "user" && same(i, last))?;
    let next = told.iter().skip(n + 1).position(|i| i["kind"] == "user").map_or(told.len(), |x| n + 1 + x);
    Some(told.into_iter().skip(next).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn item(id: &str, kind: &str, text: &str) -> Value { json!({"id": id, "kind": kind, "text": text}) }
    #[test]
    fn a_session_is_read_as_it_was_shown() {
        let (a, s) = ("test", "ses/1 ü");
        let mut one = item("u", "user", "раз");
        one["leg"] = 2.into();
        add(a, s, [&one, &json!({"id": "t", "kind": "tool", "tool": {"st": "run"}})].into_iter(), None);
        add(a, s, [&item("m", "text", "ответ"), &item("e", "error", "беда")].into_iter(), Some(&[json!({"text": "x", "st": "now"})]));
        std::fs::OpenOptions::new().append(true).open(file(a, s)).unwrap().write_all(b"{\"id\":\"cut").unwrap();
        let p = read(a, s, false).unwrap();
        assert_eq!(p.items, [item("u", "user", "раз"), json!({"id": "t", "kind": "tool", "tool": {"st": "stopped"}}), item("m", "text", "ответ")]);
        assert_eq!((p.plan.len(), p.cut, has(a, "ses_1 _")), (1, false, false));
        assert!(read(a, "none", true).is_none());
        away(a, s, true);
        assert!(is_away(a, s));
        away(a, s, false);
        assert!(!is_away(a, s));
        let many: Vec<Value> = (0..END + 5).map(|n| item(&format!("i{n}"), "text", "")).collect();
        add(a, "big", many.iter(), None);
        assert_eq!([false, true].map(|w| { let p = read(a, "big", w).unwrap(); (p.items.len(), p.cut) }), [(END, true), (END + 5, false)]);
    }
    #[test]
    fn only_what_a_terminal_added_is_new() {
        let known = [item("1", "user", "раз"), item("2", "text", "а")];
        let told = || vec![item("x", "user", "раз "), item("y", "text", "а"), item("z", "user", "из терминала"), item("w", "text", "б")];
        assert_eq!(later(&known, told()).unwrap().len(), 2);
        assert_eq!(later(&known, told()[..2].to_vec()).unwrap().len(), 0);
        assert_eq!((later(&[], told()).unwrap().len(), later(&[item("1", "user", "другое")], told())), (4, None));
    }
}
