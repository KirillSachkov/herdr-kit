//! One chat, one agent after another. Each has a session of its own; a leg is the part of the conversation one of them had.
//! The person chooses the next agent at any time, and it takes over with the next message, once the one before has nothing left to do.
//! A new one is told what was said, one that comes back goes on with its own session and hears only what it missed.
use super::*;

#[derive(Clone, Default, PartialEq, Debug, Serialize, Deserialize)]
pub struct Leg {
    pub agent: String,
    pub session: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<String>,
    /// Its first message. None: it begins with the session.
    #[serde(default)]
    pub since: Option<String>,
    /// It ends before this message, though the session has more: the person went back.
    #[serde(default)]
    pub until: Option<String>,
    /// The session of another chat, which this one is a copy of: to be read, not to be gone on with.
    #[serde(default)]
    pub theirs: bool,
}
/// Who goes on with the chat from the next message on.
#[derive(Clone, Default, PartialEq, Debug, Serialize, Deserialize)]
pub struct Next {
    pub agent: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<String>,
}

impl Meta {
    /// The agent of now has heard nothing of this chat yet, and there is something to hear.
    pub fn new_here(&self) -> bool { !self.legs.is_empty() && self.since.is_none() }
    /// The same, and its session is new, too: maybe nothing of it is on the disk.
    pub fn unheard(&self) -> bool { self.new_here() && !self.legs.iter().any(|l| Some(&l.session) == self.session.as_ref()) }
    /// Every session that is this chat's own, or was.
    pub fn own(&self) -> impl Iterator<Item = &String> { self.past.iter().chain(self.legs.iter().filter(|l| !l.theirs).map(|l| &l.session)).chain(&self.session) }
    /// The message a leg ends before; None: with its session.
    fn end_of(&self, n: usize) -> Option<&str> {
        let l = &self.legs[n];
        let later = self.legs[n + 1..].iter().map(|x| (Some(&x.session), &x.since)).chain([(self.session.as_ref(), &self.since)]);
        l.until.as_deref().or_else(|| later.filter(|x| x.0 == Some(&l.session)).find_map(|x| x.1.as_deref()))
    }
    /// A copy of the chat up to a message of a leg: the legs before it are read where they are, the session of that one is copied.
    pub(super) fn copied(&self, leg: usize, before: Option<String>) -> Option<Meta> {
        let last = Leg { agent: self.agent.clone(), session: self.session.clone().unwrap_or_default(), model: self.model.clone(), effort: self.effort.clone(), speed: self.speed.clone(), since: self.since.clone(), ..Default::default() };
        let l = self.legs.get(leg).or(Some(&last).filter(|_| leg == self.legs.len())).filter(|l| !l.session.is_empty())?;
        let end = if leg < self.legs.len() { self.end_of(leg).map(str::to_owned) } else { None };
        let legs = (0..leg).map(|n| Leg { until: self.end_of(n).map(str::to_owned), theirs: true, ..self.legs[n].clone() }).collect();
        Some(Meta { agent: l.agent.clone(), fork: Some(l.session.clone()), before: before.or(end), since: l.since.clone(), model: l.model.clone(), effort: l.effort.clone(), speed: l.speed.clone(), mode: self.mode.clone(), legs, ..Default::default() })
    }
}

fn place(items: &[Value], id: Option<&str>) -> Option<usize> { let id = id?; items.iter().position(|i| i["id"] == id || i["turn"] == id) }
/// What was said in a session from one message on and up to another.
fn part(mut items: Vec<Value>, since: Option<&str>, until: Option<&str>) -> Vec<Value> {
    if let Some(n) = place(&items, until) { items.truncate(n); }
    if let Some(n) = place(&items, since) { items.drain(..n); }
    items
}
fn mark(items: &mut [Value], leg: usize) {
    if leg > 0 { for i in items.iter_mut().filter(|i| i["kind"] == "user") { i["leg"] = leg.into(); } }
}
fn leg_of(i: &Value) -> usize { i["leg"].as_u64().unwrap_or(0) as usize }

