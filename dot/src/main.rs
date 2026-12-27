mod mail;
mod oauth;
#[cfg(test)]
mod tests;
use anyhow::{Context, Result, bail, ensure};
use mail::{address, dot_address};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

const API: &str = "https://gmail.googleapis.com/gmail/v1/users/me";
#[derive(Serialize, Deserialize)]
struct Item {
    id: String,
    body: String,
    mine: bool,
}
#[derive(Default, Serialize, Deserialize)]
struct State {
    tag: String,
    thread: String,
    reference: String,
    sent: String,
    items: Vec<Item>,
    uncertain: bool,
    #[serde(default)]
    display_name: Option<String>,
}
impl State {
    fn status(&self) -> &str {
        if self.uncertain {
            "uncertain"
        } else if self.items.last().is_some_and(|i| i.mine) {
            "waiting"
        } else if self.items.is_empty() {
            "ready"
        } else {
            "received"
        }
    }
    fn save(&self, path: &Path) -> Result<()> {
        let tmp = path.with_extension("tmp");
        let mut file = File::options()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)?;
        serde_json::to_writer(&mut file, self)?;
        file.sync_all()?;
        fs::rename(tmp, path)?;
        Ok(())
    }
    fn read(path: &Path) -> Result<Self> {
        if !path.try_exists()? {
            return Ok(Self {
                tag: format!("{:032x}", rand::random::<u128>()),
                ..Default::default()
            });
        }
        Ok(serde_json::from_slice(&fs::read(path)?)?)
    }
    fn submit(
        &mut self,
        path: &Path,
        body: String,
        send: impl FnOnce() -> Result<Value>,
    ) -> Result<()> {
        ensure!(!self.uncertain && self.status() != "waiting", "pending");
        self.uncertain = true;
        self.save(path)?;
        let ack = send().context("uncertain")?;
        let thread = ack["threadId"]
            .as_str()
            .filter(|s| mail::id(s))
            .context("uncertain")?;
        ensure!(self.thread.is_empty() || self.thread == thread, "uncertain");
        let sent = ack["id"]
            .as_str()
            .filter(|s| mail::id(s))
            .context("uncertain")?;
        self.thread = thread.to_owned();
        self.sent = sent.to_owned();
        self.reference.clear();
        self.items.push(Item {
            id: sent.to_owned(),
            body,
            mine: true,
        });
        self.uncertain = false;
        self.save(path).context("uncertain")
    }
}
fn get(token: &str, path: &str) -> Result<Value> {
    oauth::http()
        .get(format!("{API}/{path}"))
        .header("Authorization", format!("Bearer {token}"))
        .call()
        .context("gmail")?
        .body_mut()
        .with_config()
        .limit(12 * 1024 * 1024)
        .read_json()
        .context("gmail")
}
fn verify_owner(token: &str, owner: &str) -> Result<()> {
    let profile = get(token, "profile")?;
    ensure!(
        profile["emailAddress"]
            .as_str()
            .is_some_and(|s| s.eq_ignore_ascii_case(owner)),
        "wrong_account"
    );
    Ok(())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    text: String,
    attachment: Option<String>,
    recipient: String,
}
fn data_dir() -> Result<PathBuf> {
    let dir = PathBuf::from(std::env::var_os("HOME").context("home")?)
        .join("Library/Application Support/HerdrKitDot");
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&dir)?;
    ensure!(!dir.is_symlink(), "directory");
    Ok(dir)
}
fn check_pair(dir: &Path, owner: &str, dot: &str) -> Result<()> {
    for (name, expected) in [("owner-address", owner), ("dot-address", dot)] {
        let p = dir.join(name);
        if p.try_exists()? {
            ensure!(
                fs::read_to_string(p)?.trim().eq_ignore_ascii_case(expected),
                "wrong_account"
            );
        }
    }
    Ok(())
}
fn run() -> Result<Value> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let operation = args.first().map(String::as_str).unwrap_or("status");
    let dir = data_dir()?;
    let lock = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .open(dir.join("lock"))?;
    lock.try_lock().context("busy")?;
    let marker = dir.join("connected");
    if operation == "connect" {
        ensure!(args.len() == 4, "configuration");
        check_pair(&dir, &args[2], &args[3])?;
        oauth::connect(
            Path::new(&args[1]),
            &args[2].to_lowercase(),
            &args[3].to_lowercase(),
        )?;
        fs::write(&marker, b"1")?;
        return Ok(json!({"status":"ready"}));
    }
    if !marker.try_exists()? {
        return Ok(json!({"status":"disconnected","items":[]}));
    }
    if operation == "disconnect" {
        oauth::unlink()?;
        fs::remove_file(marker)?;
        return Ok(json!({"status":"disconnected"}));
    }
    let login = oauth::load()?;
    check_pair(&dir, &login.owner, &login.dot)?;
    ensure!(address(&login.owner) && dot_address(&login.dot), "address");
    use sha2::{Digest, Sha256};
    let key = Sha256::digest(format!("{}\n{}", login.owner, login.dot));
    let path = dir.join(format!("{key:x}.json"));
    let mut state = State::read(&path)?;
    let mut filtered = None;
    match operation {
        "status" => {}
        "send" => {
            ensure!(args.len() == 2 && mail::id(&args[1]), "request");
            let spool = PathBuf::from(std::env::var_os("HOME").context("home")?)
                .join(".config/herdr-app/herdr-dot-outbox")
                .join(&args[1]);
            ensure!(
                spool.is_file() && !spool.is_symlink() && spool.metadata()?.len() < 200_000,
                "request"
            );
            let raw = fs::read(&spool)?;
            fs::remove_file(&spool)?;
            let req: Request = serde_json::from_slice(&raw).context("request")?;
            ensure!(req.recipient == login.dot, "address");
            let file = if let Some(s) = req.attachment {
                let p = Path::new(&s);
                ensure!(
                    p.is_absolute()
                        && p.extension().is_some_and(|x| x == "txt")
                        && p.is_file()
                        && !p.is_symlink()
                        && p.metadata()?.len() <= 1024 * 1024,
                    "attachment"
                );
                Some(fs::read_to_string(p).context("attachment")?)
            } else {
                None
            };
            let payload = mail::outgoing(
                &state,
                &login.owner,
                &login.dot,
                &req.text,
                file.as_deref().map(str::as_bytes),
            )?;
            let token = login.access()?;
            verify_owner(&token, &login.owner)?;
            state.submit(&path, req.text, || {
                Ok(oauth::http()
                    .post(format!("{API}/messages/send"))
                    .header("Authorization", format!("Bearer {token}"))
                    .send_json(payload)?
                    .body_mut()
                    .read_json()?)
            })?;
        }
        "receive" => {
            if !state.thread.is_empty() && !state.uncertain {
                ensure!(mail::id(&state.thread), "thread");
                let token = login.access()?;
                verify_owner(&token, &login.owner)?;
                let v = get(&token, &format!("threads/{}?format=full", state.thread))?;
                filtered = Some(mail::receive(&mut state, &v, &login.owner, &login.dot)?);
                state.save(&path)?;
            }
        }
        _ => bail!("operation"),
    }
    Ok(
        json!({"status":state.status(),"items":state.items,"recipient":login.dot,"filtered":filtered,"name":state.display_name}),
    )
}
fn main() {
    match run() {
        Ok(v) => println!("{v}"),
        Err(e) => {
            let msg = e.to_string();
            let safe = match msg.as_str() {
                "gmail" | "wrong_account" | "attachment" | "uncertain" | "thread" | "pending"
                | "configuration" | "busy" | "address" | "keychain" | "oauth" | "missing_scope"
                | "desktop_client" | "timeout" | "request" | "message" | "reference" => {
                    msg.as_str()
                }
                _ => "local_error",
            };
            println!("{}", json!({"error":safe}));
            std::process::exit(1)
        }
    }
}
