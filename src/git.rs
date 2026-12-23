//! Git through the user's own `git`, read only: what changed and diffs as ready-to-draw rows.
use anyhow::{Result, bail};
use serde_json::{Value, json};
use similar::{ChangeTag, TextDiff};
use std::{collections::HashMap, path::Path, process::Stdio};
use tokio::{io::AsyncWriteExt, process::Command};

const MAX_ROWS: usize = 3_000;

async fn raw(root: &Path, args: &[&str], stdin: Option<&str>, ok: &[i32]) -> Result<String> {
    let mut c = Command::new("git");
    c.args(["-c", "core.quotepath=off", "-c", "core.fsmonitor=false", "-c", "color.ui=false"]).args(args).current_dir(root);
    c.env("GIT_TERMINAL_PROMPT", "0").env("LC_ALL", "C").kill_on_drop(true);
    c.stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn()?;
    if let (Some(s), Some(mut w)) = (stdin, child.stdin.take()) {
        w.write_all(s.as_bytes()).await?;
    }
    let out = child.wait_with_output().await?;
    if !ok.contains(&out.status.code().unwrap_or(-1)) {
        bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}
async fn git(root: &Path, args: &[&str]) -> Result<String> {
    raw(root, args, None, &[0]).await
}

pub async fn top(dir: &Path) -> Option<String> {
    git(dir, &["rev-parse", "--show-toplevel"]).await.ok().map(|s| s.trim().to_owned())
}

/// `--numstat -z --no-renames`: path → (added, deleted); a binary file counts as nothing.
fn numstat(s: &str) -> HashMap<String, (u64, u64)> {
    s.split('\0')
        .filter_map(|l| {
            let mut p = l.trim_start_matches('\n').splitn(3, '\t');
            let (a, d) = (p.next()?.parse().unwrap_or(0), p.next()?.parse().unwrap_or(0));
            Some((p.next()?.to_owned(), (a, d)))
        })
        .collect()
}

/// Where this branch left the default one, or None on the default branch itself.
async fn base(root: &Path) -> Option<String> {
    let head = git(root, &["rev-parse", "HEAD"]).await.ok()?;
    for r in ["origin/HEAD", "origin/main", "origin/master", "main", "master"] {
        if let Ok(b) = git(root, &["merge-base", "HEAD", r]).await {
            return (b != head).then(|| b.trim().to_owned());
        }
    }
    None
}

/// What files on disk are compared with: the last commit, or the point the branch left from.
async fn against(root: &Path, scope: &str) -> String {
    const EMPTY: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
    if scope == "branch" && let Some(b) = base(root).await {
        return b;
    }
    git(root, &["rev-parse", "--verify", "-q", "HEAD"]).await.map_or(EMPTY.into(), |s| s.trim().to_owned())
}

/// Checkouts of the same repository, the main one first.
fn trees(s: &str) -> Vec<Value> {
    s.split("\n\n")
        .filter_map(|t| {
            let get = |k: &str| t.lines().find_map(|l| l.strip_prefix(k));
            let path = get("worktree ")?;
            (get("bare").is_none() && Path::new(path).is_dir())
                .then(|| json!({"path": path, "branch": get("branch refs/heads/")}))
        })
        .collect()
}

/// Every changed file. `scope`: "work" is what no commit has yet, "branch" adds the branch's own commits.
/// `v` changes with the file, so a client asks only for the diffs that moved.
pub async fn changes(root: &Path, scope: &str) -> Result<Value> {
    let from = against(root, scope).await;
    let (names, nums, new) = (
        ["--no-optional-locks", "diff", "--name-status", "-z", "--no-renames", &from, "--"],
        ["--no-optional-locks", "diff", "--numstat", "-z", "--no-renames", &from, "--"],
        ["ls-files", "--others", "--exclude-standard", "-z"],
    );
    let (names, nums, new, branch, list, base) = tokio::join!(
        git(root, &names),
        git(root, &nums),
        git(root, &new),
        git(root, &["symbolic-ref", "--short", "-q", "HEAD"]),
        git(root, &["worktree", "list", "--porcelain"]),
        base(root),
    );
    let (names, nums, new) = (names?, numstat(&nums?), new?);
    let mut files = std::collections::BTreeMap::new();
    let mut put = |p: &str, m: &str, add: u64, del: u64| {
        let at = std::fs::symlink_metadata(root.join(p)).and_then(|m| m.modified()).ok();
        let at = at.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
        files.insert(p.to_owned(), json!({"path": p, "m": m, "add": add, "del": del, "v": format!("{at}-{add}-{del}-{}", &from[..8])}));
    };
    let mut it = names.split('\0');
    while let (Some(m), Some(p)) = (it.next(), it.next()) {
        let (a, d) = nums.get(p).copied().unwrap_or((0, 0));
        put(p, m, a, d);
    }
    for p in new.split('\0').filter(|p| !p.is_empty() && !p.ends_with('/')).take(3000) {
        let lines = std::fs::metadata(root.join(p))
            .ok()
            .filter(|m| m.is_file() && m.len() < 512 * 1024)
            .and_then(|_| std::fs::read(root.join(p)).ok())
            .filter(|b| !b.contains(&0))
            .map_or(0, |b| b.split_inclusive(|c| *c == b'\n').count());
        put(p, "?", lines as u64, 0);
    }
    Ok(json!({
        "branch": branch.map(|b| b.trim().to_owned()).ok(), "base": base.is_some(),
        "trees": trees(&list.unwrap_or_default()), "files": files.into_values().collect::<Vec<_>>(),
    }))
}

/// Ready rows: {k: "h"|" "|"+"|"-", o, n, s, w?: [[from, to], …]}. `w` marks changed words.
pub fn rows(patch: &str) -> (Vec<Value>, bool) {
    let mut out: Vec<Value> = vec![];
    let (mut o, mut n) = (0u64, 0u64);
    let (mut del, mut add): (Vec<(u64, String)>, Vec<(u64, String)>) = (vec![], vec![]);
    let mut inside = false;
    for l in patch.lines() {
        if out.len() > MAX_ROWS {
            return (out, true);
        }
        if let Some(h) = l.strip_prefix("@@ -") {
            flush(&mut del, &mut add, &mut out);
            let mut it = h.split([' ', ',', '+']).filter(|x| !x.is_empty());
            o = it.next().and_then(|x| x.parse().ok()).unwrap_or(1);
            n = h.split('+').nth(1).and_then(|x| x.split([',', ' ']).next()).and_then(|x| x.parse().ok()).unwrap_or(1);
            out.push(json!({"k": "h", "o": o, "n": n, "s": h.split_once("@@").map_or("", |x| x.1.trim())}));
            inside = true;
        } else if !inside {
            continue;
        } else if l.starts_with("diff --git ") {
            flush(&mut del, &mut add, &mut out);
            inside = false;
        } else if let Some(s) = l.strip_prefix('-') {
            if !add.is_empty() {
                flush(&mut del, &mut add, &mut out);
            }
            del.push((o, s.into()));
            o += 1;
        } else if let Some(s) = l.strip_prefix('+') {
            add.push((n, s.into()));
            n += 1;
        } else if l.starts_with('\\') {
            continue;
        } else {
            flush(&mut del, &mut add, &mut out);
            out.push(json!({"k": " ", "o": o, "n": n, "s": l.get(1..).unwrap_or("")}));
            (o, n) = (o + 1, n + 1);
        }
    }
    flush(&mut del, &mut add, &mut out);
    (out, false)
}

fn flush(del: &mut Vec<(u64, String)>, add: &mut Vec<(u64, String)>, out: &mut Vec<Value>) {
    // Word marks only where lines pair up one to one; otherwise they are noise.
    let pair = del.len() == add.len() && del.len() <= 40;
    let marks: Vec<_> = if pair { del.iter().zip(add.iter()).map(|(d, a)| words(&d.1, &a.1)).collect() } else { vec![] };
    for (i, (no, s)) in del.drain(..).enumerate() {
        out.push(json!({"k": "-", "o": no, "s": s, "w": marks.get(i).map(|m| &m.0)}));
    }
    for (i, (no, s)) in add.drain(..).enumerate() {
        out.push(json!({"k": "+", "n": no, "s": s, "w": marks.get(i).map(|m| &m.1)}));
    }
}

type Spans = Vec<(usize, usize)>;
/// Changed words as character ranges, or nothing when the lines have little in common.
fn words(a: &str, b: &str) -> (Spans, Spans) {
    if a.len() + b.len() > 2000 {
        return Default::default();
    }
    let d = TextDiff::from_words(a, b);
    if d.ratio() < 0.4 {
        return Default::default();
    }
    let (mut x, mut y, mut i, mut j) = (Spans::new(), Spans::new(), 0, 0);
    let put = |v: &mut Spans, at: usize, len: usize| match v.last_mut() {
        Some(l) if l.1 == at => l.1 += len,
        _ => v.push((at, at + len)),
    };
    for c in d.iter_all_changes() {
        // UTF-16 lengths: the mod slices JavaScript strings with these.
        let len = c.value().encode_utf16().count();
        match c.tag() {
            ChangeTag::Equal => (i, j) = (i + len, j + len),
            ChangeTag::Delete => { put(&mut x, i, len); i += len }
            ChangeTag::Insert => { put(&mut y, j, len); j += len }
        }
    }
    (x, y)
}

/// An edit an agent made, as the same rows.
pub fn text_rows(old: &str, new: &str) -> Vec<Value> {
    let patch = TextDiff::from_lines(old, new).unified_diff().context_radius(2).to_string();
    let mut r = rows(&patch).0;
    r.truncate(400);
    r
}

/// Rows of several files at once: {path: {rows, cut, binary}}.
pub async fn diffs(root: &Path, scope: &str, files: &[(String, bool)]) -> Result<Value> {
    let from = against(root, scope).await;
    let mut out = serde_json::Map::new();
    for some in files.chunks(12) {
        let all = futures_util::future::join_all(some.iter().map(|(path, new)| one(root, &from, path, *new))).await;
        for ((path, _), d) in some.iter().zip(all) {
            out.insert(path.clone(), d.unwrap_or_else(|e| json!({"rows": [], "error": format!("{e:#}")})));
        }
    }
    Ok(Value::Object(out))
}

async fn one(root: &Path, from: &str, path: &str, new: bool) -> Result<Value> {
    let lit = format!(":(literal){path}");
    let patch = if new {
        raw(root, &["diff", "--no-index", "--no-ext-diff", "--", "/dev/null", path], None, &[0, 1]).await?
    } else {
        git(root, &["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--no-renames", from, "--", &lit]).await?
    };
    let (r, cut) = rows(&patch);
    Ok(json!({"rows": r, "cut": cut, "binary": patch.contains("\nBinary files ")}))
}

#[cfg(test)]
mod tests {
    use super::*;
    async fn repo() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        for a in [&["init", "-q", "-b", "main"][..], &["config", "user.email", "t@t"], &["config", "user.name", "t"], &["config", "commit.gpgsign", "false"], &["config", "core.hooksPath", "/dev/null"]] {
            git(d.path(), a).await.unwrap();
        }
        d
    }
    #[tokio::test]
    async fn work_shows_what_no_commit_has_with_awkward_names() {
        let d = repo().await;
        let (r, f) = (d.path(), "папка/a [1].txt".to_string());
        std::fs::create_dir(r.join("папка")).unwrap();
        std::fs::write(r.join(&f), "one\ntwo\n").unwrap();
        let c = changes(r, "work").await.unwrap();
        assert_eq!((c["files"][0]["path"].as_str(), c["files"][0]["m"].as_str(), c["files"][0]["add"].as_u64()), (Some(&*f), Some("?"), Some(2)));
        assert_eq!(diffs(r, "work", &[(f.clone(), true)]).await.unwrap()[&f]["rows"][1]["s"], "one");
        // Staged before the first commit is still "not committed".
        git(r, &["add", "-A"]).await.unwrap();
        assert_eq!(changes(r, "work").await.unwrap()["files"][0]["m"], "A");
        git(r, &["commit", "-qm", "первый"]).await.unwrap();
        assert_eq!(changes(r, "work").await.unwrap()["files"], json!([]));
        std::fs::write(r.join(&f), "one\ntwo words\n").unwrap();
        let x = diffs(r, "work", &[(f.clone(), false)]).await.unwrap()[&f]["rows"].clone();
        assert_eq!(x[2], json!({"k": "-", "o": 2, "s": "two", "w": []}));
        assert_eq!(x[3], json!({"k": "+", "n": 2, "s": "two words", "w": [[3, 9]]}));
    }
    #[tokio::test]
    async fn a_branch_adds_its_commits_and_other_checkouts_are_listed() {
        let d = repo().await;
        let r = &d.path().join("main");
        std::fs::create_dir(r).unwrap();
        for a in [&["init", "-q", "-b", "main"][..], &["config", "user.email", "t@t"], &["config", "user.name", "t"], &["config", "commit.gpgsign", "false"], &["config", "core.hooksPath", "/dev/null"]] {
            git(r, a).await.unwrap();
        }
        std::fs::write(r.join("a"), "1\n").unwrap();
        git(r, &["add", "-A"]).await.unwrap();
        git(r, &["commit", "-qm", "a"]).await.unwrap();
        assert_eq!(changes(r, "branch").await.unwrap()["base"], false);
        let w = &d.path().join("other");
        git(r, &["worktree", "add", "-q", "-b", "feat", &w.to_string_lossy()]).await.unwrap();
        std::fs::write(w.join("b"), "1\n").unwrap();
        git(w, &["add", "-A"]).await.unwrap();
        git(w, &["commit", "-qm", "b"]).await.unwrap();
        std::fs::write(w.join("c"), "1\n").unwrap();
        let names = |v: Value| v["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(names(changes(w, "branch").await.unwrap()), ["b", "c"]);
        let c = changes(w, "work").await.unwrap();
        assert_eq!((c["trees"].as_array().unwrap().len(), c["trees"][1]["branch"].as_str(), c["branch"].as_str()), (2, Some("feat"), Some("feat")));
        assert_eq!(names(c), ["c"]);
    }
}
