//! An update runs outside the daemon, so replacing it cannot interrupt the installer.
use crate::{cache, setup, state_dir};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};
const REPO: &str = "KirillSachkov/herdr-kit";
const VERSION: &str = env!("CARGO_PKG_VERSION");
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn read(p: &Path) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(p)?)?)
}
fn save(p: &Path, v: &Value) -> Result<()> {
    cache::write_down(p, serde_json::to_vec_pretty(v)?)
}
fn run(c: &mut Command) -> Result<String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x08000000);
    }
    let o = c
        .output()
        .with_context(|| format!("cannot start {:?}", c.get_program()))?;
    ensure!(
        o.status.success(),
        "{:?}: {}",
        c.get_program(),
        String::from_utf8_lossy(&o.stderr).trim()
    );
    Ok(String::from_utf8(o.stdout)?)
}
fn fetch(url: &str, dest: Option<&Path>) -> Result<String> {
    let mut c = Command::new("curl");
    c.args([
        "-q",
        "-fsSL",
        "--proto",
        "=https",
        "--connect-timeout",
        "10",
        "--max-time",
        if dest.is_some() { "180" } else { "25" },
        "-A",
        "herdr-kit-updater",
    ]);
    if let Some(p) = dest {
        c.arg("-o").arg(p);
    }
    run(c.arg(url))
}
fn platform(os: &str, arch: &str) -> Result<String> {
    let a = match arch {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        _ => bail!("unsupported CPU"),
    };
    if os == "windows" {
        return Ok(format!("herdr-kit-windows-{a}.zip"));
    }
    ensure!(matches!(os, "linux" | "macos"), "unsupported OS");
    Ok(format!("herdr-kit-{os}-{a}.tar.gz"))
}
fn clean(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && !s.contains("..")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}
fn repo(s: &Value) -> Result<&str> {
    let r = if s["channel"] == "custom" {
        s["repo"].as_str().unwrap_or("")
    } else {
        REPO
    };
    ensure!(
        r.split('/').count() == 2 && r.split('/').all(clean),
        "expected owner/repository"
    );
    Ok(r)
}
fn version(tag: &str) -> Option<[u64; 3]> {
    let core = tag.trim_start_matches('v').split('-').next()?;
    core.split('.')
        .map(|s| s.parse().ok())
        .collect::<Option<Vec<_>>>()?
        .try_into()
        .ok()
}
fn choose<'a>(rows: &'a Value, channel: &str, branch: &str) -> Result<&'a Value> {
    let prefix = format!("build-{branch}-");
    rows.as_array()
        .context("missing releases")?
        .iter()
        .find(|r| {
            let tag = r["tag_name"].as_str().unwrap_or("");
            !r["draft"].as_bool().unwrap_or(true)
                && clean(tag)
                && match channel {
                    "release" | "preview" => {
                        tag.starts_with('v')
                            && version(tag).is_some()
                            && (channel == "preview" || r["prerelease"] == false)
                    }
                    "main" | "custom" => tag.strip_prefix(&prefix).is_some_and(|sha| {
                        sha.len() == 40 && sha.bytes().all(|b| b.is_ascii_hexdigit())
                    }),
                    _ => false,
                }
        })
        .context("no published build for this channel")
}
fn check(s: &mut Value) -> Result<()> {
    let r = repo(s)?;
    let channel = s["channel"]
        .as_str()
        .filter(|v| *v != "off")
        .unwrap_or("release");
    let branch = if channel == "custom" {
        s["branch"].as_str().context("missing branch")?
    } else {
        "main"
    };
    let url = format!("https://api.github.com/repos/{r}/releases");
    let rows: Value = if channel == "release" {
        json!([serde_json::from_str::<Value>(&fetch(
            &format!("{url}/latest"),
            None
        )?)?])
    } else {
        serde_json::from_str(&fetch(&format!("{url}?per_page=100"), None)?)?
    };
    let row = choose(&rows, channel, branch)?;
    let tag = row["tag_name"].as_str().unwrap();
    let file = platform(std::env::consts::OS, std::env::consts::ARCH)?;
    let asset = row["assets"]
        .as_array()
        .context("missing assets")?
        .iter()
        .find(|a| a["name"] == file)
        .context("no package for this platform")?;
    let digest = asset["digest"]
        .as_str()
        .and_then(|d| d.strip_prefix("sha256:"))
        .context("missing GitHub SHA-256")?;
    ensure!(
        digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit()),
        "invalid digest"
    );
    let id = format!("{r}@{tag}");
    let current = s["installed"].as_str().unwrap_or("").to_owned();
    let older = channel == "release"
        && current.starts_with(&format!("{REPO}@v"))
        && !current.split('@').next_back().unwrap_or("").contains('-')
        && version(tag) < version(VERSION);
    let candidate = json!({"id":id,"tag":tag,"repo":r,"file":file,"digest":digest,"notes":row["body"].as_str().unwrap_or("").chars().take(3500).collect::<String>()});
    if s["available"]["id"] != id {
        s["later"] = Value::Null;
    }
    s["available"] = if id == current || older {
        Value::Null
    } else {
        candidate
    };
    s["checked"] = json!(now());
    Ok(())
}
fn verified(a: &Value, p: &Path) -> Result<()> {
    let sum = if cfg!(windows) {
        run(Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command","[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::OpenRead($env:KIT_ARCHIVE))).Replace('-','')"]).env("KIT_ARCHIVE",p))?.to_ascii_lowercase()
    } else if cfg!(target_os = "macos") {
        run(Command::new("shasum").args(["-a", "256"]).arg(p))?
    } else {
        run(Command::new("sha256sum").arg(p))?
    };
    ensure!(
        sum.split_whitespace().next() == a["digest"].as_str(),
        "SHA-256 mismatch"
    );
    Ok(())
}
fn download(root: &Path, a: &Value) -> Result<PathBuf> {
    let url = format!(
        "https://github.com/{}/releases/download/{}/{}",
        a["repo"].as_str().context("check first")?,
        a["tag"].as_str().unwrap(),
        a["file"].as_str().unwrap()
    );
    let p = root.join(if cfg!(windows) {
        "package.zip"
    } else {
        "package.tar.gz"
    });
    if !p.exists() || verified(a, &p).is_err() {
        let tmp = root.join("package.part");
        fetch(&url, Some(&tmp))?;
        verified(a, &tmp)?;
        fs::rename(tmp, &p)?;
    }
    Ok(p)
}
fn copy(from: &Path, to: &Path) -> Result<()> {
    ensure!(!to.exists(), "snapshot already exists");
    ensure!(
        !from.symlink_metadata()?.is_symlink(),
        "cannot back up symlinks"
    );
    if from.is_dir() {
        fs::create_dir(to)?;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            copy(&entry.path(), &to.join(entry.file_name()))?;
        }
    } else {
        fs::copy(from, to)?;
    }
    Ok(())
}
fn equal(a: &Path, b: &Path) -> Result<bool> {
    if !a.exists() || !b.exists() {
        return Ok(false);
    }
    if a.is_file() {
        return Ok(b.is_file() && fs::read(a)? == fs::read(b)?);
    }
    if !b.is_dir() || fs::read_dir(a)?.count() != fs::read_dir(b)?.count() {
        return Ok(false);
    }
    for entry in fs::read_dir(a)? {
        let entry = entry?;
        if !equal(&entry.path(), &b.join(entry.file_name()))? {
            return Ok(false);
        }
    }
    Ok(true)
}
fn backups(root: &Path) -> Result<Vec<PathBuf>> {
    let mut v: Vec<_> = fs::read_dir(root)?
        .filter_map(Result::ok)
        .map(|d| d.path())
        .filter(|p| {
            p.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("backup-")
                && p.join("info.json").is_file()
        })
        .collect();
    v.sort();
    v.reverse();
    Ok(v)
}
fn snapshot(root: &Path, s: &Value) -> Result<PathBuf> {
    let p = root.join(format!(
        "backup-{}",
        SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos()
    ));
    fs::create_dir(&p)?;
    for (from, name) in [
        (setup::bin(), "engine"),
        (setup::app().join("mods/kit"), "mod"),
        (setup::app().join("layouts/kit.json"), "layout"),
        (setup::app().join("keys.json"), "keys"),
    ] {
        if name == "keys" && !from.exists() {
            continue;
        }
        copy(&from, &p.join(name))?;
    }
    save(&p.join("info.json"), &s["installed"])?;
    Ok(p)
}
fn health() -> Result<()> {
    run(Command::new(setup::bin()).arg("ensure"))?;
    Ok(())
}
fn restore(p: &Path, keys: bool) -> Result<()> {
    let bin = setup::bin();
    let tmp = bin.with_extension("restore");
    fs::copy(p.join("engine"), &tmp)?;
    setup::replace_engine(&tmp, &bin)?;
    setup::stop()?;
    let app = setup::app();
    let target = app.join("mods/kit");
    let stage = app.join(format!(".restore-{}", uuid::Uuid::new_v4()));
    copy(&p.join("mod"), &stage)?;
    let old = app.join(format!(".previous-{}", uuid::Uuid::new_v4()));
    fs::rename(&target, &old)?;
    if let Err(e) = fs::rename(stage, &target) {
        fs::rename(old, target)?;
        return Err(e.into());
    }
    fs::remove_dir_all(old)?;
    cache::write(&app.join("layouts/kit.json"), fs::read(p.join("layout"))?)?;
    if keys && p.join("keys").exists() {
        cache::write(&app.join("keys.json"), fs::read(p.join("keys"))?)?;
    }
    health()
}
struct Stage(PathBuf);
impl Drop for Stage {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn apply(root: &Path, s: &mut Value, rollback: bool, local: Option<&str>) -> Result<()> {
    if rollback || !crate::relay::compatible() { setup::idle()?; }
    let staging = Stage(root.join(format!("stage-{}", uuid::Uuid::new_v4())));
    let stage = &staging.0;
    let target = if rollback {
        backups(root)?.into_iter().next().context("no backup")?
    } else {
        let a = &s["available"];
        let (p, r) = if let Some(file) = local {
            (fs::canonicalize(file)?, repo(s)?)
        } else {
            (
                download(root, a)?,
                a["repo"].as_str().context("no candidate")?,
            )
        };
        // Check the signed provenance before extraction or execution.
        let mut gh = Command::new("gh");
        gh.args(["attestation", "verify"]).arg(&p).args([
            "--repo",
            r,
            "--deny-self-hosted-runners",
            "--signer-workflow",
            &format!("{r}/.github/workflows/release.yml"),
        ]);
        if local.is_none() {
            let tag = a["tag"].as_str().context("no tag")?;
            if tag.starts_with("build-") {
                gh.args(["--source-digest", tag.rsplit('-').next().unwrap()]);
            } else {
                gh.args(["--source-ref", &format!("refs/tags/{tag}")]);
            }
        }
        run(&mut gh)?;
        fs::create_dir(&stage)?;
        #[cfg(windows)]
        zip::ZipArchive::new(fs::File::open(&p)?)?.extract(stage)?;
        #[cfg(unix)]
        run(Command::new("tar").arg("-xzf").arg(&p).arg("-C").arg(stage))?;
        let target = stage.join("herdr-kit");
        ensure!(
            target.join("mod/main.js").is_file() && target.join(setup::ENGINE).is_file(),
            "incomplete package"
        );
        target
    };
    if rollback || !crate::relay::compatible() { setup::idle()?; }
    let previous = snapshot(root, s)?;
    let id = if rollback {
        read(&target.join("info.json"))?
    } else if local.is_some() {
        json!("local")
    } else {
        s["available"]["id"].clone()
    };
    let result = if rollback {
        restore(&target, false)
    } else {
        run(Command::new(target.join(setup::ENGINE))
            .arg("setup")
            .arg(target.join("mod")))
        .and_then(|_| health())
    };
    if let Err(e) = result {
        // A preflight rejection must never restart the existing daemon.
        if !rollback
            && fs::read(setup::bin())? == fs::read(previous.join("engine"))?
            && equal(&setup::app().join("mods/kit"), &previous.join("mod"))?
        {
            return Err(e);
        }
        setup::idle().context("cannot safely restore while busy")?;
        restore(&previous, true).context("restore failed")?;
        return Err(e);
    }
    s["pending"] = Value::Null;
    s["installed"] = id.clone();
    s["available"] = Value::Null;
    s["checked"] = json!(0);
    s["announced"] = Value::Null;
    let log = s["history"].as_array_mut().context("invalid history")?;
    log.insert(0, json!({"at":now(),"id":id,"rollback":rollback}));
    log.truncate(30);
    save(&root.join("state.json"), s)?;
    for p in backups(root)?.into_iter().skip(3) {
        fs::remove_dir_all(p)?;
    }

