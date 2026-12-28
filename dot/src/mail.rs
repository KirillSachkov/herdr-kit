use super::*;
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD as URL64},
};
use mailparse::{MailAddr, addrparse};

pub fn address(s: &str) -> bool {
    let Some((user, host)) = s.split_once('@') else {
        return false;
    };
    s.len() <= 254
        && !user.is_empty()
        && !user.starts_with('.')
        && !user.ends_with('.')
        && !s.contains("..")
        && user
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._+-".contains(&b))
        && host.contains('.')
        && host.split('.').all(|label| {
            !label.is_empty()
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}
pub fn dot_address(s: &str) -> bool {
    address(s) && (s.ends_with("@dotmail.com") || s.ends_with(".dotmail.com"))
}
fn encoded(data: &[u8]) -> String {
    STANDARD
        .encode(data)
        .as_bytes()
        .chunks(76)
        .map(|c| std::str::from_utf8(c).unwrap())
        .collect::<Vec<_>>()
        .join("\r\n")
}
pub fn id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
fn rfc_id(s: &str) -> bool {
    s.starts_with('<')
        && s.ends_with('>')
        && s.contains('@')
        && s.len() < 256
        && s[1..s.len() - 1]
            .bytes()
            .all(|c| c.is_ascii_graphic() && c != b'<' && c != b'>')
}
pub fn outgoing(
    state: &State,
    owner: &str,
    dot: &str,
    text: &str,
    attachment: Option<&[u8]>,
) -> Result<Value> {
    ensure!(
        address(owner) && dot_address(dot) && id(&state.tag),
        "address"
    );
    ensure!(!text.trim().is_empty() && text.len() <= 32000, "message");
    let mut headers = format!(
        "From: {owner}\r\nTo: {dot}\r\nSubject: Herdr Dot {}\r\nMIME-Version: 1.0\r\n",
        state.tag
    );
    let mut req = json!({});
    if !state.thread.is_empty() {
        ensure!(id(&state.thread) && rfc_id(&state.reference), "reference");
        req["threadId"] = json!(&state.thread);
        headers += &format!("In-Reply-To: {0}\r\nReferences: {0}\r\n", state.reference)
    }
    let plain = format!(
        "Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}",
        encoded(text.as_bytes())
    );
    let raw = if let Some(bytes) = attachment {
        ensure!(bytes.len() <= 1024 * 1024, "attachment");
        let b = format!("herdr_{}", state.tag);
        format!(
            "{headers}Content-Type: multipart/mixed; boundary=\"{b}\"\r\n\r\n--{b}\r\n{plain}\r\n--{b}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Disposition: attachment; filename=\"attachment.txt\"\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n--{b}--\r\n",
            encoded(bytes)
        )
    } else {
        format!("{headers}{plain}\r\n")
    };
    req["raw"] = json!(URL64.encode(raw));
    Ok(req)
}
fn header<'a>(p: &'a Value, key: &str) -> Option<&'a str> {
    let mut matches = p["headers"].as_array()?.iter().filter(|h| {
        h["name"]
            .as_str()
            .is_some_and(|s| s.eq_ignore_ascii_case(key))
    });
    let v = matches.next()?["value"].as_str()?;
    matches.next().is_none().then_some(v)
}
fn only(p: &Value, key: &str, want: &str) -> bool {
    let Some(list) = header(p, key).and_then(|s| addrparse(s).ok()) else {
        return false;
    };
    matches!(&list[..],[MailAddr::Single(a)] if a.addr.eq_ignore_ascii_case(want))
}
fn plain(p: &Value) -> Option<String> {
    if !p["filename"].as_str().unwrap_or("").is_empty()
        || header(p, "Content-Disposition")
            .is_some_and(|v| v.to_ascii_lowercase().contains("attachment"))
    {
        return None;
    }
    if p["mimeType"] == "text/plain" {
        let data = p["body"]["data"].as_str()?;
        let bytes = URL64.decode(data.trim_end_matches('=')).ok()?;
        return String::from_utf8(bytes)
            .ok()
            .filter(|s| !s.trim().is_empty() && s.len() <= 100_000);
    }
    if p["mimeType"].as_str()?.starts_with("multipart/") {
        return p["parts"].as_array()?.iter().find_map(plain);
    }
    None
}
pub fn receive(state: &mut State, v: &Value, owner: &str, dot: &str) -> Result<usize> {
    ensure!(
        v["id"] == state.thread && !state.thread.is_empty(),
        "thread"
    );
    let mut linked = false;
    let mut filtered = 0;
    for m in v["messages"].as_array().context("thread")? {
        if linked {
            filtered += 1;
        }
        let p = &m["payload"];
        let Some(mid) = m["id"].as_str().filter(|s| id(s)) else {
            continue;
        };
        if m["threadId"] != state.thread {
            continue;
        }
        let Some(reference) = header(p, "Message-ID").filter(|s| rfc_id(s)) else {
            continue;
        };
        let labels = m["labelIds"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        if mid == state.sent
            && labels.iter().any(|x| x == "SENT")
            && only(p, "From", owner)
            && only(p, "To", dot)
        {
            state.reference = reference.into();
            linked = true;
            continue;
        }
        if !linked
            || labels
                .iter()
                .any(|x| x == "SPAM" || x == "TRASH" || x == "DRAFT")
            || !only(p, "From", dot)
            || !only(p, "To", owner)
        {
            continue;
        }
        if header(p, "Subject").is_none_or(|s| !s.ends_with(&format!("Herdr Dot {}", state.tag))) {
            continue;
        }
        let Some(body) = plain(p) else { continue };
        filtered -= 1;
        if let Some(list) = header(p, "From").and_then(|v| addrparse(v).ok())
            && let [MailAddr::Single(a)] = &list[..]
        {
            state.display_name = a.display_name.clone().filter(|s| {
                !s.is_empty()
                    && s.len() <= 80
                    && !s.contains(['@', '\r', '\n'])
                    && !s.contains("=?")
            });
        }
        state.reference = reference.into();
        if !state.items.iter().any(|x| x.id == mid) {
            state.items.push(Item {
                id: mid.into(),
                body,
                mine: false,
            });
        }
    }
    ensure!(linked, "thread");
    Ok(filtered)
}
