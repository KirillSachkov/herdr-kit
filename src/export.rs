//! Actions on a file the person can see. A copy on disk keeps the original bytes,
//! a file on the clipboard keeps its path, and a copied picture is an image.
use crate::{home, web, windows};
use anyhow::{Context, Result, bail};
use std::{fs::{self, File, OpenOptions}, io::{self, ErrorKind}, path::{Path, PathBuf}, process::Stdio};
use tokio::{io::AsyncWriteExt, process::Command};

pub fn downloads() -> PathBuf {
    if let Some(dir) = windows::folder("USERPROFILE") { return dir.join("Downloads") }
    if cfg!(target_os = "linux") && let Ok(o) = std::process::Command::new("xdg-user-dir").arg("DOWNLOAD").output()
        && o.status.success() && let Ok(s) = std::str::from_utf8(&o.stdout) && Path::new(s.trim()).is_absolute() {
        return s.trim().into()
    }
    home().join("Downloads")
}

/// Never open an existing destination for writing, even if a second click or a symlink beats us to it.
pub fn save(path: &Path, folder: Option<&Path>, as_name: Option<&str>) -> Result<PathBuf> {
    if !path.is_file() { bail!(said!("Only a regular file can be saved here")) }
    let copy = match as_name {
        Some(s) if s.trim().is_empty() || matches!(s, "." | "..") || s.contains(['/', '\\']) || s.chars().any(char::is_control) || (cfg!(windows) || windows::is()) && s.contains(':') => bail!(said!("Enter a file name without a path")),
        Some(s) => Path::new(s),
        None => path,
    };
    let mut source = File::open(path)?;
    let dir = match folder {
        Some(dir) => dir.to_owned(),
        None => { let to = downloads(); fs::create_dir_all(&to)?; to }
    };
    let name = copy.file_name().context("missing file name")?;
    let stem = copy.file_stem().unwrap_or(name);
    let mut out = OpenOptions::new();
    out.write(true).create_new(true);
    #[cfg(unix)] { use std::os::unix::fs::OpenOptionsExt; out.mode(0o600); }
    for n in 0..10_000 {
        let to = if n == 0 { dir.join(name) } else {
            let mut next = stem.to_owned();
            next.push(format!(" ({n})"));
            if let Some(ext) = copy.extension() { next.push("."); next.push(ext); }
            dir.join(next)
        };
        let mut dest = match out.open(&to) {
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            r => r?,
        };
        // A movie can be much larger than memory. Leave no partial copy after a failed write.
        if let Err(e) = io::copy(&mut source, &mut dest).and_then(|_| dest.sync_all()) {
            drop(dest);
            let _ = fs::remove_file(to);
            return Err(e.into())
        }
        return Ok(to)
    }
    bail!(said!("There are too many copies of this file"))
}

// A separate pasteboard is used in tests. Put the file URL OR the full-size image on it:
// a messenger often prefers the file to the pixels if both are offered.
const MAC: &str = r#"
ObjC.import('AppKit');
function run([path, image, board]) {
  const p = board ? $.NSPasteboard.pasteboardWithName(board) : $.NSPasteboard.generalPasteboard;
  if (!image) {
    p.clearContents;
    if (!p.writeObjects($([$.NSURL.fileURLWithPath(path)]))) throw new Error('NSPasteboard');
    return;
  }
  const data = $.NSData.dataWithContentsOfFile(path);
  if (data.isNil()) throw new Error('PNG');
  p.clearContents;
  if (!p.setDataForType(data, 'public.png')) throw new Error('NSPasteboard');
}"#;

const WIN: &str = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$path = 'PATH'
if ('IMAGE') {
  $pic = [Drawing.Image]::FromFile($path)
  try { [Windows.Forms.Clipboard]::SetImage($pic) } finally { $pic.Dispose() }
} else {
  $files = New-Object Collections.Specialized.StringCollection
  [void]$files.Add($path)
  [Windows.Forms.Clipboard]::SetFileDropList($files)
}"#;

