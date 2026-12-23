//! Folder listings, fuzzy file search, text search, and safe reads and writes.
use anyhow::{Context, Result, bail};
use ignore::{WalkBuilder, WalkState};
use nucleo_matcher::{Config, Matcher, Utf32Str, pattern::{CaseMatching, Normalization, Pattern}};
use serde_json::{Value, json};
use std::{collections::HashMap, hash::{Hash, Hasher}, io::Write, path::{Path, PathBuf}, sync::{Mutex, atomic::{AtomicUsize, Ordering}}, time::{Duration, Instant}};

const MAX_TEXT: u64 = 2 * 1024 * 1024;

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
    let m = std::fs::metadata(path)?;
    let mut h = DefaultHasher::new();
    (path, m.mtime(), m.mtime_nsec(), m.len()).hash(&mut h);
    let name = format!("{:016x}.{}", h.finish(), path.extension().and_then(|e| e.to_str()).unwrap_or("png").to_lowercase());
    let to = dir.join(&name);
    if !to.exists() {
        std::fs::create_dir_all(dir)?;
        let now = std::time::UNIX_EPOCH.elapsed()?.as_secs() as i64;
        for e in std::fs::read_dir(dir)?.flatten() {
            if e.metadata().is_ok_and(|m| now - m.ctime() > 7 * 86_400) { let _ = std::fs::remove_file(e.path()); }
        }
        if std::fs::hard_link(path, &to).is_err() { std::fs::copy(path, &to)?; }
    }
    let (w, h) = crate::diagram::size(&to).unwrap_or_default();
    Ok(json!({"name": name, "w": w, "h": h}))
}

pub fn read(path: &Path) -> Result<Value> {
    let meta = std::fs::metadata(path).with_context(|| format!("Нет файла {}", path.display()))?;
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico"].contains(&ext.as_str()) {
        return Ok(json!({"kind": "image", "size": meta.len()}));
    }
    if meta.len() > MAX_TEXT {
        return Ok(json!({"kind": "large", "size": meta.len()}));
    }
    let bytes = std::fs::read(path)?;
    let v = version(&bytes);
    Ok(match String::from_utf8(bytes) {
        Ok(text) if !text.contains('\0') => json!({"kind": "text", "text": text, "version": v}),
        _ => json!({"kind": "binary", "size": meta.len()}),
    })
}

/// Saves only over the version the editor loaded, so an agent's edit is never lost.
pub fn write(path: &Path, text: &str, expected: &str) -> Result<Value> {
    // A link stays a link: replace what it points to.
    let path = path.canonicalize()?;
    if version(&std::fs::read(&path)?) != expected {
        bail!("conflict");
    }
    let tmp = path.with_file_name(format!(".{}.kit{}", path.file_name().unwrap_or_default().to_string_lossy(), std::process::id()));
    let mut f = std::fs::File::create(&tmp)?;
    let done = f.write_all(text.as_bytes()).and_then(|_| f.sync_all()).and_then(|_| {
        std::fs::set_permissions(&tmp, std::fs::metadata(&path)?.permissions())?;
        std::fs::rename(&tmp, &path)
    });
    if done.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    done?;
    Ok(json!({"version": version(text.as_bytes())}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_save_over_someone_elses_edit_is_refused() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.txt");
        std::fs::write(&p, "one").unwrap();
        let v = read(&p).unwrap()["version"].as_str().unwrap().to_owned();
        std::fs::write(&p, "agent").unwrap();
        assert!(write(&p, "mine", &v).unwrap_err().to_string().contains("conflict"));
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "agent");
        let v = version(b"agent");
        write(&p, "mine", &v).unwrap();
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
        write(&l, "b", &version(b"a")).unwrap();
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
