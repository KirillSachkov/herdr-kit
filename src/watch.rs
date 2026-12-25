//! One recursive watcher per folder somebody is looking at: `repo:<path>`, or `dir:<path>` outside of git.
use crate::hub::Hub;
use anyhow::Context;
use notify::{RecursiveMode, Watcher};
use serde_json::json;
use std::{collections::HashMap, path::Path, sync::{Arc, Mutex}, time::Duration};

pub struct Watches {
    hub: Arc<Hub>,
    live: Mutex<HashMap<String, notify::RecommendedWatcher>>,
}

/// Build output and git's own bookkeeping change constantly and mean nothing here.
fn matters(root: &Path, p: &Path, repo: bool) -> bool {
    // From the root down: a checkout may itself live in a folder we skip.
    let s = format!("/{}", p.strip_prefix(root).unwrap_or(p).to_string_lossy());
    if let Some((_, git)) = s.split_once("/.git/") {
        return repo && (git == "index" || git == "HEAD" || git.starts_with("refs/") || git.ends_with("/index") || git.ends_with("/HEAD"));
    }
    !["/node_modules/", "/target/", "/.next/", "/dist/", "/.venv/", "/__pycache__/", "/.claude/worktrees/"].iter().any(|d| s.contains(d))
}

impl Watches {
    pub fn new(hub: Arc<Hub>) -> Self {
        Self { hub, live: Mutex::default() }
    }

    /// Ends those nobody follows any more.
    pub fn tidy(&self) {
        self.live.lock().unwrap().retain(|t, _| self.hub.watched(t));
    }
    pub fn start(&self, topic: &str) -> anyhow::Result<()> {
        let Some((kind, root)) = topic.split_once(':').filter(|t| ["repo", "dir"].contains(&t.0)) else { return Ok(()) };
        self.tidy();
        let mut live = self.live.lock().unwrap();
        if live.contains_key(topic) {
            return Ok(());
        }
        let repo = kind == "repo";
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<()>();
        let top = Path::new(root).canonicalize().with_context(|| said!("The folder {0} is gone", root))?;
        // Something always changes in a home folder and above it.
        if top.parent().is_none() {return Ok(())}
        if !repo && crate::home().canonicalize().is_ok_and(|h| h.starts_with(&top)) { return Ok(()) }
        let seen = top.clone();
        let mut w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
            if let Ok(e) = e
                && !e.kind.is_access()
                && e.paths.iter().any(|p| matters(&seen, p, repo))
            {
                let _ = tx.send(());
            }
        })?;
        w.watch(&top, RecursiveMode::Recursive)?;
        // A second checkout keeps its index and HEAD in the main one's .git.
        if repo && let Ok(link) = std::fs::read_to_string(top.join(".git"))
            && let Some(dir) = link.trim().strip_prefix("gitdir: ")
        {
            let _ = w.watch(&top.join(dir), RecursiveMode::Recursive);
        }
        live.insert(topic.into(), w);
        let (hub, topic) = (self.hub.clone(), topic.to_owned());
        tokio::spawn(async move {
            // The first change shows quickly; a burst (checkout, build) becomes one event.
            while rx.recv().await.is_some() {
                tokio::time::sleep(Duration::from_millis(120)).await;
                while rx.try_recv().is_ok() {}
                hub.publish(&topic, Some("changed"), json!({"changed": true}));
            }
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ignores_noise_but_sees_the_index() {
        let m = |p: &str| matters(Path::new("/r"), Path::new(p), true);
        assert!(m("/r/src/a.rs") && m("/r/.git/index") && m("/main/.git/worktrees/r/HEAD"));
        assert!(!m("/r/.git/objects/ab/cd") && !m("/r/node_modules/x/y.js"));
        assert!(matters(Path::new("/m/.claude/worktrees/x"), Path::new("/m/.claude/worktrees/x/a.rs"), true));
        assert!(!matters(Path::new("/r"), Path::new("/r/a/.git/index"), false));
    }
    #[tokio::test]
    async fn a_plain_folder_tells_of_changes_while_somebody_follows_it() {
        let (hub, d) = (Arc::new(Hub::default()), tempfile::tempdir().unwrap());
        let (w, c, topic) = (Watches::new(hub.clone()), hub.add(1), format!("dir:{}", d.path().display()));
        std::fs::create_dir(d.path().join("sub")).unwrap();
        c.subscribe(&topic, true);
        w.start(&topic).unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        std::fs::write(d.path().join("sub/a.txt"), "x").unwrap();
        let told = tokio::time::timeout(Duration::from_secs(10), c.next()).await.unwrap().unwrap();
        assert!(told.contains("changed") && told.contains("dir:"));
        c.subscribe(&topic, false);
        w.tidy();
        assert!(w.live.lock().unwrap().is_empty());
        for p in ["/".into(), crate::home().display().to_string()] {
            c.subscribe(&format!("dir:{p}"), true);
            w.start(&format!("dir:{p}")).unwrap();
        }
        assert!(w.live.lock().unwrap().is_empty());
    }
}