pub async fn copy(path: &Path, image: bool, board: &str) -> Result<()> {
    let path = std::path::absolute(path)?;
    let m = tokio::fs::metadata(&path).await?;
    if !(m.is_file() || !image && m.is_dir()) { bail!(said!("This isn't a file: {0}", path.display())) }
    let path = if image {
        let path = crate::view::familiar(&path).await?;
        tokio::task::spawn_blocking(move || clipboard_image(&path)).await?.context(said!("Couldn't convert the picture to PNG"))?
    } else { path };
    let flag = if image { "1" } else { "" };
    let o = if cfg!(target_os = "macos") {
        Command::new("osascript").args(["-l", "JavaScript", "-e", MAC]).arg(&path).args([flag, board]).output().await?
    } else if cfg!(windows) || windows::is() {
        let path = if windows::is() { windows::there(&path)? } else { path };
        let script = WIN.replace("IMAGE", flag).replace("PATH", &path.to_string_lossy().replace('\'', "''"));
        Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-STA", "-Command", &script]).output().await?
    } else {
        let (kind, bytes) = if image { ("image/png", tokio::fs::read(&path).await?) }
            else { ("text/uri-list", format!("{}\r\n", web::address(&path.to_string_lossy())?).into_bytes()) };
        let mut child = crate::attach::selection(kind, true).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
        // Clipboard managers can fork and retain their output handles.
        child.stdin.take().context("stdin")?.write_all(&bytes).await?;
        child.wait_with_output().await?
    };
    if !o.status.success() { bail!("{}", String::from_utf8_lossy(&o.stderr).trim().to_owned()) }
    Ok(())
}

/// All three clipboards get the same pixels. Keep a PNG as-is, including its colour profile.
fn clipboard_image(path: &Path) -> Result<PathBuf> {
    if crate::view::ext(path) == "png" && image::ImageReader::open(path)?.with_guessed_format()?.format() == Some(image::ImageFormat::Png)
        && imagesize::size(path).is_ok() {
        return Ok(path.to_owned())
    }
    crate::cache::made(&crate::view::parts(path)?, "clipboard.png", || png(path))
}

