//! Folder listings, fuzzy file search, text search, and safe reads and writes.
use crate::view;
use anyhow::{Context, Result, bail};
use ignore::{WalkBuilder, WalkState};
use nucleo_matcher::{Config, Matcher, Utf32Str, pattern::{CaseMatching, Normalization, Pattern}};
use serde_json::{Value, json};
use std::{collections::HashMap, hash::{Hash, Hasher}, io::{ErrorKind, Read, Write}, path::{Path, PathBuf}, sync::{Mutex, atomic::{AtomicUsize, Ordering}}, time::{Duration, Instant}};

pub const MAX_TEXT: u64 = 2 * 1024 * 1024;

pub fn version(bytes: &[u8]) -> String {
    let mut h = std::hash::DefaultHasher::new();
    bytes.hash(&mut h);
    format!("{:x}-{}", h.finish(), bytes.len())
}

/// The entries of each asked folder (paths relative to `root`, "" is the root itself).
pub fn tree(root: &Path, dirs: &[String]) -> Result<Value> {
    let ignored = {
        let mut b = ignore::gitignore::GitignoreBuilder::new(root);
        b.add(root.join(".gitignore"));
        b.build().unwrap_or_else(|_| ignore::gitignore::Gitignore::empty())
    };
    let mut out = serde_json::Map::new();
    for dir in dirs {
        let Ok(read) = std::fs::read_dir(root.join(dir)) else { continue };
        let mut entries: Vec<(bool, String, bool)> = read
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().into_string().ok()?;
                if name == ".git" || name == ".DS_Store" {
                    return None;
                }
                let is_dir = e.path().is_dir();
                let ig = ignored.matched_path_or_any_parents(Path::new(dir).join(&name), is_dir).is_ignore();
                Some((is_dir, name, ig))
            })
            .collect();
        entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase())));
        entries.truncate(3000);
        out.insert(dir.clone(), entries.into_iter().map(|(d, n, i)| json!([n, d as u8, i as u8])).collect());
    }
    Ok(Value::Object(out))
}

type Index = std::sync::Arc<Vec<String>>;
static INDEX: Mutex<Option<HashMap<PathBuf, (Instant, Index)>>> = Mutex::new(None);

/// Every non-ignored file, kept a few seconds so typing in the search box stays instant.
fn index(root: &Path) -> Index {
    if let Some((at, list)) = INDEX.lock().unwrap().get_or_insert_default().get(root)
        && at.elapsed() < Duration::from_secs(8)
    {
        return list.clone();
    }
    let found = Mutex::new(Vec::new());
    WalkBuilder::new(root).hidden(false).filter_entry(|e| e.file_name() != ".git").threads(6).build_parallel().run(|| {
        Box::new(|e| {
            if let Ok(e) = e
                && e.file_type().is_some_and(|t| t.is_file())
                && let Ok(p) = e.path().strip_prefix(root)
            {
                let mut f = found.lock().unwrap();
                f.push(p.to_string_lossy().into_owned());
                if f.len() > 200_000 {
                    return WalkState::Quit;
                }
            }
            WalkState::Continue
        })
    });
    let mut list = found.into_inner().unwrap();
    list.sort();
    let list = std::sync::Arc::new(list);
    let mut all = INDEX.lock().unwrap();
    let all = all.get_or_insert_default();
    all.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
    all.insert(root.into(), (Instant::now(), list.clone()));
    list
}

pub fn find(root: &Path, q: &str) -> Vec<String> {
    let list = index(root);
    let pattern = Pattern::parse(q, CaseMatching::Smart, Normalization::Smart);
    let mut m = Matcher::new(Config::DEFAULT.match_paths());
    let mut buf = Vec::new();
    let mut hits: Vec<(u32, &String)> =
        list.iter().filter_map(|p| Some((pattern.score(Utf32Str::new(p, &mut buf), &mut m)?, p))).collect();
    hits.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.len().cmp(&b.1.len())));
    hits.into_iter().take(200).map(|(_, p)| p.clone()).collect()
}

