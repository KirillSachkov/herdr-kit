//! Files that go with a message. The agent gets their paths as lines after the text, and pictures
//! as pictures too; a view gets them back as a list, live and from the history alike.
use crate::{cache, state_dir, windows};
use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use tokio::process::Command;

const IMAGE: &str = "[Image: ";
const FILE: &str = "[File: ";
/// The same in chats of 0.1.
const BEFORE: [&str; 2] = ["[Изображение: ", "[Файл: "];
/// Stands for a picture that can't be shown.
pub const PICTURE: &str = "[picture]";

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
        let path = [IMAGE, FILE].iter().chain(&BEFORE).find_map(|k| l.strip_prefix(k)).and_then(|p| p.strip_suffix(']')).filter(|p| std::path::Path::new(p).has_root());
        match path {
            Some(p) => files.push(json!({"path": p, "name": Path::new(p).file_name().unwrap_or_default().to_string_lossy(), "image": is_image(p)})),
            None => own.push(l),
        }
    }
    json!({"text": own.join("\n").trim(), "files": files})
}

/// What another agent said before, put in front of a message for the one that goes on: it's the agent's to read, no view shows it.
const EARLIER: &str = "<earlier-conversation>\n";
const AND_NOW: &str = "\n</earlier-conversation>";
pub fn earlier(text: &str) -> String { format!("{EARLIER}{}{AND_NOW}", text.trim().replace("earlier-conversation>", "earlier_conversation>")) }
/// What an agent has to know of the place it's in, for one that can't be told in any other way. It comes after the words of the person: a conversation gets its name by its first ones.
const PLACE: &str = "<about-this-chat>\n";
pub fn aside(text: &str) -> String { format!("\n{PLACE}{}\n</about-this-chat>", text.trim()) }
/// A name an agent made of its first message, without ours in it. It may be cut in the middle of them.
pub fn titled(s: &str) -> &str {
    if s.starts_with(EARLIER.trim_end()) { return "" }
    s.split_once(&PLACE[..6]).map_or(s, |x| x.0).trim()
}
/// The message without them.
fn after(s: &str) -> &str {
    let s = s.strip_prefix(EARLIER).and_then(|s| s.split_once(AND_NOW)).map_or(s, |x| x.1.trim_start_matches('\n'));
    s.split_once(PLACE).map_or(s, |x| x.0.trim_end())
}

/// The person's words in a message as an agent keeps it: a string or blocks. None: neither words nor pictures. Cheap: no picture is touched.
pub fn words(content: &Value) -> Option<String> {
    if let Value::String(s) = content { return Some(after(s).to_owned()).filter(|s| !s.trim().is_empty()) }
    let mut any = false;
    let words: Vec<String> = content.as_array()?.iter().filter_map(|b| {
        any |= is_picture(b);
        match b["type"].as_str()? {
            "skill" | "mention" => Some(format!("${}", b["name"].as_str()?)),
            // Claude Code adds its own words in blocks like the person's.
            _ => b["text"].as_str().map(after).filter(|s| !s.is_empty() && !s.trim_start().starts_with("<system-reminder>")).map(str::to_owned),
        }
    }).collect();
    (any || words.iter().any(|w| !w.trim().is_empty())).then(|| words.join("\n"))
}
fn is_picture(b: &Value) -> bool {
    matches!(b["type"].as_str(), Some("image" | "localImage" | "input_image"))
}

