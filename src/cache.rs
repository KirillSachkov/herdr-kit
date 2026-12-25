//! Files the engine makes: whole or not at all, and gone when nobody needs them.
#[cfg(unix)] use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use anyhow::{Context, Result};
use std::{io::Write, path::{Path, PathBuf}, sync::atomic::{AtomicU64, Ordering}};

/// Writes through a private temp file, so readers never see half a file.
pub fn write(path: &Path, bytes: impl AsRef<[u8]>) -> Result<()> { put(path, bytes, false) }
/// The same for what exists nowhere else: it's on the disk before it takes the place of the last one, so a power cut leaves one of them.
pub fn write_down(path: &Path, bytes: impl AsRef<[u8]>) -> Result<()> { put(path, bytes, true) }
fn put(path: &Path, bytes: impl AsRef<[u8]>, down: bool) -> Result<()> {
    std::fs::create_dir_all(path.parent().context("no parent")?)?;
    // Its own name for each: agents that finish together save at the same moment.
    static N: AtomicU64 = AtomicU64::new(0);
    let tmp = path.with_extension(format!("tmp{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    let mut options = std::fs::OpenOptions::new();
    #[cfg(unix)] options.mode(0o600);
    let done = options.write(true).create(true).truncate(true).open(&tmp).and_then(|mut f| {
        f.write_all(bytes.as_ref())?;
        if down { f.sync_data() } else { Ok(()) }
    }).and_then(|_| std::fs::rename(&tmp, path));
    if done.is_err() { let _ = std::fs::remove_file(&tmp); }
    Ok(done?)
}
/// A file named after what is in it, made only if it isn't there yet.
pub fn made(dir: &Path, name: &str, make: impl FnOnce() -> Result<Vec<u8>>) -> Result<PathBuf> {
    let to = dir.join(name);
    if !to.exists() { write(&to, make()?)?; }
    Ok(to)
}
/// Removes what was put here longer ago than `days`.
pub fn expire(dir: &Path, days: i64) {
    let now = std::time::UNIX_EPOCH.elapsed().map_or(0, |d| d.as_secs() as i64);
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        // The change of the entry, not of the content: a link to an old file is new.
        #[cfg(unix)]
        if e.metadata().is_ok_and(|m| m.is_file() && now - m.ctime() > days * 86_400) { let _ = std::fs::remove_file(e.path()); }
        #[cfg(windows)]
        if e.metadata().is_ok_and(|m| m.is_file() && now - m.modified().ok().and_then(|t|t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(now,|d|d.as_secs() as i64) > days * 86_400) { let _ = std::fs::remove_file(e.path()); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn made_once_and_nothing_is_left_of_a_failure() {
        let d = tempfile::tempdir().unwrap();
        assert!(made(d.path(), "a", || anyhow::bail!("no")).is_err() && !d.path().join("a").exists());
        made(d.path(), "a", || Ok(b"1".into())).unwrap();
        assert_eq!(std::fs::read(made(d.path(), "a", || panic!("made twice")).unwrap()).unwrap(), b"1");
        std::fs::create_dir(d.path().join("taken")).unwrap();
        assert!(write(&d.path().join("taken"), "x").is_err());
        let mut left: Vec<_> = std::fs::read_dir(d.path()).unwrap().flatten().map(|e| e.file_name()).collect();
        left.sort();
        assert_eq!(left, ["a", "taken"]);
        expire(d.path(), 1);
        assert!(d.path().join("a").exists());
        expire(d.path(), -1);
        assert!(!d.path().join("a").exists() && d.path().join("taken").is_dir());
    }
}
