//! JSON-RPC of ACP over the pipes of an agent: both sides ask, and both tell without waiting for an answer.
use crate::{proc::Proc, tools::clip};
use anyhow::{Result, anyhow};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::{Arc, Mutex, atomic::{AtomicU64, Ordering}}, time::Duration};
use tokio::{process::Command, sync::oneshot};

/// What an agent says.
pub enum Said<'a> {
    Tells(&'a str, &'a Value),
    /// It waits for an answer to this id.
    Asks(&'a Value, &'a str, &'a Value),
    /// To a question of ours, heard in its place among the rest: before the one who asked gets it.
    Answers(u64, Result<&'a Value, &'a Value>),
}
/// The agent said no, in its own words: {code, message, data}.
#[derive(Debug)]
pub struct Refused(pub Value);
impl std::fmt::Display for Refused { fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str(self.0["message"].as_str().unwrap_or(tr!("The agent refused"))) } }
impl std::error::Error for Refused {}

type Waits = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, Value>>>>>;
pub struct Wire {
    p: Proc,
    waits: Waits,
    n: AtomicU64,
    name: &'static str,
    /// Its last complaints, once it's gone.
    words: Arc<Mutex<String>>,
}
impl Wire {
    pub fn start(name: &'static str, cmd: Command, mut on: impl FnMut(Said, &dyn Fn(Value)) + Send + 'static, over: impl FnOnce(i32, String) + Send + 'static) -> Result<Arc<Self>> {
        let (waits, words) = (Waits::default(), Arc::new(Mutex::new(String::new())));
        let (w, w2, last) = (waits.clone(), waits.clone(), words.clone());
        let p = Proc::start(cmd, move |v, reply| {
            let (id, none) = (&v["id"], Value::Null);
            match v["method"].as_str() {
                Some(m) if id.is_null() => on(Said::Tells(m, v.get("params").unwrap_or(&none)), reply),
                Some(m) => on(Said::Asks(id, m, v.get("params").unwrap_or(&none)), reply),
                None => {
                    let Some(n) = id.as_u64() else { return };
                    let r = match v.get("error").filter(|e| !e.is_null()) { Some(e) => Err(e), None => Ok(&v["result"]) };
                    on(Said::Answers(n, r), reply);
                    if let Some(tx) = w.lock().unwrap().remove(&n) { let _ = tx.send(r.cloned().map_err(Clone::clone)); }
                }
            }
        }, move |pid, said| {
            // Its log goes there too: the last line of it is the reason, if anything is.
            let why = said.lines().rev().map(str::trim).find(|l| l.chars().any(char::is_alphabetic)).map(|l| clip(l, 300)).unwrap_or_default();
            let why = if why.is_empty() { tr!("{0} has exited", name) } else { tr!("{0} has exited: {1}", name, why) };
            *last.lock().unwrap() = why.clone();
            w2.lock().unwrap().clear();
            over(pid, why);
        })?;
        Ok(Arc::new(Self { p, waits, n: AtomicU64::new(1), name, words }))
    }
    pub fn pid(&self) -> i32 { self.p.pid() }
    pub fn alive(&self) -> bool { self.p.alive() }
    pub async fn end(&self) { self.p.end().await }
    /// The number of the next question, for one whose answer is listened for and not waited for.
    pub fn number(&self) -> u64 { self.n.fetch_add(1, Ordering::Relaxed) }
    pub fn say(&self, id: u64, method: &str, params: Value) -> Result<()> { self.p.write(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})) }
    pub fn tell(&self, method: &str, params: Value) -> Result<()> { self.p.write(json!({"jsonrpc": "2.0", "method": method, "params": params})) }
    pub fn answer(&self, id: &Value, r: Value) -> Result<()> { self.p.write(result(id, r)) }
    pub async fn ask(&self, method: &str, params: Value, secs: u64) -> Result<Value> {
        let (id, (tx, rx)) = (self.number(), oneshot::channel());
        self.waits.lock().unwrap().insert(id, tx);
        if self.say(id, method, params).is_err() || !self.alive() { self.waits.lock().unwrap().remove(&id); }
        match tokio::time::timeout(Duration::from_secs(secs), rx).await {
            Ok(Ok(r)) => r.map_err(|e| Refused(e).into()),
            Ok(Err(_)) => {
                // Its last words come a moment after its end.
                for _ in 0..20 { if !self.words.lock().unwrap().is_empty() { break } tokio::time::sleep(Duration::from_millis(30)).await; }
                let w = self.words.lock().unwrap().clone();
                Err(anyhow!(if w.is_empty() { tr!("{0} has exited", self.name) } else { w }))
            }
            Err(_) => { self.waits.lock().unwrap().remove(&id); Err(anyhow!(said!("{0} didn't answer", self.name))) }
        }
    }
}
pub fn result(id: &Value, r: Value) -> Value { json!({"jsonrpc": "2.0", "id": id, "result": r}) }
pub fn unknown(id: &Value) -> Value { json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": "Method not found"}}) }

#[cfg(test)]
mod tests {
    use super::*;
    fn sh(script: &str) -> Command { let mut c = Command::new("sh"); c.args(["-c", script]); c }
    #[tokio::test]
    async fn questions_get_their_answers_and_the_end_of_the_agent_answers_the_rest() {
        let heard = Arc::new(Mutex::new(vec![]));
        let h = heard.clone();
        let w = Wire::start("Тест", sh(r#"read a; echo '{"method":"up","params":{"x":1}}'; echo '{"id":1,"result":{"ok":true}}'; read b; echo '{"id":2,"error":{"code":-32000,"message":"нет"}}'; read c; echo log >&2; echo беда >&2; exit 1"#), move |s, _| h.lock().unwrap().push(match s { Said::Tells(m, p) => format!("{m}{p}"), Said::Asks(..) => "?".into(), Said::Answers(n, r) => format!("{n}{}", r.is_ok()) }), |_, _| {}).unwrap();
        assert_eq!(w.ask("a", json!({}), 5).await.unwrap(), json!({"ok": true}));
        assert_eq!(w.ask("b", json!({}), 5).await.unwrap_err().downcast::<Refused>().unwrap().0["code"], -32000);
        assert_eq!(w.ask("c", json!({}), 5).await.unwrap_err().to_string(), "Тест has exited: беда");
        assert_eq!(*heard.lock().unwrap(), ["up{\"x\":1}", "1true", "2false"]);
        assert!(w.ask("d", json!({}), 5).await.unwrap_err().to_string().contains("has exited"));
    }
}
