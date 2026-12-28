//! What a chat asks of its agent, whichever it is. Claude Code, a program for each chat, Codex, one server for all, and those that speak ACP answer, each in its own module.
use crate::chat::{Chat, Meta};
use anyhow::Result;
use serde_json::Value;
use std::{pin::Pin, sync::Arc};

pub type Fut<'a, T = ()> = Pin<Box<dyn Future<Output = Result<T>> + Send + 'a>>;

pub struct Message<'a> {
    pub id: &'a str,
    pub text: &'a str,
    pub files: &'a [String],
    /// Into the turn that goes on, at its next step.
    pub mid: bool,
    /// What was said in the chat before this agent, or without it: goes in front of the message, for its eyes only.
    pub before: Option<&'a str>,
}
/// A conversation as the agent keeps it on disk.
#[derive(Default)]
pub struct Past {
    pub items: Vec<Value>,
    pub plan: Vec<Value>,
    /// There is more before it: see `whole`.
    pub cut: bool,
}
impl Past {
    /// A copy ends before a message (Codex: a turn) of the conversation it was made of.
    pub fn until(mut self, before: Option<&str>) -> Self {
        if let Some(n) = before.and_then(|b| self.items.iter().position(|i| i["id"] == b || i["turn"] == b)) { self.items.truncate(n) }
        self
    }
}

/// The agent is busy with something no message can join, and will be free by itself: the message waits.
#[derive(Debug)]
pub struct NotNow;
impl std::fmt::Display for NotNow { fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str(tr!("The agent is busy, the message will wait")) } }
impl std::error::Error for NotNow {}

/// Calls for one chat come one at a time, except `stop`, `answer` and `stop_job`: those reach a turn that goes on.
/// What the agent says meanwhile goes to the chat's `Talk`.
pub trait Agent: Send + Sync {
    /// An adapter opts in only if it can enforce the resource map.
    fn workspace(&self, _mode: Option<&str>) -> anyhow::Result<()> { Err(crate::workspaces::incompatible().into()) }
    /// Runs a program of its own for each chat: worth starting while the person still writes, and ending when nobody needs it.
    fn solo(&self) -> bool { false }
    /// To ask what it offers is to start a program the person may never use: done only when they choose it.
    fn heavy(&self) -> bool { false }
    /// Its program for this chat runs.
    fn live(&self, _: &Chat) -> bool { false }
    /// Ready for a message: started, with the chat's settings and its past. A turn that goes on is left alone.
    fn ready<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a>;
    fn send<'a>(&'a self, c: &'a Arc<Chat>, m: Message<'a>) -> Fut<'a>;
    /// Ends the turn; the agent says itself that it ended.
    fn stop<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a>;
    fn answer(&self, c: &Arc<Chat>, ask: &Value, a: &Value) -> Result<()>;
    /// A no can say why. False: the words go after it, as a message.
    fn hears_why(&self) -> bool { true }
    /// False: it has no such call, the word `/compact` does it.
    fn compact<'a>(&'a self, _: &'a Arc<Chat>) -> Fut<'a, bool> { Box::pin(async { Ok(false) }) }
    /// Forgets a message of the person and all after it.
    fn back<'a>(&'a self, c: &'a Arc<Chat>, to: &'a Value) -> Fut<'a>;
    /// The conversation from the disk; None: what is `loaded` still holds.
    fn past<'a>(&'a self, c: &'a Arc<Chat>, loaded: bool) -> Fut<'a, Option<Past>>;
    /// All of it, when `past` gave only the end. It may be big: nobody keeps it.
    fn whole<'a>(&'a self, _: &'a Arc<Chat>) -> Fut<'a, Vec<Value>> { Box::pin(async { Ok(vec![]) }) }
    /// Any session from the disk, the end of a big one or, `whole`, all of it.
    fn read<'a>(&'a self, session: &'a str, cwd: &'a str, whole: bool) -> Fut<'a, Past>;
    /// The chat has just been given to this agent with all that is in its session on the screen: only what comes there later is news.
    fn seen(&self, _: &Chat) {}
    /// Whether there is a session on the disk that another program could go on with.
    fn kept<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a, bool>;
    /// Whether a session is still there, for a copy of it that hasn't begun.
    fn has(&self, session: &str) -> bool;
    fn stop_job<'a>(&'a self, c: &'a Arc<Chat>, job: &'a Value) -> Fut<'a>;
    /// A workspace change must confirm release before the new revision can be published.
    fn retire<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a> { self.leave(c) }
    /// Lets go of the session, so that another program may take it.
    fn leave<'a>(&'a self, c: &'a Arc<Chat>) -> Fut<'a>;
    /// A name the agent gave the conversation itself.
    fn title(&self, _: &Meta) -> Option<String> { None }
    /// Slash commands or skills in a folder.
    fn commands<'a>(&'a self, cwd: &'a str) -> Fut<'a, Value>;
    /// Asks anew what it offers, for a `heavy` one; with a model, how hard that one thinks. The answer goes to the catalog.
    fn look<'a>(&'a self, _: Option<&'a str>) -> Fut<'a> { Box::pin(async { Ok(()) }) }
    /// The sessions it remembers, for the search. Those of Claude and Codex are read from the disk by `sessions`.
    fn found<'a>(&'a self) -> Fut<'a, Vec<Value>> { Box::pin(async { Ok(vec![]) }) }
    /// The daemon ends.
    fn close<'a>(&'a self, chats: &'a [Arc<Chat>]) -> Fut<'a>;
}
