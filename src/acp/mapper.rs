//! What an agent says over ACP → what the conversation shows, and what it asks → a question for the person and their answer in its words.
//! Agents differ in what they leave out: nothing here is required of them.
use super::known::Row;
use crate::{attach, history::now, proc, talk::{Talk, problem}, tools};
use serde_json::{Map, Value, json};
use std::{collections::HashMap, path::Path};

/// What may go on without a question: an agent that asks about more than it has to, or can't be told, is answered here.
#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub enum Leave { #[default] Nothing, Edits, All }
impl Leave {
    pub fn of(mode: Option<&str>) -> Self { match mode { Some("edits") => Self::Edits, Some("full") => Self::All, _ => Self::Nothing } }
}

#[derive(Default)]
pub struct Mapper {
    pub cwd: String,
    /// The words being said: whose they are, and the item they go to.
    words: Option<(&'static str, String, String)>,
    /// A message of the person in a conversation told anew: its blocks.
    said: Option<(String, Vec<Value>)>,
    calls: HashMap<String, Value>,
    n: usize,
    /// The turn it speaks in: the words of the next one are another message.
    turn: u64,
    /// It tells its task list by itself: what is in the calls is the same one.
    plans: bool,
    /// The time of all that is told anew, when nothing says it better.
    pub at: Value,
    /// For whoever keeps the chat: a name of the conversation, the mode it's in now, its options, its commands.
    pub news: News,
}
#[derive(Default)]
pub struct News { pub title: Option<String>, pub mode: Option<String>, pub options: Option<Value>, pub commands: Option<Value> }

/// Its name for a conversation that has none.
fn nameless(s: &str) -> bool { s.is_empty() || s.starts_with("New session") || s.starts_with("New Agent") || matches!(s, "Untitled" | "New Chat" | "New chat") }

impl Mapper {
    pub fn new(cwd: &str) -> Self { Self { cwd: cwd.into(), ..Self::default() } }
    fn id(&mut self, of: &str) -> String {
        self.n += 1;
        format!("{of}{}-{}", self.n, &uuid::Uuid::new_v4().simple().to_string()[..8])
    }
    fn put(&self, t: &mut Talk, mut item: Value) {
        if !self.at.is_null() { item["ts"] = self.at.clone(); }
        t.put(item);
    }
    pub fn on(&mut self, t: &mut Talk, u: &Value) {
        let kind = u["sessionUpdate"].as_str().unwrap_or("");
        if kind != "user_message_chunk" { self.flush(t); }
        match kind {
            "agent_message_chunk" => self.say(t, "text", u),
            "agent_thought_chunk" => self.say(t, "think", u),
            "user_message_chunk" => {
                let id = u["messageId"].as_str().unwrap_or("").to_owned();
                if self.said.as_ref().is_some_and(|s| s.0 != id) { self.flush(t); }
                self.words = None;
                self.said.get_or_insert((id, vec![])).1.push(u["content"].clone());
            }
            "tool_call" | "tool_call_update" => self.call(t, u),
            "plan" => if let Some(l) = u["entries"].as_array().and_then(|l| tools::plan_entries(l)) { self.plans = true; t.plan = l; t.changed(); },
            "usage_update" => if let (Some(used @ 1..), Some(size @ 1..)) = (u["used"].as_u64(), u["size"].as_u64()) && t.ctx != Some((used, size)) { t.ctx = Some((used, size)); t.changed(); },
            "session_info_update" => {
                self.news.title = u["title"].as_str().map(attach::titled).filter(|s| !nameless(s)).map(str::to_owned).or(self.news.title.take());
                if let Some(r) = u["_meta"].get("opencode/retry") { retry(t, &r["attempt"], None, r["nextRetryAt"].as_str().and_then(iso), r["error"]["status"].as_u64(), r["error"]["message"].as_str(), !r.is_null()); }
            }
            "available_commands_update" => self.news.commands = Some(commands(&u["availableCommands"])),
            "current_mode_update" => self.news.mode = u["currentModeId"].as_str().map(str::to_owned),
            "config_option_update" => self.news.options = Some(u["configOptions"].clone()),
            "compaction_update" => match u["status"].as_str() {
                Some("in_progress") => t.doing(json!({"k": "compact"})),
                Some("completed") => { t.done_with("compact"); t.note("note", tr!("Context compacted")); }
                Some("failed") => { t.done_with("compact"); t.note("note", tr!("Couldn't compact the context")); }
                _ => t.done_with("compact"),
            },
            "notice" => if let Some(s) = u["message"].as_str().or(u["text"].as_str()).or(u["content"]["text"].as_str()) { t.note("note", &tools::clip(s, 600)); },
            // Told by its own calls, or of no use to a person.
            "subagent_update" | "tool_call_delta_chunk" | "response_completed" | "turn_completed" | "pending_interaction" | "interaction_resolved" | "session_summary_generated" => {}
            other => proc::unknown("acp", other),
        }
    }
    /// What an agent tells in messages of its own.
    pub fn aside(&mut self, t: &mut Talk, method: &str, p: &Value) {
        if method == "qwen/notify/session/retry-status" { retry(t, &p["attempt"], p["maxRetries"].as_u64(), p["retryAt"].as_u64(), p["statusCode"].as_u64(), p["errorMessage"].as_str(), p["active"] == true); }
    }
    fn say(&mut self, t: &mut Talk, kind: &'static str, u: &Value) {
        let Some(s) = u["content"]["text"].as_str().filter(|s| !s.is_empty()) else {
            let pics = attach::pictures(&json!([u["content"]]));
            if !pics.is_empty() { let id = self.id("p"); self.words = None; self.put(t, json!({"id": id, "kind": "tool", "tool": {"icon": "image", "title": tr!("Picture"), "st": "ok", "pics": pics}})); }
            return
        };
        // Gemini tells of itself in its answers.
        if s.starts_with("[MODE_UPDATE]") { return }
        if s.starts_with("[Retry ") && let Some((n, max, secs)) = again(s) { return retry(t, &n.into(), Some(max), Some(now() + secs * 1000), s.contains("429").then_some(429), Some(s), true) }
        t.done_with("retry");
        if self.turn != t.turns() { (self.turn, self.words) = (t.turns(), None); }
        let of = u["messageId"].as_str().unwrap_or("");
        if !self.words.as_ref().is_some_and(|w| w.0 == kind && (of.is_empty() || w.1.is_empty() || w.1 == of)) {
            // The first words are often an empty line.
            if s.trim().is_empty() { return }
            let id = self.id("m");
            self.put(t, json!({"id": id, "kind": kind, "text": ""}));
            self.words = Some((kind, of.into(), id));
        }
        let id = self.words.as_ref().map(|w| w.2.clone()).unwrap_or_default();
        t.append(&id, kind, s);
    }
    /// A message of the person is whole once something else comes.
    pub fn flush(&mut self, t: &mut Talk) {
        let Some((id, blocks)) = self.said.take() else { return };
        let blocks = Value::from(blocks);
        if attach::words(&blocks).is_none() { return }
        let m = attach::received(&blocks);
        let id = if id.is_empty() || t.item(&id).is_some() { self.id("u") } else { id };
        self.put(t, json!({"id": id, "kind": "user", "text": m["text"], "files": m["files"], "mid": false}));
    }
    /// Puts together all that was said of a call: an update has only what changed.
    fn call(&mut self, t: &mut Talk, u: &Value) {
        let Some(id) = u["toolCallId"].as_str() else { return };
        let new = !self.calls.contains_key(id);
        if new { self.words = None; }
        t.done_with("retry");
        let c = self.calls.entry(id.into()).or_insert_with(|| json!({}));
        for (k, v) in u.as_object().into_iter().flatten().filter(|(_, v)| !v.is_null()) {
            // An empty one means there is nothing to add.
            if v.as_object().is_some_and(Map::is_empty) || v.as_array().is_some_and(Vec::is_empty) { continue }
            // What it was asked for tells of a new file, and the answer to it is only words.
            if k == "content" && v.as_array().is_some_and(|l| !l.iter().any(|b| b["type"] == "diff")) && c["content"].as_array().is_some_and(|l| l.iter().any(|b| b["type"] == "diff")) {
                let kept: Vec<Value> = c["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "diff").chain(v.as_array().into_iter().flatten()).cloned().collect();
                c[k] = kept.into();
            } else { c[k] = v.clone(); }
        }
        // Kimi writes what the tool is given as words until it begins.
        if c["rawInput"].is_null() && let Some([one]) = u["content"].as_array().map(Vec::as_slice) && let Some(i) = one["content"]["text"].as_str().filter(|s| s.starts_with('{')).and_then(|s| serde_json::from_str::<Value>(s).ok()) { (c["rawInput"], c["content"]) = (i, Value::Null); }
        let named = [&u["_meta"]["toolName"], &u["_meta"]["goose"]["toolCall"]["toolName"], &u["name"]].into_iter().find_map(Value::as_str).map(str::to_owned)
            // The first title of a call is often the name of the tool.
            .or_else(|| u["title"].as_str().filter(|s| new && !s.contains([' ', '/', '.'])).map(str::to_owned));
        if let Some(n) = named { c["name"] = n.into(); }
        let look = tools::acp(c, &self.cwd);
        if !self.plans && let Some(l) = tools::plan_acp(c["name"].as_str().unwrap_or(""), &c["rawInput"]) && c["status"] != "failed" && t.plan != l { t.plan = l; t.changed(); }
        let over = matches!(c["status"].as_str(), Some("completed" | "failed"));
        let mut item = json!({"id": id, "kind": "tool", "tool": look});
        if over { item["end"] = t.item(id).map(|i| i["end"].clone()).filter(|e| !e.is_null()).unwrap_or_else(|| now().into()); }
        if t.item(id).is_some_and(|i| i["tool"] == item["tool"] && i["end"] == item["end"]) { return }
        self.put(t, item);
    }
    /// A request of the agent. Ok: the answer goes at once. Err: the person is asked, `raw` is for `answer`.
    pub fn asked(&mut self, t: &mut Talk, method: &str, p: &Value, leave: Leave, row: &Row) -> Result<Value, Option<Value>> {
        let id = uuid::Uuid::new_v4().to_string();
        let end = method.rsplit('/').next().unwrap_or("");
        match (method, end) {
            ("session/request_permission", _) => {
                // The call may not have been told of yet, or not as well.
                let c = &p["toolCall"];
                let question = c["_meta"]["qwenInteractionKind"] == "user_question" || p["options"].as_array().into_iter().flatten().any(|o| o["optionId"] == "__ask_question_skip__");
                if !question { let mut u = c.clone(); u["status"] = Value::Null; self.call(t, &u); }
                let call = c["toolCallId"].as_str().unwrap_or("");
                let look = t.item(call).map(|i| i["tool"].clone()).unwrap_or_else(|| tools::acp(c, &self.cwd));
                if question { return Err(Some(choose(&id, p, c))) }
                let full = self.calls.get(call).unwrap_or(c);
                let plan = full["kind"] == "switch_mode" || look["md"] == true;
                let inside = || { let l: Vec<&str> = look["files"].as_array().into_iter().flatten().filter_map(|f| f["path"].as_str()).chain(look["path"].as_str().filter(|p| !p.is_empty())).collect(); !l.is_empty() && l.iter().all(|f| within(f, &self.cwd)) };
                let free = !plan && match leave { Leave::All => true, Leave::Edits => look["icon"] == "edit" && inside(), Leave::Nothing => false };
                if free && let Some(o) = option(p, &["allow_once", "allow_always"]) { return Ok(picked(o)) }
                Err(Some(permission(&id, p, &look, full, plan)))
            }
            ("elicitation/create", _) if p["mode"] != "url" => Err(Some(form(&id, p)).filter(|q| q["questions"].as_array().is_some_and(|l| !l.is_empty()))),
            (_, "ask_user_question" | "ask_question") => {
                let cursor = method.starts_with("cursor/");
                let qs: Vec<Value> = p["questions"].as_array().into_iter().flatten().enumerate().map(|(n, q)| json!({"id": q["id"].as_str().map_or_else(|| n.to_string(), str::to_owned), "header": q["header"], "text": q["question"].as_str().or(q["prompt"].as_str()), "multi": q["multiSelect"] == true || q["allowMultiple"] == true, "options": q["options"].as_array().into_iter().flatten().map(|o| json!({"label": o["label"], "description": o["description"], "id": o["id"]})).collect::<Vec<_>>()})).collect();
                if qs.is_empty() { return Err(None) }
                Err(Some(json!({"id": id, "kind": "question", "questions": qs, "raw": {"how": if cursor { "cursor" } else { "grok" }}})))
            }
            // The plan is shown; what to do about it the person says in the next message.
            (_, "create_plan" | "exit_plan_mode") => {
                let plan = p["plan"].as_str().or(p["planContent"].as_str()).or(p["overview"].as_str()).unwrap_or("").trim();
                if !plan.is_empty() { let id = self.id("plan"); self.put(t, json!({"id": id, "kind": "tool", "tool": {"icon": "list", "title": tr!("Plan"), "md": true, "detail": tools::clip(plan, 40_000), "st": "ok"}})); }
                Ok(if end == "create_plan" { json!({"outcome": {"outcome": "accepted"}}) } else { json!({"outcome": "abandoned", "feedback": "The plan is shown to the user. Stop here: they will answer in their next message."}) })
            }
            _ if method.starts_with("cursor/") => Ok(json!({})),
            // Messages for the turn that goes on wait here, not with the agent.
            (_, "drainMidTurnQueue") => Ok(json!({"messages": [], "hasQueuedPrompt": false})),
            (_, "start_turn") => Ok(json!({"accepted": true})),
            _ => { proc::unknown(row.id, method); Err(None) }
        }
    }
}

fn within(file:&str,cwd:&str)->bool {
    use std::path::Component;
    let path=Path::new(file);
    let rel=if path.has_root(){let Ok(p)=path.strip_prefix(cwd) else{return false}; p}else{path};
    rel.components().all(|c|matches!(c,Component::CurDir|Component::Normal(_)))
}
fn option<'a>(p: &'a Value, kinds: &[&str]) -> Option<&'a Value> { kinds.iter().find_map(|k| p["options"].as_array()?.iter().find(|o| o["kind"] == *k)) }
fn picked(o: &Value) -> Value { json!({"outcome": {"outcome": "selected", "optionId": o["optionId"]}}) }
/// Slash commands as the window lists them. Those that open every door by themselves are left out: the mode of the chat is for that.
pub fn commands(l: &Value) -> Value {
    const DOORS: [&str; 5] = ["allow-all", "always-approve", "permissions", "autopilot", "yolo"];
    l.as_array().into_iter().flatten().filter_map(|c| {
        let name = c["name"].as_str()?.trim_start_matches('/');
        (!name.is_empty() && !DOORS.contains(&name)).then(|| json!({"name": name, "about": c["description"], "first": true}))
    }).collect()
}
/// "[Retry 1/10] {…}. Retrying in 4s..."
fn again(s: &str) -> Option<(u64, u64, u64)> {
    let (n, max) = s.strip_prefix("[Retry ")?.split_once(']')?.0.split_once('/')?;
    Some((n.parse().ok()?, max.parse().ok()?, s.rsplit_once("Retrying in ")?.1.trim_end_matches('.').strip_suffix('s')?.parse().ok()?))
}
fn retry(t: &mut Talk, n: &Value, max: Option<u64>, until: Option<u64>, status: Option<u64>, words: Option<&str>, on: bool) {
    if !on { return t.done_with("retry") }
    let why = match status { None if words.is_none() => tr!("No connection"), Some(429) => tr!("Too many requests"), Some(500..) => tr!("The server is overloaded"), _ => tr!("The request failed") };
    t.doing(json!({"k": "retry", "n": n, "max": max, "until": until.unwrap_or_else(now), "why": why}));
}

/// What "Always" will allow, in the words of the agent: when it says more than the button does.
fn lasting(name: &str) -> Option<String> {
    const EMPTY: [&str; 16] = ["always", "allow", "approve", "yes", "and", "for", "this", "the", "session", "don't", "ask", "again", "all", "future", "requests", "similar"];
    let low = name.to_lowercase();
    if low.split(|c: char| !c.is_alphanumeric() && c != '\'').filter(|w| !w.is_empty()).any(|w| !EMPTY.contains(&w)) { return Some(tr!("Always: {0}", name)) }
    low.contains("session").then(|| tr!("Always: until the session ends").into())
}
/// Leave to do something.
fn permission(id: &str, p: &Value, look: &Value, call: &Value, plan: bool) -> Value {
    let of = |kind: &str| p["options"].as_array().into_iter().flatten().filter(move |o| o["kind"] == kind).collect::<Vec<_>>();
    let mut choices = vec![];
    let (once, always) = (of("allow_once"), of("allow_always"));
    let name = |o: &Value| tools::clip(o["name"].as_str().unwrap_or(""), 60);
    for (n, o) in once.iter().enumerate() { choices.push(json!({"id": o["optionId"], "label": if n > 0 || plan && once.len() > 1 { name(o) } else if plan { tr!("Accept the plan").into() } else { tr!("Allow").into() }})); }
    for o in &always { choices.push(json!({"id": o["optionId"], "label": if always.len() > 1 || plan { name(o) } else { tr!("Always").into() }})); }
    choices.push(json!({"id": "deny", "label": if plan { tr!("Keep planning") } else { tr!("Deny") }}));
    let words = || call["content"].as_array().into_iter().flatten().filter_map(|b| b["content"]["text"].as_str()).collect::<Vec<_>>().join("\n");
    let detail = if plan { look["detail"].as_str().filter(|s| !s.is_empty()).map_or_else(words, str::to_owned) } else {
        // Nobody can allow what isn't shown: with nothing better known, the agent's own words.
        look["detail"].as_str().filter(|s| !s.is_empty()).map_or_else(|| if look["diff"].is_null() && look["path"].is_null() { tools::clip(&words(), 4000) } else { String::new() }, str::to_owned)
    };
    json!({"id": id, "kind": "tool", "title": if plan { tr!("The plan is ready").into() } else { look["title"].clone() }, "detail": detail, "markdown": plan, "diff": look["diff"],
        "about": if let [o] = always.as_slice() && !plan { lasting(&name(o)) } else { None }, "choices": choices, "raw": {"how": "permission", "no": option(p, &["reject_once", "reject_always"]).map(|o| o["optionId"].clone())}})
}
/// A question told as leave to do something: its options are the answers.
fn choose(id: &str, p: &Value, c: &Value) -> Value {
    let asked = &c["_meta"]["qwenQuestions"];
    if let Some(l) = asked.as_array() {
        let qs: Vec<Value> = l.iter().enumerate().map(|(n, q)| json!({"id": n.to_string(), "header": q["header"], "text": q["question"], "multi": q["multiSelect"] == true, "options": q["options"]})).collect();
        return json!({"id": id, "kind": "question", "questions": qs, "raw": {"how": "qwen"}})
    }
    let text = c["content"].as_array().into_iter().flatten().find_map(|b| b["content"]["text"].as_str()).or(c["title"].as_str()).unwrap_or(tr!("Question"));
    let options: Vec<Value> = p["options"].as_array().into_iter().flatten().filter(|o| o["kind"] == "allow_once").map(|o| json!({"label": o["name"], "id": o["optionId"]})).collect();
    json!({"id": id, "kind": "question", "questions": [{"id": "0", "text": text, "options": options}], "raw": {"how": "choose"}})
}
/// A form of ACP: each field is a question.
fn form(id: &str, p: &Value) -> Value {
    let all = &p["requestedSchema"]["properties"];
    let options = |l: &Value| -> Vec<Value> { l.as_array().into_iter().flatten().map(|o| match o { Value::String(s) => json!({"label": s, "id": s}), o => json!({"label": o["title"].as_str().or(o["const"].as_str()), "description": o["description"], "id": o["const"]}) }).collect() };
    let list = |f: &Value| -> Vec<Value> { ["oneOf", "anyOf", "enum"].iter().map(|k| options(&f[k])).find(|l| !l.is_empty()).unwrap_or_default() };
    let qs: Vec<Value> = all.as_object().into_iter().flatten()
        // The place for words of one's own beside a list.
        .filter(|(k, _)| k.strip_suffix("_custom").is_none_or(|of| all[of].is_null()))
        .map(|(k, f)| {
            let kind = f["type"].as_str().unwrap_or("string");
            let l = match kind { "boolean" => vec![json!({"label": tr!("Yes"), "id": true}), json!({"label": tr!("No"), "id": false})], "array" => list(&f["items"]), _ => list(f) };
            // Qwen Code tells the options in the words once more.
            let words = f["description"].as_str().or(f["title"].as_str()).or(p["message"].as_str()).unwrap_or(k);
            let words = if l.is_empty() { words } else { words.split_once('\n').filter(|x| x.1.lines().all(|s| l.iter().any(|o| o["label"].as_str().is_some_and(|n| s.starts_with(n))))).map_or(words, |x| x.0) };
            json!({"id": k, "header": f["title"].as_str().filter(|h| *h != words), "text": words, "multi": kind == "array", "options": l, "type": kind, "own": all[format!("{k}_custom")].is_object()})
        }).collect();
    json!({"id": id, "kind": "question", "questions": qs, "raw": {"how": "form"}})
}

/// The person's answer in the words of the request. None as the answer: the turn was stopped, nobody will answer.
pub fn answer(ask: &Value, a: Option<&Value>) -> Value {
    let raw = &ask["raw"];
    let how = raw["how"].as_str().unwrap_or("");
    let given = a.map(|a| &a["answers"]).filter(|x| x.is_object());
    let Some(a) = a.filter(|_| how == "permission" || given.is_some()) else {
        return match how { "form" => json!({"action": "cancel"}), "grok" => json!({"outcome": "cancelled"}), _ => json!({"outcome": {"outcome": "cancelled"}}) };
    };
    // What was chosen in each question: its options, and words of the person's own.
    let said = |q: &Value| -> (Vec<Value>, Vec<String>) {
        let l: Vec<&str> = q["id"].as_str().and_then(|id| a["answers"][id].as_array()).into_iter().flatten().filter_map(Value::as_str).collect();
        let of = |s: &str| q["options"].as_array().into_iter().flatten().find(|o| o["label"] == s).cloned();
        (l.iter().filter_map(|s| of(s)).collect(), l.iter().filter(|s| of(s).is_none() && !s.trim().is_empty()).map(|s| (*s).to_owned()).collect())
    };
    let questions = || ask["questions"].as_array().into_iter().flatten();
    let words = |q: &Value| -> Vec<String> { let (l, own) = said(q); l.iter().filter_map(|o| o["label"].as_str().map(str::to_owned)).chain(own).collect() };
    match how {
        "permission" => match a["choice"].as_str() {
            Some("deny") | None => if raw["no"].is_null() { json!({"outcome": {"outcome": "cancelled"}}) } else { json!({"outcome": {"outcome": "selected", "optionId": raw["no"]}}) },
            Some(o) => json!({"outcome": {"outcome": "selected", "optionId": o}}),
        },
        "qwen" => json!({"outcome": {"outcome": "selected", "optionId": "proceed_once"}, "answers": questions().map(|q| (q["id"].as_str().unwrap_or("").to_owned(), words(q).join(", ").into())).collect::<Map<_, _>>()}),
        "choose" => match questions().next().and_then(|q| said(q).0.first().cloned()) { Some(o) => json!({"outcome": {"outcome": "selected", "optionId": o["id"]}}), None => json!({"outcome": {"outcome": "cancelled"}}) },
        "cursor" => json!({"outcome": {"outcome": "answered", "answers": questions().map(|q| json!({"questionId": q["id"], "selectedOptionIds": said(q).0.iter().map(|o| o["id"].clone()).collect::<Vec<_>>()})).collect::<Vec<_>>()}}),
        "grok" => {
            let (mut out, mut notes) = (Map::new(), Map::new());
            for q in questions() {
                let (key, (l, own)) = (q["text"].as_str().unwrap_or("").to_owned(), said(q));
                let mut l: Vec<Value> = l.iter().map(|o| o["label"].clone()).collect();
                if !own.is_empty() { if l.is_empty() { l.push("Other".into()); } notes.insert(key.clone(), json!({"notes": own.join(", ")})); }
                if !l.is_empty() { out.insert(key, if q["multi"] == true { l.into() } else { l[0].clone() }); }
            }
            let mut v = json!({"outcome": "accepted", "answers": out});
            if !notes.is_empty() { v["annotations"] = notes.into(); }
            v
        }
        _ => {
            let mut out = Map::new();
            for q in questions() {
                let (key, (l, own)) = (q["id"].as_str().unwrap_or("").to_owned(), said(q));
                let own = own.join(", ");
                let v = match q["type"].as_str() {
                    Some("array") => { let mut l: Vec<Value> = l.iter().map(|o| o["id"].clone()).collect(); if !own.is_empty() && q["own"] != true { l.push(own.clone().into()); } l.into() }
                    Some("number" | "integer") => own.trim().parse::<f64>().map_or(Value::Null, |n| if n.fract() == 0.0 { json!(n as i64) } else { json!(n) }),
                    _ => l.first().map(|o| o["id"].clone()).unwrap_or_else(|| if own.is_empty() || q["own"] == true { Value::Null } else { own.clone().into() }),
                };
                if !v.is_null() && v.as_array().is_none_or(|l| !l.is_empty()) { out.insert(key.clone(), v); }
                if !own.is_empty() && q["own"] == true { out.insert(format!("{key}_custom"), own.into()); }
            }
            json!({"action": "accept", "content": out})
        }
    }
}

/// How the turn ended, by the answer to the message that began it.
pub fn over(t: &mut Talk, m: &mut Mapper, r: Result<&Value, &Value>, row: &Row) {
    m.flush(t);
    m.words = None;
    match r {
        Ok(v) => {
            match v["stopReason"].as_str() {
                Some("cancelled") => { t.stopped = true; t.note("note", tr!("Stopped")); return t.done(None) }
                Some("refusal") => return t.done(Some(problem(tr!("The model refused to answer")))),
                Some("max_tokens") => t.note("note", tr!("The answer is cut off: it's longer than the model can give at once")),
                Some("max_turn_requests") => t.note("note", tr!("The agent stopped by itself: the turn had too many steps")),
                _ => {}
            }
            t.done(None);
            t.next();
        }
        // The person was already on the way out.
        Err(_) if t.stopped => t.done(None),
        Err(e) => t.done(Some(failure(e, row))),
    }
}
/// An error of the agent, for a person: a lost login and a used-up limit are told apart.
pub fn failure(e: &Value, row: &Row) -> Value {
    let words = e["message"].as_str().unwrap_or("").trim();
    let more = [&e["data"]["message"], &e["data"]["details"], &e["data"]["error"], &e["data"]].into_iter().find_map(Value::as_str).filter(|m| !words.contains(m)).unwrap_or("");
    let kind = [&e["data"]["errorName"], &e["data"]["code"], &e["data"]["errorKind"]].into_iter().find_map(Value::as_str).unwrap_or("");
    let all = format!("{words} {more} {kind}").to_lowercase();
    let has = |l: &[&str]| l.iter().any(|w| all.contains(w));
    let code = e["code"].as_i64().or(e["data"]["status"].as_i64()).unwrap_or(0);
    if code == 429 || has(&["rate limit", "rate_limit", "rate-limit", "quota", "usage limit", "too many requests", "insufficient balance"]) {
        let until = [&e["data"]["resetsAt"], &e["data"]["resetAt"]].into_iter().find_map(|v| v.as_u64().map(|n| if n < 100_000_000_000 { n * 1000 } else { n }).or_else(|| v.as_str().and_then(iso)));
        return json!({"why": "limit", "until": until, "text": tr!("The limit of {0} is used up", row.name)})
    }
    if code == -32000 || code == 401 || has(&["authentication required", "unauthorized", "not logged in", "invalid api key", "incorrect api key", "api key is missing", "no api key", "login required"]) { return json!({"why": "login", "text": login(row)}) }
    problem([words.strip_prefix("Internal error: ").unwrap_or(words), more].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(". ")).as_object().map(|o| if o["text"] == "" { problem(tr!("{0}: the turn ended with an error", row.name)) } else { o.clone().into() }).unwrap_or_default()
}
pub fn login(row: &Row) -> String {
    let run = std::iter::once(row.bin).chain(row.login.iter().copied()).collect::<Vec<_>>().join(" ");
    tr!("{0} isn't logged in. Open a terminal and run {1}{2}", row.name, run, if row.login.is_empty() { tr!(", it will offer to log in") } else { "" })
}
/// "2026-12-24T18:56:37.940Z" → ms.
pub fn iso(s: &str) -> Option<u64> {
    let (d, t) = s.split_once('T')?;
    let n = |s: &str| s.parse::<i64>().ok();
    let mut d = d.split('-').map(n);
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let (clock, zone) = match t.find(['Z', '+', '-']) { Some(n) => t.split_at(n), None => (t, "Z") };
    let mut c = clock.split(':');
    let (h, min, sec) = (n(c.next()?)?, n(c.next()?)?, c.next().unwrap_or("0").parse::<f64>().ok()?);
    let off = match zone.split_at(1) { ("Z", _) => 0, (sign, z) => { let z = z.replace(':', ""); let v = n(z.get(..2)?)? * 60 + n(z.get(2..4).unwrap_or("0"))?; if sign == "-" { -v } else { v } } };
    // Days since 1970, by the calendar that begins in March.
    let (y, m) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + day - 1 - 719_468;
    u64::try_from((days * 86_400 + h * 3600 + (min - off) * 60) * 1000 + (sec * 1000.0) as i64).ok()
}

#[cfg(test)]
mod tests {
    use super::{*, super::known::row};
    fn begun() -> (Talk, Mapper) { let mut t = Talk::new(0); t.said("u", &json!({"text": "x"})); t.taken("u"); t.news(); (t, Mapper::new("/r")) }
    fn up(kind: &str, more: Value) -> Value { let mut v = more; v["sessionUpdate"] = kind.into(); v }
    fn text(kind: &str, id: Option<&str>, s: &str) -> Value { up(kind, json!({"messageId": id, "content": {"type": "text", "text": s}})) }
    fn told(t: &Talk) -> Vec<(String, String)> { t.items().iter().map(|i| (i["kind"].as_str().unwrap().to_owned(), i["text"].as_str().or(i["tool"]["title"].as_str()).unwrap_or("").to_owned())).collect() }
    fn is(l: &[(&str, &str)]) -> Vec<(String, String)> { l.iter().map(|x| (x.0.to_owned(), x.1.to_owned())).collect() }
    fn oc() -> &'static Row { row("opencode").unwrap() }

