//! `herdr-kitd setup` puts the kit into Herdr and `herdr-kitd remove` takes it out. install.sh brings the files, everything else happens here.
use crate::{cache, home, kit, lang, state_dir, windows};
use anyhow::{Context, Result, bail};
use serde_json::{Map, Value, json};
use std::{collections::HashSet, path::{Path, PathBuf}, process::Command, sync::LazyLock};

/// Terminals of the right panel: as many and by the same names as in herdr/mods/kit/slots.js.
const SLOTS: usize = 12;
/// What only an editor reads.
const NOT_SHIPPED: [&str; 2] = ["gpui-kit.d.ts", "jsconfig.json"];

/// Herdr's own folder. In the Linux of Windows Herdr is most likely the one of Windows, which keeps it there.
pub(crate) fn app() -> PathBuf {
    static ONCE: LazyLock<PathBuf> = LazyLock::new(|| {
        if let Some(d) = std::env::var_os("HERDR_APP_HOME") { return windows::here(&d.to_string_lossy()).into_owned().into() }
        let own = home().join(".config/herdr-app");
        if own.join("layouts/main.json").is_file() { return own }
        windows::folder("USERPROFILE").map_or(own, |d| d.join(".config/herdr-app"))
    });
    ONCE.clone()
}
/// Is it Herdr of Windows we put the kit into?
fn abroad() -> bool { windows::is() && !app().starts_with(home()) }
pub(crate) const ENGINE: &str = if cfg!(windows) { "herdr-kitd.exe" } else { "herdr-kitd" };
pub(crate) fn bin() -> PathBuf { home().join(".local/bin").join(ENGINE) }
fn herdr() -> Option<PathBuf> {
    if abroad() { return windows::folder("LOCALAPPDATA").map(|d| d.join("Programs/herdr-app/herdr-app.exe")).filter(|p| p.is_file()) }
    #[cfg(windows)]
    if let Some(p)=std::env::var_os("LOCALAPPDATA").map(PathBuf::from).map(|p|p.join("Programs/herdr-app/herdr-app.exe")).filter(|p|p.is_file()){return Some(p)}
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path).map(|d| d.join(if cfg!(windows){"herdr-app.exe"}else{"herdr-app"}))
        .chain([home().join(".local/bin/herdr-app"), home().join("Applications/Herdr.app/Contents/MacOS/Herdr"), "/Applications/Herdr.app/Contents/MacOS/Herdr".into()])
        .find(|p| p.is_file())
}
fn read(p: &Path) -> Result<Value> { serde_json::from_str(&std::fs::read_to_string(p).with_context(|| format!("can't read {}", p.display()))?).with_context(|| format!("{} is not valid JSON", p.display())) }
/// Only a change is written: Herdr redraws its window for each.
fn put(p: &Path, v: &Value) -> Result<()> {
    if read(p).is_ok_and(|was| was == *v) { return Ok(()) }
    cache::write(p, serde_json::to_string_pretty(v)? + "\n")
}

fn find<'a>(n: &'a mut Value, id: &str) -> Option<&'a mut Value> {
    if n["id"] == id { return Some(n) }
    n.get_mut("children")?.as_array_mut()?.iter_mut().find_map(|c| find(c, id))
}
fn need<'a>(n: &'a mut Value, id: &str) -> Result<&'a mut Value> { find(n, id).with_context(|| format!("Herdr's main layout has no block \"{id}\": this version of Herdr is not supported yet, please open an issue at {}/issues", env!("CARGO_PKG_REPOSITORY"))) }
fn view(name: &str) -> Value { json!({"mod": "kit", "props": {"view": name}}) }
/// Puts `new` where the child `id` of `parent` stands, and returns that child.
fn swap(root: &mut Value, parent: &str, id: &str, new: Value) -> Result<Value> {
    need(root, id)?;
    let l = need(root, parent)?["children"].as_array_mut().context("no children")?;
    let i = l.iter().position(|c| c["id"] == id).with_context(|| format!("\"{id}\" is not in \"{parent}\""))?;
    Ok(std::mem::replace(&mut l[i], new))
}

