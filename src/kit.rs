//! `kit`: what an agent of a chat calls to see, begin and guide threads. It only asks the daemon and prints the answer.
use crate::address;
use anyhow::{Context, Result, bail};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{io::Read, time::Duration};
use tokio_tungstenite::tungstenite::Message;

const HELP: &str = "kit – threads of the Herdr app

kit threads                        open threads: id, agent, state, project, title
kit find <words>                   any thread by its title or project, closed ones too
kit read <id> [--turns N | --all]  what was said, the last 5 turns
    --answer           only the last answer, whole
kit new [options] <text | ->       a new thread; - takes the text from stdin
    --report           its answer comes back here as a message
    --handoff          it goes on with the work of this thread
    --project <name | path>        this one's folder without it
    --agent <claude | codex>       --model <id>   --effort <level>
    --worktree [--from <branch>]   a new git worktree of the project, from its current branch, another or origin/<branch>
    --title <text>
kit send <id> <text | ->
kit stop <id>
kit close <id>
    --confirmed        the user agreed: for send, stop and close of a thread you didn't make";

/// The words of a command as the daemon takes them.
fn parse(args: &[String]) -> Result<Value> {
    let Some((name, rest)) = args.split_first() else { return Ok(json!({"do": "help"})) };
    let (flags, values): (&[&str], &[&str]) = match name.as_str() {
        "help" | "-h" | "--help" => return Ok(json!({"do": "help"})),
        "threads" | "find" => (&[], &[]),
        "read" => (&["all", "answer"], &["turns"]),
        "new" => (&["report", "handoff", "worktree"], &["project", "agent", "model", "effort", "from", "title"]),
        "send" | "stop" | "close" => (&["confirmed"], &[]),
        _ => bail!("There is no command {name}\n\n{HELP}"),
    };
    let (mut v, mut words, mut rest) = (json!({"do": name}), vec![], rest.iter());
    while let Some(a) = rest.next() {
        // After -- everything is text.
        if a == "--" { words.extend(rest.by_ref().cloned()); break }
        let Some(flag) = a.strip_prefix("--") else { words.push(a.clone()); continue };
        if flag == "help" { return Ok(json!({"do": "help"})) }
        let (key, given) = flag.split_once('=').map_or((flag, None), |(k, x)| (k, Some(x.to_owned())));
        if flags.contains(&key) && given.is_none() { v[key] = true.into(); }
        else if values.contains(&key) {
            let x = given.or_else(|| rest.next().cloned()).with_context(|| format!("--{key} needs a value"))?;
            v[key] = if key == "turns" { x.parse::<u64>().context("--turns takes a number")?.into() } else { x.into() };
        } else { bail!("kit {name} knows no --{key}\n\n{HELP}") }
    }
    if v["from"].is_string() && v["worktree"] != true { bail!("--from goes with --worktree") }
    if matches!(name.as_str(), "read" | "send" | "stop" | "close") {
        if words.is_empty() { bail!("kit {name} needs the id of a thread: see `kit threads`") }
        v["thread"] = words.remove(0).into();
    }
    if matches!(name.as_str(), "new" | "send" | "find") {
        if words.is_empty() { bail!("kit {name} needs a text") }
        v["text"] = words.join(" ").into();
    } else if !words.is_empty() { bail!("kit {name}: what is «{}»?", words.join(" ")) }
    Ok(v)
}

async fn ask(v: Value) -> Result<String> {
    let a = address().context("The engine of Herdr isn't running")?;
    let at = format!("127.0.0.1:{}", a["port"]);
    let s = tokio::net::TcpStream::connect(&at).await.with_context(|| format!("Can't reach Herdr at {at}. A sandbox may forbid it: run the command outside of it"))?;
    let (mut ws, _) = tokio_tungstenite::client_async(format!("ws://{at}/"), s).await?;
    ws.send(Message::text(json!({"token": a["token"]}).to_string())).await?;
    ws.send(Message::text(v.to_string())).await?;
    // A new agent, or a big worktree, takes its time.
    tokio::time::timeout(Duration::from_secs(120), async {
        while let Some(m) = ws.next().await {
            let Ok(got) = serde_json::from_str::<Value>(m?.to_text().unwrap_or("")) else { continue };
            for x in got.as_array().unwrap_or(&vec![got.clone()]) {
                if x["id"] != 1 { continue }
                if x["ok"] == true { return Ok(x["data"].as_str().unwrap_or("").to_owned()) }
                bail!("{}", x["error"].as_str().unwrap_or("Herdr refused"));
            }
        }
        bail!("Herdr closed the connection: its engine restarts. In a few seconds look in `kit threads` what came of it before you repeat the command")
    }).await.context("Herdr didn't answer in two minutes. It may still do it: look in `kit threads` before you repeat the command")?
}

pub fn main(args: Vec<String>) -> ! {
    let run = || -> Result<String> {
        let mut v = parse(&args)?;
        if v["do"] == "help" { return Ok(HELP.into()) }
        if v["text"] == "-" {
            let mut s = String::new();
            std::io::stdin().read_to_string(&mut s)?;
            v["text"] = s.into();
        }
        let env = |k: &str| std::env::var(k).unwrap_or_default();
        (v["id"], v["op"], v["chat"], v["codex"]) = (1.into(), "kit".into(), env("HERDR_KIT_CHAT").into(), env("CODEX_THREAD_ID").into());
        v["cwd"] = std::env::current_dir()?.to_string_lossy().into();
        tokio::runtime::Builder::new_current_thread().enable_all().build()?.block_on(ask(v))
    };
    match run() {
        Ok(s) => { println!("{s}"); std::process::exit(0) }
        Err(e) => { eprintln!("{e:#}"); std::process::exit(1) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn p(s: &str) -> Result<Value> { parse(&s.split(' ').map(str::to_owned).collect::<Vec<_>>()) }
    #[test]
    fn reads_the_words_of_a_command() {
        assert_eq!(p("new --report --agent codex --project=blog проверь вход").unwrap(), json!({"do": "new", "report": true, "agent": "codex", "project": "blog", "text": "проверь вход"}));
        assert_eq!(p("read abc --turns 3").unwrap(), json!({"do": "read", "thread": "abc", "turns": 3}));
        assert_eq!(p("send abc -- --confirmed это текст").unwrap()["text"], "--confirmed это текст");
        assert_eq!(p("send abc -").unwrap()["text"], "-");
        assert_eq!(p("new --help").unwrap()["do"], "help");
        for bad in ["fly", "read", "send abc", "new", "new --sudo x", "stop a b", "new --from main x", "read a --turns много", "new x --title"] { assert!(p(bad).is_err(), "{bad}"); }
    }
}
