//! A conversation as a view sees it: what was said, what goes on and what waits for the person. The same for every agent.
//! It only keeps itself in order; `Chat` tells the views, and the agents tell it what happens.
use crate::history::now;
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashMap};

pub struct Talk {
    /// idle | working | blocked
    status: &'static str,
    since: u64,
    items: Vec<Value>,
    /// Where each item is, by its id.
    at: HashMap<String, usize>,
    pub asks: Vec<Value>,
    /// (used, window) tokens
    pub ctx: Option<(u64, u64)>,
    /// The model that answers, when it isn't the chosen one.
    pub model: Option<String>,
    /// Codex: the turn that goes on.
    pub turn: Option<String>,
    /// Sub-agents and background commands at work: {id, item, kind: agent|shell, title, now, since, back, file?}
    jobs: Vec<Value>,
    /// The agent's task list: {id, text, st: todo|now|done}
    pub plan: Vec<Value>,
    /// What holds the answer up: {k: retry, n, max, until, why} | {k: compact}
    doing: Value,
    /// Messages for after this turn: {id, text, files}
    pub queue: Vec<Value>,
    /// Which turn this is: a late "stop" must not hit the next one.
    turns: u64,
    /// The person cut this turn short.
    pub stopped: bool,
    dirty: BTreeSet<usize>,
    news: News,
}
/// What `Chat` has to do about a change.
#[derive(Default, Clone, Copy, PartialEq, Debug)]
pub struct News {
    /// More than items changed.
    pub state: bool,
    /// A turn ended.
    pub over: bool,
    /// The agent has nothing left to do: the next message of the queue may go.
    pub next: bool,
}

pub fn problem(text: impl Into<String>) -> Value {
    json!({"text": text.into()})
}
fn some_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

impl Talk {
    pub fn new(since: u64) -> Self {
        Self { status: "idle", since, items: vec![], at: HashMap::new(), asks: vec![], ctx: None, model: None, turn: None, jobs: vec![], plan: vec![], doing: Value::Null, queue: vec![], turns: 0, stopped: false, dirty: BTreeSet::new(), news: News::default() }
    }
    pub fn status(&self) -> &'static str { self.status }
    pub fn idle(&self) -> bool { self.status == "idle" }
    pub fn turns(&self) -> u64 { self.turns }
    pub fn items(&self) -> &[Value] { &self.items }
    pub fn jobs(&self) -> &[Value] { &self.jobs }
    pub fn place(&self, id: &str) -> Option<usize> { self.at.get(id).copied() }
    pub fn item(&self, id: &str) -> Option<&Value> { self.at.get(id).map(|n| &self.items[*n]) }
    /// Nothing goes on and nothing waits: the agent may rest.
    pub fn quiet(&self) -> bool { self.idle() && self.jobs.is_empty() && self.queue.is_empty() && self.asks.is_empty() }
    /// The part of a chat's state that is told to the views.
    pub fn state(&self) -> Value {
        json!({"status": self.status, "since": self.since, "actual_model": self.model, "ctx": self.ctx, "asks": self.asks, "jobs": self.jobs, "plan": self.plan, "doing": self.doing, "queue": self.queue})
    }