/// The `kit` layout: Herdr's own main one with our sidebar and bar, so what we don't touch stays as Herdr ships it. `was`: the one of an earlier setup.
fn layout(mut root: Value, was: Option<Value>) -> Result<Value> {
    swap(&mut root, "sidebar", "sidebar-lists", json!({"id": "list", "type": "block", "content": view("list")}))?;
    need(&mut root, "sidebar")?["min"] = 220.into();
    // No rail: a list of names has nothing to show in 44 px.
    root["options"]["sidebar_button"]["default"] = "hide".into();
    // Rounded islands with air between them; Settings > Look still has the other choices.
    root["options"]["pane_gaps"]["default"] = "4".into();
    if let Some(o) = root["options"].as_object_mut() { o.shift_remove("space_marks"); o.shift_remove("helpers"); }
    for (id, name) in [("sidebar-top", "top"), ("sidebar-footer", "foot"), ("tabs", "bar"), ("files", "files"), ("changes", "changes")] { need(&mut root, id)?["content"] = view(name); }
    need(&mut root, "sidebar-footer")?["size"] = json!({"px": 36});
    // Our terminals stand below their tabs. Changing the layout redraws the window, so there is a block for each from the start (slots.js).
    let slots = std::iter::once(json!({"id": "side-none", "type": "block", "content": view("side-none")}))
        .chain((1..=SLOTS).map(|i| json!({"id": format!("side-{i}"), "type": "block", "content": {"terminal": format!("kit-side-{i}")}}))).collect::<Vec<_>>();
    need(&mut root, "panel-body")?["children"].as_array_mut().context("the panel has no children")?.push(json!({"id": "side", "type": "column", "children": [
        {"id": "side-top", "type": "block", "size": {"px": 42}, "content": view("side")},
        {"id": "side-view", "type": "stack", "active": "side-none", "terminal_padding": [6, 12], "children": slots},
    ]}));
    // The chat is an island like the panel beside it, and takes the terminals' place in the middle; which of them is up is a click like any other.
    let main = swap(&mut root, "sheet", "main", Value::Null)?;
    let center = json!({"id": "center", "type": "stack", "active": "main", "children": [main, {"id": "chat", "type": "column", "corners": {"radii": [11, 11, 11, 11], "outside": "chrome"}, "children": [{"id": "chat-view", "type": "block", "content": view("chat")}]}]});
    *need(&mut root, "sheet")?["children"].as_array_mut().and_then(|l| l.iter_mut().find(|c| c.is_null())).context("no place for the chat")? = center;
    let all = root.as_object_mut().context("not a layout")?;
    all.shift_remove("preview");
    // What is pressed in a terminal opens in our panel.
    let others = all.get("link_handlers").and_then(Value::as_array).cloned().unwrap_or_default();
    all.insert("link_handlers".into(), std::iter::once(json!("kit")).chain(others.into_iter().filter(|m| m != "kit")).collect());
    // A second setup keeps the sizes and panels the person set.
    if let Some(mut was) = was {
        for id in ["sidebar", "panel"] {
            let (Some(old), Some(now)) = (find(&mut was, id), find(&mut root, id)) else { continue };
            for k in ["size", "hidden"] { if let Some(x) = old.get(k) { now[k] = x.clone(); } }
        }
        // Tabs other mods have put into the panel: the window draws a button for each (model.js, `guestsOf`).
        let guests: Vec<Value> = find(&mut was, "panel-body").and_then(|p| p["children"].as_array()).into_iter().flatten().filter(|n| n["content"]["props"]["tab"].is_object() && n["content"]["mod"] != "kit").cloned().collect();
        let panel = need(&mut root, "panel-body")?["children"].as_array_mut().context("the panel has no children")?;
        for g in guests { if !panel.iter().any(|n| n["id"] == g["id"]) { panel.push(g) } }
    }
    Ok(root)
}

