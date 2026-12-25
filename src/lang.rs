//! The words of the engine that people read. The code holds the English ones, `ru.json` the Russian ones by them. One language for the whole engine, the person's choice: in the state folder, else what the system speaks.
use crate::{cache, state_dir};
use anyhow::Result;
use std::{collections::HashMap, fmt::Display, path::{Path, PathBuf}, sync::{LazyLock, atomic::{AtomicBool, Ordering}}};

static BOOK: LazyLock<HashMap<String, String>> = LazyLock::new(|| serde_json::from_str(include_str!("ru.json")).expect("src/ru.json"));
static RUSSIAN: AtomicBool = AtomicBool::new(false);

/// Words of our own among errors, unlike those of the system and of agents: the window shows them as they are. `code` is for what it does about one.
#[derive(Debug)]
pub struct Said { pub text: String, pub code: Option<&'static str> }
impl std::error::Error for Said {}
impl Display for Said { fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str(&self.text) } }

/// A text in the person's language: `tr!("Stopped")` is a `&'static str`, `tr!("Read {0}", path)` a `String`.
macro_rules! tr {
    ($t:literal) => { $crate::lang::word($t) };
    ($t:literal, $($a:expr),+ $(,)?) => { $crate::lang::say($t, &[$(&$a as &(dyn std::fmt::Display + Sync)),+]) };
}
/// The same as an error: `bail!(said!("There is no such chat"))`.
macro_rules! said { ($($t:tt)+) => { $crate::lang::Said { text: String::from(tr!($($t)+)), code: None } }; }

pub fn word(key: &'static str) -> &'static str { if RUSSIAN.load(Ordering::Relaxed) { BOOK.get(key).map_or(key, String::as_str) } else { key } }
pub fn say(key: &'static str, args: &[&(dyn Display + Sync)]) -> String {
    let mut s = word(key);
    let mut out = String::with_capacity(s.len() + 16);
    // One pass: a value may have braces of its own.
    while let Some(i) = s.find('{') {
        let n = s[i + 1..].split_once('}').and_then(|(n, _)| Some((n.len(), args.get(n.parse::<usize>().ok()?)?)));
        let Some((long, a)) = n else { out += &s[..=i]; s = &s[i + 1..]; continue };
        out += &s[..i]; out += &a.to_string(); s = &s[i + long + 2..];
    }
    out + s
}

fn file() -> PathBuf { state_dir().join("lang") }
/// What the person chose: "en", "ru" or "auto".
pub fn choice() -> String { std::fs::read_to_string(file()).ok().map(|s| s.trim().to_owned()).filter(|s| ["en", "ru"].contains(&s.as_str())).unwrap_or_else(|| "auto".into()) }
/// The language to speak: "en" or "ru".
pub fn now() -> &'static str {
    match choice().as_str() { "ru" => "ru", "en" => "en", _ if system().is_some_and(|l| l.starts_with("ru")) => "ru", _ => "en" }
}
/// The language of the system, as "ru-RU" or "ru_RU.UTF-8".
fn system() -> Option<String> {
    static ONCE: LazyLock<Option<String>> = LazyLock::new(|| {
        let run = |name: &str, args: &[&str]| Some(String::from_utf8_lossy(&std::process::Command::new(name).args(args).stdin(std::process::Stdio::null()).output().ok()?.stdout).into_owned());
        // A Mac tells programs of the desktop nothing in LANG. On Windows Linux has its own, usually untouched.
        if cfg!(target_os = "macos") { return run("defaults", &["read", "-g", "AppleLanguages"])?.lines().map(|l| l.trim().trim_matches(['"', ','])).find(|l| l.starts_with(char::is_alphabetic)).map(str::to_owned) }
        if (cfg!(windows) || crate::windows::is()) && let Some(l) = run("powershell.exe", &["-NoProfile", "-NonInteractive", "-Command", "(Get-UICulture).Name"]).map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()) { return Some(l) }
        ["LC_ALL", "LC_MESSAGES", "LANG"].iter().find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty()))
    });
    ONCE.clone()
}

/// Takes up what is chosen.
pub fn take() { RUSSIAN.store(now() == "ru", Ordering::Relaxed); }
/// Keeps a new choice; the window gets its own copy by `dress`.
pub fn choose(to: &str) -> Result<()> {
    match to {
        "auto" => if let Err(e) = std::fs::remove_file(file()) && e.kind() != std::io::ErrorKind::NotFound { return Err(e.into()) },
        "en" | "ru" => cache::write(&file(), to)?,
        _ => anyhow::bail!("the language is en, ru or auto, not {to}"),
    }
    take();
    Ok(())
}