impl Chat {
    /// Another agent is chosen, and this one still has something to do: a message waits for the end of it.
    pub(super) fn engaged(&self) -> bool { let i = self.lock(); i.meta.to.is_some() && !i.talk.at_rest() }
}

impl Chats {
    /// The legs before that of now, joined. True: the beginning is too far up to read each time. `whole`: read it all the same.
    async fn before(&self, m: &Meta, whole: bool) -> (Vec<Value>, bool) {
        let mut out: Vec<Value> = vec![];
        for (n, l) in m.legs.iter().enumerate().rev() {
            let (since, end) = (l.since.as_deref(), m.end_of(n));
            let read = async |whole| self.agent(&l.agent)?.read(&l.session, &m.cwd, whole).await;
            let mut p = read(whole).await;
            // The end of a session gone on with later is of a later leg.
            if p.as_ref().is_ok_and(|p| p.cut && end.is_some() && place(&p.items, end).is_none()) { p = read(true).await; }
            let gone = |why: &str| vec![json!({"id": format!("gone-{n}"), "kind": "note", "text": why})];
            let (mut items, cut) = match p {
                Ok(p) => { let cut = p.cut && place(&p.items, since).is_none(); (part(p.items, since, end), cut) }
                Err(e) => { eprintln!("leg {n}: {e:#}"); (gone(tr!("Couldn't read this part of the conversation")), false) }
            };
            if items.is_empty() { items = gone(tr!("This part of the conversation is no longer on disk")); }
            mark(&mut items, n);
            items.append(&mut out);
            out = items;
            if cut { return (out, true) }
        }
        (out, false)
    }
    /// Puts what was said before the agent of now over what its session has.
    pub(super) async fn join(&self, m: &Meta, p: &mut Past, whole: bool) {
        if !m.legs.is_empty() {
            // One that came back has its earlier part in the same session: that is told by its leg.
            if m.since.is_none() { p.items.clear(); p.plan.clear(); }
            let far = p.cut && place(&p.items, m.since.as_deref()).is_none();
            p.items = part(std::mem::take(&mut p.items), m.since.as_deref(), None);
            mark(&mut p.items, m.legs.len());
            if !far {
                let (mut l, cut) = self.before(m, whole).await;
                let have: HashSet<String> = l.iter().filter_map(|i| i["id"].as_str().map(str::to_owned)).collect();
                l.extend(p.items.drain(..).filter(|i| !i["id"].as_str().is_some_and(|id| have.contains(id))));
                (p.items, p.cut) = (l, cut);
            }
        }
        if !m.past.is_empty() && !p.cut { p.items.insert(0, cleared()); }
    }

