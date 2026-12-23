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
fn matters(p: &Path) -> bool {
    let s = p.to_string_lossy();
    if let Some((_, git)) = s.split_once("/.git/") {
        return git == "index" || git == "HEAD" || git.starts_with("refs/") || git.ends_with("/index") || git.ends_with("/HEAD");
    }
    !["/node_modules/", "/target/", "/.next/", "/dist/", "/.venv/", "/__pycache__/"].iter().any(|d| s.contains(d))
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
        let mut w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
            if let Ok(e) = e
                && !e.kind.is_access()
                && e.paths.iter().any(|p| matters(p))
            {
                let _ = tx.send(());
            }
        })?;
        w.watch(Path::new(root), RecursiveMode::Recursive)?;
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
        assert!(matters(Path::new("/r/src/a.rs")));
        assert!(matters(Path::new("/r/.git/index")));
        assert!(!matters(Path::new("/r/.git/objects/ab/cd")));
        assert!(!matters(Path::new("/r/node_modules/x/y.js")));
    }
}
