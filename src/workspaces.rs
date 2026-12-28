//! Named groups are independent of the list of previously visited projects.
//! A chat keeps an immutable reference. Paths and permissions come from here.
use crate::{cache, hub::Hub};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashSet, fs, io::ErrorKind, path::PathBuf, sync::{Arc, Mutex}};
use uuid::Uuid;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reference {
    pub id: String,
    pub revision: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub excluded: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Access { Write, Read, Disabled }

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind { Folder, Repository, File, Document }

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Resource {
    pub id: String,
    pub alias: String,
    pub name: String,
    pub kind: Kind,
    pub path: PathBuf,
    pub description: String,
    pub access: Access,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub revision: u64,
    pub name: String,
    pub description: String,
    pub icon: String,
    pub color: String,
    pub pinned: bool,
    pub archived: bool,
    pub instructions: String,
    pub primary: String,
    pub resources: Vec<Resource>,
}

#[derive(Serialize, Deserialize)]
struct Book { version: u32, items: Vec<Workspace> }

pub struct Workspaces { file: PathBuf, hub: Arc<Hub>, lock: Mutex<HashSet<String>> }

fn id() -> String { Uuid::new_v4().to_string() }

pub fn incompatible() -> crate::lang::Said {
    said!("This workspace needs a new Codex chat in Edits or Plan mode without a new worktree")
}

pub fn stale() -> crate::lang::Said {
    said!("Workspace changed or unavailable. Choose it again in a new chat. Previous messages are retained.")
}

pub fn reference(v: &Value) -> Result<Option<Reference>> {
    serde_json::from_value(v.clone()).context(stale())
}

impl Workspaces {
    pub fn new(file: PathBuf, hub: Arc<Hub>) -> Self { Self { file, hub, lock: Mutex::default() } }

    // Never turn a corrupted or newer file into an empty list on the next save.
    fn read(&self) -> Result<Book> {
        let book: Book = match fs::read(&self.file) {
            Ok(data) => serde_json::from_slice(&data).context(stale())?,
            Err(e) if e.kind() == ErrorKind::NotFound => Book { version: 1, items: vec![] },
            Err(e) => return Err(e.into()),
        };
        let mut ids = HashSet::new();
        ensure!(book.version == 1 && book.items.iter().all(|w| ids.insert(&w.id)), stale());
        Ok(book)
    }

    pub fn view(&self) -> Result<Value> { Ok(json!(self.read()?.items)) }

    fn parse(v: &Value, old: Option<&Workspace>) -> Result<Workspace> {
        let text = |x: &Value, key: &str| x[key].as_str().unwrap_or("").trim().to_owned();
        let name = text(v, "name");
        ensure!(!name.is_empty() && name.len() <= 160 && !name.contains(char::is_control), said!("Enter a workspace name"));
        let rows = v["resources"].as_array().context(stale())?;
        ensure!((1..=32).contains(&rows.len()), stale());
        let mut resources = vec![];
        for row in rows {
            let path = PathBuf::from(text(row, "path"));
            ensure!(path.is_absolute(), stale());
            let path = path.canonicalize().context(stale())?;
            let kind = if path.is_file() {
                if row["kind"] == "document" { Kind::Document } else { Kind::File }
            } else if path.join(".git").is_dir() { Kind::Repository } else { Kind::Folder };
            let alias = text(row, "alias");
            let label = text(row, "name");
            resources.push(Resource {
                id: match row["id"].as_str() {
                    Some(key) => old.and_then(|w| w.resources.iter().find(|x| x.id == key)).context(stale())?.id.clone(),
                    None => id(),
                }, name: if label.is_empty() { alias.clone() } else { label }, alias, kind, path,
                description: text(row, "description"), access: serde_json::from_value(row["access"].clone()).context(stale())?,
            });
        }
        let w = Workspace {
            id: old.map(|w| w.id.clone()).unwrap_or_else(id),
            revision: old.map_or(0, |w| w.revision).checked_add(1).context(stale())?, name, description: text(v, "description"), icon: text(v, "icon"),
            color: text(v, "color"), pinned: v["pinned"] == true, archived: v["archived"] == true, instructions: text(v, "instructions"),
            primary: resources.get(v["primaryIndex"].as_u64().unwrap_or(0) as usize).context(stale())?.id.clone(), resources,
        };
        w.validate()?;
        Ok(w)
    }
    pub fn create(&self, v: &Value) -> Result<Value> {
        let w = Self::parse(v, None)?;
        let _one = self.lock.lock().unwrap();
        let mut book = self.read()?;
        let created = json!(w);
        book.items.push(w);
        cache::write_down(&self.file, serde_json::to_vec(&book)?)?;
        self.hub.publish("workspaces", Some("all"), json!(book.items));
        Ok(created)
    }

    // Block new turns before draining the old revision. No mutex is held across an await.
    pub fn begin(&self, r: Reference, replacement: Option<&Value>) -> Result<Change<'_>> {
        ensure!(r.excluded.is_empty(), stale());
        let mut busy = self.lock.lock().unwrap();
        let old = self.read()?.items.into_iter().find(|x| x.id == r.id && x.revision == r.revision).context(stale())?;
        let next = replacement.map(|v| Self::parse(v, Some(&old))).transpose()?;
        ensure!(busy.insert(r.id.clone()), stale());
        Ok(Change { owner: self, r, next })
    }
    pub fn resolve(&self, r: &Reference) -> Result<Workspace> {
        let busy = self.lock.lock().unwrap();
        ensure!(!busy.contains(&r.id), stale());
        self.lookup(r)
    }
    pub fn save(&self, r: &Reference, path: &std::path::Path, text: &str, version: Option<&str>) -> Result<Value> {
        let busy = self.lock.lock().unwrap();
        ensure!(!busy.contains(&r.id), stale());
        let w = self.lookup(r)?;
        let parent = path.parent().context(stale())?;
        ensure!(parent.canonicalize()? == parent && path.file_name().is_some()
            && path.symlink_metadata().is_ok_and(|m| m.is_file()) && path.canonicalize()? == path
            && w.resources.iter().any(|x| x.access == Access::Write && path.starts_with(&x.path)),
            said!("This file cannot be saved with the current workspace permissions"));
        crate::files::write(path, text, version)
    }
    fn lookup(&self, r: &Reference) -> Result<Workspace> {
        let mut w = self.read()?.items.into_iter().find(|w| w.id == r.id && w.revision == r.revision && !w.archived).context(stale())?;
        ensure!(r.excluded.len() <= w.resources.len(), stale());
        for key in &r.excluded {
            let resource = w.resources.iter_mut().find(|x| x.id == *key && x.access != Access::Disabled).context(stale())?;
            resource.access = Access::Disabled;
        }
        w.validate()?;
        Ok(w)
    }
}