    /// The agent the person has chosen takes the chat over. With `op` held and no turn going. `undone`: the message the person went back to just now.
    pub(super) async fn take_over(&self, c: &Arc<Chat>, undone: Option<String>) -> Result<()> {
        let was = { let i = c.lock(); if i.meta.to.is_none() || !i.talk.idle() { return Ok(()) } i.meta.clone() };
        let Some(to) = was.to.clone() else { return Ok(()) };
        let (old, next) = (c.agent(), self.agent(&to.agent)?);
        old.leave(c).await?;
        // A resolved model (possibly with a context suffix) is not a choice to replay on resume.
        c.with(|t| { t.gone(); t.model = None; });
        {
            let mut i = c.lock();
            let (now, last) = (i.meta.legs.len(), i.talk.items().iter().rev().find(|i| i["kind"] == "user").map(leg_of));
            // A message that never got to the agent isn't a word said to it.
            let said = !i.meta.new_here() && (last == Some(now) || last.is_none() && now == 0 && i.talk.items().iter().any(|item| item["id"] != "cleared"));
            let m = &mut i.meta;
            // The same access as before. Nothing chosen means the settings of each agent, and those of the next may allow more.
            m.mode = m.mode.take().or_else(|| self.catalog.read()[&m.agent]["now"]["mode"].as_str().map(str::to_owned)).or(Some("ask".into()));
            if said {
                let (session, theirs, until) = match m.session.take() { Some(s) => (s, false, undone), None => (m.fork.take().unwrap_or_default(), true, undone.or(m.before.take())) };
                m.legs.push(Leg { agent: m.agent.clone(), session, model: m.model.take(), effort: m.effort.take(), speed: m.speed.take(), since: m.since.take(), until, theirs });
            } else if undone.is_some() && let Some(l) = m.legs.iter_mut().rev().find(|l| Some(&l.session) == m.session.as_ref()) { l.until = undone; }
            // What was undone is still in its session: it would remember it.
            let undone: HashSet<String> = m.legs.iter().filter(|l| l.until.is_some()).map(|l| l.session.clone()).collect();
            let goes_on = |l: &Leg| l.agent == to.agent && !l.theirs && !undone.contains(&l.session) && next.has(&l.session);
            if !said && m.legs.last().is_some_and(goes_on) {
                // Nothing was said in between: it goes on as if it had never been left.
                let l = m.legs.pop().unwrap_or_default();
                (m.session, m.since) = (Some(l.session), l.since);
            } else {
                (m.session, m.since) = (m.legs.iter().rev().find(|l| goes_on(l)).map(|l| l.session.clone()), None);
            }
            (m.fork, m.before, m.to) = (None, None, None);
            (m.agent, m.model, m.effort, m.speed) = (to.agent, to.model, to.effort, to.speed);
            // What the next one would call it is made of the middle.
            m.named |= !m.title.is_empty();
            let now = m.legs.len();
            c.drive(next.clone());
            i.talk.relabel(now);
        }
        next.seen(c);
        if let Err(e) = self.ready(c).await {
            let _ = next.leave(c).await;
            let mut i = c.lock();
            let m = &mut i.meta;
            (m.agent, m.session, m.since, m.legs, m.fork, m.before, m.model, m.effort, m.speed, m.mode, m.named, m.to) = (was.agent, was.session, was.since, was.legs, was.fork, was.before, was.model, was.effort, was.speed, was.mode, was.named, was.to);
            c.drive(old.clone());
            c.tell(&mut i);
            drop(i);
            old.seen(c);
            return Err(e);
        }
        c.with(|t| { t.ctx = None; t.keep(); });
        Ok(())
    }
    /// The person goes back to a message of an earlier leg: its agent has the chat again, and the one chosen now takes over after it.
    pub(super) async fn back_to(&self, c: &Arc<Chat>, leg: usize) -> Result<()> {
        let Some(l) = c.lock().meta.legs.get(leg).cloned() else { return Ok(()) };
        let agent = self.agent(&l.agent)?;
        c.agent().leave(c).await?;
        c.with(Talk::gone);
        let mut i = c.lock();
        let m = &mut i.meta;
        let to = m.to.take().unwrap_or(Next { agent: m.agent.clone(), model: m.model.clone(), effort: m.effort.clone(), speed: m.speed.clone() });
        // An agent that came back later has in its session what is undone now.
        let ends: Vec<Option<String>> = (0..leg).map(|n| m.end_of(n).filter(|_| m.legs[n].session != l.session).map(str::to_owned)).collect();
        m.legs.truncate(leg);
        for (l, end) in m.legs.iter_mut().zip(ends) { l.until = end; }
        (m.agent, m.since) = (l.agent, l.since);
        (m.session, m.fork, m.before) = if l.theirs { (None, Some(l.session), l.until) } else { (Some(l.session), None, None) };
        if to.agent == m.agent { (m.model, m.effort, m.speed) = (to.model, to.effort, to.speed); } else { (m.model, m.effort, m.speed, m.to) = (l.model, l.effort, l.speed, Some(to)); }
        c.drive(agent.clone());
        drop(i);
        agent.seen(c);
        Ok(())
    }
    /// What an agent that is new here has to know: all that was said, or, back again, what was said without it.
    pub(super) async fn told_before(&self, c: &Arc<Chat>) -> Result<String> {
        let (m, mut items, plan, cut) = { let i = c.lock(); (i.meta.clone(), i.talk.items().to_vec(), i.talk.plan.clone(), i.cut) };
        let knew = m.legs.iter().rposition(|l| Some(&l.session) == m.session.as_ref());
        match knew {
            Some(n) => { let from = items.iter().position(|i| i["kind"] == "user" && leg_of(i) > n).unwrap_or(0); items.drain(..from); }
            None if cut => { let mut l = self.early(c).await?; l.append(&mut items); items = l; }
            None => {}
        }
        Ok(excerpt(&m, &items, &plan, knew.is_some()))
    }
}

