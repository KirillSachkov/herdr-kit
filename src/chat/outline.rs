//! An index into the part of a conversation the window has not drawn yet.
use super::*;

/// A big journal is decoded only at the boundary with the live tail. Keep
/// neighbouring pages briefly so a scroll across that boundary can continue
/// without decoding it all on each request. Positions are in the full thread.
pub(super) struct History {
    generation: Arc<()>,
    read: Instant,
    start: usize,
    len: usize,
    rows: Vec<Value>,
}

impl History {
    pub(super) fn expired(&self) -> bool {
        self.read.elapsed() > Duration::from_secs(90) || Arc::strong_count(&self.generation) == 1
    }
    fn near(&mut self, at: usize) {
        // Limit both the number of records and the space used by long outputs.
        fn weight(v: &Value) -> usize {
            std::mem::size_of::<Value>() + match v {
                Value::String(s) => s.capacity(),
                Value::Array(a) => a.iter().map(weight).sum(),
                Value::Object(o) => o.iter().map(|(k, v)| 64 + k.capacity() + weight(v)).sum(),
                _ => 0,
            }
        }
        let mut room: usize = 8 * 1024 * 1024;
        let (mut a, mut b) = (at.min(self.len), at.min(self.len));
        for _ in 0..1200 {
            if a > 0 {
                let Some(left) = room.checked_sub(weight(&self.rows[a - 1])) else { break };
                room = left;
                a -= 1;
            }
            if b < self.len {
                let Some(left) = room.checked_sub(weight(&self.rows[b])) else { break };
                room = left;
                b += 1;
            }
            if a == 0 && b == self.len { return }
        }
        self.start = a;
        self.rows = self.rows.drain(a..b).collect();
    }
}

struct Page<'a> {
    how: &'static str,
    id: &'a str,
    limit: usize,
    reach: usize,
}

impl Page<'_> {
    /// None means this interval of the journal doesn't cover the page.
    fn read(&self, c: &Chat, history: Option<&History>) -> Option<(Value, usize)> {
        let Self { how, id, limit, reach } = *self;
        let prefix = history.map_or(0, |h| h.len);
        let past = history.and_then(|h| h.rows.iter().position(|v| v["id"] == id).map(|p| h.start + p));
        let i = c.lock();
        if history.is_some_and(|h| !Arc::ptr_eq(&i.history, &h.generation)) { return None }
        let at = if how == "first" { 0 } else { i.talk.place(id).map(|n| n + prefix).or(past)? };
        let total = prefix + i.talk.items().len();
        let from = at.saturating_sub(reach) + usize::from(how == "after");
        let end = if how == "before" { at } else { (from + limit).min(total) };
        let mut items = Vec::with_capacity(end - from);
        if from < prefix {
            let h = history?;
            items.extend_from_slice(h.rows.get(from.checked_sub(h.start)?..end.min(prefix) - h.start)?);
        }
        if end > prefix { items.extend_from_slice(&i.talk.items()[from.saturating_sub(prefix)..end - prefix]); }
        let mut older = from + (i.cut && history.is_none()) as usize;
        drop(i);
        // Prefer a complete first turn. Never skip the requested item or
        // leave a hole between a page and its predecessor.
        if from > 0 && let Some(n) = items.iter().take(reach.min(limit / 5)).position(|v| v["kind"] == "user") {
            items.drain(..n);
            older += n;
        }
        let mut page = json!({"chat":c.id, "older":older});
        page[how] = if how == "first" { Value::Bool(true) } else { json!(id) };
        if how != "before" { page["newer"] = json!(total - end); }
        page["items"] = Value::Array(items);
        Some((page, at))
    }
}

impl Chats {
    /// Pages are addressed by item id. Output received during a read cannot
    /// shift the boundary or change anyone's live subscription.
    pub async fn history(&self, c: &Arc<Chat>, request: &Value) -> Result<Value> {
        let limit = request["limit"].as_u64().unwrap_or(120).clamp(1, 200) as usize;
        let missing = || said!("That message is no longer in this thread");
        let (how, id) = if request["first"] == true { ("first", "") }
            else { ["before", "after", "around"].into_iter().find_map(|k| request[k].as_str().map(|id| (k, id))).with_context(missing)? };
        let reach = match how { "before" => limit, "around" => limit / 4, _ => 0 };
        let page = Page { how, id, limit, reach };
        let disk = {
            let i = c.lock();
            (i.cut && (how == "first" || i.talk.place(id).is_none_or(|n| n < reach))).then(|| i.history.clone())
        };
        let Some(generation) = disk else { return page.read(c, None).map(|p| p.0).with_context(missing) };
        let cached = self.history.lock().unwrap().clone();
        if let Some(h) = cached && !h.expired() && Arc::ptr_eq(&generation, &h.generation)
            && let Some((reply, _)) = page.read(c, Some(&h)) { return Ok(reply) }
        let rows = self.early(c).await?;
        let mut h = History { generation, len: rows.len(), rows, start: 0, read: Instant::now() };
        let (reply, at) = page.read(c, Some(&h)).with_context(missing)?;
        let h = tokio::task::spawn_blocking(move || { h.near(at); Arc::new(h) }).await?;
        *self.history.lock().unwrap() = Some(h);
        Ok(reply)
    }

    pub async fn outline(&self, c: &Arc<Chat>) -> Result<Value> {
        let (items, cut) = { let i = c.lock(); (i.talk.items().to_vec(), i.cut) };
        let early = if cut { self.early(c).await? } else { vec![] };
        Ok(tokio::task::spawn_blocking(move || prompts(&early, &items)).await?)
    }
}

fn prompts(early: &[Value], items: &[Value]) -> Value {
    let mut list = Vec::new();
    let mut current = None;
    let preview = |s: &str| tools::clip(&s.split_whitespace().collect::<Vec<_>>().join(" "), 200);
    for (n, i) in early.iter().chain(items).enumerate() {
        let text = i["text"].as_str().unwrap_or("");
        if i["kind"] == "user" {
            current = None;
            if text.trim_start().starts_with("<thread kind=") { continue }
            let file = i["files"][0]["name"].as_str().or(i["files"][0]["path"].as_str()).unwrap_or("");
            list.push(json!({"id":i["id"], "text":preview(if text.trim().is_empty() { file } else { text }),
                "ts":i["ts"], "back":early.len()+items.len()-n}));
            current = list.last_mut();
        } else if i["kind"] == "text" && !text.trim().is_empty() && let Some(row) = &mut current {
            row["reply"] = preview(text).into();
        }
    }
    json!({"items":list, "last":items.last().map(|i| &i["id"])})
}
