//! The agents that speak ACP: how each is started and what it calls the things we choose. To add one is to add a row.
//! The facts are from the agents themselves and from Orca (MIT), which has met all of them.
use serde_json::{Value, json};
use std::path::PathBuf;
#[cfg(unix)] use std::path::Path;

/// One of our access modes in the words of an agent.
pub struct Way {
    pub id: &'static str,
    /// Its mode of the session.
    pub mode: &'static str,
    /// An option of its own besides the mode.
    pub set: Option<(&'static str, &'static str)>,
    /// What it's started with: to change it is to start it anew.
    pub env: Option<(&'static str, &'static str)>,
    /// It asks nothing by itself: it's started with rules that make it.
    pub rules: bool,
}
const fn way(id: &'static str, mode: &'static str) -> Way { Way { id, mode, set: None, env: None, rules: false } }
const fn ruled(id: &'static str, mode: &'static str) -> Way { Way { rules: true, ..way(id, mode) } }
const fn with(id: &'static str, mode: &'static str, key: &'static str, value: &'static str) -> Way { Way { set: Some((key, value)), ..way(id, mode) } }
const fn born(id: &'static str, key: &'static str, value: &'static str) -> Way { Way { env: Some((key, value)), ..way(id, "") } }

pub struct Row {
    pub id: &'static str,
    pub name: &'static str,
    pub bin: &'static str,
    pub args: &'static [&'static str],
    pub env: &'static [(&'static str, &'static str)],
    /// Taken from its environment: it would allow what the person here didn't.
    pub unset: &'static [&'static str],
    /// Where its installer puts it, when that isn't on the PATH.
    pub dirs: &'static [&'static str],
    /// The first version that speaks well enough; none for one whose answer has the version of something else.
    pub from: &'static str,
    /// The person's modes. What an agent asks all the same is answered here: see `mapper::Leave`.
    pub modes: &'static [Way],
    /// The command that makes the conversation shorter.
    pub compact: &'static str,
    /// In a terminal: to log in, and to go on with a session, `{}`.
    pub login: &'static [&'static str],
    pub again: &'static [&'static str],
    pub install: &'static str,
    pub site: &'static str,
}

const BARE: Row = Row { id: "", name: "", bin: "", args: &["acp"], env: &[], unset: &[], dirs: &["~/.local/bin"], from: "", modes: PLAIN, compact: "/compact", login: &[], again: &[], install: "", site: "" };
/// It asks about everything and has no modes: the rest is answered here.
const PLAIN: &[Way] = &[way("ask", ""), way("edits", ""), way("full", "")];