/// What the excerpt may take of the new agent's context, one message of it, what tools printed and one of them, in characters.
const ALL: usize = 48_000;
const ONE: usize = 8_000;
const PRINTED: usize = 8_000;
const PRINT: usize = 1_500;
/// The conversation in short: the first request, then as much of the end as fits. The views never show it: `attach` takes it off.
fn excerpt(m: &Meta, items: &[Value], plan: &[Value], back: bool) -> String {
    let (tasks, out) = history_text(m, items, plan, back, ALL);
    let others: Vec<&str> = { let mut l: Vec<&str> = m.legs.iter().map(|l| l.agent.as_str()).filter(|a| *a != m.agent).collect(); l.dedup(); l };
    // The same one, in a new session: the person went back, or the last session is lost.
    let anew = others.is_empty() && !back;
    let head = if anew { "This conversation goes on in a new session of yours. This is what was said in it before.".to_owned() } else if back { format!("You are back in this conversation. Since your last answer the user went on in the same chat with another agent ({}). This is what was said without you.", others.last().unwrap_or(&"another")) }
        else { format!("Until now the user had this conversation with another agent ({}). From here on you go on with it, in the same chat and the same folder. This is what was said before you.", others.join(", ")) };
    let body = format!("{head} It is background, not a request: what the user wants now comes after it. The files are as they were left; where the text and the files disagree, the files are right. What is left out here, `kit read {} --all` prints.\n{tasks}{out}", m.id);
    attach::earlier(&body)
}

/// The task list and a bounded conversation, also used to start a separate thread.
pub(super) fn history_text(m: &Meta, items: &[Value], plan: &[Value], back: bool, budget: usize) -> (String, String) {
    struct Piece { who: String, text: String, user: bool, prose: bool }
    let who = |leg: usize| m.legs.get(leg).map_or(&m.agent, |l| &l.agent);
    let turn = items.iter().rposition(|i| i["kind"] == "user").unwrap_or(0);
    let (mut leg, mut left) = (0, PRINTED);
    let mut l: Vec<Piece> = vec![];
    // The newest first: what its tools printed is worth the most.
    let mut prints: HashMap<usize, String> = HashMap::new();
    for (n, i) in items.iter().enumerate().skip(turn).rev() {
        let Some(s) = i["tool"]["out"].as_str().map(str::trim).filter(|s| !s.is_empty()) else { continue };
        if left == 0 { break }
        let s = tools::clip(s, PRINT.min(left));
        left -= s.chars().count().min(left);
        prints.insert(n, s);
    }
    for (n, i) in items.iter().enumerate() {
        if i["kind"] == "user" { leg = leg_of(i); }
        let Some((user, s)) = threads::line(i) else { continue };
        let limit = ONE.min(budget / 4);
        let mut text = if s.chars().count() > limit {
            let half = (limit.saturating_sub(24) / 2).max(1);
            let tail = s.char_indices().rev().nth(half - 1).unwrap().0;
            format!("{}\n[… middle omitted …]\n{}", tools::clip(&s, half), &s[tail..])
        } else { s };
        if let Some(d) = i["tool"]["detail"].as_str().map(str::trim).filter(|d| !d.is_empty() && !d.contains('\n') && !text.contains(d)) { text += &format!(" ({})", tools::clip(d, 200)); }
        if let Some(p) = prints.get(&n) { text += &format!("\n```\n{p}\n```"); }
        l.push(Piece { who: if user { "User".into() } else { format!("Agent ({})", who(leg)) }, text, user, prose: i["kind"] == "text" });
    }
    let size = |p: &Piece| p.text.chars().count() + 24;
    let first = if back { None } else { l.iter().position(|p| p.user) };
    // A long run of commands can otherwise crowd out the request they were for.
    let latest = l.iter().rposition(|p| p.user);
    let reply = l.iter().rposition(|p| p.prose);
    let keep = |n| Some(n) == first || Some(n) == latest || Some(n) == reply;
    let mut room = budget;
    for n in 0..l.len() { if keep(n) { room = room.saturating_sub(size(&l[n])); } }
    let mut from = l.len();
    while from > 0 {
        if !keep(from - 1) {
            let Some(left) = room.checked_sub(size(&l[from - 1])) else { break };
            room = left;
        }
        from -= 1;
    }
    let (mut out, mut last) = (String::new(), String::new());
    let mut add = |p: &Piece| {
        if p.user || p.who != last { out += &format!("\n## {}\n\n", p.who); last = p.who.clone(); }
        out += &p.text;
        out.push('\n');
    };
    let mut skipped = 0;
    for (n, piece) in l.iter().enumerate() {
        if n < from && !keep(n) { skipped += 1; continue }
        if skipped > 0 {
            add(&Piece { who: "…".into(), text: format!("({skipped} steps are left out here)"), user: false, prose: false });
            skipped = 0;
        }
        add(piece);
    }
    let tasks = if plan.is_empty() { String::new() } else { format!("\n## Task list\n\n{}\n", plan.iter().map(|p| format!("[{}] {}", match p["st"].as_str() { Some("done") => "x", Some("now") => ">", _ => " " }, p["text"].as_str().unwrap_or(""))).collect::<Vec<_>>().join("\n")) };
    (tasks, out)
}

