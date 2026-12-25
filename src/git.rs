//! Git through the user's own `git`: what changed, diffs as ready-to-draw rows, and new checkouts. Nothing else here writes.
use crate::files;
use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use similar::{ChangeTag, TextDiff};
use std::{collections::HashMap, path::Path, process::Stdio, time::Duration};
use tokio::process::Command;

const MAX_ROWS: usize = 3_000;

/// A lock held by another program or a disk that fell asleep must not hold a view forever.
const WAIT: Duration = Duration::from_secs(30);

async fn raw(root: &Path, args: &[&str], ok: &[i32], wait: Duration) -> Result<String> {
    let mut c = Command::new("git");
    #[cfg(windows)] c.creation_flags(0x08000000);
    // `diff` writes the index anew when it finds a file touched but not changed, whatever `--no-optional-locks` says: an agent committing at that moment would fail on the lock.
    c.args(["-c", "core.quotepath=off", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "color.ui=false", "-c", "color.diff=false", "-c", "diff.submodule=short"]).args(args).current_dir(root);
    c.env("GIT_TERMINAL_PROMPT", "0").env("LC_ALL", "C").kill_on_drop(true);
    let out = tokio::time::timeout(wait, c.stdin(Stdio::null()).output()).await.map_err(|_| anyhow!(said!("git {0} didn't answer in {1}s", args.iter().find(|a| !a.starts_with('-')).unwrap_or(&""), wait.as_secs())))??;
    if !ok.contains(&out.status.code().unwrap_or(-1)) {
        // After the reason git may explain all of its options.
        bail!("{}", String::from_utf8_lossy(&out.stderr).split("\nusage:").next().unwrap_or("").trim());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}
async fn git(root: &Path, args: &[&str]) -> Result<String> {
    raw(root, args, &[0], WAIT).await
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

const EMPTY: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/// What a branch made here began from, in the repository's own settings: it goes with the branch.
const BASE: &str = "kit-base";

/// Where the commits of this branch start, and the name of what it began from: as `new_tree` wrote it down, else the default branch.
/// On the default branch itself those are the unpushed ones; None when there are none.
async fn base(root: &Path) -> Option<(String, String)> {
    let head = git(root, &["rev-parse", "HEAD"]).await.ok()?;
    let own = match git(root, &["symbolic-ref", "--short", "-q", "HEAD"]).await {
        Ok(b) => git(root, &["config", "--get", &format!("branch.{}.{BASE}", b.trim())]).await.ok(),
        Err(_) => None,
    };
    for r in own.iter().map(|b| b.trim()).chain(["origin/HEAD", "origin/main", "origin/master", "main", "master"]) {
        if let Ok(b) = git(root, &["merge-base", "HEAD", r]).await {
            let name = git(root, &["rev-parse", "--abbrev-ref", r]).await.unwrap_or_else(|_| r.into());
            return (b != head).then(|| (b.trim().to_owned(), name.trim().to_owned()));
        }
    }
    None
}

async fn head(root: &Path) -> String {
    git(root, &["rev-parse", "--verify", "-q", "HEAD"]).await.map_or(EMPTY.into(), |s| s.trim().to_owned())
}

/// The two sides of a scope; no second side means the files on disk.
/// "work": what no commit has. "branch": the branch's commits. Anything else is one commit's id.
async fn sides(root: &Path, scope: &str) -> Result<(String, Option<String>)> {
    Ok(match scope {
        "work" => (head(root).await, None),
        "branch" => (match base(root).await { Some(b) => b.0, None => head(root).await }, Some("HEAD".into())),
        id if !id.is_empty() && id.bytes().all(|c| c.is_ascii_hexdigit()) => {
            (git(root, &["rev-parse", "--verify", "-q", &format!("{id}^1")]).await.map_or(EMPTY.into(), |s| s.trim().to_owned()), Some(id.into()))
        }
        _ => bail!(said!("There is no such set of changes: {0}", scope)),
    })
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

/// Checkouts of a repository, the branch of this one, and all branches, the last used first.
pub async fn checkouts(root: &Path) -> Result<Value> {
    let recent = ["for-each-ref", "--sort=-committerdate", "--count=300", "--format=%(refname:short)", "refs/heads"];
    let (list, branch, all) = tokio::join!(git(root, &["worktree", "list", "--porcelain"]), git(root, &["branch", "--show-current"]), git(root, &recent));
    let all = all.unwrap_or_default();
    Ok(json!({"trees": trees(&list?), "branch": branch.ok().map(|b| b.trim().to_owned()).filter(|b| !b.is_empty()), "branches": all.lines().collect::<Vec<_>>()}))
}

/// A short Latin name out of a message, for a branch and a folder.
fn slug(text: &str) -> String {
    const RU: &str = "абвгдеёжзийклмнопрстуфхцчшщъыьэюя";
    const EN: [&str; 33] = ["a", "b", "v", "g", "d", "e", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o", "p", "r", "s", "t", "u", "f", "h", "ts", "ch", "sh", "sch", "", "y", "", "e", "yu", "ya"];
    let latin: String = text.to_lowercase().chars().map(|c| match RU.chars().position(|r| r == c) {
        Some(n) => EN[n].to_owned(),
        None if c.is_ascii_alphanumeric() => c.to_string(),
        None => " ".into(),
    }).collect();
    let mut out = String::new();
    for w in latin.split_whitespace() {
        if !out.is_empty() && out.len() + w.len() > 32 { break }
        if !out.is_empty() { out.push('-') }
        out.extend(w.chars().take(32));
    }
    if out.is_empty() { "chat".into() } else { out }
}

/// A new checkout on its own branch, from the branch `from` (one of the remote's, as `origin/main`, too), else from what `root` is on now. Next to the ones other tools make.
pub async fn new_tree(root: &Path, dir: &Path, name: &str, from: Option<&str>) -> Result<String> {
    if !root.is_dir() { bail!(said!("The folder {0} is gone", root.display())) }
    let list = git(root, &["worktree", "list", "--porcelain"]).await.with_context(|| said!("Couldn't create a worktree: {0} isn't a git repository", root.display()))?;
    let commit = async |at: String| git(root, &["rev-parse", "--verify", "-q", &format!("{at}^{{commit}}")]).await;
    let (from, began) = match from {
        Some(b) => {
            let at = match commit(format!("refs/heads/{b}")).await { Ok(at) => Ok(at), Err(_) => commit(format!("refs/remotes/{b}")).await };
            (at.map_err(|_| anyhow!(said!("There is no branch {0}", b)))?, Some(b.to_owned()))
        }
        None => (
            commit("HEAD".into()).await.map_err(|_| anyhow!(said!("Couldn't create a worktree: the repository has no commits yet. Make the first one")))?,
            git(root, &["symbolic-ref", "--short", "-q", "HEAD"]).await.ok().map(|b| b.trim().to_owned()),
        ),
    };
    let from = from.trim().to_owned();
    let trees: Vec<&str> = list.lines().filter_map(|l| l.strip_prefix("worktree ")).collect();
    let home = dir.join(Path::new(trees.first().unwrap_or(&"")).file_name().unwrap_or_default());
    std::fs::create_dir_all(&home).with_context(|| said!("Couldn't create the folder {0}", home.display()))?;
    // As git writes it: a tree whose folder was deleted by hand is still on its list.
    let home = home.canonicalize()?;
    let refs = git(root, &["for-each-ref", "--format=%(refname:short)", "refs/heads"]).await?.to_lowercase();
    // A branch is a file and `a/b` a folder with one: both can't be there. A Mac doesn't tell large letters from small.
    let taken = |b: &str| refs.lines().any(|r| r == b || r.strip_prefix(b).is_some_and(|x| x.starts_with('/')));
    let group = if refs.lines().any(|r| r == "chat") { "chat-" } else { "chat/" };
    let base = slug(name);
    for n in 1..100 {
        let s = if n == 1 { base.clone() } else { format!("{base}-{n}") };
        let (branch, path) = (format!("{group}{s}"), home.join(&s));
        let path = crate::display_path(&path);
        if Path::new(&path).exists() || trees.contains(&&*path) || taken(&branch) { continue }
        // A big repository and its hooks take their time.
        match raw(root, &["worktree", "add", "-b", &branch, &path, &from], &[0], Duration::from_secs(600)).await {
            Ok(_) => {
                // Only for the list of its commits: without it they are counted from the default branch.
                if let Some(b) = &began { let _ = git(root, &["config", &format!("branch.{branch}.{BASE}"), b]).await; }
                return Ok(path);
            }
            // Another chat was quicker.
            Err(e) if e.to_string().contains("already exists") => {}
            Err(e) => return Err(e).context(said!("Couldn't create a worktree")),
        }
    }
    bail!(said!("Couldn't create a worktree: all names for \"{0}\" are taken", base))
}

/// Changed files of a scope. `v` changes with the file, so a client asks only for the diffs that moved: between commits it's the two versions themselves.
async fn changed(root: &Path, (from, to): (String, Option<String>)) -> Result<Vec<Value>> {
    let args = |kind: &'static str| {
        let mut a = vec!["--no-optional-locks", "diff", kind, "-z", "--no-renames", &from];
        a.extend(to.as_deref());
        a.push("--");
        a
    };
    let (names, nums) = (args("--raw"), args("--numstat"));
    let new = async { if to.is_none() { git(root, &["ls-files", "--others", "--exclude-standard", "-z"]).await } else { Ok(String::new()) } };
    let (names, nums, new) = tokio::join!(git(root, &names), git(root, &nums), new);
    let (names, nums, new) = (names?, numstat(&nums?), new?);
    let root = root.to_owned();
    // Thousands of files may be new: not on the threads that serve everybody.
    Ok(tokio::task::spawn_blocking(move || {
    let mut out = std::collections::BTreeMap::new();
    let mut put = |p: &str, m: &str, sides: &str, add: u64, del: u64| {
        let at = || std::fs::symlink_metadata(root.join(p)).ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok();
        let v = match &to {
            Some(_) => sides.to_owned(),
            None => format!("{from}-{}-{add}-{del}", at().map_or(0, |d| d.as_millis())),
        };
        out.insert(p.to_owned(), json!({"path": p, "m": m, "add": add, "del": del, "v": v}));
    };
    let mut it = names.split('\0');
    // :100644 100755 <blob> <blob> M
    while let (Some(l), Some(p)) = (it.next(), it.next()) {
        let (sides, m) = l.rsplit_once(' ').unwrap_or(("", l));
        // Touched and not changed: git names it, and counts nothing in it.
        let Some((a, d)) = nums.get(p).copied().or_else(|| (m != "M").then_some((0, 0))) else { continue };
        put(p, m, sides, a, d);
    }
    for p in new.split('\0').filter(|p| !p.is_empty() && !p.ends_with('/')).take(3000) {
        put(p, "?", "", count(&root.join(p)), 0);
    }
    out.into_values().collect()
    }).await?)
}
/// Lines of a new file, counted once for each time it's written.
fn count(p: &Path) -> u64 {
    type Known = std::collections::HashMap<std::path::PathBuf, (std::time::SystemTime, u64, u64)>;
    static KNOWN: std::sync::LazyLock<std::sync::Mutex<Known>> = std::sync::LazyLock::new(Default::default);
    let Some((at, len)) = std::fs::metadata(p).ok().filter(|m| m.is_file() && m.len() < 512 * 1024).and_then(|m| Some((m.modified().ok()?, m.len()))) else { return 0 };
    if let Some((_, _, n)) = KNOWN.lock().unwrap().get(p).filter(|k| (k.0, k.1) == (at, len)) { return *n }
    let n = std::fs::read(p).ok().filter(|b| !b.contains(&0)).map_or(0, |b| b.split_inclusive(|c| *c == b'\n').count()) as u64;
    let mut known = KNOWN.lock().unwrap();
    if known.len() > 20_000 { known.clear() }
    known.insert(p.to_owned(), (at, len, n));
    n
}

/// The state of a checkout: files no commit has, files in the branch's commits, and commits to look at
/// one by one: the branch's own, else the latest.
pub async fn changes(root: &Path) -> Result<Value> {
    let base = base(root).await;
    let range = base.as_ref().map_or("HEAD".to_owned(), |b| format!("{}..HEAD", b.0));
    let log = ["log", "-n", "40", "-z", "--format=%H%x1f%ct%x1f%s", &range, "--"];
    let branch_files = async { if let Some(b) = &base { changed(root, (b.0.clone(), Some("HEAD".into()))).await } else { Ok(vec![]) } };
    let head = head(root).await;
    let (work, done, branch, list, log) = tokio::join!(
        changed(root, (head.clone(), None)),
        branch_files,
        git(root, &["symbolic-ref", "--short", "-q", "HEAD"]),
        git(root, &["worktree", "list", "--porcelain"]),
        git(root, &log),
    );
    let commits: Vec<Value> = log.unwrap_or_default().split('\0')
        .filter_map(|l| {
            let mut p = l.splitn(3, '\x1f');
            Some(json!({"id": p.next().filter(|s| !s.is_empty())?, "at": p.next()?.parse::<u64>().ok()? * 1000, "title": p.next()?}))
        })
        .collect();
    Ok(json!({
        "branch": branch.map(|b| b.trim().to_owned()).ok(), "base": base.map(|b| b.1), "head": head,
        "trees": trees(&list.unwrap_or_default()), "work": work?, "done": done?, "commits": commits,
    }))
}

pub async fn commit(root: &Path, id: &str) -> Result<Value> {
    Ok(json!(changed(root, sides(root, id).await?).await?))
}

/// A line nobody reads to its end: a minified file is one of twenty megabytes.
fn short(s: &str) -> String {
    match s.char_indices().nth(2000) { Some((n, _)) => format!("{}…", &s[..n]), None => s.into() }
}

/// Rows of a change, not more than anyone reads, and how many lines came and went in all of it.
#[derive(Default)]
pub struct Rows { pub rows: Vec<Value>, pub cut: bool, pub add: u64, pub del: u64 }
/// Ready rows: {k: "h"|" "|"+"|"-", o, n, s, w?: [[from, to], …]}. `w` marks changed words.
pub fn rows(patch: &str) -> Rows {
    let (mut out, mut cut): (Vec<Value>, bool) = (vec![], false);
    let (mut lost, mut gone) = (0, 0);
    let (mut o, mut n) = (0u64, 0u64);
    let (mut del, mut add): (Vec<(u64, String)>, Vec<(u64, String)>) = (vec![], vec![]);
    let mut inside = false;
    for l in patch.lines() {
        if out.len() > MAX_ROWS {
            // Not shown any more, only counted.
            cut = true;
            if l.starts_with("diff --git ") { inside = false } else if l.starts_with("@@ -") { inside = true }
            else if inside && l.starts_with('+') { lost += 1 } else if inside && l.starts_with('-') { gone += 1 }
            continue;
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
            del.push((o, short(s)));
            o += 1;
        } else if let Some(s) = l.strip_prefix('+') {
            add.push((n, short(s)));
            n += 1;
        } else if l.starts_with('\\') {
            continue;
        } else {
            flush(&mut del, &mut add, &mut out);
            out.push(json!({"k": " ", "o": o, "n": n, "s": short(l.get(1..).unwrap_or(""))}));
            (o, n) = (o + 1, n + 1);
        }
    }
    flush(&mut del, &mut add, &mut out);
    let of = |k: &str| out.iter().filter(|r| r["k"] == k).count() as u64;
    let (add, del) = (of("+") + lost, of("-") + gone);
    Rows { rows: out, cut, add, del }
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
pub fn text_rows(old: &str, new: &str) -> Rows {
    let mut r = rows(&TextDiff::from_lines(old, new).unified_diff().context_radius(2).to_string());
    r.rows.truncate(400);
    r
}

/// Rows of several files at once: {path: {rows, cut, binary}}.
pub async fn diffs(root: &Path, scope: &str, files: &[(String, bool)]) -> Result<Value> {
    let (from, to) = sides(root, scope).await?;
    let mut out = serde_json::Map::new();
    for some in files.chunks(12) {
        let all = futures_util::future::join_all(some.iter().map(|(path, new)| one(root, &from, to.as_deref(), path, *new))).await;
        for ((path, _), d) in some.iter().zip(all) {
            out.insert(path.clone(), d.unwrap_or_else(|e| json!({"rows": [], "error": format!("{e:#}")})));
        }
    }
    Ok(Value::Object(out))
}

async fn one(root: &Path, from: &str, to: Option<&str>, path: &str, new: bool) -> Result<Value> {
    let lit = format!(":(literal){path}");
    if new && let Ok(m) = std::fs::symlink_metadata(root.join(path)) && m.len() > files::MAX_TEXT {
        return Ok(json!({"rows": [], "big": m.len()}));
    }
    let patch = if new {
        raw(root, &["diff", "--no-index", "--no-ext-diff", "--", "/dev/null", path], &[0, 1], WAIT).await?
    } else {
        let mut a = vec!["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--no-renames", from];
        a.extend(to);
        a.extend(["--", &lit]);
        git(root, &a).await?
    };
    let r = rows(&patch);
    // Whether it became a program or is one no more: nothing in the text shows it.
    let runs = patch.lines().take_while(|l| !l.starts_with("@@")).find_map(|l| l.strip_prefix("new mode ")).map(|m| m.ends_with("755"));
    Ok(json!({"rows": r.rows, "cut": r.cut, "binary": patch.contains("\nBinary files "), "ends": ends(&patch), "runs": runs}))
}
/// What the ends of lines became, when every line of the change got other ones: without it the same text goes and comes.
fn ends(patch: &str) -> Option<&'static str> {
    let of = |sign: char| {
        let mut l = patch.split('\n').skip_while(|l| !l.starts_with("@@")).filter(|l| l.starts_with(sign)).peekable();
        l.peek()?;
        let (mut all, mut any) = (true, false);
        for l in l { if l.ends_with('\r') { any = true } else { all = false } }
        Some((all, any))
    };
    match (of('-')?, of('+')?) {
        ((_, false), (true, _)) => Some("CRLF"),
        ((true, _), (_, false)) => Some("LF"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    async fn repo() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        for a in [&["init", "-q", "-b", "main"][..], &["config", "user.email", "t@t"], &["config", "user.name", "t"], &["config", "commit.gpgsign", "false"], &["config","core.autocrlf","false"], &["config", "core.hooksPath", "/dev/null"]] {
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
        let c = changes(r).await.unwrap();
        assert_eq!((c["work"][0]["path"].as_str(), c["work"][0]["m"].as_str(), c["work"][0]["add"].as_u64()), (Some(&*f), Some("?"), Some(2)));
        assert_eq!(diffs(r, "work", &[(f.clone(), true)]).await.unwrap()[&f]["rows"][1]["s"], "one");
        // Staged before the first commit is still "not committed".
        git(r, &["add", "-A"]).await.unwrap();
        assert_eq!(changes(r).await.unwrap()["work"][0]["m"], "A");
        git(r, &["commit", "-qm", "первый"]).await.unwrap();
        assert_eq!(changes(r).await.unwrap()["work"], json!([]));
        std::fs::write(r.join(&f), "one\ntwo words\n").unwrap();
        let x = diffs(r, "work", &[(f.clone(), false)]).await.unwrap()[&f]["rows"].clone();
        assert_eq!(x[2], json!({"k": "-", "o": 2, "s": "two", "w": []}));
        assert_eq!(x[3], json!({"k": "+", "n": 2, "s": "two words", "w": [[3, 9]]}));
    }
    #[tokio::test]
    async fn a_new_checkout_gets_a_readable_name_and_never_takes_a_used_one() {
        let (d, home) = (repo().await, tempfile::tempdir().unwrap());
        git(d.path(), &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one"]).await.unwrap();
        let name = "Почини вход: ёжик не заходит через SSO в понедельник";
        let a = new_tree(d.path(), home.path(), name, None).await.unwrap();
        let b = new_tree(d.path(), home.path(), name, None).await.unwrap();
        assert!(a.ends_with("/pochini-vhod-ezhik-ne-zahodit"), "{a}");
        assert_eq!(b, format!("{a}-2"));
        let v = checkouts(Path::new(&b)).await.unwrap();
        assert_eq!((v["branch"].as_str(), v["trees"].as_array().unwrap().len()), (Some("chat/pochini-vhod-ezhik-ne-zahodit-2"), 3));
        // From a branch that has no folder of its own.
        git(d.path(), &["branch", "old"]).await.unwrap();
        git(d.path(), &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "two"]).await.unwrap();
        let c = new_tree(d.path(), home.path(), "x", Some("old")).await.unwrap();
        let at = async |p: &Path, r: &str| git(p, &["rev-parse", r]).await.unwrap();
        assert_eq!(at(Path::new(&c), "HEAD").await, at(d.path(), "old").await);
        assert_ne!(at(Path::new(&c), "HEAD").await, at(d.path(), "HEAD").await);
        assert!(new_tree(d.path(), home.path(), "x", Some("none")).await.is_err());
        assert!(checkouts(d.path()).await.unwrap()["branches"].as_array().unwrap().iter().any(|b| b == "old"));
        assert_eq!(slug("!!!"), "chat");
    }
    #[tokio::test]
    async fn a_new_checkout_finds_a_name_whatever_is_taken() {
        let (d, home) = (repo().await, tempfile::tempdir().unwrap());
        let r = d.path();
        assert!(new_tree(r, home.path(), "x", None).await.unwrap_err().to_string().contains("no commits yet"));
        git(r, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one"]).await.unwrap();
        // The agent gave its branch another name, and the folder was deleted by hand.
        let a = new_tree(r, home.path(), "x", None).await.unwrap();
        git(Path::new(&a), &["branch", "-m", "feature"]).await.unwrap();
        std::fs::remove_dir_all(&a).unwrap();
        assert_eq!(new_tree(r, home.path(), "x", None).await.unwrap(), format!("{a}-2"));
        // A folder of branches where a branch should be.
        git(r, &["branch", "chat/y/z"]).await.unwrap();
        assert!(new_tree(r, home.path(), "y", None).await.unwrap().ends_with("/y-2"));
        // And a branch where the folder should be.
        let r = repo().await;
        git(r.path(), &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one"]).await.unwrap();
        git(r.path(), &["branch", "Chat"]).await.unwrap();
        let (b, c) = tokio::join!(new_tree(r.path(), home.path(), "z", None), new_tree(r.path(), home.path(), "z", None));
        assert_ne!(b.unwrap(), c.unwrap());
        assert!(new_tree(home.path(), home.path(), "x", None).await.unwrap_err().to_string().contains("isn't a git repository"));
        assert!(new_tree(Path::new("/nowhere"), home.path(), "x", None).await.unwrap_err().to_string().starts_with("The folder /nowhere"));
    }
    #[tokio::test]
    async fn a_branch_adds_its_commits_and_other_checkouts_are_listed() {
        let d = repo().await;
        let r = &d.path().join("main");
        std::fs::create_dir(r).unwrap();
        for a in [&["init", "-q", "-b", "main"][..], &["config", "user.email", "t@t"], &["config", "user.name", "t"], &["config", "commit.gpgsign", "false"], &["config","core.autocrlf","false"], &["config", "core.hooksPath", "/dev/null"]] {
            git(r, a).await.unwrap();
        }
        std::fs::write(r.join("a"), "1\n").unwrap();
        git(r, &["add", "-A"]).await.unwrap();
        git(r, &["commit", "-qm", "a"]).await.unwrap();
        let c = changes(r).await.unwrap();
        assert_eq!((c["base"].is_null(), c["commits"][0]["title"].as_str()), (true, Some("a")));
        let first = c["commits"][0]["id"].as_str().unwrap().to_owned();
        assert_eq!(commit(r, &first).await.unwrap()[0]["path"], "a");
        let w = &d.path().join("other");
        git(r, &["worktree", "add", "-q", "-b", "feat", &w.to_string_lossy()]).await.unwrap();
        std::fs::write(w.join("b"), "1\n").unwrap();
        git(w, &["add", "-A"]).await.unwrap();
        git(w, &["commit", "-qm", "b"]).await.unwrap();
        std::fs::write(w.join("c"), "1\n").unwrap();
        let names = |v: &Value| v.as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        let c = changes(w).await.unwrap();
        assert_eq!((names(&c["work"]), names(&c["done"]), c["base"].as_str(), c["branch"].as_str()), (vec!["c".into()], vec!["b".into()], Some("main"), Some("feat")));
        assert_eq!((c["trees"].as_array().unwrap().len(), c["trees"][1]["branch"].as_str(), c["commits"].as_array().unwrap().len()), (2, Some("feat"), 1));
        // The branch's side is its last commit, not the file on disk.
        std::fs::write(w.join("b"), "2\n").unwrap();
        assert_eq!(diffs(w, "branch", &[("b".into(), false)]).await.unwrap()["b"]["rows"][1]["s"], "1");
        assert!(diffs(w, "--output=x", &[]).await.is_err());
    }
    #[tokio::test]
    async fn a_look_at_the_changes_never_writes_the_index_and_knows_a_touch_from_a_change() {
        let d = repo().await;
        let r = d.path();
        std::fs::write(r.join("a"), "1\n").unwrap();
        std::fs::write(r.join("b"), "1\n").unwrap();
        git(r, &["add", "-A"]).await.unwrap();
        git(r, &["commit", "-qm", "a"]).await.unwrap();
        let index = || std::fs::metadata(r.join(".git/index")).unwrap().modified().unwrap();
        let was = index();
        tokio::time::sleep(Duration::from_millis(1100)).await;
        std::fs::write(r.join("a"), "1\n").unwrap();
        assert_eq!(changes(r).await.unwrap()["work"], json!([]));
        assert_eq!(index(), was);
        // Only the right to run it: nothing in the text, and still a change.
        #[cfg(unix)] {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(r.join("b"), std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(changes(r).await.unwrap()["work"][0]["path"], "b");
        assert_eq!(diffs(r, "work", &[("b".into(), false)]).await.unwrap()["b"]["runs"], true);
        }
    }
    #[tokio::test]
    async fn a_branch_remembers_what_it_began_from_and_a_new_commit_is_a_new_version() {
        let (d, home) = (repo().await, tempfile::tempdir().unwrap());
        let r = d.path();
        let put = async |at: &Path, text: &str| { std::fs::write(at.join("a"), text).unwrap(); git(at, &["add", "-A"]).await.unwrap(); git(at, &["commit", "-qm", text.trim()]).await.unwrap(); };
        put(r, "1\n").await;
        git(r, &["checkout", "-qb", "feature"]).await.unwrap();
        put(r, "2\n").await;
        let w = new_tree(r, home.path(), "x", None).await.unwrap();
        let w = Path::new(&w);
        put(w, "3\n").await;
        let one = changes(w).await.unwrap();
        assert_eq!((one["base"].as_str(), one["commits"].as_array().unwrap().len()), (Some("feature"), 1));
        // The same line again: as many lines came and went.
        put(w, "4\n").await;
        let two = changes(w).await.unwrap();
        assert_eq!((&one["done"][0]["add"], one["done"][0]["v"] == two["done"][0]["v"]), (&two["done"][0]["add"], false));
        // What only the remote has.
        git(r, &["update-ref", "refs/remotes/origin/main", "main"]).await.unwrap();
        let o = new_tree(r, home.path(), "y", Some("origin/main")).await.unwrap();
        assert_eq!(std::fs::read_to_string(Path::new(&o).join("a")).unwrap(), "1\n");
    }
    #[tokio::test]
    async fn other_line_ends_are_told_and_a_huge_new_file_stays_unread() {
        let d = repo().await;
        let r = d.path();
        std::fs::write(r.join("a"), "1\n2\n").unwrap();
        git(r, &["add", "-A"]).await.unwrap();
        git(r, &["commit", "-qm", "a"]).await.unwrap();
        std::fs::write(r.join("a"), "1\r\n2\r\n").unwrap();
        std::fs::write(r.join("log"), vec![b'x'; files::MAX_TEXT as usize + 1]).unwrap();
        let v = diffs(r, "work", &[("a".into(), false), ("log".into(), true)]).await.unwrap();
        assert_eq!((v["a"]["ends"].as_str(), v["log"]["big"].as_u64()), (Some("CRLF"), Some(files::MAX_TEXT + 1)));
        std::fs::write(r.join("a"), "1\n3\n").unwrap();
        assert!(diffs(r, "work", &[("a".into(), false)]).await.unwrap()["a"]["ends"].is_null());
    }
}
