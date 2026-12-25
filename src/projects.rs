//! The person's own say about the list of projects: what they added and what they took out. The rest of it is where they have worked lately.
//! The window and the agents (`kit project`) change the same one.
use crate::{cache, history, hub::Hub};
use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::{path::{Path, PathBuf}, sync::{Arc, Mutex}};

/// How long a project stays in the list by itself; `buildProjects` in model.js counts the same way.
const LATELY: u64 = 14 * 86_400_000;

#[derive(Default, Clone)]
struct Kept { added: Vec<String>, hidden: Vec<String> }

pub struct Projects {
    file: PathBuf,
    hub: Arc<Hub>,
    /// None: nothing was ever written down. The window had a list of its own before and hands it over then.
    kept: Mutex<Option<Kept>>,
}

fn name(p: &str) -> String { Path::new(p).file_name().unwrap_or_default().to_string_lossy().into_owned() }

impl Projects {
    pub fn new(hub: Arc<Hub>, file: PathBuf) -> Self {
        let read = |v: &Value, k: &str| -> Vec<String> { v[k].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_owned)).collect() };
        let kept = std::fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).map(|v| Kept { added: read(&v, "added"), hidden: read(&v, "hidden") });
        Self { file, hub, kept: Mutex::new(kept) }
    }
    /// As the window takes it. `fresh`: it may hand over what it had.
    pub fn view(&self) -> Value { told(&self.kept.lock().unwrap()) }
    pub fn adopt(&self, had: Vec<String>) -> Result<()> { self.change(|k| if k.is_none() { *k = Some(Kept { added: had, hidden: vec![] }) }) }
    /// Puts one in the list or takes it out. Nothing on the disk changes, whatever it is.
    pub fn set(&self, path: &str, on: bool) -> Result<()> {
        self.change(|k| {
            let k = k.get_or_insert_default();
            let (to, from) = if on { (&mut k.added, &mut k.hidden) } else { (&mut k.hidden, &mut k.added) };
            from.retain(|p| p != path);
            if !to.iter().any(|p| p == path) { to.push(path.into()); }
        })
    }
    fn change(&self, f: impl FnOnce(&mut Option<Kept>)) -> Result<()> {
        let mut now = self.kept.lock().unwrap();
        let mut next = now.clone();
        f(&mut next);
        // Under the lock, so that the file and the window get the changes in their order.
        if let Some(k) = &next { cache::write_down(&self.file, json!({"added": k.added, "hidden": k.hidden}).to_string())?; }
        *now = next;
        self.hub.publish("projects", Some("all"), told(&now));
        Ok(())
    }

    /// The list, as paths: what the person added, then where they work, the newest first. `used`: (project, when).
    fn list(&self, used: Vec<(String, u64)>, now: u64) -> Vec<String> {
        let k = self.kept.lock().unwrap().clone().unwrap_or_default();
        let mut used: Vec<_> = used.into_iter().filter(|(p, at)| std::path::Path::new(p).has_root() && now.saturating_sub(*at) < LATELY).collect();
        used.sort_by_key(|x| std::cmp::Reverse(x.1));
        let mut l: Vec<String> = vec![];
        for p in k.added.into_iter().chain(used.into_iter().map(|x| x.0)) { if !l.contains(&p) && !k.hidden.contains(&p) { l.push(p) } }
        l
    }

    /// `kit projects` and `kit project add | remove`, answered in words.
    pub fn kit(&self, a: &Value, used: Vec<(String, u64)>) -> Result<String> {
        let (what, l) = (a["what"].as_str().unwrap_or(""), self.list(used, history::now()));
        match a["act"].as_str() {
            Some("add") => {
                let path = if std::path::Path::new(what).has_root() { what.to_owned() } else {
                    // By its name only one that was taken out before.
                    let gone = self.kept.lock().unwrap().clone().unwrap_or_default().hidden;
                    if l.iter().any(|p| name(p).eq_ignore_ascii_case(what)) { return Ok(format!("{what} is in the list already")) }
                    one(what, &gone).map_err(|_| anyhow::anyhow!("There is no folder {what} here. Give the path of the folder"))?
                };
                let Ok(path) = std::fs::canonicalize(&path) else { bail!("There is no folder {path}") };
                if !path.is_dir() { bail!("{} is a file. A project is a folder", path.display()) }
                let (dir, project) = (path.to_string_lossy().into_owned(), history::project_of(&path.to_string_lossy()));
                self.set(&project, true)?;
                Ok(format!("In the list of projects: {project}{}", if dir == project { String::new() } else { format!("\n{dir} is a part of it: a project is a whole repository") }))
            }
            Some("remove") => {
                let path = if std::path::Path::new(what).has_root() {
                    let full = what.trim_end_matches('/');
                    let whole = history::project_of(full);
                    match [full, whole.as_str()].into_iter().find(|p| l.iter().any(|x| x == p)) { Some(p) => p.to_owned(), None => bail!("{what} isn't in the list of projects. `kit projects` prints it") }
                } else { one(what, &l)? };
                self.set(&path, false)?;
                Ok(format!("Taken out of the list of projects: {path}\nThe folder, its threads and sessions stay as they are. `kit project add {path}` brings it back"))
            }
            _ => Ok(if l.is_empty() { "No projects yet".into() } else { l.iter().map(|p| format!("{}  {p}", name(p))).collect::<Vec<_>>().join("\n") }),
        }
    }
}
fn told(k: &Option<Kept>) -> Value {
    let Kept { added, hidden } = k.clone().unwrap_or_default();
    json!({"added": added, "hidden": hidden, "fresh": k.is_none()})
}
fn one(what: &str, l: &[String]) -> Result<String> {
    match l.iter().filter(|p| name(p).to_lowercase() == what.to_lowercase()).collect::<Vec<_>>()[..] {
        [p] => Ok(p.clone()),
        [] => bail!("No project is called {what}. `kit projects` prints the list"),
        ref l => bail!("Several projects are called {what}: {}. Give the path", l.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", ")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn at(d: &Path) -> Projects { Projects::new(Arc::new(Hub::default()), d.join("state/projects.json")) }
    fn dir(d: &Path, n: &str) -> String { let p = d.join(n); std::fs::create_dir_all(&p).unwrap(); p.to_string_lossy().into_owned() }

    #[test]
    fn one_taken_out_stays_out_until_it_is_added_again() {
        let t = tempfile::tempdir().unwrap();
        let p = at(t.path());
        let used = || vec![("/w/old".into(), 1), ("/w/shop".into(), LATELY + 5), ("/w/site".into(), LATELY + 9), ("elsewhere".into(), LATELY)];
        p.adopt(vec!["/w/blog".into()]).unwrap();
        // Only the first word of the window counts.
        p.adopt(vec!["/w/other".into()]).unwrap();
        assert_eq!(p.list(used(), LATELY + 10), ["/w/blog", "/w/site", "/w/shop"]);
        p.set("/w/site", false).unwrap();
        p.set("/w/blog", false).unwrap();
        // Also after a restart, and though somebody still works there.
        let p = at(t.path());
        assert_eq!(p.list(used(), LATELY + 10), ["/w/shop"]);
        assert_eq!(p.view(), json!({"added": [], "hidden": ["/w/site", "/w/blog"], "fresh": false}));
        p.set("/w/site", true).unwrap();
        assert_eq!(p.list(used(), LATELY + 10), ["/w/site", "/w/shop"]);
        assert_eq!(p.view()["hidden"], json!(["/w/blog"]));
    }
    #[test]
    fn an_agent_adds_and_removes_by_path_or_name() {
        let t = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(t.path()).unwrap();
        let (p, shop, twin) = (at(&root), dir(&root, "Shop"), dir(&root, "b/shop"));
        dir(&root, "Shop/.git"); dir(&root, "b/shop/.git"); std::fs::write(root.join("file"), "").unwrap();
        let kit = |act: &str, what: &str| p.kit(&json!({"act": act, "what": what}), vec![]);
        assert_eq!(p.kit(&json!({}), vec![]).unwrap(), "No projects yet");
        assert!(p.view()["fresh"] == true);
        assert!(kit("add", &dir(&root, "Shop/src")).unwrap().contains("a whole repository"));
        assert_eq!(p.kit(&json!({}), vec![]).unwrap(), format!("Shop  {shop}"));
        assert!(kit("add", "shop").unwrap().contains("already"));
        kit("remove", "shop").unwrap();
        assert!(kit("remove", "shop").is_err());
        kit("add", "shop").unwrap();
        kit("add", &twin).unwrap();
        assert!(kit("remove", "shop").unwrap_err().to_string().contains("Several"));
        kit("remove", &format!("{shop}/")).unwrap();
        assert_eq!(p.kit(&json!({}), vec![]).unwrap(), format!("shop  {twin}"));
        // Its folder may be gone by the time it's taken out.
        std::fs::remove_dir_all(&twin).unwrap();
        kit("remove", &twin).unwrap();
        for (a, w) in [("add", "/gone/away"), ("add", "nowhere"), ("add", &format!("{}/file", root.display())), ("remove", "/gone/away")] { assert!(kit(a, w).is_err(), "{a} {w}"); }
    }
}