pub const ROWS: &[Row] = &[
    Row { id: "opencode", name: "OpenCode", bin: "opencode", env: &[("OPENCODE_CLIENT", "acp"), ("OPENCODE_ENABLE_QUESTION_TOOL", "false")], dirs: &["~/.opencode/bin"], from: "1.18.31",
        modes: &[ruled("ask", "build"), ruled("edits", "build"), way("plan", "plan"), way("full", "build")],
        login: &["auth", "login"], again: &["--session", "{}"], install: "curl -fsSL https://opencode.ai/install | bash", site: "https://opencode.ai", ..BARE },
    Row { id: "kimi", name: "Kimi", bin: "kimi", env: &[("KIMI_CODE_NO_AUTO_UPDATE", "1")], dirs: &["~/.kimi-code/bin"], from: "2.5.0",
        modes: &[way("ask", "default"), way("edits", "default"), way("plan", "plan"), way("full", "yolo")],
        login: &["login"], again: &["--session", "{}"], install: "curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash", site: "https://code.kimi.com", ..BARE },
    // Its access is a sandbox around the commands, and it asks nothing.
    Row { id: "dsh", name: "DeepSeek", bin: "dsh", args: &["--profile", "acp"], dirs: &["/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin", "~/.local/bin"],
        modes: &[born("edits", "DSH_PERMISSION_MODE", "workspace-write"), born("plan", "DSH_PERMISSION_MODE", "read-only"), born("full", "DSH_PERMISSION_MODE", "danger-full-access")],
        compact: "", login: &["web"], again: &["tui", "--resume", "{}"], install: "npm install -g @deepseek-ai/dsh", site: "https://www.npmjs.com/package/@deepseek-ai/dsh", ..BARE },
    Row { id: "qwen", name: "Qwen Code", bin: "qwen", args: &["--acp"], from: "0.16.0",
        modes: &[way("ask", "default"), way("edits", "auto-edit"), way("plan", "plan"), way("full", "yolo")],
        compact: "/compress", again: &["--resume", "{}"], install: "npm install -g @qwen-code/qwen-code", site: "https://github.com/QwenLM/qwen-code", ..BARE },
    // In a folder it wasn't told to trust it has one mode only, and no way to ask over ACP.
    Row { id: "gemini", name: "Gemini", bin: "gemini", args: &["--acp"], env: &[("NO_BROWSER", "true"), ("GEMINI_CLI_TRUST_WORKSPACE", "true")], from: "0.68.0",
        modes: &[way("ask", "default"), way("edits", "autoEdit"), way("plan", "plan"), way("full", "yolo")],
        compact: "/compress", install: "npm install -g @google/gemini-cli", site: "https://github.com/google-gemini/gemini-cli", ..BARE },
    Row { id: "copilot", name: "Copilot", bin: "copilot", args: &["--acp"], unset: &["COPILOT_ALLOW_ALL", "COPILOT_ASSISTED_APPROVAL"], from: "1.0.88",
        modes: &[with("ask", AGENT, "allow_all", "off"), with("edits", AGENT, "allow_all", "off"), with("plan", PLAN, "allow_all", "off"), with("full", AGENT, "allow_all", "on")],
        login: &["login"], again: &["--resume={}"], install: "curl -fsSL https://gh.io/copilot-install | bash", site: "https://github.com/features/copilot/cli", ..BARE },
    Row { id: "cursor", name: "Cursor", bin: "cursor-agent", args: &["--disable-auto-update", "acp"],
        modes: &[way("ask", "agent"), way("edits", "agent"), way("plan", "plan"), way("full", "agent")],
        login: &["login"], again: &["--resume", "{}"], install: "curl https://cursor.com/install -fsS | bash", site: "https://cursor.com/cli", ..BARE },
    Row { id: "grok", name: "Grok", bin: "grok", args: &["agent", "stdio"], login: &["login"], again: &["--resume", "{}"], install: "npm install -g @xai-official/grok", site: "https://www.npmjs.com/package/@xai-official/grok", ..BARE },
    Row { id: "goose", name: "Goose", bin: "goose", from: "1.42.0",
        modes: &[way("ask", "approve"), way("edits", "approve"), way("full", "auto")],
        login: &["configure"], again: &["session", "--resume", "--session-id", "{}"], install: "curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | bash", site: "https://github.com/aaif-goose/goose", ..BARE },
    // Its questions don't come over ACP: it would wait for an answer forever.
    Row { id: "kilo", name: "Kilo", bin: "kilo", env: &[("KILO_PERMISSION", r#"{"question":"deny"}"#)], dirs: &["~/.kilo/bin"],
        modes: &[ruled("ask", "code"), ruled("edits", "code"), way("plan", "plan"), way("full", "code")],
        login: &["auth", "login"], again: &["--session", "{}"], install: "curl -fsSL https://kilo.ai/cli/install | bash", site: "https://kilo.ai/cli", ..BARE },
    // It edits without a question by itself.
    Row { id: "omp", name: "Oh My Pi", bin: "omp", env: &[("PI_NO_PTY", "1")], dirs: &["~/.local/bin", "~/.bun/bin"], from: "17.0.5",
        modes: &[way("edits", "default"), way("plan", "plan"), way("full", "default")],
        again: &["--resume", "{}"], install: "bun install -g @oh-my-pi/pi-coding-agent", site: "https://github.com/can1357/oh-my-pi", ..BARE },
    Row { id: "droid", name: "Droid", bin: "droid", args: &["exec", "--output-format", "acp"], env: &[("DROID_DISABLE_AUTO_UPDATE", "true"), ("FACTORY_DROID_AUTO_UPDATE_ENABLED", "false")], from: "0.236.0",
        modes: &[way("ask", "normal"), way("edits", "normal"), way("full", "auto-high")],
        again: &["--resume", "{}"], install: "curl -fsSL https://app.factory.ai/cli | sh", site: "https://factory.ai", ..BARE },
    Row { id: "auggie", name: "Auggie", bin: "auggie", args: &["--acp"], from: "1.2.0", login: &["auth", "login"], again: &["--resume", "{}"], install: "npm install -g @augmentcode/auggie", site: "https://www.augmentcode.com", ..BARE },
    Row { id: "cline", name: "Cline", bin: "cline", args: &["--acp"], env: &[("CLINE_SESSION_BACKEND_MODE", "local")], from: "3.0.66", login: &["auth"], again: &["--id", "{}"], install: "npm install -g cline", site: "https://cline.bot", ..BARE },
];
const AGENT: &str = "https://agentclientprotocol.com/protocol/session-modes#agent";
const PLAN: &str = "https://agentclientprotocol.com/protocol/session-modes#plan";

impl Row {
    pub fn way(&self, id: &str) -> Option<&'static Way> { self.modes.iter().find(|w| w.id == id) }
    /// Its program on this machine.
    pub fn program(&self) -> Option<PathBuf> { program(self.bin, self.dirs) }
    /// The words of the mode it's in, in ours. None: it has nothing that says so.
    pub fn ours(&self, mode: Option<&str>, option: impl Fn(&str) -> Option<String>) -> Option<&'static str> {
        if self.modes.iter().any(|w| w.rules) { return None }
        if self.modes.iter().all(|w| w.env.is_some()) { return self.modes.first().map(|w| w.id) }
        self.modes.iter().find(|w| if w.mode.is_empty() { w.set.is_some() } else { Some(w.mode) == mode } && w.set.is_none_or(|(k, v)| option(k).as_deref() == Some(v))).map(|w| w.id)
    }
    /// What the window has to know of it.
    pub fn about(&self) -> Value {
        // A sandbox isn't a question: it's told by other words.
        let word = |w: &Way| match (w.env.is_some(), w.id) {
            (true, "edits") => json!({"id": w.id, "name": tr!("In the project folder"), "about": tr!("Changes files and runs commands only there, without asking")}),
            (true, "plan") => json!({"id": w.id, "name": tr!("Read only"), "about": tr!("Changes nothing on disk")}),
            _ => json!({"id": w.id}),
        };
        let run = |l: &[&str]| -> Value { std::iter::once(self.bin).chain(l.iter().copied()).collect::<Vec<_>>().into() };
        json!({"name": self.name, "installed": self.program().is_some(), "modes": self.modes.iter().map(word).collect::<Vec<_>>(), "login": run(self.login), "run": run(&[]), "again": if self.again.is_empty() { Value::Null } else { run(self.again) }, "install": self.install, "site": self.site, "acp": true, "compact": !self.compact.is_empty()})
    }
}
/// A program where its installer puts it in the home folder, on the PATH, or in an app. The first place wins: installers put it before all others for the person's shell, and an older copy may be on the PATH this was started with.
pub fn program(bin: &str, dirs: &[&str]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let (own, apps): (Vec<&str>, Vec<&str>) = dirs.iter().partition(|d| d.starts_with("~/"));
    #[cfg(windows)]
    {
        let paths=own.iter().map(|d|crate::home().join(&d[2..])).chain(std::env::split_paths(&path)).chain(apps.iter().map(PathBuf::from));
        for dir in paths.filter(|d|d.is_absolute()) {
            let exe=dir.join(format!("{bin}.exe"));
            if exe.is_file(){return Some(exe)}
            if bin=="codex" {
                let arch=std::env::consts::ARCH;
                let npm=if arch=="aarch64" {"arm64"}else{"x64"};
                let vendor=dir.join(format!("node_modules/@openai/codex/node_modules/@openai/codex-win32-{npm}/vendor/{arch}-pc-windows-msvc/codex/codex.exe"));
                if vendor.is_file(){return Some(vendor)}
            }
            let shim=dir.join(format!("{bin}.cmd"));
            if shim.is_file(){return Some(shim)}
        }
        None
    }
    #[cfg(unix)]
    own.iter().map(|d| crate::home().join(&d[2..])).chain(std::env::split_paths(&path)).chain(apps.iter().map(PathBuf::from)).map(|d| d.join(bin)).find(|p| runs(p))
}
#[cfg(unix)]
fn runs(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    p.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}
pub fn row(id: &str) -> Option<&'static Row> { ROWS.iter().find(|r| r.id == id) }

/// Whether `have` is an earlier version than `need`. One that can't be read is not.
pub fn older(have: &str, need: &str) -> bool {
    let of = |s: &str| -> Vec<u64> { s.trim_start_matches('v').split(['-', '+', ' ']).next().unwrap_or("").split('.').map_while(|n| n.parse().ok()).collect() };
    let (a, b) = (of(have), of(need));
    !a.is_empty() && !b.is_empty() && a < b
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_agent_has_what_the_window_and_a_terminal_need() {
        let mut ids: Vec<_> = ROWS.iter().map(|r| r.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), ROWS.len());
        for r in ROWS {
            assert!(!r.name.is_empty() && !r.bin.is_empty() && !r.install.is_empty() && r.site.starts_with("https://"), "{}", r.id);
            assert!(r.modes.iter().all(|w| ["ask", "edits", "plan", "full"].contains(&w.id)) && r.way("full").is_some(), "{}", r.id);
            assert!(r.again.is_empty() || r.again.iter().any(|a| a.contains("{}")), "{}", r.id);
        }
    }
    #[test]
    fn a_mode_is_read_back_only_where_the_agent_has_one() {
        let no = |_: &str| None;
        let is = |id: &str, mode: Option<&str>| row(id).unwrap().ours(mode, no);
        assert_eq!([is("kimi", Some("default")), is("qwen", Some("auto-edit")), is("goose", Some("auto")), is("qwen", Some("auto"))], [Some("ask"), Some("edits"), Some("full"), None]);
        // By itself it allows what its settings say: nobody here knows what.
        assert_eq!([is("opencode", Some("build")), is("dsh", None), is("grok", None)], [None, Some("edits"), None]);
        assert_eq!(row("copilot").unwrap().ours(Some(AGENT), |k| (k == "allow_all").then(|| "on".into())), Some("full"));
    }
    #[test]
    fn versions_are_compared_by_number() {
        assert!(older("1.9.0", "1.18.31") && older("0.9", "0.16.0") && !older("2.6.7", "1.18.31") && !older("v1.18.31-beta", "1.18.31") && !older("?", "1.0.0") && !older("1", ""));
    }
}