/// The two files of the mod that differ by language: its words, and what the command palette of Herdr shows. `None`: the same for all.
pub fn dressed(name: &str, text: &[u8]) -> Option<Vec<u8>> {
    let text = std::str::from_utf8(text).ok()?;
    match name {
        "platform.js" if cfg!(windows) => Some(text.replace("nativeWindows = false", "nativeWindows = true").into_bytes()),
        "locale.js" => Some(text.replace("\"en\"", &format!("\"{}\"", now())).into_bytes()),
        "mod.json" => {
            let mut v: serde_json::Value = serde_json::from_str(text).ok()?;
            for p in v["palette"].as_array_mut()? { for k in ["title", "group"] { if let Some(s) = p[k].as_str() { p[k] = BOOK.get(s).filter(|_| now() == "ru").map_or(s, String::as_str).into(); } } }
            Some((serde_json::to_string_pretty(&v).ok()? + "\n").into_bytes())
        }
        _ => None,
    }
}
/// Puts the language into an installed mod. Herdr loads it anew by itself.
pub fn dress(module: &Path) -> Result<()> {
    // From the English ones of this very build: the installed ones may already be Russian.
    for (name, text) in [("mod.json", include_str!("../herdr/mods/kit/mod.json")), ("locale.js", include_str!("../herdr/mods/kit/locale.js"))] {
        let (to, new) = (module.join(name), dressed(name, text.as_bytes()).unwrap_or_default());
        if to.is_file() && !std::fs::read(&to).is_ok_and(|old| old == new) { cache::write(&to, new)?; }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn values_go_to_their_places_as_they_are() {
        assert_eq!(say("{0} of {1}, {0}", &[&1, &"{0}"]), "1 of {0}, 1");
        assert_eq!(say("a { b {9} {x}", &[&1]), "a { b {9} {x}");
    }
    #[test]
    fn the_mod_is_dressed_in_a_language_once() {
        let of = |n: &str, t: &str| String::from_utf8(dressed(n, t.as_bytes()).unwrap()).unwrap();
        assert!(dressed("chat.js", b"x").is_none());
        assert!(of("locale.js", include_str!("../herdr/mods/kit/locale.js")).contains(&format!("locale = \"{}\"", now())));
        assert!(of("mod.json", include_str!("../herdr/mods/kit/mod.json")).contains("mod.open"));
    }
    /// The texts of `tr!` and `said!` in one file.
    fn texts(code: &str) -> Vec<String> {
        // Not the end of `include_str!(`.
        ["tr!(", "said!("].iter().flat_map(|m| code.match_indices(m)).filter(|(i, _)| !code[..*i].ends_with(|c: char| c.is_alphanumeric() || c == '_')).filter_map(|(i, m)| {
            let rest = &code[i + m.len()..];
            let rest = rest.trim_start().strip_prefix('"')?;
            let mut end = 0;
            while rest.as_bytes()[end] != b'"' { end += if rest.as_bytes()[end] == b'\\' { 2 } else { 1 }; }
            serde_json::from_str(&format!("\"{}\"", &rest[..end])).ok()
        }).collect()
    }
    fn sources(d: &Path, out: &mut Vec<(String, String)>) {
        for e in std::fs::read_dir(d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() { sources(&p, out) } else if p.extension().is_some_and(|x| x == "rs") { out.push((p.file_name().unwrap().to_string_lossy().into(), std::fs::read_to_string(&p).unwrap())); }
        }
    }
    #[test]
    fn every_text_has_its_russian_one_and_none_is_left_over() {
        let mut all = vec![];
        sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut all);
        let mut used: std::collections::HashSet<String> = all.iter().filter(|(n, _)| n != "lang.rs").flat_map(|(_, t)| texts(t)).collect();
        let palette: serde_json::Value = serde_json::from_str(include_str!("../herdr/mods/kit/mod.json")).unwrap();
        for p in palette["palette"].as_array().unwrap() { for k in ["title", "group"] { used.insert(p[k].as_str().unwrap().into()); } }
        let mut missing: Vec<_> = used.iter().filter(|k| !BOOK.contains_key(*k)).collect();
        let mut spare: Vec<_> = BOOK.keys().filter(|k| !used.contains(*k)).collect();
        missing.sort(); spare.sort();
        assert!(missing.is_empty() && spare.is_empty(), "no Russian for {missing:?}\nnot used {spare:?}");
        let holes = |s: &str| { let mut l: Vec<_> = (0..9).filter(|n| s.contains(&format!("{{{n}}}"))).collect(); l.dedup(); l };
        for (en, ru) in BOOK.iter() { assert_eq!(holes(en), holes(ru), "{en}"); }
    }
    #[test]
    fn russian_words_live_in_the_book() {
        let mut all = vec![];
        sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut all);
        for (name, text) in all {
            // Samples of the tests are in any letters.
            let code = text.split("#[cfg(test)]\nmod").next().unwrap();
            for (n, l) in code.lines().enumerate() {
                // Letters for names of branches, a sample of a font and the marks of old chats.
                let meant = ["const RU: &str", "Съешь же ещё", "const BEFORE:"].iter().any(|x| l.contains(x));
                assert!(meant || !l.chars().any(|c| ('а'..='я').contains(&c.to_ascii_lowercase()) || ('А'..='Я').contains(&c)), "{name}:{}: {l}", n + 1);
            }
        }
    }
}