#[cfg(test)]
mod tests {
    use super::{*, super::tests::{Bench, bench, queue, soon}};

    impl Bench {
        /// One message and its answer.
        async fn turn(&self, c: &Arc<Chat>, text: &str) { self.all.send(c, text, &[], None).await.unwrap(); self.over(c, text); }
        fn over(&self, c: &Arc<Chat>, text: &str) {
            let agent = if meta(&c).agent == "claude" { &self.agent } else { &self.other };
            let item = json!({"id": uuid::Uuid::new_v4().to_string(), "kind": "text", "text": format!("ответ на {text}")});
            agent.files.lock().unwrap().entry(meta(&c).session.clone().unwrap()).or_default().push(item.clone());
            c.with(|t| { t.put(item); t.done(None); t.next(); });
        }
        fn choose(&self, c: &Arc<Chat>, agent: &str) { self.all.set(c, &json!({"agent": agent, "model": format!("{agent}-m")})).unwrap(); }
    }
    fn two() -> Bench { let b = bench(); for a in [&b.agent, &b.other] { a.writes.store(true, Ordering::Relaxed); } b }
    fn told(c: &Chat) -> Vec<(String, usize)> { c.lock().talk.items().iter().map(|i| (i["text"].as_str().unwrap_or("").to_owned(), leg_of(i))).collect() }
    fn meta(c: &Chat) -> Meta { c.lock().meta.clone() }
    fn words(c: &Chat) -> Vec<String> { told(c).into_iter().map(|x| x.0).collect() }
    fn heard(a: &super::super::tests::Script) -> String { a.before.lock().unwrap().last().cloned().flatten().unwrap_or_default() }