    #[test]
    fn words_go_together_until_something_else_is_said_or_done() {
        // With ids of messages and without them.
        for id in [Some("m"), None] {
            let (mut t, mut m) = begun();
            for u in [text("agent_thought_chunk", id, "Ду"), text("agent_thought_chunk", id, "маю"), text("agent_message_chunk", id, "\n"), text("agent_message_chunk", id, "При"), text("agent_message_chunk", id, "вет"),
                up("tool_call", json!({"toolCallId": "1", "title": "bash", "kind": "execute", "status": "pending", "rawInput": {}})), up("tool_call_update", json!({"toolCallId": "1", "title": "ls", "status": "in_progress", "rawInput": {"command": "ls"}})),
                text("agent_message_chunk", id, "Готово"), up("tool_call_update", json!({"toolCallId": "1", "status": "completed", "rawOutput": "a"})), text("agent_message_chunk", id, ".")] { m.on(&mut t, &u); }
            assert_eq!(told(&t), is(&[("user", "x"), ("think", "Думаю"), ("text", "Привет"), ("tool", "ls"), ("text", "Готово.")]), "{id:?}");
            let i = t.item("1").unwrap();
            assert_eq!((i["tool"]["st"].as_str(), i["tool"]["out"].as_str(), i["end"].is_u64()), (Some("ok"), Some("a"), true));
            over(&mut t, &mut m, Ok(&json!({"stopReason": "end_turn"})), oc());
            assert!(t.idle() && t.news().next);
        }
    }
    #[test]
    fn a_new_message_of_the_agent_is_a_new_paragraph() {
        let (mut t, mut m) = begun();
        for (id, s) in [("a", "раз"), ("b", "два")] { m.on(&mut t, &text("agent_message_chunk", Some(id), s)); }
        assert_eq!(told(&t).len(), 3);
    }
    #[test]
    fn a_conversation_told_anew_has_the_words_of_the_person_and_not_ours() {
        let (mut t, mut m) = (Talk::new(0), Mapper::new("/r"));
        m.at = "2026-01-01T00:00:00Z".into();
        let before = attach::earlier("что было");
        for u in [text("user_message_chunk", Some("1"), &before), text("user_message_chunk", Some("1"), "вопрос"), text("user_message_chunk", Some("1"), &attach::aside("о чате")), text("agent_message_chunk", None, "ответ"), text("user_message_chunk", None, "ещё")] { m.on(&mut t, &u); }
        m.flush(&mut t);
        assert_eq!((told(&t), t.items()[0]["ts"].as_str()), (is(&[("user", "вопрос"), ("text", "ответ"), ("user", "ещё")]), Some("2026-01-01T00:00:00Z")));
        // The task list of a call, when it isn't told by itself.
        m.on(&mut t, &up("tool_call", json!({"toolCallId": "t", "title": "todowrite", "status": "completed", "rawInput": {"todos": [{"content": "Раз", "status": "completed"}]}})));
        assert_eq!((t.plan.len(), t.item("t").unwrap()["tool"]["quiet"].as_bool()), (1, Some(true)));
        m.on(&mut t, &up("plan", json!({"entries": [{"content": "А", "status": "pending"}, {"content": "Б", "status": "pending"}]})));
        m.on(&mut t, &up("tool_call_update", json!({"toolCallId": "t", "status": "completed"})));
        assert_eq!(t.plan.len(), 2);
    }
    fn wants(kind: &str, path: &str) -> Value {
        json!({"toolCall": {"toolCallId": "c", "title": "write", "kind": kind, "rawInput": {"path": path, "content": "1\n", "command": "rm x"}}, "options": [{"optionId": "always", "name": "Always allow rm", "kind": "allow_always"}, {"optionId": "once", "name": "Allow once", "kind": "allow_once"}, {"optionId": "no", "name": "Reject", "kind": "reject_once"}]})
    }
    #[test]
    fn leave_is_asked_for_or_given_by_the_mode_of_the_chat() {
        let ask = |kind: &str, path: &str, leave| { let (mut t, mut m) = begun(); m.asked(&mut t, "session/request_permission", &wants(kind, path), leave, oc()) };
        let yes = |r: Result<Value, Option<Value>>| r.is_ok_and(|v| v["outcome"]["optionId"] == "once");
        assert!(yes(ask("execute", "", Leave::All)) && yes(ask("edit", "/r/a", Leave::Edits)));
        assert!(!yes(ask("execute", "", Leave::Edits)) && !yes(ask("edit", "/r/a", Leave::Nothing)) && !yes(ask("edit", "/etc/a", Leave::Edits)) && !yes(ask("edit", "/r/../etc/a", Leave::Edits)));
        let q = ask("edit", "/r/a", Leave::Nothing).unwrap_err().unwrap();
        assert_eq!((q["title"].as_str(), q["about"].as_str(), q["diff"].as_array().is_some_and(|d| !d.is_empty())), (Some("Write a"), Some("Always: Always allow rm"), true));
        assert_eq!(q["choices"].as_array().unwrap().iter().map(|c| c["label"].as_str().unwrap()).collect::<Vec<_>>(), ["Allow", "Always", "Deny"]);
        let (mut t, mut m) = begun();
        // Kimi: what it was given comes as words, and the request has none of it.
        m.on(&mut t, &up("tool_call", json!({"toolCallId": "k", "title": "Bash", "kind": "execute", "status": "pending", "content": [{"type": "content", "content": {"type": "text", "text": "{\"command\":\"rm x\"}"}}]})));
        let seen = |r: Result<Value, Option<Value>>| { let q = r.unwrap_err().unwrap(); (q["title"].as_str().unwrap().to_owned(), q["detail"].as_str().unwrap().to_owned()) };
        assert_eq!(seen(m.asked(&mut t, "session/request_permission", &json!({"toolCall": {"toolCallId": "k", "title": "Bash", "content": [{"type": "content", "content": {"type": "text", "text": "rm x"}}]}, "options": []}), Leave::Nothing, row("kimi").unwrap())), ("rm x".into(), "rm x".into()));
        assert_eq!(seen(m.asked(&mut t, "session/request_permission", &json!({"toolCall": {"toolCallId": "n", "title": "deploy", "content": [{"type": "content", "content": {"type": "text", "text": "to production"}}]}, "options": []}), Leave::Nothing, row("kimi").unwrap())).1, "to production");
        assert_eq!([lasting("Always allow"), lasting("Yes, for this session")], [None, Some("Always: until the session ends".into())]);
        let to = |a: Option<Value>| answer(&q, a.as_ref())["outcome"].clone();
        assert_eq!([to(Some(json!({"choice": "always"}))), to(Some(json!({"choice": "deny"}))), to(None)], [json!({"outcome": "selected", "optionId": "always"}), json!({"outcome": "selected", "optionId": "no"}), json!({"outcome": "cancelled"})]);
    }
    #[test]
    fn a_plan_is_for_the_person_even_with_full_access() {
        let (mut t, mut m) = begun();
        let mut p = wants("switch_mode", "");
        p["toolCall"]["rawInput"] = json!({"plan": "# Раз"});
        let q = m.asked(&mut t, "session/request_permission", &p, Leave::All, oc()).unwrap_err().unwrap();
        assert_eq!((q["markdown"].as_bool(), q["detail"].as_str(), q["choices"][0]["label"].as_str()), (Some(true), Some("# Раз"), Some("Accept the plan")));
    }
    #[test]
    fn questions_come_in_five_ways_and_go_back_in_each() {
        let asked = |method: &str, p: Value| { let (mut t, mut m) = begun(); m.asked(&mut t, method, &p, Leave::All, oc()).unwrap_err().unwrap() };
        let reply = |q: &Value, words: &[&str]| answer(q, Some(&json!({"answers": {q["questions"][0]["id"].as_str().unwrap(): words}})));
        let (two, cold) = (json!([{"label": "Красный"}, {"label": "Синий", "description": "холодный"}]), json!([{"const": "r", "title": "Красный"}, {"const": "b", "title": "Синий"}]));
        // OpenCode, with a place for one's own words, and Qwen Code, which has the options in the text, too.
        let q = asked("elicitation/create", json!({"mode": "form", "requestedSchema": {"properties": {"q0": {"type": "string", "title": "Цвет", "description": "Какой?\nКрасный: да\nСиний: нет", "oneOf": cold}, "q0_custom": {"type": "string"}}}}));
        assert_eq!((q["questions"].as_array().unwrap().len(), q["questions"][0]["text"].as_str(), q["questions"][0]["header"].as_str()), (1, Some("Какой?"), Some("Цвет")));
        assert_eq!((reply(&q, &["Синий"]), reply(&q, &["Зелёный"]), answer(&q, None)), (json!({"action": "accept", "content": {"q0": "b"}}), json!({"action": "accept", "content": {"q0_custom": "Зелёный"}}), json!({"action": "cancel"})));
        let q = asked("elicitation/create", json!({"requestedSchema": {"properties": {"l": {"type": "array", "items": {"enum": ["a", "b"]}}}}}));
        assert_eq!(reply(&q, &["a", "b"])["content"], json!({"l": ["a", "b"]}));
        let q = asked("elicitation/create", json!({"requestedSchema": {"properties": {"ok": {"type": "boolean"}}}}));
        assert_eq!(reply(&q, &["No"])["content"], json!({"ok": false}));
        let q = asked("session/request_permission", json!({"options": [], "toolCall": {"_meta": {"qwenInteractionKind": "user_question", "qwenQuestions": [{"question": "Какой?", "options": two}]}}}));
        assert_eq!(reply(&q, &["Синий"])["answers"], json!({"0": "Синий"}));
        let q = asked("cursor/ask_question", json!({"questions": [{"id": "c", "prompt": "Какой?", "options": [{"id": "r", "label": "Красный"}]}]}));
        assert_eq!(reply(&q, &["Красный"])["outcome"]["answers"], json!([{"questionId": "c", "selectedOptionIds": ["r"]}]));
        let q = asked("_x.ai/ask_user_question", json!({"questions": [{"question": "Какой?", "options": two}]}));
        assert_eq!((reply(&q, &["Синий"])["answers"].clone(), reply(&q, &["свой"])["annotations"].clone()), (json!({"Какой?": "Синий"}), json!({"Какой?": {"notes": "свой"}})));
    }
    #[test]
    fn a_failure_says_what_the_person_can_do() {
        let of = |v: Value| failure(&v, oc());
        assert_eq!(of(json!({"code": -32603, "message": "Rate limit reached", "data": {"resetsAt": "2026-12-24T18:56:37Z"}})), json!({"why": "limit", "until": 1_798_138_597_000u64, "text": "The limit of OpenCode is used up"}));
        assert!(of(json!({"code": -32000, "message": "Authentication required"}))["text"].as_str().unwrap().ends_with("opencode auth login"));
        assert_eq!(of(json!({"code": -32603, "message": "Internal error: turn failed", "data": {"details": "socket closed"}}))["text"], "turn failed. socket closed");
    }
    #[test]
    fn what_gemini_says_of_itself_is_no_part_of_an_answer() {
        let (mut t, mut m) = begun();
        m.on(&mut t, &text("agent_message_chunk", None, "Раз"));
        t.done(None);
        m.on(&mut t, &text("agent_message_chunk", None, "[MODE_UPDATE] yolo"));
        t.said("v", &json!({"text": "ещё"}));
        t.taken("v");
        m.on(&mut t, &text("agent_thought_chunk", None, "[Retry 1/10] {\"error\":{\"code\":429}}. Retrying in 4s..."));
        assert_eq!((t.state()["doing"]["n"].as_u64(), t.state()["doing"]["max"].as_u64(), t.state()["doing"]["why"].as_str()), (Some(1), Some(10), Some("Too many requests")));
        m.on(&mut t, &text("agent_message_chunk", None, "Два"));
        assert_eq!(told(&t).iter().map(|x| x.1.as_str()).collect::<Vec<_>>(), ["x", "Раз", "ещё", "Два"]);
    }
    #[test]
    fn a_stopped_turn_holds_the_queue_and_a_retry_is_told() {
        let (mut t, mut m) = begun();
        m.on(&mut t, &up("session_info_update", json!({"title": "New session - 1", "_meta": {"opencode/retry": {"attempt": 2, "nextRetryAt": "2026-12-24T18:56:37.940Z", "error": {"status": 429, "message": "x"}}}})));
        assert_eq!((t.state()["doing"]["why"].as_str(), t.state()["doing"]["until"].as_u64(), m.news.title.is_none()), (Some("Too many requests"), Some(1_798_138_597_940), true));
        m.on(&mut t, &text("agent_message_chunk", None, "а"));
        assert!(t.state()["doing"].is_null());
        over(&mut t, &mut m, Ok(&json!({"stopReason": "cancelled"})), oc());
        assert!(t.idle() && t.stopped && !t.news().next);
        assert_eq!((iso("1970-01-01T00:00:01Z"), iso("2026-12-24T21:56:37+03:00"), iso("x")), (Some(1000), Some(1_798_138_597_000), None));
    }
}
