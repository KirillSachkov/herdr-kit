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
    /// Messages the agent hasn't taken yet, by id: a stop may drop them on the way.
    sent: Vec<String>,
    /// Blocked with no turn going: a sub-agent that outlived its own asks something.
    between: bool,
    /// Where the items of this turn begin, and whether the conversation was made shorter in it.
    from: usize,
    shrunk: bool,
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
    /// Items went or moved: a view needs all of them anew.
    pub whole: bool,
    /// Something changed that has to outlive the daemon.
    pub keep: bool,
    /// The agent began a turn by itself.
    pub alone: bool,
    /// A turn or a job is over, and the person didn't stop it: one that waits to take over may look whether it can.
    pub free: bool,
}

pub fn problem(text: impl Into<String>) -> Value {
    json!({"text": text.into()})
}
fn some_id() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn places(items: &[Value]) -> HashMap<String, usize> {
    items.iter().enumerate().filter_map(|(n, v)| Some((v["id"].as_str()?.to_owned(), n))).collect()
}

impl Talk {
    pub fn new(since: u64) -> Self {
        Self { status: "idle", since, items: vec![], at: HashMap::new(), asks: vec![], ctx: None, model: None, turn: None, jobs: vec![], plan: vec![], doing: Value::Null, queue: vec![], turns: 0, stopped: false, sent: vec![], between: false, from: 0, shrunk: false, dirty: BTreeSet::new(), news: News::default() }
    }
    #[cfg(test)]
    pub fn status(&self) -> &'static str { self.status }
    pub fn idle(&self) -> bool { self.status == "idle" }
    /// Whether a question waits that belongs to no turn.
    pub fn between(&self) -> bool { self.between }
    /// The agent has all that was said to it.
    pub fn heard(&self) -> bool { self.sent.is_empty() }
    pub fn turns(&self) -> u64 { self.turns }
    pub fn items(&self) -> &[Value] { &self.items }
    pub fn jobs(&self) -> &[Value] { &self.jobs }
    /// What this turn has brought so far, or the last one: all after the message that began it.
    pub fn latest(&self) -> &[Value] { self.items.get(self.from..).unwrap_or_default() }
    pub fn place(&self, id: &str) -> Option<usize> { self.at.get(id).copied() }
    pub fn item(&self, id: &str) -> Option<&Value> { self.at.get(id).map(|n| &self.items[*n]) }
    /// Nothing goes on and nothing waits: the agent may rest.
    pub fn quiet(&self) -> bool { self.idle() && self.jobs.is_empty() && self.queue.is_empty() && self.asks.is_empty() }
    /// The same, whatever waits in the queue: another agent may take over.
    pub fn at_rest(&self) -> bool { self.idle() && self.jobs.is_empty() && self.asks.is_empty() }
    /// The part of a chat's state that is told to the views.
    pub fn state(&self) -> Value {
        json!({"status": self.status, "since": self.since, "actual_model": self.model, "ctx": self.ctx, "asks": self.asks, "jobs": self.jobs, "plan": self.plan, "doing": self.doing, "queue": self.queue})
    }