    /// One line about it for a list: the question that waits, the step that goes on, or how the answer began.
    pub fn line(&self) -> String {
        let says = |i: &Value| i["text"].as_str().unwrap_or("").lines().map(|l| l.trim_start_matches(['#', '>', '-', '*', ' ']).replace("**", "").replace('`', "")).find(|l| l.chars().any(char::is_alphanumeric)).unwrap_or_default();
        let s = if let Some(a) = self.asks.first() {
            a["questions"][0]["text"].as_str().or(a["title"].as_str()).unwrap_or("").to_owned()
        } else if self.idle() {
            match self.items.last() {
                Some(e) if e["kind"] == "error" => says(e),
                // Asked last and not answered: there's nothing to tell.
                _ => self.items.iter().rev().take_while(|i| i["kind"] != "user").find(|i| i["kind"] == "text").map(says).unwrap_or_default(),
            }
        } else {
            match self.items.iter().rev().find(|i| i["tool"]["quiet"] != true) {
                Some(i) if i["tool"]["st"] == "run" => i["tool"]["title"].as_str().unwrap_or("").to_owned(),
                Some(i) if i["kind"] == "text" => "Пишет ответ".into(),
                _ => "Думает".into(),
            }
        };
        crate::tools::clip(&s, 140)
    }
    /// How the last turn ended: ok | error | stopped.
    pub fn end(&self) -> &'static str {
        if self.stopped { "stopped" } else if self.items.last().is_some_and(|i| i["kind"] == "error") { "error" } else { "ok" }
    }

    /// Items changed since they were last asked for.
    pub fn changes(&mut self) -> Vec<&Value> {
        std::mem::take(&mut self.dirty).into_iter().filter_map(|n| self.items.get(n)).collect()
    }
    pub fn dirty(&self) -> bool { !self.dirty.is_empty() }
    pub fn news(&mut self) -> News { std::mem::take(&mut self.news) }
    /// For the fields anyone may set.
    pub fn changed(&mut self) { self.news.state = true; }

    /// Adds or replaces an item. Its time is that of its beginning.
    pub fn put(&mut self, mut item: Value) {
        let id = item["id"].as_str().unwrap_or("").to_owned();
        let was = self.item(&id).map(|i| i["ts"].clone()).filter(|t| !t.is_null());
        if let Some(t) = was { item["ts"] = t } else if item["ts"].is_null() { item["ts"] = now().into() }
        let n = *self.at.entry(id).or_insert(self.items.len());
        if n < self.items.len() { self.items[n] = item } else { self.items.push(item) }
        self.dirty.insert(n);
    }
    /// Changes an item in place, if it's there.
    pub fn edit(&mut self, id: &str, f: impl FnOnce(&mut Value)) {
        if let Some(n) = self.place(id) {
            f(&mut self.items[n]);
            self.dirty.insert(n);
        }
    }
    pub fn append(&mut self, id: &str, kind: &str, delta: &str) {
        if self.place(id).is_none() { self.put(json!({"id": id, "kind": kind, "text": ""})); }
        self.edit(id, |v| if let Value::String(s) = &mut v["text"] { s.push_str(delta) });
    }
    pub fn note(&mut self, kind: &str, text: &str) {
        self.put(json!({"id": some_id(), "kind": kind, "text": text}));
    }

    pub fn set_status(&mut self, s: &'static str) {
        if self.status == s { return }
        if self.idle() { self.turns += 1; self.stopped = false; }
        (self.status, self.since) = (s, now());
        self.changed();
    }
    /// A message of the person, `{text, files}`. True: it joined a turn already going, so there is no place of its own to go back to.
    pub fn said(&mut self, id: &str, message: &Value) -> bool {
        let mid = !self.idle();
        if !mid && self.plan.iter().all(|p| p["st"] == "done") { self.plan.clear(); }
        self.put(json!({"id": id, "kind": "user", "text": message["text"], "files": message["files"], "mid": mid}));
        self.set_status("working");
        mid
    }
    /// A message for after this turn. False: there is no turn to wait for.
    pub fn wait(&mut self, message: Value) -> bool {
        if self.idle() { return false }
        self.queue.push(message);
        self.changed();
        true
    }
    pub fn waits(&self, id: &str) -> bool { self.queue.iter().any(|q| q["id"] == id) }
    pub fn unqueue(&mut self, id: &str) -> Option<Value> {
        let n = self.queue.iter().position(|q| q["id"] == id)?;
        self.changed();
        Some(self.queue.remove(n))
    }
    /// The agent has nothing left to do.
    pub fn next(&mut self) { self.news.next = true; }

    pub fn ask(&mut self, ask: Value) {
        self.asks.push(ask);
        self.set_status("blocked");
        self.changed();
    }
    /// An answered or withdrawn question; work goes on once none is left.
    pub fn unask(&mut self, id: &str) -> Option<Value> {
        let n = self.asks.iter().position(|a| a["id"] == id)?;
        let ask = self.asks.remove(n);
        if self.asks.is_empty() && self.status == "blocked" { self.set_status("working"); }
        self.changed();
        Some(ask)
    }
    pub fn doing(&mut self, v: Value) {
        if self.doing == v { return }
        self.doing = v;
        self.changed();
    }
    /// What held the answer up has passed.
    pub fn done_with(&mut self, k: &str) {
        if self.doing["k"] == k { self.doing(Value::Null) }
    }

    /// Work that may outlive its turn. It is told twice, in its row and in the list of what runs: only here, so they agree.
    pub fn job(&mut self, job: Value) {
        self.edit(job["item"].as_str().unwrap_or(""), |i| { i["tool"]["job"] = job["id"].clone(); i["tool"]["back"] = (job["back"] == true).into(); });
        self.jobs.retain(|j| j["id"] != job["id"]);
        self.jobs.push(job);
        self.changed();
    }
    pub fn job_edit(&mut self, id: &str, f: impl FnOnce(&mut Value)) {
        let Some(j) = self.jobs.iter_mut().find(|j| j["id"] == id) else { return };
        f(j);
        self.changed();
    }
    pub fn job_of(&self, item: &str) -> Option<&Value> { self.jobs.iter().find(|j| j["item"] == item) }
    /// It goes on after the turn.
    pub fn job_back(&mut self, id: &str) {
        self.job_edit(id, |j| j["back"] = true.into());
        let item = self.jobs.iter().find(|j| j["id"] == id).and_then(|j| j["item"].as_str().map(str::to_owned));
        if let Some(i) = item { self.edit(&i, |i| { i["tool"]["back"] = true.into(); i["tool"]["st"] = "run".into(); }); }
    }
    /// Off the list; its row is told by its result.
    pub fn job_end(&mut self, id: &str) -> Option<Value> {
        let n = self.jobs.iter().position(|j| j["id"] == id)?;
        self.changed();
        Some(self.jobs.remove(n))
    }
    /// Over in both places.
    pub fn job_over(&mut self, item: &str, st: &str, out: Option<String>) {
        if let Some(n) = self.jobs.iter().position(|j| j["item"] == item) { self.jobs.remove(n); self.changed(); }
        self.edit(item, |i| {
            (i["tool"]["back"], i["tool"]["st"], i["end"]) = (false.into(), st.into(), now().into());
            if let Some(o) = out { i["tool"]["out"] = o.into(); }
        });
    }
    /// A step of a sub-agent, shown inside its row.
    pub fn kid(&mut self, item: &str, kid: Value) {
        self.edit(item, |i| {
            let t = &mut i["tool"];
            if !t.is_object() { return }
            if t["kids"].is_null() { t["kids"] = json!([]); }
            let title = kid["title"].clone();
            let Some(l) = t["kids"].as_array_mut() else { return };
            let new = match l.iter_mut().find(|k| k["id"] == kid["id"]) { Some(k) => { *k = kid; false } None => { let says = kid["icon"] == "say"; l.push(kid); !says } };
            if l.len() > 100 { l.remove(0); }
            if new { t["steps"] = (t["steps"].as_u64().unwrap_or(0) + 1).into(); }
            t["now"] = title;
        });
    }

    pub fn done(&mut self, error: Option<Value>) {
        if let Some(mut e) = error {
            (e["id"], e["kind"]) = (some_id().into(), "error".into());
            self.put(e);
        }
        self.turn = None;
        self.asks.clear();
        self.doing = Value::Null;
        self.jobs.retain(|j| j["back"] == true);
        // Whatever still spins was cut off with the turn.
        for n in 0..self.items.len() {
            let t = &self.items[n]["tool"];
            if t["st"] == "run" && t["back"] != true { self.items[n]["tool"]["st"] = "stopped".into(); self.dirty.insert(n); }
        }
        // How long it took is told by its last item.
        if let Some(n) = self.items.len().checked_sub(1) { self.items[n]["end"] = now().into(); self.dirty.insert(n); }
        self.set_status("idle");
        self.changed();
        self.news.over = true;
    }
    /// The agent is gone and all it ran with it.
    pub fn gone(&mut self) {
        if self.jobs.is_empty() { return }
        self.jobs.clear();
        for (n, i) in self.items.iter_mut().enumerate().filter(|(_, i)| i["tool"]["back"] == true) {
            (i["tool"]["back"], i["tool"]["st"]) = (false.into(), "stopped".into());
            self.dirty.insert(n);
        }
        self.changed();
    }

    /// The whole of it, as the agent keeps it.
    pub fn load(&mut self, items: Vec<Value>, plan: Vec<Value>) {
        self.at = items.iter().enumerate().filter_map(|(n, v)| Some((v["id"].as_str()?.to_owned(), n))).collect();
        (self.items, self.plan) = (items, plan);
        self.dirty.clear();
    }
    /// Forgets an item and all after it.
    pub fn cut(&mut self, n: usize) {
        self.items.truncate(n);
        self.at.retain(|_, x| *x < n);
        self.dirty.retain(|x| *x < n);
        self.plan.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn row(id: &str) -> Value { json!({"id": id, "kind": "tool", "tool": {"title": id, "st": "run"}}) }
    fn ids(l: Vec<&Value>) -> Vec<String> { l.iter().map(|i| i["id"].as_str().unwrap().to_owned()).collect() }

    #[test]
    fn a_turn_from_the_message_to_its_end() {
        let mut t = Talk::new(0);
        assert!(!t.said("u", &json!({"text": "a", "files": []})) && t.turns() == 1);
        t.append("x", "text", "при");
        t.append("x", "text", "вет");
        t.put(row("r"));
        assert!(t.said("u2", &json!({"text": "b", "files": []})) && t.turns() == 1);
        assert_eq!((ids(t.changes()), t.dirty()), (["u", "x", "r", "u2"].map(str::to_owned).to_vec(), false));
        t.news();
        t.done(Some(problem("беда")));
        assert_eq!(t.news(), News { state: true, over: true, next: false });
        assert_eq!((t.item("x").unwrap()["text"].as_str(), t.item("r").unwrap()["tool"]["st"].as_str(), t.items().last().unwrap()["kind"].as_str()), (Some("привет"), Some("stopped"), Some("error")));
        assert!(t.items().last().unwrap()["end"].is_u64() && t.quiet());
    }
    #[test]
    fn work_that_outlives_its_turn_is_the_same_in_its_row_and_in_the_list() {
        let mut t = Talk::new(0);
        t.said("u", &json!({}));
        for id in ["a", "b"] { t.put(row(id)); t.job(json!({"id": format!("j{id}"), "item": id, "back": false})); }
        t.job_back("ja");
        t.done(None);
        assert_eq!((t.jobs().len(), t.job_of("a").unwrap()["back"].as_bool(), t.item("a").unwrap()["tool"]["st"].as_str(), t.item("b").unwrap()["tool"]["st"].as_str()), (1, Some(true), Some("run"), Some("stopped")));
        t.job_over("a", "ok", Some("всё".into()));
        assert_eq!((t.quiet(), t.item("a").unwrap()["tool"].clone()), (true, json!({"title": "a", "st": "ok", "job": "ja", "back": false, "out": "всё"})));
        t.job(json!({"id": "ja", "item": "a", "back": true}));
        t.gone();
        assert!(t.quiet() && t.item("a").unwrap()["tool"]["st"] == "stopped");
    }
    #[test]
    fn questions_hold_the_turn_until_the_last_one() {
        let mut t = Talk::new(0);
        t.said("u", &json!({}));
        t.ask(json!({"id": "1"}));
        t.ask(json!({"id": "2"}));
        assert!(t.unask("1").is_some() && t.status() == "blocked" && t.unask("1").is_none());
        t.unask("2");
        assert_eq!(t.status(), "working");
        // Late for the turn: nothing waits, so nothing begins.
        t.done(None);
        assert!(!t.wait(json!({"id": "q"})) && t.unask("2").is_none() && t.idle());
    }
    #[test]
    fn a_line_for_the_list_says_what_matters_now() {
        let mut t = Talk::new(0);
        t.said("u", &json!({"text": "сделай"}));
        assert_eq!(t.line(), "Думает");
        t.put(row("Чтение a.rs"));
        assert_eq!(t.line(), "Чтение a.rs");
        t.ask(json!({"id": "1", "title": "Запустить?", "questions": [{"text": "Какой цвет?"}]}));
        assert_eq!(t.line(), "Какой цвет?");
        t.unask("1");
        t.append("x", "text", "\n## **Готово:** `a.rs`\nещё");
        assert_eq!(t.line(), "Пишет ответ");
        t.done(None);
        assert_eq!((t.line().as_str(), t.end()), ("Готово: a.rs", "ok"));
        t.said("u2", &json!({"text": "ещё"}));
        t.stopped = true;
        t.done(None);
        assert_eq!((t.line().as_str(), t.end()), ("", "stopped"));
        t.said("u3", &json!({"text": "ещё"}));
        t.done(Some(problem("Лимит")));
        assert_eq!((t.line().as_str(), t.end()), ("Лимит", "error"));
    }
    #[test]
    fn a_cut_conversation_keeps_no_trace_of_the_rest() {
        let mut t = Talk::new(0);
        for id in ["a", "b", "c"] { t.put(row(id)); }
        t.cut(1);
        assert_eq!((t.place("b"), ids(t.changes())), (None, vec!["a".to_owned()]));
        t.put(row("c"));
        assert_eq!(t.place("c"), Some(1));
        // Read anew while changes were on their way: they are of the old one.
        t.load(vec![row("z")], vec![]);
        assert!(t.changes().is_empty() && t.place("a").is_none());
    }
    #[test]
    fn a_sub_agent_keeps_its_last_steps() {
        let mut t = Talk::new(0);
        t.put(row("a"));
        for n in 0..120 { t.kid("a", json!({"id": n, "icon": "file", "title": format!("{n}")})); }
        t.kid("a", json!({"id": 119, "icon": "file", "title": "ещё"}));
        t.kid("a", json!({"id": "s", "icon": "say", "title": "слова"}));
        let k = &t.item("a").unwrap()["tool"];
        assert_eq!((k["kids"].as_array().unwrap().len(), k["steps"].as_u64(), k["now"].as_str()), (100, Some(120), Some("слова")));
    }
}
