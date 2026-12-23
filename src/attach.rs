//! Files that go with a message. The agent gets their paths as lines after the text, and pictures
//! as pictures too; a view gets them back as a list, live and from the history alike.
use crate::state_dir;
use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::path::Path;
use tokio::process::Command;

const IMAGE: &str = "[Изображение: ";
const FILE: &str = "[Файл: ";

fn media(p: &str) -> Option<&'static str> {
    match Path::new(p).extension()?.to_str()?.to_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}
pub fn is_image(p: &str) -> bool {
    media(p).is_some()
}

/// The message as the agent reads it.
pub fn join(text: &str, files: &[String]) -> String {
    let list: Vec<String> = files.iter().map(|p| format!("{}{p}]", if is_image(p) { IMAGE } else { FILE })).collect();
    [text.trim().to_owned(), list.join("\n")].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n\n")
}

/// `{text, files: [{path, name, image}]}` of a message made by `join`.
pub fn split(text: &str) -> Value {
    let (mut own, mut files) = (vec![], vec![]);
    for l in text.lines() {
        let path = l.strip_prefix(IMAGE).or(l.strip_prefix(FILE)).and_then(|p| p.strip_suffix(']')).filter(|p| p.starts_with('/'));
        match path {
            Some(p) => files.push(json!({"path": p, "name": Path::new(p).file_name().unwrap_or_default().to_string_lossy(), "image": is_image(p)})),
            None => own.push(l),
        }
    }
    json!({"text": own.join("\n").trim(), "files": files})
}

/// A picture for Claude's API, made smaller when it's over what the API takes.
pub async fn block(path: &str) -> Option<Value> {
    const MAX: u64 = 3_500_000;
    let (mut kind, mut from) = (media(path)?, path.to_owned());
    let small = std::env::temp_dir().join(format!("herdr-kit-{}.jpg", uuid::Uuid::new_v4().simple()));
    if std::fs::metadata(path).ok()?.len() > MAX {
        let ok = Command::new("sips").args(["-s", "format", "jpeg", "-s", "formatOptions", "80", "-Z", "2000", path, "--out"]).arg(&small).output().await.is_ok_and(|o| o.status.success());
        if !ok { return None }
        (kind, from) = ("image/jpeg", small.to_string_lossy().into_owned());
    }
    let bytes = std::fs::read(&from).ok();
    let _ = std::fs::remove_file(&small);
    Some(json!({"type": "image", "source": {"type": "base64", "media_type": kind, "data": data_encoding::BASE64.encode(&bytes?)}}))
}

/// A long paste goes as a file: the message stays readable and the agent reads what it needs.
pub fn text(s: &str) -> Result<Value> {
    let p = state_dir().join("pasted").join(format!("text-{}.txt", &uuid::Uuid::new_v4().simple().to_string()[..8]));
    crate::write_private(&p, s)?;
    Ok(json!([p]))
}

const PASTEBOARD: &str = r#"
ObjC.import('AppKit');
function run(argv) {
  const p = argv[1] ? $.NSPasteboard.pasteboardWithName(argv[1]) : $.NSPasteboard.generalPasteboard;
  const urls = p.readObjectsForClassesOptions($([$.NSURL]), $({ NSPasteboardURLReadingFileURLsOnlyKey: true })), out = [];
  for (let i = 0; urls && !urls.isNil() && i < urls.count; i++) out.push(ObjC.unwrap(urls.objectAtIndex(i).path));
  if (!out.length) {
    let d = p.dataForType('public.png');
    if (d.isNil()) { const t = p.dataForType('public.tiff'); if (!t.isNil()) d = $.NSBitmapImageRep.imageRepWithData(t).representationUsingTypeProperties(4, $({})); }
    if (!d.isNil() && d.writeToFileAtomically(argv[0], true)) out.push(argv[0]);
  }
  return JSON.stringify(out);
}"#;

/// Files copied in Finder, or a copied picture saved as a file. `board`: a pasteboard's name, for tests.
pub async fn clipboard(board: &str) -> Result<Value> {
    let dir = state_dir().join("pasted");
    std::fs::create_dir_all(&dir)?;
    let to = dir.join(format!("{}.png", &uuid::Uuid::new_v4().simple().to_string()[..8]));
    if cfg!(target_os = "macos") {
        let o = Command::new("osascript").args(["-l", "JavaScript", "-e", PASTEBOARD]).arg(&to).args(Some(board).filter(|b| !b.is_empty())).output().await?;
        return serde_json::from_slice(&o.stdout).with_context(|| String::from_utf8_lossy(&o.stderr).trim().to_owned());
    }
    let o = Command::new("xclip").args(["-selection", "clipboard", "-t", "image/png", "-o"]).output().await?;
    if !o.status.success() || o.stdout.is_empty() { return Ok(json!([])) }
    std::fs::write(&to, o.stdout)?;
    Ok(json!([to]))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_message_comes_back_as_it_was_sent() {
        let sent = join("Смотри\nсюда ", &["/a/b c.png".into(), "/a/x.rs".into()]);
        assert_eq!(sent, "Смотри\nсюда\n\n[Изображение: /a/b c.png]\n[Файл: /a/x.rs]");
        assert_eq!(split(&sent), json!({"text": "Смотри\nсюда", "files": [{"path": "/a/b c.png", "name": "b c.png", "image": true}, {"path": "/a/x.rs", "name": "x.rs", "image": false}]}));
        assert_eq!(split("a [Файл: x] b")["files"], json!([]));
        assert_eq!(join("", &["/x.rs".into()]), "[Файл: /x.rs]");
    }
}