/// `{text, files}` of a message as an agent keeps it, sent from this app or another. Pictures another app kept inside the session become files.
pub fn received(content: &Value) -> Value {
    let mut m = split(&words(content).unwrap_or_default());
    let blocks: Vec<&Value> = content.as_array().into_iter().flatten().filter(|b| is_picture(b)).collect();
    // A picture of ours has its path in the text.
    if blocks.is_empty() || m["files"].as_array().is_some_and(|f| f.iter().any(|f| f["image"] == true)) { return m }
    let mut found: Vec<String> = blocks.iter().filter_map(|b| b["path"].as_str()).filter(|p| is_image(p)).map(str::to_owned).collect();
    let inline: Vec<Value> = blocks.iter().filter_map(|b| {
        let (head, data) = b["url"].as_str().or(b["image_url"].as_str())?.strip_prefix("data:")?.split_once(";base64,")?;
        Some(json!({"type": "image", "data": data, "mimeType": head}))
    }).collect();
    found.extend(pictures(content));
    found.extend(pictures(&inline.into()));
    let mut t = m["text"].as_str().unwrap_or("").to_owned();
    if found.is_empty() {
        m["text"] = format!("{PICTURE}\n{t}").trim().into();
        return m;
    }
    // Marks another app left in the words for them.
    for n in 1..=found.len().max(20) { t = t.replace(&format!("[Image #{n}] "), "").replace(&format!("[Image #{n}]"), ""); }
    m["text"] = t.trim().into();
    if let Some(f) = m["files"].as_array_mut() { f.splice(0..0, found.iter().map(|p| json!({"path": p, "name": tr!("Picture"), "image": true}))); }
    m
}

fn shown() -> PathBuf { state_dir().join("shown") }
/// Pictures inside a message or a tool's result, as files: a view draws only those.
pub fn pictures(c: &Value) -> Vec<String> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    c.as_array().into_iter().flatten().filter(|b| b["type"] == "image").take(8).filter_map(|b| {
        let (data, kind) = (b["source"]["data"].as_str().or(b["data"].as_str())?, b["source"]["media_type"].as_str().or(b["mimeType"].as_str()).unwrap_or("image/png"));
        let mut h = DefaultHasher::new();
        data.hash(&mut h);
        let name = format!("{:016x}.{}", h.finish(), match kind { "image/jpeg" => "jpg", "image/gif" => "gif", "image/webp" => "webp", _ => "png" });
        cache::made(&shown(), &name, || Ok(data_encoding::BASE64.decode(data.as_bytes())?)).ok().map(|p| p.to_string_lossy().into_owned())
    }).collect()
}
/// They come back out of the sessions when they're needed: old ones needn't stay. What was pasted here has no other copy and is kept.
pub fn tidy() {
    cache::expire(&shown(), 14);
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
    cache::write(&p, s)?;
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

/// The same of Windows, a path in a line.
const COPIED: &str = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $c = [Windows.Forms.Clipboard]; if ($c::ContainsFileDropList()) { $c::GetFileDropList() } elseif ($c::ContainsImage()) { $c::GetImage().Save('TO', [Drawing.Imaging.ImageFormat]::Png); 'TO' }";

/// A MIME type at a time on X11 or Wayland. On desktops with both, prefer the native clipboard.
pub fn selection(kind: &str, write: bool) -> Command {
    let wl = if write { "wl-copy" } else { "wl-paste" };
    if std::env::var_os("WAYLAND_DISPLAY").is_some() && std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).any(|p| p.join(wl).is_file()) {
        let mut cmd = Command::new(wl);
        if !write { cmd.arg("--no-newline"); }
        cmd.args(["--type", kind]);
        cmd
    } else {
        let mut cmd = Command::new("xclip");
        cmd.args(["-selection", "clipboard", "-t", kind, if write { "-i" } else { "-o" }]);
        cmd
    }
}