/// Literal, smart-case text search: [[path, line, text], …], at most 500 lines.
pub fn grep(root: &Path, q: &str) -> Result<Value> {
    if q.trim().len() < 2 {
        return Ok(json!([]));
    }
    let re = regex::bytes::RegexBuilder::new(&regex::escape(q)).case_insensitive(!q.chars().any(char::is_uppercase)).build()?;
    let (found, count) = (Mutex::new(Vec::new()), AtomicUsize::new(0));
    WalkBuilder::new(root).hidden(false).max_filesize(Some(MAX_TEXT)).filter_entry(|e| e.file_name() != ".git").threads(6).build_parallel().run(|| {
        Box::new(|e| {
            if count.load(Ordering::Relaxed) >= 500 {
                return WalkState::Quit;
            }
            let Ok(e) = e else { return WalkState::Continue };
            if !e.file_type().is_some_and(|t| t.is_file()) {
                return WalkState::Continue;
            }
            let Ok(bytes) = std::fs::read(e.path()) else { return WalkState::Continue };
            if bytes[..bytes.len().min(4096)].contains(&0) || !re.is_match(&bytes) {
                return WalkState::Continue;
            }
            let path = e.path().strip_prefix(root).unwrap_or(e.path()).to_string_lossy().into_owned();
            let hits: Vec<(usize, String)> = bytes
                .split(|b| *b == b'\n')
                .enumerate()
                .filter(|(_, l)| re.is_match(l))
                .take(30)
                .map(|(i, l)| (i + 1, String::from_utf8_lossy(l).trim().chars().take(240).collect()))
                .collect();
            count.fetch_add(hits.len(), Ordering::Relaxed);
            found.lock().unwrap().push((path, hits));
            WalkState::Continue
        })
    });
    let mut found = found.into_inner().unwrap();
    found.sort();
    Ok(found.into_iter().flat_map(|(p, h)| h.into_iter().map(move |(n, t)| json!([p, n, t]))).take(500).collect())
}

/// Herdr draws pictures only from its own folder: a link to the file there, by another name when the file changes.
/// Links nobody asked for in a week go.
pub fn picture(path: &Path, dir: &Path) -> Result<Value> {
    use std::{hash::{DefaultHasher, Hash, Hasher}, os::unix::fs::MetadataExt};
    let m = std::fs::metadata(path).with_context(|| format!("Нет картинки {}", path.display()))?;
    let mut h = DefaultHasher::new();
    (path, m.mtime(), m.mtime_nsec(), m.len()).hash(&mut h);
    let name = format!("{:016x}.{}", h.finish(), path.extension().and_then(|e| e.to_str()).unwrap_or("png").to_lowercase());
    let to = dir.join(&name);
    if !to.exists() {
        std::fs::create_dir_all(dir)?;
        crate::cache::expire(dir, 7);
        if std::fs::hard_link(path, &to).is_err() { crate::cache::write(&to, std::fs::read(path)?)?; }
    }
    let (w, h) = crate::diagram::size(&to).unwrap_or_default();
    Ok(json!({"name": name, "w": w, "h": h}))
}

/// How big a text is shown at all, by its start; and how much of it goes to the window.
const PEEK: u64 = 1024 * 1024;

/// `kind` of what is there: a text to edit, what `view::show` makes something of, or neither. `have`: the version the window has got; the same one isn't sent again.
/// `look`: "sheet", "page" or "web", a text that can be shown as such. `part`: only its first million of bytes, `letters`: how it's written when not in UTF-8; neither can be edited.
pub fn read(path: &Path, have: Option<&str>) -> Result<Value> {
    let meta = std::fs::metadata(path).with_context(|| format!("Нет файла {}", path.display()))?;
    if meta.is_dir() { return Ok(json!({"kind": "dir"})) }
    // A pipe or a device would never end.
    if !meta.is_file() { return Ok(json!({"kind": "binary", "size": 0, "version": "0"})) }
    let at = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
    let quick = format!("{at:x}-{}", meta.len());
    let look = match view::ext(path).as_str() { "csv" | "tsv" => Some("sheet"), "ipynb" => Some("page"), "html" | "htm" | "xhtml" => Some("web"), "svg" => Some("image"), _ => None };
    // A `.key` may be a presentation or a few letters.
    let words = || { let mut b = Vec::new(); std::fs::File::open(path).and_then(|f| f.take(512).read_to_end(&mut b)).is_ok() && b.is_ascii() && view::decode(&b).is_some() };
    let kind = view::kind(path).filter(|k| *k != "other" || !words());
    if (kind.is_some() || meta.len() > MAX_TEXT) && have == Some(&quick) { return Ok(json!({"kind": "same"})) }
    if let Some(kind) = kind { return Ok(json!({"kind": kind, "size": meta.len(), "version": quick})) }
    let mut bytes = Vec::new();
    let part = meta.len() > MAX_TEXT;
    std::fs::File::open(path).and_then(|f| f.take(if part { PEEK } else { u64::MAX }).read_to_end(&mut bytes)).with_context(|| format!("Не удалось прочитать {}", path.display()))?;
    // A part ends with a whole line.
    if part && let Some(n) = bytes.iter().rposition(|b| *b == b'\n') { bytes.truncate(n + 1); }
    let v = if part { quick } else { version(&bytes) };
    if have == Some(&v) { return Ok(json!({"kind": "same"})) }
    let Some((text, letters)) = view::decode(&bytes) else { return Ok(json!({"kind": "binary", "size": meta.len(), "version": v})) };
    let mut out = json!({"kind": "text", "text": text, "version": v, "size": meta.len()});
    if let Some(l) = look { out["look"] = l.into(); }
    if part { out["part"] = true.into(); }
    if let Some(l) = letters { out["letters"] = l.into(); }
    Ok(out)
}
/// What stands at each path: "file", "dir" or null.
pub fn exists(paths: &[String]) -> Value {
    paths.iter().take(500).map(|p| std::fs::metadata(p).ok().map(|m| if m.is_dir() { "dir" } else { "file" })).collect()
}

