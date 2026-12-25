//! Herdr of Windows with the agents in WSL: the engine is a Linux program there, the app is not. Paths of the app come as `C:\Users\…`, here they are `/mnt/c/Users/…`.
use anyhow::{Context, Result};
use std::{borrow::Cow, path::{Path, PathBuf}, process::Command, sync::LazyLock};

/// Is this Linux inside Windows?
pub fn is() -> bool {
    static ONCE: LazyLock<bool> = LazyLock::new(|| cfg!(target_os = "linux") && (std::env::var_os("WSL_DISTRO_NAME").is_some() || std::fs::read_to_string("/proc/sys/kernel/osrelease").is_ok_and(|s| s.to_lowercase().contains("microsoft"))));
    *ONCE
}

/// Where the disks of Windows are: `/mnt/`, unless `/etc/wsl.conf` says otherwise.
fn disks() -> &'static str {
    static ONCE: LazyLock<String> = LazyLock::new(|| {
        let own = std::fs::read_to_string("/etc/wsl.conf").ok().and_then(|s| root(&s));
        own.unwrap_or_else(|| "/mnt/".into())
    });
    &ONCE
}
fn root(conf: &str) -> Option<String> {
    let mut inside = false;
    conf.lines().map(str::trim).find_map(|l| {
        if l.starts_with('[') { inside = l == "[automount]"; return None }
        let (k, v) = l.split_once('=')?;
        (inside && k.trim() == "root").then(|| format!("{}/", v.trim().trim_matches('"').trim_end_matches('/')))
    })
}

/// A path here as programs of Windows take it.
pub fn there(path: &Path) -> Result<PathBuf> {
    let o = Command::new("wslpath").arg("-w").arg(std::fs::canonicalize(path)?).output().context("wslpath")?;
    Ok(String::from_utf8_lossy(&o.stdout).trim().into())
}
/// A folder of the person in Windows, by the name of its variable. By its full path: PATH may be without that of Windows.
pub fn folder(var: &str) -> Option<PathBuf> {
    if !is() { return None }
    // UTF-8 for names with other letters, and from a disk of Windows: cmd grumbles about a folder of Linux.
    let o = Command::new(format!("{}c/Windows/System32/cmd.exe", disks())).args(["/d", "/c", &format!("chcp 65001>nul & echo %{var}%")]).current_dir(format!("{}c/", disks())).stdin(std::process::Stdio::null()).output().ok()?;
    let s = String::from_utf8_lossy(&o.stdout).trim().to_owned();
    (!s.is_empty() && !s.contains('%')).then(|| here(&s).into_owned().into())
}

/// A path of Windows as Linux has it; any other stays as it is.
pub fn here(path: &str) -> Cow<'_, str> { if is() { mapped(path, disks()) } else { path.into() } }
fn mapped<'a>(path: &'a str, disks: &str) -> Cow<'a, str> {
    let b = path.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && b.get(2).is_none_or(|c| matches!(c, b'\\' | b'/')) {
        return format!("{disks}{}{}", b[0].to_ascii_lowercase() as char, path[2..].replace('\\', "/")).into();
    }
    // Files of Linux as Windows sees them: \\wsl.localhost\Ubuntu\home\…
    let net = path.replace('\\', "/");
    let mut parts = net.strip_prefix("//").unwrap_or("").splitn(3, '/');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(h), Some(_), rest) if h.eq_ignore_ascii_case("wsl.localhost") || h.eq_ignore_ascii_case("wsl$") => format!("/{}", rest.unwrap_or("")).into(),
        _ => path.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths_of_windows_become_paths_of_linux() {
        for (from, to) in [
            (r"C:\Users\ann\.config\herdr-app", "/mnt/c/Users/ann/.config/herdr-app"), ("d:/work/a b.png", "/mnt/d/work/a b.png"), (r"C:\Users\ann\.config\herdr-app/cache/kit", "/mnt/c/Users/ann/.config/herdr-app/cache/kit"),
            (r"\\wsl.localhost\Ubuntu\home\ann\shop", "/home/ann/shop"), (r"\\wsl$\Ubuntu", "/"), ("//wsl.localhost/Ubuntu/tmp/a", "/tmp/a"),
            ("/home/ann/shop", "/home/ann/shop"), ("c:x", "c:x"), ("//other/share", "//other/share"), ("", ""),
        ] { assert_eq!(mapped(from, "/mnt/"), to, "{from}"); }
    }
    #[test]
    fn disks_may_be_elsewhere() {
        assert_eq!(root("[boot]\nroot = /x\n[automount]\nenabled = true\nroot = \"/disks\"\n"), Some("/disks/".into()));
        assert_eq!(root("[automount]\nroot = /\n").as_deref(), Some("/"));
        assert_eq!(root("[boot]\nsystemd=true\n"), None);
    }
}
