//! Models each agent offers, as it last said, and what the person set it to use.
use crate::hub::Hub;
use serde_json::{Value, json};
use std::{path::PathBuf, sync::{Arc, Mutex}};

pub struct Catalog {
    hub: Arc<Hub>,
    file: PathBuf,
    known: Mutex<Value>,
    /// Reads an agent's own settings, by its name.
    settings: Vec<(&'static str, fn() -> Value)>,
}
impl Catalog {
    pub fn new(hub: Arc<Hub>, file: PathBuf, settings: Vec<(&'static str, fn() -> Value)>) -> Arc<Self> {
        let known = std::fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str(&s).ok()).filter(Value::is_object).unwrap_or(json!({}));
        Arc::new(Self { hub, file, known: Mutex::new(known), settings })
    }
    pub fn read(&self) -> Value {
        let mut c = self.known.lock().unwrap().clone();
        for (a, now) in &self.settings { c[a]["now"] = now(); }
        c
    }
    pub fn learn(&self, agent: &str, models: Value) {
        let text = {
            let mut c = self.known.lock().unwrap();
            c[agent] = json!({"models": models});
            c.to_string()
        };
        self.hub.publish("catalog", Some("all"), self.read());
        let _ = crate::cache::write(&self.file, text);
    }
}
