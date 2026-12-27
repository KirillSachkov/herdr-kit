//! An index into the part of a conversation the window has not drawn yet.
use super::*;

impl Chats {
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