/// The keys of the kit layout, from the table the window reads too. Those the person has set stay, and so does what they turned off with null.
fn keys(mut all: Value, mac: bool) -> Result<Value> {
    let table = include_str!("../herdr/mods/kit/bindings.js").split_once("export default ").and_then(|(_, t)| serde_json::from_str::<Value>(t.trim().trim_end_matches(';')).ok()).context("bindings.js")?;
    let l = all.as_object_mut().context("keys.json is not an object")?;
    for (section, keys) in table[if mac { "mac" } else { "other" }].as_object().into_iter().flatten() {
        let place = l.entry(section).or_insert_with(|| Map::new().into()).as_object_mut().with_context(|| format!("{section} in keys.json is not an object"))?;
        // 0.1 put the keys of a Mac everywhere; elsewhere ⌘ is the key of the system.
        if !mac { place.retain(|k, v| !k.starts_with("cmd-") || !v.as_str().is_some_and(|v| v.starts_with("kit."))); }
        for (k, v) in keys.as_object().into_iter().flatten() { place.entry(k).or_insert_with(|| v.clone()); }
    }
    Ok(all)
}

/// The language chosen anew, for the mod that is installed.
pub fn dress() -> Result<()> { lang::dress(&app().join("mods/kit")) }

/// Makes `to` the same as `from`, touching only what differs: Herdr loads a mod anew after each change.
fn mirror(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    let mut ours = HashSet::new();
    for e in std::fs::read_dir(from)? {
        let (e, name) = { let e = e?; let n = e.file_name(); (e, n) };
        if NOT_SHIPPED.iter().any(|x| name == *x) { continue }
        let (a, b) = (e.path(), to.join(&name));
        ours.insert(name);
        if a.is_dir() { mirror(&a, &b)?; continue }
        let new = std::fs::read(&a)?;
        let new = lang::dressed(&e.file_name().to_string_lossy(), &new).unwrap_or(new);
        if std::fs::read(&b).is_ok_and(|old| old == new) { continue }
        cache::write(&b, new)?;
    }
    for e in std::fs::read_dir(to)?.flatten().filter(|e| !ours.contains(&e.file_name())) {
        if e.file_type()?.is_dir() { std::fs::remove_dir_all(e.path())? } else { std::fs::remove_file(e.path())? }
    }
    Ok(())
}

/// Windows keeps a running executable mapped. Rename it before publishing its successor.
pub(crate) fn replace_engine(tmp:&Path,bin:&Path)->Result<()> {
    #[cfg(windows)]
    if bin.exists() {
        let old=bin.with_extension(format!("old-{}",uuid::Uuid::new_v4()));
        std::fs::rename(bin,&old)?;
        if let Err(e)=std::fs::rename(tmp,bin){std::fs::rename(&old,bin)?;return Err(e.into())}
        let _=std::fs::remove_file(old);
        return Ok(())
    }
    Ok(std::fs::rename(tmp,bin)?)
}

/// Threads whose agents would be cut off by a restart of the engine.
fn at_work() -> Result<Vec<String>> {
    if crate::relay::held("host") {
        if kit::idle()? { return Ok(vec![]) }
        let rows = busy(&kit::threads()?);
        return Ok(if rows.is_empty() { vec!["Session host busy".into()] } else { rows })
    }
    if crate::held() { return Ok(busy(&kit::threads()?)) }
    Ok(vec![])
}
fn busy(rows: &str) -> Vec<String> {
    rows.lines().filter(|l| l.split("  ").nth(2).is_some_and(|s| s == "working" || s == "asks the user")).map(str::to_owned).collect()
}
pub(crate) fn idle() -> Result<()> {
    if !at_work()?.is_empty() { bail!("agents busy") }
    Ok(())
}
fn quiet(now: bool, what: &str) -> Result<()> {
    let l = if now { vec![] } else { at_work()? };
    if !l.is_empty() { bail!("{what} would cut off agents at work:\n{}\nWait for them, or repeat with --now", l.join("\n")) }
    Ok(())
}
/// Ends the engine and waits until it's gone.
pub(crate) fn stop() -> Result<()> {
    crate::stop();
    for _ in 0..100 { if !crate::held() && !crate::relay::held("host") { return Ok(()) } std::thread::sleep(std::time::Duration::from_millis(50)); }
    bail!("the running engine doesn't stop, its log is {}", state_dir().join("daemon.log").display())
}