    /// One line about it for a list: the question that waits, or how the answer began. At work there's none: that is told by a mark.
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
            String::new()
        };
        crate::tools::clip(&s, 140)
    }
    /// How the last turn ended: ok | error | stopped.
    pub fn end(&self) -> &'static str {
        if self.stopped { "stopped" } else if self.items.last().is_some_and(|i| i["kind"] == "error") { "error" } else { "ok" }
    }

    /// All that the last turn did was to make the conversation shorter.
    pub fn only_shrunk(&self) -> bool {
        self.shrunk && self.end() == "ok" && !self.items.iter().skip(self.from).any(|i| i["kind"] == "text" || i["kind"] == "tool")
    }

    /// Items changed since they were last asked for.
    pub fn changes(&mut self) -> Vec<&Value> {
        std::mem::take(&mut self.dirty).into_iter().filter_map(|n| self.items.get(n)).collect()
    }
    pub fn dirty(&self) -> bool { !self.dirty.is_empty() }
    pub fn news(&mut self) -> News { std::mem::take(&mut self.news) }
    /// For the fields anyone may set.
    pub fn changed(&mut self) { self.news.state = true; }
    /// The same, and it has to reach the disk.
    pub fn keep(&mut self) { self.news.keep = true; self.changed(); }
    /// Worth saying once in a conversation, however often the agent says it.
    pub fn note_once(&mut self, text: &str) {
        if !self.items.iter().any(|i| i["kind"] == "note" && i["text"] == text) { self.note("note", text); }
    }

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
    /// A turn goes on. A question of a sub-agent may wait meanwhile.
    pub fn begin(&mut self) {
        if self.idle() || self.between { (self.from, self.shrunk, self.news.alone) = (self.items.len(), false, true); }
        self.between = false;
        self.set_status(if self.asks.is_empty() { "working" } else { "blocked" });
    }
    /// A message of the person, `{text, files}`. True: it joined a turn already going, so there is no place of its own to go back to.
    pub fn said(&mut self, id: &str, message: &Value) -> bool {
        let mid = !self.idle() && !self.between;
        if !mid && self.plan.iter().all(|p| p["st"] == "done") { self.plan.clear(); }
        self.put(json!({"id": id, "kind": "user", "text": message["text"], "files": message["files"], "mid": mid}));
        // The window says so: on the screen it looks like one that was read.
        if mid { self.edit(id, |i| i["unread"] = true.into()); }
        self.sent.push(id.into());
        self.begin();
        self.news.alone = false;
        mid
    }
    /// The agent has taken a message: it's in the conversation for good.
    pub fn taken(&mut self, id: &str) {
        let n = self.sent.len();
        self.sent.retain(|s| s != id);
        if self.sent.len() == n { return }
        // It was on the disk as one that waits.
        self.news.keep |= self.item(id).is_some_and(|i| i["mid"] == true);
        self.edit(id, |i| { i.as_object_mut().map(|i| i.remove("unread")); });
    }
    /// What was said into the turn that goes on and the agent hasn't taken yet, as messages of the queue.
    fn untaken(&self) -> Vec<Value> {
        self.sent.iter().filter_map(|id| self.item(id)).filter(|i| i["mid"] == true)
            .map(|b| json!({"id": b["id"], "text": b["text"], "files": b["files"].as_array().into_iter().flatten().map(|f| &f["path"]).collect::<Vec<_>>()})).collect()
    }
    /// All that must not be lost, whenever the daemon ends.
    pub fn owed(&self) -> Vec<Value> { let mut l = self.untaken(); l.extend(self.queue.iter().cloned()); l }
    /// What was said on the way and never reached the agent waits in the queue again, before the rest.
    fn dropped(&mut self) {
        let back = self.untaken();
        self.sent.clear();
        if back.is_empty() { return }
        self.items.retain(|i| !back.iter().any(|b| b["id"] == i["id"]));
        self.at = places(&self.items);
        self.queue.splice(0..0, back);
        (self.news.whole, self.news.keep) = (true, true);
        self.changed();
    }
    /// A message of the queue that didn't get to the agent is the first in it again.
    pub fn unsaid(&mut self, id: &str, message: Value) {
        self.taken(id);
        self.items.retain(|i| i["id"] != id);
        self.at = places(&self.items);
        self.dirty.clear();
        self.queue.insert(0, message);
        (self.news.whole, self.news.keep) = (true, true);
        self.changed();
    }
    /// A message for after this turn. False: there is no turn to wait for.
    pub fn wait(&mut self, message: Value) -> bool {
        if self.idle() { return false }
        self.park(message);
        true
    }
    /// It waits even with no turn to wait for: the person sends it on.
    pub fn park(&mut self, message: Value) {
        self.queue.push(message);
        self.news.keep = true;
        self.changed();
    }
    pub fn waits(&self, id: &str) -> bool { self.queue.iter().any(|q| q["id"] == id) }
    pub fn unqueue(&mut self, id: &str) -> Option<Value> {
        let n = self.queue.iter().position(|q| q["id"] == id)?;
        self.news.keep = true;
        self.changed();
        Some(self.queue.remove(n))
    }
    /// The agent has nothing left to do.
    pub fn next(&mut self) { self.news.next = true; }

    /// `ask.from`: the sub-agent that asks, by the id of its job.
    pub fn ask(&mut self, ask: Value) {
        if self.idle() { self.between = true; }
        self.asks.push(ask);
        self.set_status("blocked");
        self.changed();
    }
    /// An answered or withdrawn question; work goes on once none is left.
    pub fn unask(&mut self, id: &str) -> Option<Value> {
        let n = self.asks.iter().position(|a| a["id"] == id)?;
        let ask = self.asks.remove(n);
        if self.asks.is_empty() && self.status == "blocked" {
            let between = std::mem::take(&mut self.between);
            self.set_status(if between { "idle" } else { "working" });
            if between { self.next(); }
        }
        self.changed();
        Some(ask)
    }
    /// Nobody waits for the answers of a sub-agent that is gone.
    fn unask_of(&mut self, job: &str) {
        let l: Vec<String> = self.asks.iter().filter(|a| a["from"] == job).filter_map(|a| a["id"].as_str().map(str::to_owned)).collect();
        for id in l { self.unask(&id); }
    }
    pub fn doing(&mut self, v: Value) {
        self.shrunk |= v["k"] == "compact";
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
        self.news.free = true;
        let job = self.jobs.remove(n);
        self.unask_of(id);
        Some(job)
    }
    /// Over in both places.
    pub fn job_over(&mut self, item: &str, st: &str, out: Option<String>) {
        if let Some(id) = self.job_of(item).and_then(|j| j["id"].as_str().map(str::to_owned)) { self.job_end(&id); }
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

    /// The agent said all it had to. If it goes on by itself (a background task came back, a hook sent it on), that is a turn of its own: the answer before it stays in sight.
    pub fn finished(&mut self) {
        if let Some(n) = self.items.len().checked_sub(1).filter(|n| self.items[*n]["kind"] != "user") { self.items[n]["over"] = true.into(); self.dirty.insert(n); }
    }
    pub fn done(&mut self, error: Option<Value>) {
        if let Some(mut e) = error {
            (e["id"], e["kind"]) = (some_id().into(), "error".into());
            self.put(e);
        }
        self.turn = None;
        self.doing = Value::Null;
        self.jobs.retain(|j| j["back"] == true);
        // A sub-agent that works on still waits for its answer.
        let (stopped, jobs) = (self.stopped, &self.jobs);
        self.asks.retain(|a| !stopped && jobs.iter().any(|j| j["id"] == a["from"]));
        if self.stopped { self.dropped(); }
        // Whatever still spins was cut off with the turn.
        for n in 0..self.items.len() {
            let t = &self.items[n]["tool"];
            if t["st"] == "run" && t["back"] != true { self.items[n]["tool"]["st"] = "stopped".into(); self.dirty.insert(n); }
        }
        // How long it took is told by its last item.
        if let Some(n) = self.items.len().checked_sub(1) { self.items[n]["end"] = now().into(); self.dirty.insert(n); }
        self.finished();
        self.between = !self.asks.is_empty();
        self.set_status(if self.between { "blocked" } else { "idle" });
        self.changed();
        (self.news.over, self.news.free) = (true, !self.stopped);
    }
    /// The agent is gone and all it ran with it.
    pub fn gone(&mut self) {
        self.dropped();
        if !self.asks.is_empty() || self.between {
            self.asks.clear();
            if std::mem::take(&mut self.between) { self.set_status("idle") }
            self.changed();
        }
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
        self.at = places(&items);
        (self.items, self.plan) = (items, plan);
        self.dirty.clear();
    }
    /// The person asked the agent to forget all of it: a new conversation in the same place, of which only `note` is said.
    pub fn anew(&mut self, note: Value) {
        self.load(vec![note], vec![]);
        self.ctx = None;
        (self.news.whole, self.news.keep) = (true, true);
        self.changed();
    }
    /// Fewer agents had it than it looked: messages that never got to one are among those of the last.
    pub fn relabel(&mut self, leg: usize) {
        for (n, i) in self.items.iter_mut().enumerate().filter(|(_, i)| i["leg"].as_u64().unwrap_or(0) as usize > leg) { i["leg"] = leg.into(); self.dirty.insert(n); }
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
        assert_eq!(t.news(), News { state: true, over: true, free: true, ..News::default() });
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
    fn a_sub_agent_that_asks_after_the_turn_leaves_the_chat_at_rest() {
        let mut t = Talk::new(0);
        t.said("u", &json!({}));
        t.put(row("a"));
        t.job(json!({"id": "s", "item": "a", "back": true}));
        t.ask(json!({"id": "1", "from": "s"}));
        // The turn is over, the question isn't.
        t.done(None);
        assert_eq!((t.status(), t.between(), t.asks.len()), ("blocked", true, 1));
        assert!(t.wait(json!({"id": "q"})));
        t.news();
        t.unask("1");
        assert_eq!((t.status(), t.news().next), ("idle", true));
        // One that asks in between and is gone waits for nothing.
        t.ask(json!({"id": "2", "from": "s"}));
        assert_eq!(t.status(), "blocked");
        t.job_over("a", "ok", None);
        assert_eq!((t.status(), t.asks.len()), ("idle", 0));
        // A message meanwhile begins a turn of its own.
        t.ask(json!({"id": "3"}));
        assert!(!t.said("v", &json!({})));
        t.unask("3");
        assert_eq!(t.status(), "working");
    }
    #[test]
    fn a_message_the_agent_never_took_goes_back_to_the_queue() {
        let mut t = Talk::new(0);
        t.said("u", &json!({}));
        t.taken("u");
        t.said("a", &json!({"text": "взято", "files": []}));
        t.put(row("r"));
        t.said("b", &json!({"text": "нет", "files": [{"path": "/x.rs", "name": "x.rs"}]}));
        t.wait(json!({"id": "q"}));
        let unread = |t: &Talk| t.items().iter().filter(|i| i["unread"] == true).map(|i| i["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(unread(&t), ["a", "b"]);
        t.taken("a");
        assert_eq!(unread(&t), ["b"]);
        t.news();
        t.stopped = true;
        t.done(None);
        assert_eq!(t.items().iter().map(|i| i["id"].as_str().unwrap()).collect::<Vec<_>>(), ["u", "a", "r"]);
        assert_eq!((t.queue.clone(), t.place("r")), (vec![json!({"id": "b", "text": "нет", "files": ["/x.rs"]}), json!({"id": "q"})], Some(2)));
        let n = t.news();
        assert!(n.whole && n.keep && !n.next && t.heard());
    }
    #[test]
    fn a_line_for_the_list_says_what_matters_now() {
        let mut t = Talk::new(0);
        t.said("u", &json!({"text": "сделай"}));
        t.put(row("Read a.rs"));
        assert_eq!(t.line(), "");
        t.ask(json!({"id": "1", "title": "Запустить?", "questions": [{"text": "Какой цвет?"}]}));
        assert_eq!(t.line(), "Какой цвет?");
        t.unask("1");
        t.append("x", "text", "\n## **Готово:** `a.rs`\nещё");
        assert_eq!(t.line(), "");
        t.done(None);
        assert_eq!((t.line().as_str(), t.end()), ("Готово: a.rs", "ok"));
        t.said("u2", &json!({"text": "ещё"}));
        t.stopped = true;
        t.done(None);
        assert_eq!((t.line().as_str(), t.end()), ("", "stopped"));
        t.said("u3", &json!({"text": "ещё"}));
        t.done(Some(problem("Limit")));
        assert_eq!((t.line().as_str(), t.end()), ("Limit", "error"));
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