pub struct Change<'a> {
    owner: &'a Workspaces,
    r: Reference,
    next: Option<Workspace>,
}
impl Drop for Change<'_> {
    fn drop(&mut self) { self.owner.lock.lock().unwrap().remove(&self.r.id); }
}
impl Change<'_> {
    pub fn commit(mut self) -> Result<Value> {
        let _one = self.owner.lock.lock().unwrap();
        let mut book = self.owner.read()?;
        let i = book.items.iter().position(|x| x.id == self.r.id && x.revision == self.r.revision).context(stale())?;
        let result = json!(self.next);
        if let Some(w) = self.next.take() {
            w.validate()?;
            book.items[i] = w;
        } else { book.items.remove(i); }
        cache::write_down(&self.owner.file, serde_json::to_vec(&book)?)?;
        self.owner.hub.publish("workspaces", Some("all"), json!(book.items));
        Ok(result)
    }
}

impl Workspace {
    pub fn readable(&self, path: &std::path::Path) -> Result<()> {
        let full = path.canonicalize().context(stale())?;
        ensure!(full == path && self.resources.iter().any(|r| r.access != Access::Disabled
            && if r.path.is_file() { full == r.path } else { full.starts_with(&r.path) }), stale());
        Ok(())
    }
    pub fn checkout(&self, root: &std::path::Path, files: &[Value]) -> Result<()> {
        ensure!(self.resources.iter().any(|r| r.path == root && r.kind == Kind::Repository
            && r.access != Access::Disabled), stale());
        // Tracked deletions have no file to canonicalize. Untracked diffs read
        // a live file with git --no-index, so check their target as well.
        for f in files {
            let path = std::path::Path::new(f["path"].as_str().context(stale())?);
            ensure!(!path.as_os_str().is_empty() && path.components().all(|c| matches!(c, std::path::Component::Normal(_))), stale());
            if f["m"] == "?" { self.readable(&root.join(path))?; }
        }
        Ok(())
    }
    /// One result per resource in each round, so a large checkout cannot hide its neighbours.
    pub fn find(&self, q: &str) -> Vec<String> {
        let prefix = q.split_once('/').filter(|(name, _)| self.resources.iter().any(|r| r.alias == *name));
        let mut lists = vec![];
        for r in self.resources.iter().filter(|r| r.access != Access::Disabled) {
            if prefix.is_some_and(|(a, _)| a != r.alias) { continue }
            let term = prefix.map_or(q, |(_, rest)| rest);
            let matches = if r.path.is_file() {
                if r.alias.to_lowercase().contains(&term.to_lowercase()) { vec![r.alias.clone()] } else { vec![] }
            } else {
                crate::files::find(&r.path, term).into_iter().filter(|name| {
                    let p = r.path.join(name);
                    p.canonicalize().is_ok_and(|v| v == p && v.starts_with(&r.path))
                }).take(40).map(|name| format!("{}/{}", r.alias, name)).collect()
            };
            lists.push(matches.into_iter());
        }
        let mut out = vec![];
        while out.len() < 40 {
            let n = out.len();
            out.extend(lists.iter_mut().filter_map(|x| x.next()).take(40-n));
            if out.len() == n { break }
        }
        out
    }
    pub fn cwd(&self) -> Result<&str> {
        self.resources.iter().find(|x| x.id == self.primary).and_then(|x| x.path.to_str()).context(stale())
    }