/// Herdr of Windows starts agents, and us, in the Linux it was told of: is it this one?
fn neighbour(settings: &Value, own: &str) -> Result<()> {
    match settings["wsl"].as_str().filter(|s| !s.is_empty()) {
        Some(s) if own.is_empty() || s.eq_ignore_ascii_case(own) => Ok(()),
        Some(s) => bail!("Herdr works with {s}, and this is {own}. Repeat this in {s}, or choose {own} in Herdr: Settings > Machines"),
        None => bail!("Herdr doesn't work with this Linux yet. Choose {own} in Herdr: Settings > Machines, let it finish its own setup and repeat this"),
    }
}

/// `from`: a folder with the mod of this very version.
pub fn setup(from: &Path, now: bool) -> Result<()> {
    let Some(herdr) = herdr() else { bail!("The Herdr desktop app isn't installed. Get it at https://herdr.dev, open it once and repeat this") };
    let (app, bin, me) = (app(), bin(), std::env::current_exe()?);
    lang::take();
    if abroad() { neighbour(&read(&app.join("settings.json")).unwrap_or_default(), &std::env::var("WSL_DISTRO_NAME").unwrap_or_default())?; }
    let (main, kit) = (app.join("layouts/main.json"), app.join("layouts/kit.json"));
    if !main.is_file() { bail!("Herdr hasn't been opened yet: there is no {}. Open it once and repeat this", main.display()) }
    // All that can fail comes before the first change.
    let checked = Command::new(&herdr).arg("check").arg(if abroad() { windows::there(from)? } else { from.into() }).output()?;
    if !checked.status.success() { bail!("This Herdr doesn't take the mod:\n{}{}", String::from_utf8_lossy(&checked.stdout), String::from_utf8_lossy(&checked.stderr)) }
    let layout = layout(read(&main)?, read(&kit).ok())?;
    let file = app.join("keys.json");
    let keys = keys(if file.exists() { read(&file)? } else { json!({}) }, cfg!(target_os = "macos"))?;
    let new = std::fs::read(&me)?;
    if !std::fs::read(&bin).is_ok_and(|old| old == new) {
        let keep = crate::relay::compatible();
        if !keep { quiet(now, "The new engine")?; }
        std::fs::create_dir_all(bin.parent().context("no folder")?)?;
        // A new file, not new bytes in the old one: macOS kills a program whose signed file changed.
        let tmp = bin.with_extension("new");
        std::fs::copy(&me, &tmp)?;
        replace_engine(&tmp,&bin)?;
        // After the new one is in place: the window starts it again at once.
        if keep {
            let previous = crate::address();
            if !crate::held() { crate::relay::request("host.retire")?; }
            crate::disconnect();
            for _ in 0..100 {
                if !crate::held() || crate::address() != previous { break }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            if previous.is_some() && crate::held() && crate::address() == previous {
                bail!("the old listener did not disconnect")
            }
        } else { stop()?; }
    }
    mirror(from, &app.join("mods/kit"))?;
    put(&kit, &layout)?;
    put(&file, &keys)?;
    println!("herdr-kit {1} is installed\n\nTurn it on:   {0} do layout.switch --name kit\nGo back:      {0} do layout.switch --name main\nLanguage:     ~/.local/bin/herdr-kitd lang en|ru|auto\nRemove:       ~/.local/bin/herdr-kitd remove", if abroad() { "herdr-app.exe" } else { "herdr-app" }, env!("CARGO_PKG_VERSION"));
    Ok(())
}

/// `all`: also what the kit remembers, conversations of agents that keep none themselves included.
pub fn remove(all: bool, now: bool) -> Result<()> {
    quiet(now, "Removing the kit")?;
    let app = app();
    // A closed window has nothing to switch; it falls back to a layout it finds.
    if let Some(h) = herdr() && Command::new(&h).arg("status").output().is_ok_and(|o| serde_json::from_slice::<Value>(&o.stdout).is_ok_and(|v| v["layout"] == "kit")) {
        let _ = Command::new(&h).args(["do", "layout.switch", "--name", "main"]).output();
    }
    let gone = |p: PathBuf| -> Result<()> {
        let r = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
        match r { Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e).with_context(|| format!("can't remove {}", p.display())), _ => Ok(()) }
    };
    gone(app.join("layouts/kit.json"))?;
    // What Herdr remembers of the layout.
    gone(app.join("layouts/.state/kit.json"))?;
    gone(app.join("mods/kit"))?;
    let file = app.join("keys.json");
    if let Ok(mut v) = read(&file) {
        if let Some(l) = v.as_object_mut() { l.shift_remove("layout:kit"); l.shift_remove("mod:kit"); }
        put(&file, &v)?;
    }
    #[cfg(unix)] gone(bin())?;
    #[cfg(windows)] if bin().exists(){
        let old=bin().with_extension(format!("old-{}",uuid::Uuid::new_v4()));
        std::fs::rename(bin(),&old)?;
        let _=std::fs::remove_file(old);
    }
    stop()?;
    let state = state_dir();
    // Made anew at each start, with links to the program that is gone.
    gone(state.join("agent"))?;
    if all { gone(state)?; gone(app.join("data/kit"))?; println!("herdr-kit is removed with everything it remembered. The sessions of your agents stay with them"); }
    else { println!("herdr-kit is removed. The list of threads and its own copies of chats stay in {}: a new installation goes on from there", state.display()); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn main() -> Value {
        let b = |id: &str| json!({"id": id, "type": "block"});
        json!({"id": "root", "type": "row", "preview": "x", "link_handlers": ["files", "kit"], "options": {"sidebar_button": {"default": "rail"}, "pane_gaps": {}, "helpers": {}}, "children": [
            {"id": "sidebar", "type": "column", "size": {"px": 200}, "children": [b("sidebar-top"), b("sidebar-lists"), b("sidebar-footer")]}, b("tabs"),
            {"id": "sheet", "type": "row", "children": [b("main"), {"id": "panel", "type": "column", "children": [{"id": "panel-body", "type": "stack", "children": [b("files"), b("changes")]}]}]}]})
    }
    #[test]
    fn the_layout_is_herdrs_own_with_our_blocks() {
        let mut l = layout(main(), None).unwrap();
        assert_eq!(l["link_handlers"], json!(["kit", "files"]));
        assert!(l.get("preview").is_none() && l["options"].get("helpers").is_none());
        assert_eq!(find(&mut l, "center").unwrap()["children"][0]["id"], "main");
        assert_eq!(find(&mut l, "list").unwrap()["content"]["props"]["view"], "list");
        assert!(find(&mut l, "sidebar-lists").is_none());
        // The window starts its terminals by the names of slots.js.
        let js = include_str!("../herdr/mods/kit/slots.js");
        assert!(js.contains(&format!("SLOTS = {SLOTS};")) && js.contains("NAME = \"kit-side-\"") && js.contains("`side-${slot}`"));
        let slots = find(&mut l, "side-view").unwrap()["children"].as_array().unwrap().clone();
        assert_eq!((slots.len(), &slots[12]["id"], &slots[12]["content"]["terminal"]), (SLOTS + 1, &json!("side-12"), &json!("kit-side-12")));
        // A width and a closed panel of the person's outlive an update.
        find(&mut l, "sidebar").unwrap()["size"] = json!({"px": 333});
        find(&mut l, "panel").unwrap()["hidden"] = true.into();
        let mut again = layout(main(), Some(l)).unwrap();
        assert_eq!(find(&mut again, "sidebar").unwrap()["size"], json!({"px": 333}));
        assert_eq!(find(&mut again, "panel").unwrap()["hidden"], true);
        // So does a tab of another mod, once; what else stood there is made anew.
        let tab = json!({"id": "notes", "type": "block", "content": {"mod": "notes", "props": {"tab": {"title": "Notes"}}}});
        find(&mut again, "panel-body").unwrap()["children"].as_array_mut().unwrap().extend([tab.clone(), json!({"id": "stray", "type": "block", "content": {"mod": "stray"}})]);
        let twice = layout(main(), Some(again)).unwrap();
        let mut l = layout(main(), Some(twice)).unwrap();
        let ids: Vec<_> = find(&mut l, "panel-body").unwrap()["children"].as_array().unwrap().iter().map(|n| n["id"].clone()).collect();
        assert_eq!(ids, ["files", "changes", "side", "notes"]);
        assert_eq!(find(&mut l, "notes").unwrap(), &tab);
        let mut other = main();
        other["children"].as_array_mut().unwrap().remove(1);
        assert!(layout(other, None).unwrap_err().to_string().contains("\"tabs\""));
    }
    #[test]
    fn keys_of_the_person_stay_in_their_order() {
        let was = json!({"terminal": {"b": "1", "a": "2"}, "global": {}, "layout:kit": {"cmd-n": "mine", "cmd-t": null, "cmd-p": "kit.file", "ctrl-shift-n": null}});
        let now = keys(was.clone(), true).unwrap();
        assert_eq!((&now["layout:kit"]["cmd-n"], &now["layout:kit"]["cmd-t"], &now["layout:kit"]["cmd-j"]), (&json!("mine"), &Value::Null, &json!("kit.side")));
        // Away from a Mac the old ones of ours go.
        let l = keys(was, false).unwrap()["layout:kit"].clone();
        assert_eq!((&l["cmd-n"], l.get("cmd-t"), l.get("cmd-p"), &l["ctrl-shift-n"], &l["ctrl-shift-w"]), (&json!("mine"), Some(&Value::Null), None, &Value::Null, &json!("kit.end-tab")));
        assert!(now.to_string().starts_with(r#"{"terminal":{"b":"1","a":"2"},"global""#));
    }
    #[test]
    fn herdr_of_windows_must_work_with_this_very_linux() {
        assert!(neighbour(&json!({"wsl": "ubuntu"}), "Ubuntu").is_ok());
        for (s, says) in [(json!({"wsl": "Debian"}), "works with Debian"), (json!({}), "Choose Ubuntu"), (Value::Null, "Choose Ubuntu")] { assert!(neighbour(&s, "Ubuntu").unwrap_err().to_string().contains(says)); }
    }
    #[test]
    fn only_threads_at_work_stand_in_the_way() {
        let rows = "a1  claude  working  shop  Login\nb2  codex  done  shop  working\nc3  kimi  asks the user  site  Build\nNo open threads";
        assert_eq!(busy(rows).iter().map(|l| &l[..2]).collect::<Vec<_>>(), ["a1", "c3"]);
    }
    #[test]
    fn a_folder_becomes_the_same_and_no_more() {
        let d = tempfile::tempdir().unwrap();
        let (a, b) = (d.path().join("a"), d.path().join("b"));
        for (p, t) in [("a/main.js", "new"), ("a/jsconfig.json", "x"), ("a/fonts/f.ttf", "f"), ("b/main.js", "old"), ("b/web.js", "gone"), ("b/old/x", "gone")] { cache::write(&d.path().join(p), t).unwrap(); }
        mirror(&a, &b).unwrap();
        assert_eq!(std::fs::read(b.join("main.js")).unwrap(), b"new");
        assert!(b.join("fonts/f.ttf").exists() && ["web.js", "old", "jsconfig.json"].iter().all(|x| !b.join(x).exists()));
    }
}
