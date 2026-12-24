//! What each agent offers, as it last said, and what the person set it to use.
use crate::hub::Hub;
use serde_json::{Value, json};
use std::{path::PathBuf, sync::{Arc, Mutex}};

/// What is known of an agent without asking it – its name, whether it's installed, its own settings – read anew each time.
pub type About = Box<dyn Fn() -> Value + Send + Sync>;
pub struct Catalog {
    hub: Arc<Hub>,
    file: PathBuf,
    known: Mutex<Value>,
    about: Vec<(&'static str, About)>,
}
impl Catalog {
    pub fn new(hub: Arc<Hub>, file: PathBuf, about: Vec<(&'static str, About)>) -> Arc<Self> {
        let known = std::fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str(&s).ok()).filter(Value::is_object).unwrap_or(json!({}));
        Arc::new(Self { hub, file, known: Mutex::new(known), about })
    }
    pub fn read(&self) -> Value {
        let mut c = self.known.lock().unwrap().clone();
        for (n, (a, about)) in self.about.iter().enumerate() {
            for (k, v) in about().as_object().into_iter().flatten() { c[a][k] = v.clone(); }
            // The order the window lists them in.
            c[a]["n"] = n.into();
        }
        c
    }
    pub fn learn(&self, agent: &str, models: Value) { self.tell(agent, json!({"models": models})) }
    /// The whole of what an agent said of itself.
    pub fn tell(&self, agent: &str, all: Value) { self.change(|c| c[agent] = all) }
    /// How hard one of its models may think.
    pub fn efforts(&self, agent: &str, model: &str, l: Value) {
        self.change(|c| for m in c[agent]["models"].as_array_mut().into_iter().flatten().filter(|m| m["id"] == model) { m["efforts"] = l.clone(); })
    }
    fn change(&self, f: impl FnOnce(&mut Value)) {
        let text = {
            let mut c = self.known.lock().unwrap();
            let was = c.clone();
            f(&mut c);
            if *c == was { return }
            c.to_string()
        };
        self.hub.publish("catalog", Some("all"), self.read());
        let _ = crate::cache::write(&self.file, text);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn what_an_agent_said_is_kept_and_what_is_known_without_it_is_fresh() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("c.json");
        let make = || Catalog::new(Arc::new(Hub::default()), file.clone(), vec![("a", Box::new(|| json!({"name": "А"})))]);
        let c = make();
        c.tell("a", json!({"models": [{"id": "m"}, {"id": "n"}], "now": {"model": "m"}}));
        c.efforts("a", "n", json!(["low"]));
        assert_eq!(c.read(), json!({"a": {"name": "А", "n": 0, "models": [{"id": "m"}, {"id": "n", "efforts": ["low"]}], "now": {"model": "m"}}}));
        assert_eq!(make().read(), c.read());
        assert!(!std::fs::read_to_string(&file).unwrap().contains("А"));
    }
}
