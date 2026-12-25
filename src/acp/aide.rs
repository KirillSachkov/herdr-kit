//! A helper: the agent started for no chat at all, to be asked what it offers and what it remembers. One for each agent, only when somebody wants to know, and gone soon after.
use super::{Known, journal, known::Row, mapper::{self, Mapper}, offer::{Offer, Set}, wire::{self, Said, Wire}};
use crate::{history, talk::Talk};
use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::{path::PathBuf, sync::{Arc, Mutex}, time::{Duration, Instant}};

const REST: Duration = Duration::from_secs(90);

#[derive(Default)]
struct Heard {
    /// A session being told anew.
    tale: Option<(String, Talk, Mapper)>,
    commands: Option<Value>,
}
pub struct Aide {
    wire: Arc<Wire>,
    pub can: Value,
    heard: Arc<Mutex<Heard>>,
    /// Its own session, to look at the options.
    session: Option<String>,
    offer: Offer,
    used: Instant,
}
/// Its sessions belong to no project of the person.
pub fn place() -> PathBuf { crate::state_dir().join("acp").join("empty") }
/// An agent that can't delete a session has one for all times.
fn mark(row: &Row) -> PathBuf { journal::dir(row.id).join("aide") }

impl Aide {
    async fn start(row: &'static Row, known: &Known) -> Result<Self> {
        std::fs::create_dir_all(place())?;
        let heard = Arc::new(Mutex::new(Heard::default()));
        let h = heard.clone();
        let (wire, init) = known.open(row, &place().to_string_lossy(), None, None, move |s, reply| match s {
            Said::Tells("session/update", p) => {
                let (mut h, u) = (h.lock().unwrap(), &p["update"]);
                if u["sessionUpdate"] == "available_commands_update" { h.commands = Some(mapper::commands(&u["availableCommands"])); }
                if let Some((id, t, m)) = &mut h.tale && p["sessionId"] == id.as_str() { m.on(t, u); }
            }
            Said::Asks(id, ..) => reply(wire::unknown(id)),
            _ => {}
        }, |_, _| {}).await?;
        Ok(Self { wire, can: init["agentCapabilities"].clone(), heard, session: None, offer: Offer::default(), used: Instant::now() })
    }
    async fn enter(&mut self, row: &Row) -> Result<()> {
        if self.session.is_some() { return Ok(()) }
        let cwd = place();
        let can = &self.can["sessionCapabilities"];
        let last = std::fs::read_to_string(mark(row)).ok().filter(|_| can["delete"].is_null());
        if let Some(s) = last {
            let how = if !can["resume"].is_null() { "session/resume" } else { "session/load" };
            if let Ok(r) = self.wire.ask(how, json!({"sessionId": s, "cwd": cwd, "mcpServers": []}), 30).await && !Offer::of(&r).is_empty() {
                (self.session, self.offer) = (Some(s), Offer::of(&r));
                return Ok(())
            }
        }
        let r = self.wire.ask("session/new", json!({"cwd": cwd, "mcpServers": []}), 60).await?;
        self.session = r["sessionId"].as_str().map(str::to_owned);
        self.offer = Offer::of(&r);
        if can["delete"].is_null() && let Some(s) = &self.session { crate::cache::write(&mark(row), s)?; }
        Ok(())
    }
    pub async fn commands(&mut self, row: &Row) -> Result<Value> {
        self.enter(row).await?;
        // They come by themselves, a moment after the session.
        for _ in 0..30 { if self.heard.lock().unwrap().commands.is_some() { break } tokio::time::sleep(Duration::from_millis(50)).await; }
        Ok(self.heard.lock().unwrap().commands.clone().unwrap_or(json!([])))
    }
    /// What it offers, and how hard each model may think: that is known only of the model chosen.
    pub async fn offer(&mut self, row: &Row, model: Option<&str>) -> Result<&Offer> {
        self.enter(row).await?;
        if let (Some(m), Some(s)) = (model, self.session.clone()) && let Some(Set::Option(id, mut v)) = self.offer.set("model", m) {
            (v["sessionId"], v["configId"]) = (s.into(), id.into());
            let r = self.wire.ask("session/set_config_option", v, 20).await?;
            self.offer.renew(&r["configOptions"]);
        }
        Ok(&self.offer)
    }
    /// All that was said in a session.
    pub async fn told(&mut self, session: &str, cwd: &str) -> Result<Vec<Value>> {
        if self.can["loadSession"] != true { bail!(said!("This agent doesn't show past conversations")) }
        let m = Mapper::new(cwd);
        self.heard.lock().unwrap().tale = Some((session.into(), Talk::new(0), m));
        let r = self.wire.ask("session/load", json!({"sessionId": session, "cwd": cwd, "mcpServers": []}), 60).await;
        let tale = self.heard.lock().unwrap().tale.take();
        r?;
        if !self.can["sessionCapabilities"]["close"].is_null() { let _ = self.wire.ask("session/close", json!({"sessionId": session}), 5).await; }
        let Some((_, mut t, mut m)) = tale else { return Ok(vec![]) };
        m.flush(&mut t);
        Ok(t.items().to_vec())
    }
    /// The sessions it remembers, as the list of threads has them.
    pub async fn sessions(&mut self, row: &Row) -> Result<Vec<Value>> {
        if self.can["sessionCapabilities"]["list"].is_null() { return Ok(vec![]) }
        let (mut out, mut next) = (vec![], Value::Null);
        for _ in 0..10 {
            let r = self.wire.ask("session/list", if next.is_null() { json!({}) } else { json!({"cursor": next}) }, 20).await?;
            out.extend(r["sessions"].as_array().into_iter().flatten().filter_map(|s| {
                let (id, cwd) = (s["sessionId"].as_str()?, s["cwd"].as_str().filter(|c| std::path::Path::new(c) != place())?);
                Some(json!({"agent": row.id, "session": id, "cwd": cwd, "project": history::project_of(cwd), "title": s["title"].as_str().map_or("", crate::attach::titled), "updated": s["updatedAt"].as_str().and_then(mapper::iso).or(s["updatedAt"].as_u64())}))
            }));
            next = r["nextCursor"].clone();
            if next.is_null() || out.len() > 500 { break }
        }
        Ok(out)
    }
    async fn end(self) {
        if let Some(s) = &self.session && !self.can["sessionCapabilities"]["delete"].is_null() { let _ = self.wire.ask("session/delete", json!({"sessionId": s}), 5).await; }
        self.wire.end().await;
    }
}

/// Whoever wants to know something waits for the one before.
#[derive(Default)]
pub struct Seat(tokio::sync::Mutex<Option<Aide>>);
impl Seat {
    pub async fn with<T>(&self, row: &'static Row, known: &Arc<Known>, f: impl AsyncFnOnce(&mut Aide) -> Result<T>) -> Result<T> {
        let mut seat = self.0.lock().await;
        if seat.as_ref().is_none_or(|a| !a.wire.alive()) {
            *seat = Some(Aide::start(row, known).await?);
            let known = Arc::downgrade(known);
            tokio::spawn(async move {
                loop {
                    tokio::time::sleep(REST / 3).await;
                    let Some(k) = known.upgrade() else { return };
                    let mut seat = k.aide.0.lock().await;
                    let Some(a) = seat.as_ref() else { return };
                    if a.used.elapsed() < REST { continue }
                    if let Some(a) = seat.take() { a.end().await; }
                    return
                }
            });
        }
        let Some(a) = seat.as_mut() else { bail!(said!("{0} isn't running", row.name)) };
        a.used = Instant::now();
        let r = f(a).await;
        a.used = Instant::now();
        r
    }
    pub async fn close(&self) { if let Some(a) = self.0.lock().await.take() { a.end().await; } }
}
