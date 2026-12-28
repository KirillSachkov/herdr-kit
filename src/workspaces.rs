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

pub struct Workspaces { file: PathBuf, hub: Arc<Hub>, lock: Mutex<()> }

fn id() -> String { Uuid::new_v4().to_string() }

pub fn incompatible() -> crate::lang::Said {
    said!("This workspace needs a new Codex chat in Ask, Edits or Plan mode without a new worktree")
}

pub fn stale() -> crate::lang::Said {
    said!("Workspace changed or unavailable. Choose it again in a new chat. Previous messages are retained.")
}

pub fn reference(v: &Value) -> Result<Option<Reference>> {
    serde_json::from_value(v.clone()).context(stale())
}

impl Workspaces {
    pub fn new(file: PathBuf, hub: Arc<Hub>) -> Self { Self { file, hub, lock: Mutex::new(()) } }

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

    pub fn create(&self, v: &Value) -> Result<Value> {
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
            let kind = if path.join(".git").is_dir() { Kind::Repository } else { Kind::Folder };
            let alias = text(row, "alias");
            let label = text(row, "name");
            resources.push(Resource {
                id: id(), name: if label.is_empty() { alias.clone() } else { label }, alias, kind, path,
                description: text(row, "description"), access: serde_json::from_value(row["access"].clone()).context(stale())?,
            });
        }
        let w = Workspace {
            id: id(), revision: 1, name, description: text(v, "description"), icon: text(v, "icon"),
            color: text(v, "color"), pinned: false, archived: false, instructions: text(v, "instructions"),
            primary: resources.first().context(stale())?.id.clone(), resources,
        };
        w.validate()?;
        let _one = self.lock.lock().unwrap();
        let mut book = self.read()?;
        let created = json!(w);
        book.items.push(w);
        cache::write_down(&self.file, serde_json::to_vec(&book)?)?;
        self.hub.publish("workspaces", Some("all"), json!(book.items));
        Ok(created)
    }

    pub fn resolve(&self, r: &Reference) -> Result<Workspace> {
        let w = self.read()?.items.into_iter().find(|w| w.id == r.id && w.revision == r.revision && !w.archived).context(stale())?;
        w.validate()?;
        Ok(w)
    }
}

impl Workspace {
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
            ensure!(r.path.is_absolute() && r.path.parent().is_some() && r.path.is_dir()
                && r.path.canonicalize().is_ok_and(|p| p == r.path) && !r.path.join(".git").is_file()
                && (r.kind != Kind::Repository || r.path.join(".git").is_dir()), stale());
            ensure!(matches!(r.kind, Kind::Folder | Kind::Repository) && r.access != Access::Disabled
                && (r.id != self.primary || r.access == Access::Write), incompatible());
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
        let mut r = Reference { id: first["id"].as_str().unwrap().into(), revision: 1 };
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
        for (key, value) in [("alias",json!("SHOP")),("access",json!("disabled")),("path",rows[0]["path"].clone())] {
            let mut bad = request.clone();
            bad["resources"][1][key] = value;
            assert!(book.create(&bad).is_err());
        }
        assert_eq!(fs::read(&file).unwrap(),prior);
        fs::write(&file,b"{").unwrap();
        assert!(book.create(&request).is_err());
        assert_eq!(fs::read(&file).unwrap(),b"{");
    }
}
