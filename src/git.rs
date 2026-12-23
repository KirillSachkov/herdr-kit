//! Git through the user's own `git`: status, diffs as ready-to-draw rows, stage, commit.
use anyhow::{Result, bail};
use serde_json::{Value, json};
use similar::{ChangeTag, TextDiff};
use std::{collections::HashMap, path::Path, process::Stdio};
use tokio::{io::AsyncWriteExt, process::Command};

const MAX_ROWS: usize = 20_000;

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

pub async fn status(root: &Path) -> Result<Value> {
    let (st, un, idx, base) = tokio::join!(
        git(root, &["--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all"]),
        git(root, &["--no-optional-locks", "diff", "--numstat", "-z", "--no-renames"]),
        git(root, &["--no-optional-locks", "diff", "--cached", "--numstat", "-z", "--no-renames"]),
        base(root),
    );
    let (st, un, idx) = (st?, numstat(&un?), numstat(&idx?));
    let (mut branch, mut upstream, mut ahead, mut behind) = (String::new(), None, 0, 0);
    let (mut staged, mut unstaged) = (vec![], vec![]);
    for l in st.split('\0') {
        if let Some(h) = l.strip_prefix("# branch.") {
            match h.split_once(' ') {
                Some(("head", v)) => branch = v.into(),
                Some(("upstream", v)) => upstream = Some(v.to_owned()),
                Some(("ab", v)) => {
                    let mut n = v.split(' ').map(|x| x[1..].parse::<u64>().unwrap_or(0));
                    (ahead, behind) = (n.next().unwrap_or(0), n.next().unwrap_or(0));
                }
                _ => {}
            }
        } else if let Some(p) = l.strip_prefix("? ") {
            let lines = std::fs::metadata(root.join(p))
                .ok()
                .filter(|m| m.is_file() && m.len() < 512 * 1024)
                .and_then(|_| std::fs::read(root.join(p)).ok())
                .filter(|b| !b.contains(&0))
                .map_or(0, |b| b.split_inclusive(|c| *c == b'\n').count());
            unstaged.push(json!({"path": p, "m": "?", "add": lines, "del": 0}));
        } else if let Some(r) = l.strip_prefix("1 ") {
            let f: Vec<&str> = r.splitn(8, ' ').collect();
            if let (Some(xy), Some(p)) = (f.first(), f.get(7)) {
                let row = |m: &str, n: &HashMap<String, (u64, u64)>, to: &mut Vec<Value>| {
                    let (a, d) = n.get(*p).copied().unwrap_or((0, 0));
                    to.push(json!({"path": p, "m": m, "add": a, "del": d}));
                };
                if &xy[..1] != "." {
                    row(&xy[..1], &idx, &mut staged);
                }
                if &xy[1..] != "." {
                    row(&xy[1..], &un, &mut unstaged);
                }
            }
        } else if let Some(p) = l.strip_prefix("u ").and_then(|r| r.splitn(10, ' ').nth(9)) {
            unstaged.push(json!({"path": p, "m": "U", "add": 0, "del": 0}));
        }
    }
    unstaged.sort_by_key(|f| f["path"].as_str().unwrap_or("").to_owned());
    let mut committed = vec![];
    if let Some(b) = &base {
        let range = format!("{b}..HEAD");
        let (by_name, by_size) = (["diff", "--name-status", "-z", "--no-renames", &range], ["diff", "--numstat", "-z", "--no-renames", &range]);
        let (names, nums) = tokio::join!(git(root, &by_name), git(root, &by_size));
        let (names, nums) = (names?, numstat(&nums?));
        let mut it = names.split('\0');
        while let (Some(m), Some(p)) = (it.next(), it.next()) {
            let (a, d) = nums.get(p).copied().unwrap_or((0, 0));
            committed.push(json!({"path": p, "m": m, "add": a, "del": d}));
        }
    }
    Ok(json!({"branch": branch, "upstream": upstream, "ahead": ahead, "behind": behind, "base": base, "staged": staged, "unstaged": unstaged, "committed": committed}))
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

pub async fn diff(root: &Path, path: &str, scope: &str) -> Result<Value> {
    let lit = format!(":(literal){path}");
    let patch = match scope {
        "staged" => git(root, &["diff", "--cached", "--no-ext-diff", "--no-renames", "--", &lit]).await?,
        "branch" => {
            let b = base(root).await.unwrap_or_else(|| "HEAD".into());
            git(root, &["diff", "--no-ext-diff", "--no-renames", &format!("{b}..HEAD"), "--", &lit]).await?
        }
        "untracked" => raw(root, &["diff", "--no-index", "--no-ext-diff", "--", "/dev/null", path], None, &[0, 1]).await?,
        _ => git(root, &["diff", "--no-ext-diff", "--no-renames", "--", &lit]).await?,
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
    async fn stage_commit_and_diff_with_awkward_names() {
        let d = repo().await;
        let (r, f) = (d.path(), "папка/a [1].txt".to_string());
        std::fs::create_dir(r.join("папка")).unwrap();
        std::fs::write(r.join(&f), "one\ntwo\n").unwrap();
        let s = status(r).await.unwrap();
        assert_eq!(s["unstaged"][0], json!({"path": f, "m": "?", "add": 2, "del": 0}));
        git(r, &["add", "-A"]).await.unwrap();
        git(r, &["reset", "-q"]).await.unwrap();
        git(r, &["add", "-A"]).await.unwrap();
        assert_eq!(status(r).await.unwrap()["staged"][0]["m"], "A");
        git(r, &["commit", "-qm", "первый"]).await.unwrap();
        std::fs::write(r.join(&f), "one\ntwo words\n").unwrap();
        let x = diff(r, &f, "worktree").await.unwrap();
        assert_eq!(x["rows"][2], json!({"k": "-", "o": 2, "s": "two", "w": []}));
        assert_eq!(x["rows"][3], json!({"k": "+", "n": 2, "s": "two words", "w": [[3, 9]]}));
        git(r, &["restore", "."]).await.unwrap();
        assert_eq!(std::fs::read_to_string(r.join(&f)).unwrap(), "one\ntwo\n");
    }
    #[tokio::test]
    async fn a_branch_lists_its_own_commits() {
        let d = repo().await;
        let r = d.path();
        std::fs::write(r.join("a"), "1\n").unwrap();
        git(r, &["add", "-A"]).await.unwrap();
        git(r, &["commit", "-qm", "a"]).await.unwrap();
        assert!(status(r).await.unwrap()["base"].is_null());
        git(r, &["switch", "-qc", "feat"]).await.unwrap();
        std::fs::write(r.join("b"), "1\n").unwrap();
        git(r, &["add", "-A"]).await.unwrap();
        git(r, &["commit", "-qm", "b"]).await.unwrap();
        assert_eq!(status(r).await.unwrap()["committed"], json!([{"path": "b", "m": "A", "add": 1, "del": 0}]));
        assert_eq!(diff(r, "b", "branch").await.unwrap()["rows"][1]["s"], "1");
    }
}