    #[tokio::test]
    async fn another_agent_goes_on_in_the_same_chat_and_the_first_one_comes_back_to_its_own_session() {
        let b = two();
        let c = b.chat();
        b.turn(&c, "раз").await;
        let first = meta(&c).session.clone();
        b.choose(&c, "codex");
        // Chosen, not there yet.
        assert_eq!((meta(&c).agent.as_str(), meta(&c).to.as_ref().unwrap().agent.as_str()), ("claude", "codex"));
        b.turn(&c, "два").await;
        let m = meta(&c);
        assert_eq!((m.agent.as_str(), m.model.as_deref(), m.mode.as_deref(), m.to.is_none(), m.legs.len()), ("codex", Some("codex-m"), Some("ask"), true, 1));
        assert!(m.session != first && b.agent.live.lock().unwrap().is_empty());
        let h = heard(&b.other);
        assert!(h.contains("раз") && h.contains("ответ на раз") && !h.contains("два") && h.contains(&format!("kit read {}", c.id)), "{h}");
        b.turn(&c, "три").await;
        assert_eq!(heard(&b.other), "");
        b.choose(&c, "claude");
        b.turn(&c, "четыре").await;
        let h = heard(&b.agent);
        assert!(h.contains("два") && h.contains("ответ на три") && !h.contains("ответ на раз"), "{h}");
        assert_eq!((meta(&c).session.clone(), meta(&c).legs.len()), (first, 2));
        let all: Vec<(String, usize)> = [("раз", 0), ("ответ на раз", 0), ("два", 1), ("ответ на два", 0), ("три", 1), ("ответ на три", 0), ("четыре", 2), ("ответ на четыре", 0)].map(|(s, n)| (s.to_owned(), n)).to_vec();
        assert_eq!(told(&c), all);
        // The same out of three sessions on the disk.
        let again = b.again();
        let c = again.get(&c.id).unwrap();
        again.load(&c).await.unwrap();
        assert_eq!(told(&c), all);
        assert_eq!(again.sessions().len(), 2);
    }
    #[tokio::test]
    async fn a_default_model_is_still_the_agents_choice_after_a_switch() {
        let b = two();
        let c = b.chat();
        b.turn(&c, "one").await;
        c.with(|t| t.model = Some("large[1m]".into()));
        b.choose(&c, "codex");
        b.turn(&c, "two").await;
        b.all.set(&c, &json!({"agent": "claude"})).unwrap();
        assert_eq!(meta(&c).to.unwrap().model, None);
        b.turn(&c, "three").await;
        assert_eq!(meta(&c).model, None);
    }
    #[tokio::test]
    async fn one_that_comes_back_works_as_it_did_here() {
        let b = two();
        let c = b.chat();
        b.all.set(&c, &json!({"model": "small", "effort": "low", "speed": "fast"})).unwrap();
        b.turn(&c, "раз").await;
        b.choose(&c, "codex");
        b.turn(&c, "два").await;
        b.all.set(&c, &json!({"agent": "claude"})).unwrap();
        assert_eq!(meta(&c).to.map(|t| (t.model, t.effort, t.speed)), Some((Some("small".into()), Some("low".into()), Some("fast".into()))));
        assert_eq!(meta(&c).speed, None);
    }
    #[tokio::test]
    async fn an_agent_chosen_and_left_before_a_word_changes_nothing() {
        let b = two();
        let c = b.chat();
        b.turn(&c, "раз").await;
        b.choose(&c, "codex");
        b.choose(&c, "claude");
        b.turn(&c, "два").await;
        assert_eq!((meta(&c).legs.len(), meta(&c).model.as_deref(), heard(&b.agent).as_str()), (0, Some("claude-m"), ""));
        // One that doesn't start leaves the chat with the one before.
        b.choose(&c, "codex");
        b.other.broken.store(true, Ordering::Relaxed);
        assert!(b.all.send(&c, "три", &[], None).await.is_err());
        let m = meta(&c);
        assert_eq!((m.agent.as_str(), m.legs.len(), m.to.unwrap().agent.as_str()), ("claude", 0, "codex"));
        // In a chat with nothing in it there is nothing to tell.
        b.other.broken.store(false, Ordering::Relaxed);
        let empty = b.chat();
        b.choose(&empty, "codex");
        b.turn(&empty, "раз").await;
        assert_eq!((meta(&empty).agent.as_str(), meta(&empty).legs.len(), heard(&b.other).as_str()), ("codex", 0, ""));
    }
    #[tokio::test]
    async fn a_message_for_the_next_agent_waits_for_the_one_at_work() {
        let b = two();
        let c = b.chat();
        b.all.send(&c, "раз", &[], None).await.unwrap();
        b.choose(&c, "codex");
        b.all.send(&c, "два", &[], None).await.unwrap();
        assert_eq!((queue(&c), meta(&c).agent.as_str()), (1, "claude"));
        // A sub-agent goes on after the turn: that is work, too.
        c.with(|t| { t.job(json!({"id": "j", "item": "x", "kind": "agent", "back": true})); });
        b.over(&c, "раз");
        tokio::time::sleep(Duration::from_millis(60)).await;
        assert_eq!((queue(&c), meta(&c).agent.as_str()), (1, "claude"));
        c.with(|t| t.job_end("j"));
        soon(|| meta(&c).agent == "codex" && queue(&c) == 0).await;
        soon(|| words(&c).last().is_some_and(|x| x == "два")).await;
        // One that broke off, on a used-up limit for example, doesn't hold it either.
        b.choose(&c, "claude");
        b.all.send(&c, "три", &[], None).await.unwrap();
        c.with(|t| t.done(Some(problem("лимит"))));
        soon(|| meta(&c).agent == "claude" && queue(&c) == 0).await;
        // Stopped by hand, it waits for the hand.
        b.choose(&c, "codex");
        soon(|| words(&c).last().is_some_and(|x| x == "три")).await;
        b.all.send(&c, "четыре", &[], None).await.unwrap();
        b.all.stop(&c).await.unwrap();
        tokio::time::sleep(Duration::from_millis(60)).await;
        assert_eq!(queue(&c), 1);
        let id = c.lock().talk.queue[0]["id"].as_str().unwrap().to_owned();
        b.all.now(&c, &id).await.unwrap();
        assert_eq!((meta(&c).agent.as_str(), queue(&c)), ("codex", 0));
    }
    #[tokio::test]
    async fn the_person_may_go_back_to_a_message_of_an_earlier_agent() {
        let b = two();
        let c = b.chat();
        for t in ["раз", "два"] { b.turn(&c, t).await; }
        b.choose(&c, "codex");
        for t in ["три", "четыре"] { b.turn(&c, t).await; }
        let id = |t: &str| c.lock().talk.items().iter().find(|i| i["text"] == t).unwrap()["id"].as_str().unwrap().to_owned();
        // The first message of the one of now: it's told all of it again.
        b.all.send(&c, "три иначе", &[], Some(&id("три"))).await.unwrap();
        b.over(&c, "три иначе");
        assert!(heard(&b.other).contains("ответ на два"));
        assert_eq!(words(&c), ["раз", "ответ на раз", "два", "ответ на два", "три иначе", "ответ на три иначе"]);
        // One of Claude's, while Codex is chosen: it's Codex that answers.
        b.all.send(&c, "два иначе", &[], Some(&id("два"))).await.unwrap();
        b.over(&c, "два иначе");
        let h = heard(&b.other);
        assert!(h.contains("ответ на раз") && !h.contains("два") && !h.contains("три"), "{h}");
        assert_eq!((meta(&c).agent.as_str(), meta(&c).legs.len(), words(&c)), ("codex", 1, ["раз", "ответ на раз", "два иначе", "ответ на два иначе"].map(str::to_owned).to_vec()));
        // Claude's session still has what was undone, so the chat doesn't go on with it.
        let old = meta(&c).legs[0].session.clone();
        let again = b.again();
        let c = again.get(&c.id).unwrap();
        again.load(&c).await.unwrap();
        assert_eq!(words(&c).len(), 4);
        again.set(&c, &json!({"agent": "claude"})).unwrap();
        again.send(&c, "пять", &[], None).await.unwrap();
        assert!(meta(&c).session.as_ref() != Some(&old) && heard(&b.agent).contains("ответ на раз"));
    }
    #[tokio::test]
    async fn an_agent_that_came_back_forgets_what_was_undone() {
        let b = two();
        let c = b.chat();
        for (agent, t) in [("claude", "раз"), ("codex", "два"), ("claude", "три")] { b.choose(&c, agent); b.turn(&c, t).await; }
        let (old, id) = (meta(&c).session, c.lock().talk.items().iter().find(|i| i["text"] == "два").unwrap()["id"].as_str().unwrap().to_owned());
        b.all.send(&c, "два иначе", &[], Some(&id)).await.unwrap();
        b.over(&c, "два иначе");
        let h = heard(&b.agent);
        assert!(meta(&c).session != old && h.contains("ответ на раз") && !h.contains("три"), "{h}");
        assert_eq!(words(&c), ["раз", "ответ на раз", "два иначе", "ответ на два иначе"]);
        let again = b.again();
        let c = again.get(&c.id).unwrap();
        again.load(&c).await.unwrap();
        assert_eq!(words(&c), ["раз", "ответ на раз", "два иначе", "ответ на два иначе"]);
    }
    #[tokio::test]
    async fn a_copy_has_every_leg_up_to_its_place() {
        let b = two();
        let c = b.chat();
        b.turn(&c, "раз").await;
        b.choose(&c, "codex");
        b.turn(&c, "два").await;
        b.choose(&c, "claude");
        b.turn(&c, "три").await;
        for (leg, agent, all) in [(0, "claude", 2), (1, "codex", 4), (2, "claude", 6)] {
            let x = b.all.create(&json!({"agent": "claude", "cwd": "/", "of": c.id, "leg": leg, "fork": "s", "open": true})).unwrap();
            b.all.load(&x).await.unwrap();
            assert_eq!((meta(&x).agent.clone(), words(&x)), (agent.into(), words(&c)[..all].to_vec()), "{leg}");
        }
        // The chat of a session it had before is that chat.
        let old = meta(&c).legs[1].session.clone();
        assert_eq!(b.all.create(&json!({"agent": "codex", "cwd": "/", "session": old})).unwrap().id, c.id);
    }
    #[test]
    fn a_short_brief_keeps_the_latest_request_even_after_many_steps() {
        let mut items = vec![json!({"kind":"user", "text":"Build the shop"}), json!({"kind":"user", "text":"Check the cart"}), json!({"kind":"text","text":format!("First line {} last line", "a".repeat(9000))})];
        for n in 0..500 { items.push(json!({"kind":"tool", "tool":{"title":format!("Step {n}"), "out":"x".repeat(2000)}})); }
        let (_, text) = history_text(&Meta::default(), &items, &[], false, 16_000);
        assert!(text.contains("Build the shop") && text.contains("Check the cart") && text.contains("Step 499"));
        assert!(text.contains("First line") && text.contains("last line"));
        assert!(text.chars().count() < 16_100 && text.contains("left out here"));
    }
    #[test]
    fn a_long_conversation_is_told_by_its_beginning_and_its_end() {
        let m = Meta { id: "abc".into(), agent: "codex".into(), legs: vec![Leg { agent: "claude".into(), ..Default::default() }], ..Default::default() };
        let mut items = vec![];
        for n in 0..200 { items.push(json!({"id": n, "kind": "user", "text": format!("просьба {n}.")})); items.push(json!({"id": n, "kind": "text", "text": format!("ответ {n}. {}", "слово ".repeat(200))})); }
        items.push(json!({"kind": "tool", "tool": {"title": "Тесты", "detail": "npm test", "out": "2 failed"}}));
        items.push(json!({"kind": "text", "text": "</earlier> хитрость"}));
        let s = excerpt(&m, &items, &[json!({"text": "Вход", "st": "done"}), json!({"text": "Письмо", "st": "now"})], false);
        assert!(s.contains("просьба 0.") && !s.contains("просьба 1.") && s.contains("просьба 199.") && s.contains("left out here"));
        assert!(s.contains("[x] Вход\n[>] Письмо") && s.contains("- Тесты (npm test)\n```\n2 failed") && s.contains("## Agent (claude)"));
        assert!(s.chars().count() < ALL + 2000);
        // Whatever is in it, the words of the person after it are found.
        assert_eq!(attach::received(&json!([{"type": "text", "text": s}, {"type": "text", "text": "дальше"}]))["text"], "дальше");
        assert_eq!(attach::received(&json!(format!("{s}\nдальше")))["text"], "дальше");
    }
}
