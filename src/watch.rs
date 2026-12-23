//! One recursive watcher per repository somebody is looking at.
use crate::hub::Hub;
use notify::{RecursiveMode, Watcher};
use serde_json::json;
use std::{collections::HashMap, path::Path, sync::{Arc, Mutex}, time::Duration};

pub struct Watches {
    hub: Arc<Hub>,
    live: Mutex<HashMap<String, notify::RecommendedWatcher>>,
}

/// Build output and git's own bookkeeping change constantly and mean nothing here.
fn matters(root: &Path, p: &Path) -> bool {
    // From the root down: a checkout may itself live in a folder we skip.
    let s = format!("/{}", p.strip_prefix(root).unwrap_or(p).to_string_lossy());
    if let Some((_, git)) = s.split_once("/.git/") {
        return git == "index" || git == "HEAD" || git.starts_with("refs/") || git.ends_with("/index") || git.ends_with("/HEAD");
    }
    !["/node_modules/", "/target/", "/.next/", "/dist/", "/.venv/", "/__pycache__/", "/.claude/worktrees/"].iter().any(|d| s.contains(d))
}

impl Watches {
    pub fn new(hub: Arc<Hub>) -> Self {
        Self { hub, live: Mutex::default() }
    }

    pub fn start(&self, root: &str) -> anyhow::Result<()> {
        let mut live = self.live.lock().unwrap();
        live.retain(|r, _| self.hub.watched(&format!("repo:{r}")));
        if live.contains_key(root) {
            return Ok(());
        }
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<()>();
        let top = Path::new(root).canonicalize()?;
        let seen = top.clone();
        let mut w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
            if let Ok(e) = e
                && !e.kind.is_access()
                && e.paths.iter().any(|p| matters(&seen, p))
            {
                let _ = tx.send(());
            }
        })?;
        w.watch(&top, RecursiveMode::Recursive)?;
        // A second checkout keeps its index and HEAD in the main one's .git.
        if let Ok(link) = std::fs::read_to_string(top.join(".git"))
            && let Some(dir) = link.trim().strip_prefix("gitdir: ")
        {
            let _ = w.watch(&top.join(dir), RecursiveMode::Recursive);
        }
        live.insert(root.into(), w);
        let (hub, topic) = (self.hub.clone(), format!("repo:{root}"));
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
        let m = |p: &str| matters(Path::new("/r"), Path::new(p));
        assert!(m("/r/src/a.rs") && m("/r/.git/index") && m("/main/.git/worktrees/r/HEAD"));
        assert!(!m("/r/.git/objects/ab/cd") && !m("/r/node_modules/x/y.js"));
        assert!(matters(Path::new("/m/.claude/worktrees/x"), Path::new("/m/.claude/worktrees/x/a.rs")));
    }
}