/// Rasterise a vector at its natural size. Only inline resources can be part of a copied SVG.
fn png(path: &Path) -> Result<Vec<u8>> {
    use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
    use resvg::{tiny_skia::{Pixmap, Transform}, usvg::{ImageHrefResolver, Options, Tree}};
    const PIXELS: u64 = 64_000_000;
    if crate::view::ext(path) == "svg" {
        let mut options = Options { image_href_resolver: ImageHrefResolver { resolve_string: Box::new(|_, _| None), ..Default::default() }, ..Default::default() };
        options.fontdb_mut().load_system_fonts();
        let tree = Tree::from_data(&fs::read(path)?, &options)?;
        let size = tree.size().to_int_size();
        if u64::from(size.width()) * u64::from(size.height()) > PIXELS { bail!("SVG too large") }
        let mut pic = Pixmap::new(size.width(), size.height()).context("SVG")?;
        resvg::render(&tree, Transform::identity(), &mut pic.as_mut());
        return Ok(pic.encode_png()?)
    }
    let mut dec = ImageReader::open(path)?.with_guessed_format()?.into_decoder()?;
    let (w, h) = dec.dimensions();
    if u64::from(w) * u64::from(h) > PIXELS { bail!("image too large") }
    let orientation = dec.orientation()?;
    let mut pic = DynamicImage::from_decoder(dec)?;
    pic.apply_orientation(orientation);
    let mut bytes = io::Cursor::new(Vec::new());
    pic.write_to(&mut bytes, ImageFormat::Png)?;
    Ok(bytes.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn copied_pixels_use_the_original_size_and_keep_transparency() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("shop.svg");
        fs::write(&path, r#"<svg xmlns="http://www.w3.org/2000/svg" width="13" height="9"><rect width="7" height="4" fill="red"/></svg>"#).unwrap();
        let pic = image::load_from_memory(&png(&path).unwrap()).unwrap().to_rgba8();
        assert_eq!(pic.dimensions(), (13, 9));
        assert_eq!(pic[(0, 0)].0, [255, 0, 0, 255]);
        assert_eq!(pic[(9, 8)].0, [0; 4]);
        for ext in ["webp", "bmp", "gif", "ico", "tiff"] {
            let path = temp.path().join(format!("site.{ext}"));
            pic.save(&path).unwrap();
            let out = image::load_from_memory(&png(&path).unwrap()).unwrap().to_rgba8();
            assert_eq!(out.dimensions(), (13, 9), "{ext}");
            assert_eq!(out[(0, 0)].0, [255, 0, 0, 255], "{ext}");
        }
        let jpg = temp.path().join("site.jpg");
        image::DynamicImage::ImageRgba8(pic).into_rgb8().save(&jpg).unwrap();
        assert_eq!(image::load_from_memory(&png(&jpg).unwrap()).unwrap().width(), 13);
        let renamed = temp.path().join("photo.png");
        fs::copy(&jpg, &renamed).unwrap();
        let data = fs::read(clipboard_image(&renamed).unwrap()).unwrap();
        assert_eq!(image::guess_format(&data).unwrap(), image::ImageFormat::Png);
        fs::write(&path, "broken").unwrap();
        assert!(png(&path).is_err());
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn paste_a_file_or_its_pixels_on_a_private_pasteboard() {
        let board = format!("kit-test-{}", uuid::Uuid::new_v4().simple());
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap();
        let note = dir.join("A note #2.txt");
        let pic = dir.join("shop.png");
        fs::write(&note, "notes").unwrap();
        let bytes = resvg::tiny_skia::Pixmap::new(7, 9).unwrap().encode_png().unwrap();
        fs::write(&pic, &bytes).unwrap();
        for path in [&dir, &note, &pic] {
            copy(path, false, &board).await.unwrap();
            assert_eq!(crate::attach::clipboard(&board).await.unwrap(), serde_json::json!([path]));
        }
        copy(&pic, true, &board).await.unwrap();
        let paste = crate::attach::clipboard(&board).await.unwrap();
        let pasted = Path::new(paste[0].as_str().unwrap());
        assert_ne!(pasted, pic);
        assert_eq!(fs::read(pasted).unwrap(), bytes);
        fs::remove_file(pasted).unwrap();
        assert!(copy(&dir, true, &board).await.is_err());
        assert!(copy(&dir.join("gone"), false, &board).await.is_err());
    }

    #[test]
    fn saving_twice_never_replaces_anything_even_in_the_source_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        for (name, stem, ext) in [("A #1.tar.gz", "A #1.tar", ".gz"), (".env", ".env", ""), ("shop", "shop", "")] {
            let file = dir.join(name);
            fs::write(&file, [0, 255, 0, 1]).unwrap();
            let first = dir.join(format!("{stem} (1){ext}"));
            fs::write(&first, "mine").unwrap();
            let saved = save(&file, Some(dir), None).unwrap();
            assert_eq!(saved, dir.join(format!("{stem} (2){ext}")));
            assert_eq!(fs::read(saved).unwrap(), [0, 255, 0, 1]);
            assert_eq!(fs::read(&first).unwrap(), b"mine");
        }
        assert!(save(dir, Some(dir), None).is_err());
        assert!(save(&dir.join("gone"), Some(dir), None).is_err());
    }
    #[test]
    fn a_new_name_is_one_component_and_does_not_replace_an_existing_copy() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("a.png");
        fs::write(&file, b"photo").unwrap();
        let save_as = |name| save(&file, Some(tmp.path()), Some(name));
        for bad in ["", " ", ".", "..", "../x", "/tmp/b", r"..\b", "a\nb"] { assert!(save_as(bad).is_err()); }
        let name = "Shop #1.png";
        assert_eq!(save_as(name).unwrap(), tmp.path().join(name));
        assert_eq!(save_as(name).unwrap(), tmp.path().join("Shop #1 (1).png"));
        assert_eq!(fs::read(tmp.path().join(name)).unwrap(), b"photo");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_cannot_trick_a_save_into_overwriting_a_file() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("notes.md");
        let dir = tmp.path().join("shop");
        fs::create_dir(&dir).unwrap();
        fs::write(&file, "notes").unwrap();
        let mine = tmp.path().join("keep");
        fs::write(&mine, "mine").unwrap();
        std::os::unix::fs::symlink(&mine, dir.join("notes.md")).unwrap();
        assert_eq!(save(&file, Some(&dir), None).unwrap(), dir.join("notes (1).md"));
        assert_eq!(fs::read(mine).unwrap(), b"mine");
    }
}