/// Files copied in Finder, or a copied picture saved as a file. `board`: a pasteboard's name, for tests.
pub async fn clipboard(board: &str) -> Result<Value> {
    let dir = state_dir().join("pasted");
    std::fs::create_dir_all(&dir)?;
    let to = dir.join(format!("{}.png", &uuid::Uuid::new_v4().simple().to_string()[..8]));
    if cfg!(target_os = "macos") {
        let o = Command::new("osascript").args(["-l", "JavaScript", "-e", PASTEBOARD]).arg(&to).args(Some(board).filter(|b| !b.is_empty())).output().await?;
        return serde_json::from_slice(&o.stdout).with_context(|| String::from_utf8_lossy(&o.stderr).trim().to_owned());
    }
    if cfg!(windows) || windows::is() {
        // The clipboard is of Windows, and so are the paths in it.
        let win = if cfg!(windows) {to.to_string_lossy().into_owned()} else {
        let at = Command::new("wslpath").arg("-w").arg(&dir).output().await?;
        format!("{}\\{}", String::from_utf8_lossy(&at.stdout).trim(), to.file_name().unwrap_or_default().to_string_lossy())}.replace('\'', "''");
        let o = Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-STA", "-Command", &COPIED.replace("TO", &win)]).output().await?;
        return Ok(String::from_utf8_lossy(&o.stdout).lines().map(str::trim).filter(|l| !l.is_empty()).map(windows::here).collect());
    }
    let o = selection("text/uri-list", false).output().await?;
    let files: Vec<_> = String::from_utf8_lossy(&o.stdout).lines().filter_map(|line| crate::web::file(line.trim())).collect();
    if !files.is_empty() { return Ok(json!(files)) }
    let o = selection("image/png", false).output().await?;
    if !o.status.success() || o.stdout.is_empty() { return Ok(json!([])) }
    cache::write(&to, o.stdout)?;
    Ok(json!([to]))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_name_made_of_a_message_has_nothing_of_ours() {
        let m = format!("Почини вход {}", aside("The user reads").replace('\n', " "));
        assert_eq!([titled(&m), titled(&m[..m.find("this").unwrap()]), titled("Вход"), titled(&earlier("x"))], ["Почини вход", "Почини вход", "Вход", ""]);
    }
    #[test]
    fn a_message_comes_back_as_it_was_sent() {
        let sent = join("Смотри\nсюда ", &["/a/b c.png".into(), "/a/x.rs".into()]);
        assert_eq!(sent, "Смотри\nсюда\n\n[Image: /a/b c.png]\n[File: /a/x.rs]");
        assert_eq!(split("a\n\n[Изображение: /a/b.png]\n[Файл: /x]")["files"].as_array().unwrap().len(), 2);
        assert_eq!(split(&sent), json!({"text": "Смотри\nсюда", "files": [{"path": "/a/b c.png", "name": "b c.png", "image": true}, {"path": "/a/x.rs", "name": "x.rs", "image": false}]}));
        assert_eq!(split("a [File: x] b")["files"], json!([]));
        assert_eq!(join("", &["/x.rs".into()]), "[File: /x.rs]");
    }
    #[test]
    fn a_message_from_any_app_and_agent_gives_its_words_and_pictures() {
        let of = |c: Value| { let m = received(&c); (m["text"].as_str().unwrap().to_owned(), m["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap().to_owned()).collect::<Vec<_>>()) };
        // Ours: the path is in the words, and the picture beside them is the same one.
        let ours = join("вот", &["/a/b.png".into()]);
        assert_eq!(of(json!([{"type": "text", "text": ours}, {"type": "image", "source": {"data": "iVBORw=="}}])), ("вот".into(), vec!["/a/b.png".into()]));
        assert_eq!(of(json!([{"type": "localImage", "path": "/a/b.png"}, {"type": "text", "text": "вот"}])), ("вот".into(), vec!["/a/b.png".into()]));
        assert_eq!(of(json!([{"type": "skill", "name": "review"}, {"type": "text", "text": "код"}])), ("$review\nкод".into(), vec![]));
        assert_eq!(of(json!([{"type": "text", "text": "<system-reminder>x</system-reminder>"}, {"type": "text", "text": "привет"}])).0, "привет");
        // Kept inside the session, two ways.
        for b in [json!({"type": "image", "source": {"media_type": "image/png", "data": "iVBORw=="}}), json!({"type": "image", "url": "data:image/png;base64,iVBORw=="})] {
            let (t, f) = of(json!([b, {"type": "text", "text": "[Image #1] смотри"}]));
            assert_eq!((t.as_str(), std::fs::read(&f[0]).unwrap()), ("смотри", vec![0x89, b'P', b'N', b'G']));
        }
        assert_eq!(of(json!([{"type": "image", "source": {"data": "?"}}])), (PICTURE.into(), vec![]));
        assert_eq!((words(&json!([{"type": "image"}])), words(&json!([{"type": "tool"}]))), (Some(String::new()), None));
    }
}