    fn validate(&self) -> Result<()> {
        let mut aliases = HashSet::new();
        let mut ids = HashSet::new();
        ensure!(self.instructions.len() <= 16384 && self.resources.len() <= 32, stale());
        self.cwd()?;
        for (i, r) in self.resources.iter().enumerate() {
            ensure!(ids.insert(&r.id) && !r.alias.is_empty() && r.alias.len() <= 64
                && r.alias.chars().all(|c| c.is_alphanumeric() || "-_.".contains(c))
                && !matches!(r.alias.as_str(), "." | "..") && aliases.insert(r.alias.to_lowercase()),
                said!("Give each resource a unique alias without spaces or slashes"));
            let single = matches!(r.kind, Kind::File | Kind::Document);
            ensure!(r.path.is_absolute() && r.path.parent().is_some()
                && r.path.canonicalize().is_ok_and(|p| p == r.path)
                && if single { r.path.is_file() } else { r.path.is_dir() && !r.path.join(".git").is_file()
                    && (r.kind != Kind::Repository || r.path.join(".git").is_dir()) }, stale());
            ensure!((!single || r.access != Access::Write)
                && (r.id != self.primary || !single && r.access == Access::Write), incompatible());
            for other in &self.resources[..i] {
                ensure!(!other.path.starts_with(&r.path) && !r.path.starts_with(&other.path),
                    said!("Choose separate folders. Nested workspace roots are unsupported."));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_workspaces_share_a_root_without_sharing_a_reference_or_instructions() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join("workspaces.json");
        let book = Workspaces::new(file.clone(), Arc::default());
        let rows: Vec<_> = ["shop", "bot", "site"].iter().map(|alias| {
            let dir = home.path().join(alias);
            fs::create_dir(&dir).unwrap();
            json!({"alias":alias, "path":dir, "access":if *alias=="site" {"read"} else {"write"}})
        }).collect();
        let mut request = json!({"name":"Shop", "instructions":"A", "resources":rows});
        let first = book.create(&request).unwrap();
        request["instructions"] = "B".into();
        request["resources"][1]["access"] = "read".into();
        let second = book.create(&request).unwrap();
        assert_ne!(first["id"],second["id"]);
        fs::write(file.with_extension("tmp31-0"), b"{").unwrap();
        let reopened = Workspaces::new(file.clone(), Arc::default());
        let mut r = Reference { id: first["id"].as_str().unwrap().into(), revision: 1, excluded:vec![] };
        let a = reopened.resolve(&r).unwrap();
        assert_eq!(a.instructions, "A");
        assert_eq!(a.resources[1].access, Access::Write);
        r.revision += 1;
        assert!(book.resolve(&r).is_err());
        r.revision = 1;
        fs::rename(&a.resources[1].path,home.path().join("away")).unwrap();
        assert!(book.resolve(&r).is_err());
        fs::rename(home.path().join("away"),&a.resources[1].path).unwrap();
        let prior = fs::read(&file).unwrap();
        for (key, value) in [("alias",json!("SHOP")),("access",json!("unknown")),("path",rows[0]["path"].clone())] {
            let mut bad = request.clone();
            bad["resources"][1][key] = value;
            assert!(book.create(&bad).is_err());
        }
        assert_eq!(fs::read(&file).unwrap(),prior);
        fs::write(&file,b"{").unwrap();
        assert!(book.create(&request).is_err());
        assert_eq!(fs::read(&file).unwrap(),b"{");
    }

    #[test]
    fn workspace_revisions_invalidate_stale_edits_and_remove_only_the_definition() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path().join("repo");
        fs::create_dir(&root).unwrap();
        let source = root.join("file.txt");
        fs::write(&source, "hello").unwrap();
        let file = home.path().join("workspaces.json");
        let all = Workspaces::new(file.clone(), Arc::default());
        let mut v = all.create(&json!({"name":"Test","resources":[{"alias":"repo","path":root,"access":"write"}]})).unwrap();
        let original = Reference {id:v["id"].as_str().unwrap().into(), revision:1,excluded:vec![]};
        v["name"] = json!("Changed");
        let edit = all.begin(original.clone(), Some(&v)).unwrap();
        assert!(all.resolve(&original).is_err());
        assert!(all.begin(original.clone(), None).is_err());
        drop(edit);
        assert!(all.resolve(&original).is_ok());
        let next = all.begin(original.clone(), Some(&v)).unwrap().commit().unwrap();
        assert_eq!(next["revision"],2);
        assert_eq!(next["resources"],v["resources"]);
        assert!(all.resolve(&original).is_err());
        assert!(all.begin(original.clone(),None).is_err());
        assert!(all.save(&original,&source,"oops",Some(&crate::files::version(b"hello"))).is_err());
        let current = Reference {revision:2,..original};
        let loaded = Workspaces::new(file,Arc::default());
        assert_eq!(loaded.resolve(&current).unwrap().name,"Changed");
        loaded.begin(current,None).unwrap().commit().unwrap();
        assert_eq!(loaded.view().unwrap(),json!([]));
        assert_eq!(fs::read_to_string(source).unwrap(),"hello");
    }

    #[test]
    fn workspace_search_save_and_document_access_are_scoped() {
        let home = tempfile::tempdir().unwrap();
        let all = Workspaces::new(home.path().join("workspaces.json"),Arc::default());
        let mut rows = vec![];
        for (alias, access) in [("shop","write"),("site","read"),("old","disabled")] {
            let root = home.path().join(alias);
            fs::create_dir(&root).unwrap();
            fs::create_dir(root.join(".git")).unwrap();
            fs::write(root.join("shared.txt"),"old").unwrap();
            rows.push(json!({"path":root,"access":access,"alias":alias}));
        }
        let doc = home.path().join("guide.md");
        fs::write(&doc,"data").unwrap();
        rows.push(json!({"path":doc,"kind":"document","access":"read","alias":"guide"}));
        let req = json!({"name":"Shop","resources":rows});
        let value = all.create(&req).unwrap();
        let key = Reference{id:value["id"].as_str().unwrap().into(),revision:1,excluded:vec![]};
        let w = all.resolve(&key).unwrap();
        assert_eq!(w.find("shared"),["shop/shared.txt","site/shared.txt"]);
        assert_eq!(w.find("site/sh"),["site/shared.txt"]);
        assert!(w.find("old/").is_empty());
        assert_eq!(w.find("guide"),["guide"]);
        let shop = &w.resources[0].path;
        assert!(w.checkout(shop, &[json!({"path":"gone","m":"D"})]).is_ok());
        assert!(w.checkout(shop, &[json!({"path":"../old/shared.txt","m":"?"})]).is_err());
        assert!(w.checkout(&w.resources[1].path, &[json!({"path":"shared.txt","m":"?"})]).is_ok());
        assert!(w.checkout(&w.resources[2].path, &[]).is_err());
        assert!(w.readable(&w.resources[2].path.join("shared.txt")).is_err());
        let without = Reference{excluded:vec![w.resources[1].id.clone()], ..key.clone()};
        assert_eq!(all.resolve(&without).unwrap().find("shared"), ["shop/shared.txt"]);
        assert!(all.begin(without,None).is_err());
        assert!(all.resolve(&Reference{excluded:vec![w.primary.clone()], ..key.clone()}).is_err());
        let version = crate::files::version(b"old");
        for alias in ["shop","site","old"] {
            let p = w.resources.iter().find(|r| r.alias == alias).unwrap().path.join("shared.txt");
            assert_eq!(all.save(&key,&p,"new",Some(&version)).is_ok(),alias=="shop");
            assert_eq!(fs::read_to_string(p).unwrap(),if alias=="shop" {"new"} else {"old"});
        }
        #[cfg(unix)] {
            let link = w.resources[0].path.join("escape");
            std::os::unix::fs::symlink(home.path().join("site/shared.txt"),&link).unwrap();
            assert!(all.save(&key,&link,"new",Some(&version)).is_err());
        }
        let mut bad = req.clone();
        bad["resources"][3]["access"] = json!("write");
        assert!(all.create(&bad).is_err());
        bad = req;
        bad["primaryIndex"] = json!(2);
        assert!(all.create(&bad).is_err());
    }
}