    Ok(())
}
fn initial() -> Value {
    let tag = option_env!("KIT_BUILD_TAG")
        .map(String::from)
        .unwrap_or_else(|| format!("v{VERSION}"));
    json!({"channel":"release","hours":6,"notify":true,"prefetch":false,"installed":format!("{REPO}@{tag}"),"history":[]})
}
fn configure(s: &mut Value, args: &[String]) -> Result<()> {
    let key = args.first().context("missing setting")?.as_str();
    let value = args.get(1).context("missing value")?.as_str();
    match key {
        "channel" => {
            ensure!(
                matches!(value, "main" | "release" | "preview" | "off" | "custom"),
                "unknown channel"
            );
            if value == "custom" {
                s["repo"] = json!(args.get(2).context("expected owner/repo")?);
                let branch = args.get(3).context("expected branch")?;
                ensure!(clean(branch), "invalid branch");
                s["branch"] = json!(branch);
            }
            s["channel"] = json!(value);
            repo(s)?;
            for k in [
                "available",
                "announced",
                "skip",
                "later",
                "checked",
                "pending",
            ] {
                s[k] = Value::Null;
            }
        }
        "hours" => {
            let n = value.parse::<u64>()?;
            ensure!([1, 6, 12, 24].contains(&n), "invalid interval");
            s[key] = json!(n);
        }
        "notify" | "prefetch" => s[key] = json!(value.parse::<bool>()?),
        _ => bail!("unknown setting"),
    }
    Ok(())
}
fn announce(s: &Value, time: u64) -> bool {
    let id = &s["available"]["id"];
    !id.is_null()
        && s["notify"] == true
        && s["skip"] != *id
        && s["announced"] != *id
        && time >= s["later"].as_u64().unwrap_or(0)
}
pub fn cli(args: Vec<String>) -> Result<()> {
    let root = state_dir().join("updates");
    fs::create_dir_all(&root)?;
    let lock = fs::File::create(root.join("lock"))?;
    lock.try_lock().context("another update in progress")?;
    let path = root.join("state.json");
    let mut s = if path.exists() {
        read(&path)?
    } else {
        initial()
    };
    let op = args.first().map(String::as_str).unwrap_or("status");
    let mut show = false;
    let mut scheduled = Value::Null;
    match op {
        "status" => {}
        "set" => configure(&mut s, &args[1..])?,
        "skip" => {
            s["skip"] = s["available"]["id"].clone();
            s["pending"] = Value::Null;
        }
        "cancel" => s["pending"] = Value::Null,
        "queue" => {
            ensure!(
                args.get(1).is_some_and(|id| s["available"]["id"] == *id),
                "confirm the exact build id first"
            );
            s["pending"] = s["available"].clone();
        }
        "later" => {
            s["later"] = json!(now() + 86400);
            s["announced"] = Value::Null;
        }
        "poll" | "check" => {
            let auto = op == "poll";
            if auto && !s["pending"].is_null() {
                if setup::idle().is_ok() {
                    s["available"] = s["pending"].take();
                    save(&path, &s)?;
                    match apply(&root, &mut s, false, None) {
                        Ok(()) => scheduled = json!({"ok":true}),
                        Err(e) => scheduled = json!({"ok":false,"error":format!("{e:#}")}),
                    }
                }
            } else if !auto || s["channel"] != "off" {
                if !auto
                    || now()
                        >= s["checked"].as_u64().unwrap_or(0)
                            + 3600 * s["hours"].as_u64().unwrap_or(6)
                {
                    check(&mut s)?;
                    if s["prefetch"] == true
                        && !s["available"].is_null()
                        && s["skip"] != s["available"]["id"]
                    {
                        download(&root, &s["available"])?;
                    }
                }
                show = auto && announce(&s, now());
                if show {
                    s["announced"] = s["available"]["id"].clone();
                }
            }
        }
        "download" => {
            download(&root, &s["available"])?;
        }
        "install" => {
            ensure!(
                s["available"]["id"].is_string()
                    && args.get(1).is_some_and(|id| s["available"]["id"] == *id),
                "check and confirm the exact build id first"
            );
            apply(&root, &mut s, false, None)?;
        }
        "local" => apply(
            &root,
            &mut s,
            false,
            Some(args.get(1).context("missing package")?),
        )?,
        "rollback" => apply(&root, &mut s, true, None)?,
        _ => bail!(
            "update status | check | set channel release|preview|main|off|custom OWNER/REPO BRANCH | download | install ID | local FILE | rollback"
        ),
    }
    if op != "status" {
        save(&path, &s)?;
    }
    s["scheduled"] = scheduled;
    s["alert"] = json!(show);
    s["backup"] = json!(!backups(&root)?.is_empty());
    s["version"] = json!(VERSION);
    println!("{s}");
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;

    fn args(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|s| s.to_string()).collect()
    }
    #[test]
    fn channels_do_not_mix() {
        let sha = "a".repeat(40);
        let rows = json!([
 {"tag_name":format!("build-main-{sha}"),"draft":false,"prerelease":true},
 {"tag_name":"v3.0.0","draft":true,"prerelease":false},
 {"tag_name":"v2.0.0-beta.1","draft":false,"prerelease":true},
 {"tag_name":"v1.9.9","draft":false,"prerelease":false}]);
        assert_eq!(
            choose(&rows, "main", "main").unwrap()["tag_name"],
            format!("build-main-{sha}")
        );
        assert!(choose(&rows, "custom", "shop").is_err());
        assert_eq!(
            choose(&rows, "preview", "").unwrap()["tag_name"],
            "v2.0.0-beta.1"
        );
        assert_eq!(choose(&rows, "release", "").unwrap()["tag_name"], "v1.9.9");
        assert!(version("v1.10.0") > version("v1.9.0"));
    }
    #[test]
    fn only_confirmed_sources() {
        let mut s = initial();
        for bad in ["../repo", "https://example.com", "x/y/z", "a/b?"] {
            assert!(configure(&mut s, &args(&["channel", "custom", bad, "main"])).is_err());
        }
        configure(&mut s, &args(&["channel", "custom", "shop/site", "test"])).unwrap();
        assert_eq!(repo(&s).unwrap(), "shop/site");
        s["pending"] = json!({"id":"old"});
        s["available"] = s["pending"].clone();
        configure(&mut s, &args(&["channel", "main"])).unwrap();
        assert!(s["pending"].is_null() && s["available"].is_null());
        assert_eq!(repo(&s).unwrap(), REPO);
        assert!(configure(&mut s, &args(&["hours", "0"])).is_err());
    }
    #[test]
    fn notification_lifecycle() {
        let mut s = initial();
        s["available"] = json!({"id":"one"});
        assert!(announce(&s, 1));
        s["announced"] = json!("one");
        assert!(!announce(&s, 1));
        s["announced"] = Value::Null;
        s["later"] = json!(12);
        assert!(!announce(&s, 11));
        assert!(announce(&s, 12));
        s["skip"] = json!("one");
        assert!(!announce(&s, 13));
        s["available"]["id"] = json!("two");
        assert!(announce(&s, 13));
    }
    #[test]
    fn matching_package_only() {
        assert_eq!(
            platform("linux", "x86_64").unwrap(),
            "herdr-kit-linux-x64.tar.gz"
        );
        assert_eq!(
            platform("macos", "aarch64").unwrap(),
            "herdr-kit-macos-arm64.tar.gz"
        );
        assert_eq!(
            platform("windows", "x86_64").unwrap(),
            "herdr-kit-windows-x64.zip"
        );
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("archive");
        fs::write(&p, b"abc").unwrap();
        let a =
            json!({"digest":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"});
        verified(&a, &p).unwrap();
        fs::write(&p, b"changed").unwrap();
        assert!(verified(&a, &p).is_err());
    }
}
