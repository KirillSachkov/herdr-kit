//! Topics and per-client outboxes. A client that falls behind gets the newest value
//! of each key, not a backlog: Herdr closes a WebSocket with 8 unread messages.
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::{Arc, Mutex},
};
use tokio::sync::Notify;

#[derive(Default)]
struct Queue {
    order: VecDeque<(Option<String>, Value)>,
    topics: HashSet<String>,
    unacked: usize,
    closed: bool,
}

#[derive(Default)]
pub struct Client {
    q: Mutex<Queue>,
    wake: Notify,
}

const WINDOW: usize = 4;

impl Client {
    /// `key`: a newer value replaces a waiting one in place.
    pub fn push(&self, key: Option<String>, v: Value) {
        let mut q = self.q.lock().unwrap();
        if let Some(k) = &key
            && let Some(slot) = q.order.iter_mut().find(|(o, _)| o.as_ref() == Some(k))
        {
            slot.1 = v;
        } else {
            q.order.push_back((key, v));
        }
        drop(q);
        self.wake.notify_one();
    }
    /// All of a topic at once: what waited of it is older, and would undo it if it came after.
    pub fn renew(&self, topic: &str, v: Value) {
        let part = format!("{topic}\0");
        self.q.lock().unwrap().order.retain(|(k, v)| !k.as_ref().is_some_and(|k| k.starts_with(&part)) && v["ev"] != topic);
        self.push(None, v);
    }
    pub fn ack(&self) {
        let mut q = self.q.lock().unwrap();
        q.unacked = q.unacked.saturating_sub(1);
        drop(q);
        self.wake.notify_one();
    }
    pub fn close(&self) {
        self.q.lock().unwrap().closed = true;
        self.wake.notify_one();
    }
    pub fn subscribe(&self, topic: &str, on: bool) {
        let mut q = self.q.lock().unwrap();
        if on {
            q.topics.insert(topic.into());
        } else {
            q.topics.remove(topic);
        }
    }
    pub fn wants(&self, topic: &str) -> bool {
        self.q.lock().unwrap().topics.contains(topic)
    }
    /// Everything waiting, as one message, once the client has room. None: closed.
    pub async fn next(&self) -> Option<String> {
        loop {
            {
                let mut q = self.q.lock().unwrap();
                if q.closed {
                    return None;
                }
                if q.unacked < WINDOW && !q.order.is_empty() {
                    q.unacked += 1;
                    let batch: Vec<Value> = q.order.drain(..).map(|(_, v)| v).collect();
                    return Some(Value::Array(batch).to_string());
                }
            }
            self.wake.notified().await;
        }
    }
}

#[derive(Default)]
pub struct Hub {
    clients: Mutex<HashMap<u64, Arc<Client>>>,
}

impl Hub {
    pub fn add(&self, id: u64) -> Arc<Client> {
        let c = Arc::new(Client::default());
        self.clients.lock().unwrap().insert(id, c.clone());
        c
    }
    pub fn remove(&self, id: u64) {
        if let Some(c) = self.clients.lock().unwrap().remove(&id) {
            c.close();
        }
    }
    pub fn publish(&self, topic: &str, key: Option<&str>, data: Value) {
        let msg = json!({"ev": topic, "data": data});
        for c in self.clients.lock().unwrap().values().filter(|c| c.wants(topic)) {
            c.push(key.map(|k| format!("{topic}\0{k}")), msg.clone());
        }
    }
    /// The same for everybody who follows it.
    pub fn renew(&self, topic: &str, data: Value) {
        let msg = json!({"ev": topic, "data": data});
        for c in self.clients.lock().unwrap().values().filter(|c| c.wants(topic)) {
            c.renew(topic, msg.clone());
        }
    }
    pub fn watched(&self, topic: &str) -> bool {
        self.clients.lock().unwrap().values().any(|c| c.wants(topic))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    async fn heard(c: &Client) -> Value { serde_json::from_str(&c.next().await.unwrap()).unwrap() }
    #[tokio::test]
    async fn a_slow_client_gets_the_newest_value_and_never_more_than_the_window() {
        let hub = Hub::default();
        let c = hub.add(1);
        c.subscribe("t", true);
        for i in 0..WINDOW {
            hub.publish("t", None, json!(i));
            c.next().await.unwrap();
        }
        for i in 0..100 {
            hub.publish("t", Some("k"), json!(i));
        }
        assert!(tokio::time::timeout(std::time::Duration::from_millis(30), c.next()).await.is_err());
        c.ack();
        assert_eq!(heard(&c).await, json!([{"ev": "t", "data": 99}]));
    }
    #[tokio::test]
    async fn a_whole_conversation_replaces_the_changes_that_waited() {
        let hub = Hub::default();
        let c = hub.add(1);
        (c.subscribe("t", true), c.subscribe("tt", true));
        hub.publish("t", Some("a"), json!("old"));
        hub.publish("tt", Some("a"), json!("other"));
        hub.renew("t", json!("all"));
        hub.publish("t", Some("a"), json!("new"));
        assert_eq!(heard(&c).await, json!([{"ev": "tt", "data": "other"}, {"ev": "t", "data": "all"}, {"ev": "t", "data": "new"}]));
    }
}