/// Saves only over the version the editor loaded, so an agent's edit is never lost: "conflict" if there's another one, "gone" if there's none.
/// `expected` None: a new file, where there is none yet.
pub fn write(path: &Path, text: &str, expected: Option<&str>) -> Result<Value> {
    let why = || format!("Не удалось сохранить {}", path.display());
    let saved = json!({"version": version(text.as_bytes())});
    let Some(expected) = expected else {
        if let Some(d) = path.parent() { std::fs::create_dir_all(d).with_context(why)?; }
        let mut f = match std::fs::File::create_new(path) {
            Err(e) if e.kind() == ErrorKind::AlreadyExists => bail!("conflict"),
            f => f.with_context(why)?,
        };
        if let Err(e) = f.write_all(text.as_bytes()).and_then(|_| f.sync_all()) {
            let _ = std::fs::remove_file(path);
            return Err(e).with_context(why);
        }
        return Ok(saved);
    };
    // A link stays a link: replace what it points to.
    let same = |p: &Path| match std::fs::read(p) {
        Err(e) if e.kind() == ErrorKind::NotFound => bail!("gone"),
        b => if version(&b.with_context(why)?) == expected { Ok(()) } else { bail!("conflict") },
    };
    same(path)?;
    let path = path.canonicalize().with_context(why)?;
    static N: AtomicUsize = AtomicUsize::new(0);
    let tmp = path.with_file_name(format!(".{}.kit{}-{}", path.file_name().unwrap_or_default().to_string_lossy(), std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    let put = || -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
        std::fs::set_permissions(&tmp, std::fs::metadata(&path)?.permissions())
    };
    // The disk took its time: an agent may have written meanwhile.
    let done = put().with_context(why).and_then(|_| { #[cfg(test)] tests::meanwhile(&path); same(&path) }).and_then(|_| std::fs::rename(&tmp, &path).with_context(why));
    if done.is_err() { let _ = std::fs::remove_file(&tmp); }
    done.map(|_| saved)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// An agent that writes at the worst moment.
    pub fn meanwhile(p: &Path) { if p.ends_with("raced.txt") { std::fs::write(p, "agent").unwrap() } }
    #[test]
    fn an_edit_made_while_saving_is_kept_too() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("raced.txt");
        std::fs::write(&p, "one").unwrap();
        assert_eq!(write(&p, "mine", Some(&version(b"one"))).unwrap_err().to_string(), "conflict");
        assert_eq!((std::fs::read_to_string(&p).unwrap().as_str(), std::fs::read_dir(d.path()).unwrap().count()), ("agent", 1));
    }
    #[test]
    fn a_new_file_takes_no_place_and_a_gone_one_is_told() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a/b/new.txt");
        let v = write(&p, "one", None).unwrap()["version"].as_str().unwrap().to_owned();
        assert_eq!(write(&p, "two", None).unwrap_err().to_string(), "conflict");
        write(&p, "two", Some(&v)).unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "two");
        std::fs::remove_file(&p).unwrap();
        assert_eq!(write(&p, "three", Some(&version(b"two"))).unwrap_err().to_string(), "gone");
        assert!(!p.exists());
    }
    #[test]
    fn a_picture_has_a_version_that_changes_with_it() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.png");
        std::fs::write(&p, "1").unwrap();
        let v = read(&p, None).unwrap()["version"].clone();
        assert!(v.is_string() && read(&p, None).unwrap()["version"] == v);
        std::fs::write(&p, "22").unwrap();
        assert_ne!(read(&p, None).unwrap()["version"], v);
    }
    #[test]
    fn what_cannot_be_edited_says_so() {
        let d = tempfile::tempdir().unwrap();
        let put = |n: &str, b: &[u8]| { let p = d.path().join(n); std::fs::write(&p, b).unwrap(); p };
        let v = read(&put("a.csv", b"a,b"), None).unwrap();
        assert_eq!((v["kind"].as_str(), v["look"].as_str(), v["part"].is_null()), (Some("text"), Some("sheet"), true));
        assert_eq!(read(&d.path().join("a.csv"), v["version"].as_str()).unwrap()["kind"], "same");
        let long = put("a.log", "строка\n".repeat(200_000).as_bytes());
        let v = read(&long, None).unwrap();
        assert!(v["part"] == true && v["text"].as_str().unwrap().ends_with("строка\n") && v["text"].as_str().unwrap().len() <= PEEK as usize);
        assert_eq!(read(&long, v["version"].as_str()).unwrap()["kind"], "same");
        assert_eq!((read(&put("a.key", b"-----BEGIN"), None).unwrap()["kind"].clone(), read(&put("b.key", b"PK\x03\x04\0"), None).unwrap()["kind"].clone()), (json!("text"), json!("other")));
        assert_eq!(read(&put("b.txt", b"\xe4\xe0"), None).unwrap()["letters"], "windows-1251");
        assert_eq!((read(&put("c", b"a\0b"), None).unwrap()["kind"].clone(), read(&put("d.PDF", b""), None).unwrap()["kind"].clone(), read(d.path(), None).unwrap()["kind"].clone()), (json!("binary"), json!("pdf"), json!("dir")));
        assert_eq!(exists(&[long.to_string_lossy().into(), d.path().to_string_lossy().into(), "/нет".into()]), json!(["file", "dir", null]));
    }
    #[test]
    fn a_save_over_someone_elses_edit_is_refused() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.txt");
        std::fs::write(&p, "one").unwrap();
        let v = read(&p, None).unwrap()["version"].as_str().unwrap().to_owned();
        std::fs::write(&p, "agent").unwrap();
        assert!(write(&p, "mine", Some(&v)).unwrap_err().to_string().contains("conflict"));
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "agent");
        let v = version(b"agent");
        write(&p, "mine", Some(&v)).unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "mine");
    }
    #[test]
    fn a_changed_picture_gets_another_name() {
        let d = tempfile::tempdir().unwrap();
        let (p, to) = (d.path().join("A.PNG"), d.path().join("cache"));
        std::fs::write(&p, "1").unwrap();
        let a = picture(&p, &to).unwrap();
        assert!(a["name"].as_str().unwrap().ends_with(".png") && picture(&p, &to).unwrap() == a);
        std::fs::remove_file(&p).unwrap();
        std::fs::write(&p, "22").unwrap();
        let b = picture(&p, &to).unwrap();
        assert!(a != b && std::fs::read(to.join(b["name"].as_str().unwrap())).unwrap() == b"22" && std::fs::read(to.join(a["name"].as_str().unwrap())).unwrap() == b"1");
    }
    #[test]
    fn a_save_keeps_the_mode_and_the_link() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let (p, l) = (d.path().join("run.sh"), d.path().join("link"));
        std::fs::write(&p, "a").unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::os::unix::fs::symlink(&p, &l).unwrap();
        write(&l, "b", Some(&version(b"a"))).unwrap();
        assert!(l.is_symlink());
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "b");
        assert_eq!(p.metadata().unwrap().permissions().mode() & 0o777, 0o755);
    }
    #[test]
    fn search_skips_ignored_files() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join(".git")).unwrap();
        std::fs::create_dir_all(d.path().join("src")).unwrap();
        std::fs::write(d.path().join(".gitignore"), "out\n").unwrap();
        std::fs::write(d.path().join("out"), "needle").unwrap();
        std::fs::write(d.path().join("src/main.rs"), "x\nlet Needle = 1;").unwrap();
        assert_eq!(grep(d.path(), "needle").unwrap(), json!([["src/main.rs", 2, "let Needle = 1;"]]));
        assert_eq!(find(d.path(), "smain")[0], "src/main.rs");
        assert!(!find(d.path(), "out").contains(&"out".to_string()));
    }
}
