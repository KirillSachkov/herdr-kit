//! What a session lets one choose – a model, how hard it thinks, a mode – and what is chosen. Newer agents tell it as options, older ones as lists of models and modes.
use serde_json::{Value, json};

#[derive(Default, Clone)]
pub struct Offer { options: Vec<Value>, models: Value, modes: Value }

/// Its option, or a call of its own for an agent without options.
#[derive(PartialEq, Debug)]
pub enum Set { Option(String, Value), Model(String), Mode(String), Already }

impl Offer {
    /// Of the answer that opened a session.
    pub fn of(r: &Value) -> Self {
        let mut o = Self { models: r["models"].clone(), modes: r["modes"].clone(), ..Self::default() };
        o.renew(&r["configOptions"]);
        o
    }
    pub fn renew(&mut self, l: &Value) { if let Some(l) = l.as_array().filter(|l| !l.is_empty()) { self.options = l.clone(); } }
    pub fn moded(&mut self, mode: &str) {
        self.modes["currentModeId"] = mode.into();
        if let Some(n) = self.place("mode") { self.options[n]["currentValue"] = mode.into(); }
    }
    pub fn is_empty(&self) -> bool { self.options.is_empty() && self.models.is_null() && self.modes.is_null() }
    /// `what`: model | effort | mode, or the id of an option.
    fn place(&self, what: &str) -> Option<usize> {
        let category = if what == "effort" { "thought_level" } else { what };
        let ids: &[&str] = match what { "effort" => &["effort", "reasoning_effort", "thinking_effort", "thinking"], w => &[w] };
        self.options.iter().position(|o| o["category"] == category).or_else(|| self.options.iter().position(|o| ids.iter().any(|i| o["id"] == *i)))
    }
    /// The choices of it: [{id, name, about}].
    pub fn choices(&self, what: &str) -> Vec<Value> {
        let one = |id: &Value, v: &Value| json!({"id": id, "name": v["name"].as_str().or(id.as_str()), "about": v["description"].as_str().filter(|d| !d.is_empty())});
        if let Some(n) = self.place(what) {
            return self.options[n]["options"].as_array().into_iter().flatten().flat_map(|o| match o["options"].as_array() { Some(l) => l.iter().collect::<Vec<_>>(), None => vec![o] }).map(|o| one(&o["value"], o)).collect()
        }
        match what {
            "model" => self.models["availableModels"].as_array().into_iter().flatten().map(|m| one(&m["modelId"], m)).collect(),
            "mode" => self.modes["availableModes"].as_array().into_iter().flatten().map(|m| one(&m["id"], m)).collect(),
            _ => vec![],
        }
    }
    pub fn now(&self, what: &str) -> Option<String> {
        if let Some(n) = self.place(what) { return match &self.options[n]["currentValue"] { Value::String(s) => Some(s.clone()), Value::Bool(b) => Some(b.to_string()), _ => None } }
        match what { "model" => self.models["currentModelId"].as_str(), "mode" => self.modes["currentModeId"].as_str(), _ => None }.map(str::to_owned)
    }
    /// How to choose it. None: it isn't offered.
    pub fn set(&self, what: &str, value: &str) -> Option<Set> {
        if self.now(what).as_deref() == Some(value) { return Some(Set::Already) }
        let has = self.choices(what).iter().any(|c| c["id"] == value);
        if let Some(n) = self.place(what) {
            let o = &self.options[n];
            if o["type"] == "boolean" { return matches!(value, "true" | "false").then(|| Set::Option(o["id"].as_str().unwrap_or("").into(), json!({"type": "boolean", "value": value == "true"}))) }
            return has.then(|| Set::Option(o["id"].as_str().unwrap_or("").into(), json!({"value": value})))
        }
        match what { "model" if has => Some(Set::Model(value.into())), "mode" if has => Some(Set::Mode(value.into())), _ => None }
    }
    pub fn chosen(&mut self, s: &Set) { match s { Set::Model(m) => self.models["currentModelId"] = m.clone().into(), Set::Mode(m) => self.moded(m), _ => {} } }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn options_and_the_older_lists_are_read_alike() {
        let new = Offer::of(&json!({"configOptions": [
            {"id": "m", "category": "model", "type": "select", "currentValue": "a/1", "options": [{"group": "A", "options": [{"value": "a/1", "name": "Один"}, {"value": "a/2", "name": "Два", "description": "быстрая"}]}]},
            {"id": "thinking", "type": "select", "currentValue": "off", "options": [{"value": "off", "name": "Off"}, {"value": "on", "name": "On"}]},
            {"id": "web", "type": "boolean", "currentValue": false}]}));
        assert_eq!(new.choices("model")[1], json!({"id": "a/2", "name": "Два", "about": "быстрая"}));
        assert_eq!((new.now("effort").as_deref(), new.now("mode"), new.choices("effort").len()), (Some("off"), None, 2));
        assert_eq!([new.set("model", "a/2"), new.set("model", "a/1"), new.set("model", "x"), new.set("web", "true")], [Some(Set::Option("m".into(), json!({"value": "a/2"}))), Some(Set::Already), None, Some(Set::Option("web".into(), json!({"type": "boolean", "value": true})))]);
        let mut old = Offer::of(&json!({"models": {"currentModelId": "p", "availableModels": [{"modelId": "p", "name": "P"}, {"modelId": "f", "name": "F"}]}, "modes": {"currentModeId": "default", "availableModes": [{"id": "default", "name": "D"}, {"id": "plan", "name": "Plan"}]}}));
        let s = old.set("mode", "plan").unwrap();
        old.chosen(&s);
        assert_eq!((s, old.now("mode").as_deref(), old.set("model", "f"), old.set("effort", "high")), (Set::Mode("plan".into()), Some("plan"), Some(Set::Model("f".into())), None));
    }
}
