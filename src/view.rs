//! Files that aren't plain text, as something the window can draw: it knows pictures, tables and Markdown, and nothing else.
//! `kind` tells how a file is shown; `show` makes it so. Programs that may be missing (Chrome, ffmpeg, those of macOS) only add to it.
use crate::{cache, office, state_dir, web};
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{hash::{DefaultHasher, Hash, Hasher}, io::Read, path::{Path, PathBuf}, time::Duration};
use tokio::process::Command;

/// Rows of a table that go to the window, and letters in a cell.
const ROWS: usize = 5000;
const CELL: usize = 2000;
/// Two dots a point, as for diagrams.
const SCALE: f32 = 2.0;

pub fn ext(p: &Path) -> String { p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default() }

/// How a file is shown that has no text to edit. None: it's read as text first.
pub fn kind(p: &Path) -> Option<&'static str> {
    Some(match ext(p).as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "ico" | "tif" | "tiff" | "heic" | "heif" | "avif" => "image",
        "pdf" => "pdf",
        "xlsx" | "xlsm" | "xlsb" | "xls" | "ods" => "sheet",
        "docx" | "docm" | "pptx" | "pptm" | "doc" | "rtf" | "odt" => "page",
        "mp4" | "m4v" | "mov" | "webm" | "mkv" | "avi" | "mpg" | "mpeg" | "ogv" | "wmv" | "flv" | "3gp" => "video",
        "mp3" | "wav" | "m4a" | "aac" | "flac" | "ogg" | "opus" | "aif" | "aiff" => "audio",
        "ttf" | "otf" | "ttc" => "font",
        "zip" | "jar" | "tar" | "tgz" | "gz" | "bz2" | "xz" => "archive",
        "sqlite" | "sqlite3" | "db" => "base",
        "key" | "numbers" | "pages" | "psd" | "ppt" => "other",
        _ => return None,
    })
}

/// A name for what is made of a file: another one once the file changes.
fn stamp(p: &Path, more: impl Hash) -> Result<String> {
    let m = std::fs::metadata(p).with_context(|| said!("There is no file {0}", p.display()))?;
    let mut h = DefaultHasher::new();
    (p, m.modified().ok(), m.len(), more, env!("CARGO_PKG_VERSION")).hash(&mut h);
    Ok(format!("{:016x}", h.finish()))
}
/// Where pictures out of documents lie: the window takes them from there like any other.
pub fn parts(p: &Path) -> Result<PathBuf> {
    let all = state_dir().join("view");
    let to = all.join(stamp(p, 0)?);
    if !to.exists() {
        std::fs::create_dir_all(&to)?;
        let old = Duration::from_secs(7 * 86_400);
        for e in std::fs::read_dir(&all)?.flatten() {
            if e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|t| t > old)) { let _ = std::fs::remove_dir_all(e.path()); }
        }
    }
    Ok(to)
}

/// `how`: a word of `kind`, or "player" for video or audio and "sheet" or "page" for a text that has such a look.
/// Told: {tables}, {page}, {pages}, {shots}, {player} or {seconds}. `dir`: Herdr's own folder for pictures.
pub async fn show(path: PathBuf, how: &str, dir: PathBuf) -> Result<Value> {
    async fn off(f: impl FnOnce() -> Result<Value> + Send + 'static) -> Result<Value> { tokio::task::spawn_blocking(f).await.context(said!("Couldn't make sense of the file"))? }
    match (how, ext(&path).as_str()) {
        ("sheet", "csv" | "tsv") => off(move || text_table(&path)).await,
        ("sheet", _) => off(move || book(&path)).await,
        ("page", "doc" | "rtf" | "odt") => {
            // macOS knows these and writes them anew as .docx.
            let to = parts(&path)?.join("as.docx");
            if !to.exists() { run(Command::new("textutil").args(["-convert", "docx", "-output"]).arg(&to).arg(&path), 20).await.context(said!("This format opens only on macOS"))?; }
            off(move || office::document(&to)).await
        }
        ("page", "pptx" | "pptm") => off(move || office::slides(&path)).await,
        ("page", "ipynb") => off(move || office::notebook(&path)).await,
        ("page", _) => off(move || office::document(&path)).await,
        ("pdf", _) => off(move || pdf(&path)).await,
        // One that a browser can play is played; the pictures are for the rest.
        ("player", _) => off(move || Ok(json!({"player": web::player(&path, &dir)?}))).await,
        ("video", _) => video(&path, &dir).await,
        ("audio", _) => Ok(json!({"seconds": seconds(&path).await})),
        ("font", _) => off(move || font(&path, &dir)).await,
        ("archive", "zip" | "jar") => off(move || zipped(&path)).await,
        ("archive", _) => archive(&path).await,
        ("base", _) => match base(&path).await { Ok(v) => Ok(v), Err(_) => quick(&path, &dir).await },
        _ => quick(&path, &dir).await,
    }
}

/// A program that isn't part of the system: an app that wasn't started from a terminal doesn't see where Homebrew puts them.
fn tool(name: &str) -> Command {
    let path = std::env::var_os("PATH").unwrap_or_default();
    Command::new(std::env::split_paths(&path).chain(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from)).map(|d| d.join(name)).find(|p| p.is_file()).unwrap_or(name.into()))
}
/// Runs a program for its output, for so many seconds at most.
async fn run(cmd: &mut Command, limit: u64) -> Result<Vec<u8>> {
    let name = cmd.as_std().get_program().to_string_lossy().into_owned();
    let o = tokio::time::timeout(Duration::from_secs(limit), cmd.stdin(std::process::Stdio::null()).kill_on_drop(true).output()).await.context(said!("took too long"))?;
    let o = o.map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { anyhow::anyhow!(said!("there is no program {0}", name)) } else { e.into() })?;
    if !o.status.success() { bail!("{}", String::from_utf8_lossy(&o.stderr).lines().last().unwrap_or(tr!("it didn't work")).to_owned()) }
    Ok(o.stdout)
}
fn told(to: &Path, scale: f32) -> Result<Value> {
    let (w, h) = crate::diagram::size(to).context(said!("There is no picture"))?;
    Ok(json!({"name": to.file_name().unwrap_or_default().to_string_lossy(), "w": w as f32 / scale, "h": h as f32 / scale}))
}

// Tables

/// Text in whatever letters it was written: (text, the name of the encoding when it isn't UTF-8).
pub fn decode(bytes: &[u8]) -> Option<(String, Option<&'static str>)> {
    if let Some((e, n)) = encoding_rs::Encoding::for_bom(bytes).filter(|(e, _)| *e != encoding_rs::UTF_8) { return Some((e.decode_without_bom_handling(&bytes[n..]).0.into_owned(), Some(e.name()))) }
    if let Ok(s) = std::str::from_utf8(bytes) { return (!s.contains('\0')).then(|| (s.to_owned(), None)) }
    // Letters of old Windows; anything with other signs in it is no text.
    if bytes.iter().any(|b| *b < 9 || (14..32).contains(b) && *b != 27) { return None }
    let (s, e, bad) = encoding_rs::WINDOWS_1251.decode(bytes);
    (!bad).then(|| (s.into_owned(), Some(e.name())))
}

fn cut(s: &str) -> String { match s.char_indices().nth(CELL) { Some((i, _)) => format!("{}…", &s[..i]), None => s.to_owned() } }

/// What stands between the cells: the sign that cuts the first lines into the same number of parts, the more the better.
fn between(text: &str) -> u8 {
    let count = |d: u8| {
        let mut r = csv::ReaderBuilder::new().delimiter(d).has_headers(false).flexible(true).from_reader(text.as_bytes());
        let n: Vec<usize> = r.records().take(20).flatten().map(|r| r.len()).collect();
        let first = n.first().copied().unwrap_or(1);
        if first < 2 { 0 } else { first * n.iter().filter(|x| **x == first).count() }
    };
    b",;\t|".iter().copied().max_by_key(|d| (count(*d), *d == b',')).unwrap_or(b',')
}
fn text_table(p: &Path) -> Result<Value> {
    let mut bytes = Vec::new();
    std::fs::File::open(p).with_context(|| said!("There is no file {0}", p.display()))?.take(200 << 20).read_to_end(&mut bytes)?;
    let (text, _) = decode(&bytes).context(said!("This isn't a table"))?;
    let text = text.trim_start_matches('\u{feff}');
    let d = if ext(p) == "tsv" { b'\t' } else { between(text.get(..text.floor_char_boundary(64 << 10)).unwrap_or(text)) };
    // Tab-separated files are mostly written without any quoting.
    let mut r = csv::ReaderBuilder::new().delimiter(d).has_headers(false).flexible(true).quoting(d != b'\t' || text.contains("\t\"") || text.starts_with('"')).from_reader(text.as_bytes());
    let (mut rows, mut total) = (vec![], 0);
    for rec in r.records().flatten() { total += 1; if rows.len() < ROWS { rows.push(json!(rec.iter().map(cut).collect::<Vec<_>>())); } }
    Ok(json!({"tables": [{"name": "", "rows": rows, "total": total}]}))
}
fn book(p: &Path) -> Result<Value> {
    use calamine::{Data, Reader};
    let mut b = calamine::open_workbook_auto(p).context(said!("Couldn't open the table"))?;
    let mut tables = vec![];
    for name in b.sheet_names().into_iter().take(40) {
        let Ok(range) = b.worksheet_range(&name) else { continue };
        let rows: Vec<Vec<String>> = range.rows().take(ROWS).map(|r| r.iter().take(200).map(|c| match c {
            Data::Empty => String::new(),
            Data::DateTime(d) if d.is_datetime() => { let (y, m, d, h, min, ..) = d.to_ymd_hms_milli(); if h + min == 0 { format!("{y}-{m:02}-{d:02}") } else { format!("{y}-{m:02}-{d:02} {h:02}:{min:02}") } }
            // 0.1 + 0.2 isn't what anyone wants to read.
            Data::Float(f) => { let s = format!("{f:.10}"); s.trim_end_matches('0').trim_end_matches('.').to_owned() }
            c => cut(&c.to_string()),
        }).collect()).collect();
        tables.push(json!({"name": name, "total": range.height(), "rows": rows}));
    }
    if tables.is_empty() { bail!(said!("The workbook has no tables")) }
    Ok(json!({"tables": tables}))
}
fn list(rows: Vec<Value>, total: usize) -> Value {
    let mut all = vec![json!([tr!("File"), tr!("Size")])];
    all.extend(rows);
    json!({"tables": [{"name": "", "rows": all, "total": total + 1}]})
}
fn weight(n: u64) -> String { match n { 0..1024 => tr!("{0} B", n), 1024..1_048_576 => tr!("{0} KB", format!("{:.1}", n as f64 / 1024.0)), _ => tr!("{0} MB", format!("{:.1}", n as f64 / 1_048_576.0)) } }
fn zipped(p: &Path) -> Result<Value> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(p)?).context(said!("Couldn't open the archive"))?;
    let rows = (0..z.len().min(ROWS)).filter_map(|i| { let f = z.by_index_raw(i).ok()?; Some(json!([f.name().ok()?, if f.is_dir() { String::new() } else { weight(f.size()) }])) }).collect();
    Ok(list(rows, z.len()))
}
async fn archive(p: &Path) -> Result<Value> {
    let out = run(Command::new("tar").arg("-tf").arg(p), 20).await.context(said!("Couldn't open the archive"))?;
    let all = String::from_utf8_lossy(&out);
    Ok(list(all.lines().take(ROWS).map(|l| json!([l, ""])).collect(), all.lines().count()))
}
/// The tables of an SQLite file, read by the program every Mac has.
async fn base(p: &Path) -> Result<Value> {
    let ask = async |q: String| -> Result<Vec<serde_json::Map<String, Value>>> {
        let out = run(Command::new("sqlite3").args(["-readonly", "-json"]).arg(p).arg(q), 10).await?;
        Ok(if out.is_empty() { vec![] } else { serde_json::from_slice(&out)? })
    };
    let mut tables = vec![];
    for t in ask("select name from sqlite_master where type in ('table','view') and name not like 'sqlite_%' order by name limit 40".into()).await? {
        let (name, id) = (t["name"].as_str().unwrap_or("").to_owned(), t["name"].as_str().unwrap_or("").replace('"', "\"\""));
        let total = ask(format!("select count(*) as n from \"{id}\"")).await?.first().and_then(|r| r["n"].as_u64()).unwrap_or(0);
        let columns: Vec<String> = ask(format!("select name from pragma_table_info('{}')", name.replace('\'', "''"))).await?.iter().filter_map(|c| Some(c["name"].as_str()?.to_owned())).collect();
        let mut rows = vec![json!(columns)];
        for r in ask(format!("select * from \"{id}\" limit 500")).await? {
            rows.push(columns.iter().map(|c| match &r[c.as_str()] { Value::Null => String::new(), Value::String(s) => cut(s), v => v.to_string() }).collect());
        }
        tables.push(json!({"name": name, "rows": rows, "total": total + 1}));
    }
    if tables.is_empty() { bail!(said!("The database has no tables")) }
    Ok(json!({"tables": tables}))
}

// Pages

fn open_pdf(p: &Path) -> Result<hayro::hayro_syntax::Pdf> {
    use hayro::hayro_syntax::{LoadPdfError, Pdf};
    Pdf::new(std::fs::read(p)?).map_err(|e| anyhow::anyhow!(if matches!(e, LoadPdfError::Decryption(_)) { tr!("The PDF is protected by a password") } else { tr!("Couldn't read the PDF") }))
}
fn pdf(p: &Path) -> Result<Value> {
    let d = open_pdf(p)?;
    let pages: Vec<_> = d.pages().iter().take(3000).map(|p| p.render_dimensions()).collect();
    if pages.is_empty() { bail!(said!("The PDF has no pages")) }
    Ok(json!({"pages": pages}))
}
/// One page, as wide as the window has room for it.
pub fn leaf(p: &Path, n: usize, width: f64, dir: &Path) -> Result<Value> {
    use hayro::{PixmapSettings, RenderCache, RenderSettings, hayro_interpret::InterpreterSettings, vello_cpu::color::palette::css::WHITE};
    let to = cache::made(dir, &format!("{}.png", stamp(p, (n, width as u32))?), || {
        cache::expire(dir, 7);
        let d = open_pdf(p)?;
        let page = d.pages().get(n).context(said!("There is no such page"))?;
        let (w, h) = page.render_dimensions();
        let s = (width as f32 * SCALE / w).min((24_000_000.0 / (w * h)).sqrt());
        let m = hayro::render(page, &RenderCache::new(), &InterpreterSettings::default(), &RenderSettings::default(), &PixmapSettings { x_scale: s, y_scale: s, bg_color: WHITE });
        m.into_png().map_err(|e| anyhow::anyhow!("{e}"))
    })?;
    told(&to, SCALE)
}
fn font(p: &Path, dir: &Path) -> Result<Value> {
    use resvg::{tiny_skia::{Color, Pixmap, Transform}, usvg::{Options, Tree, fontdb::Database}};
    let to = cache::made(dir, &format!("{}.png", stamp(p, 0)?), || {
        let mut fonts = Database::new();
        fonts.load_font_data(std::fs::read(p)?);
        let family = fonts.faces().next().and_then(|f| f.families.first()).context(said!("Couldn't read the font"))?.0.clone();
        let name = family.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;");
        let lines = [(&name[..], 44), ("Съешь же ещё этих мягких французских булок", 26), ("The quick brown fox jumps over the lazy dog", 26), ("АБВГДЕЁЖЗ абвгдеёжз ABCDEFG abcdefg", 26), ("0123456789 ₽ $ € % № «» – … { } [ ] =&gt;", 26)];
        let (mut y, mut body) = (20, String::new());
        for (s, size) in lines { y += size + 22; body += &format!("<text x=\"28\" y=\"{y}\" font-size=\"{size}\">{s}</text>"); }
        let svg = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"720\" height=\"{}\" font-family=\"{name}\">{body}</svg>", y + 34);
        let tree = Tree::from_str(&svg, &Options { font_family: family, fontdb: fonts.into(), ..Default::default() })?;
        let mut m = Pixmap::new((tree.size().width() * SCALE) as u32, (tree.size().height() * SCALE) as u32).context(said!("The font is empty"))?;
        m.fill(Color::WHITE);
        resvg::render(&tree, Transform::from_scale(SCALE, SCALE), &mut m.as_mut());
        Ok(m.encode_png()?)
    })?;
    Ok(json!({"shots": [told(&to, SCALE)?]}))
}

// Sound and film. The window can't play a film: it shows what is in it.

async fn seconds(p: &Path) -> Option<f64> {
    let out = run(tool("ffprobe").args(["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0"]).arg(p), 10).await;
    let out = match out { Ok(o) => o, Err(_) => run(Command::new("mdls").args(["-raw", "-name", "kMDItemDurationSeconds"]).arg(p), 5).await.ok()? };
    String::from_utf8_lossy(&out).trim().parse().ok().filter(|s: &f64| s.is_finite())
}
/// Capture at the instant of the right click, at the resolution of the original video.
pub async fn frame(path: &Path, seconds: f64) -> Result<PathBuf> {
    if kind(path) != Some("video") || !seconds.is_finite() || seconds < 0.0 { bail!(said!("Couldn't get the video frame")) }
    let dir = parts(path)?;
    let ms = (seconds * 1000.0).round() as u64;
    let to = dir.join(format!("frame-{ms}ms.png"));
    if !to.exists() {
        // Seek just before the presentation timestamp. Rounding up can skip the requested frame.
        let seek = (seconds - 0.0005).max(0.0);
        let bytes = run(tool("ffmpeg").args(["-v", "error", "-ss", &format!("{seek:.6}"), "-protocol_whitelist", "file,pipe", "-i"])
            .arg(path).args(["-frames:v", "1", "-an", "-f", "image2pipe", "-c:v", "png", "-"]), 20).await?;
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") { bail!(said!("Couldn't get the video frame")) }
        cache::write(&to, bytes)?;
    }
    Ok(to)
}

async fn video(p: &Path, dir: &Path) -> Result<Value> {
    std::fs::create_dir_all(dir)?;
    let (long, name) = (seconds(p).await, stamp(p, "film")?);
    let mut shots = vec![];
    // The first picture may be black: a moment later there is something to see.
    let at = long.map_or(0.0, |s| (s * 0.1).min(3.0));
    let sheet = long.filter(|s| *s >= 4.0).map(|s| format!("fps={:.6},scale=480:-2,tile=3x4:padding=6:color=black@0", 12.0 / s));
    for (n, start, look) in [("a", at, Some("scale='min(1600,iw)':-2".to_owned())), ("b", 0.0, sheet)] {
        let (Some(look), to) = (look, dir.join(format!("{name}{n}.png"))) else { continue };
        if !to.exists() {
            let part = dir.join(format!("{name}{n}-{}.part.png", uuid::Uuid::new_v4().simple()));
            let made = run(tool("ffmpeg").args(["-v", "error", "-ss", &format!("{start:.2}"), "-i"]).arg(p).args(["-vf", &look, "-frames:v", "1", "-an", "-y"]).arg(&part), 40).await;
            if made.is_err() || std::fs::rename(&part, &to).is_err() { let _ = std::fs::remove_file(&part); continue }
        }
        shots.push(told(&to, 1.0)?);
    }
    if shots.is_empty() && let Ok(v) = quick(p, dir).await { shots = v["shots"].as_array().cloned().unwrap_or_default(); }
    Ok(json!({"shots": shots, "seconds": long}))
}
/// What Quick Look of macOS shows of a file: the first page, a picture of what's in it.
async fn quick(p: &Path, dir: &Path) -> Result<Value> {
    let to = dir.join(format!("{}.png", stamp(p, "quick")?));
    if !to.exists() {
        let out = parts(p)?;
        run(Command::new("qlmanage").args(["-t", "-s", "1600", "-o"]).arg(&out).arg(p), 20).await.context(said!("Nothing here can show this format"))?;
        let made = out.join(format!("{}.png", p.file_name().unwrap_or_default().to_string_lossy()));
        if !made.exists() { bail!(said!("Nothing here can show this format")) }
        cache::write(&to, std::fs::read(&made)?)?;
    }
    Ok(json!({"shots": [told(&to, SCALE)?]}))
}
/// A picture in a format the window doesn't know, made one it does.
pub async fn familiar(p: &Path) -> Result<PathBuf> {
    if !["heic", "heif", "avif"].contains(&ext(p).as_str()) { return Ok(p.into()) }
    let to = parts(p)?.join("as.png");
    if to.exists() { return Ok(to) }
    if run(Command::new("sips").args(["-s", "format", "png"]).arg(p).arg("--out").arg(&to), 20).await.is_err() {
        run(tool("ffmpeg").args(["-v", "error", "-i"]).arg(p).args(["-frames:v", "1", "-y"]).arg(&to), 20).await.context(said!("Nothing here can show this picture"))?;
    }
    Ok(to)
}

static HUSH: tokio::sync::Notify = tokio::sync::Notify::const_new();
pub fn hush() { HUSH.notify_waiters(); }
/// Plays a sound to its end, or until the next one or `hush`.
pub async fn play(p: &Path) -> Result<Value> {
    hush();
    let quiet = HUSH.notified();
    let start = |c: &mut Command| c.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).kill_on_drop(true).spawn();
    // The player of macOS knows the common ones; ffmpeg's knows all.
    let own = if ["mp3", "wav", "m4a", "aac", "flac", "aif", "aiff"].contains(&ext(p).as_str()) { start(Command::new("afplay").arg(p)).ok() } else { None };
    let mut c = match own { Some(c) => c, None => start(tool("ffplay").args(["-v", "error", "-nodisp", "-autoexit"]).arg(p)).context(said!("Nothing to play it with: install ffmpeg"))? };
    tokio::select! { s = c.wait() => if !s?.success() { bail!(said!("Couldn't play the sound")) }, _ = quiet => {} }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn file(d: &tempfile::TempDir, name: &str, bytes: impl AsRef<[u8]>) -> PathBuf { let p = d.path().join(name); std::fs::write(&p, bytes).unwrap(); p }
    #[test]
    fn tables_are_cut_by_the_sign_they_are_written_with() {
        let d = tempfile::tempdir().unwrap();
        let rows = |p: &Path| text_table(p).unwrap()["tables"][0]["rows"].clone();
        assert_eq!(rows(&file(&d, "a.csv", "имя,цена\n\"Чай, чёрный\",\"1,5\"\n")), json!([["имя", "цена"], ["Чай, чёрный", "1,5"]]));
        assert_eq!(rows(&file(&d, "b.csv", "\u{feff}имя;цена\nЧай;1,5\nСок;2,5\n")), json!([["имя", "цена"], ["Чай", "1,5"], ["Сок", "2,5"]]));
        assert_eq!(rows(&file(&d, "c.tsv", "a\tb\n5\" гвоздь\t2\n")), json!([["a", "b"], ["5\" гвоздь", "2"]]));
        let old = encoding_rs::WINDOWS_1251.encode("имя;цена\nЧай;2\n").0.into_owned();
        assert_eq!(rows(&file(&d, "d.csv", old)), json!([["имя", "цена"], ["Чай", "2"]]));
        let v = text_table(&file(&d, "e.csv", "a,b\n".repeat(ROWS + 7))).unwrap();
        assert_eq!((v["tables"][0]["rows"].as_array().unwrap().len(), v["tables"][0]["total"].as_u64()), (ROWS, Some(ROWS as u64 + 7)));
    }
    #[test]
    fn letters_of_old_programs_are_read_and_bytes_are_not() {
        assert_eq!(decode("да".as_bytes()), Some(("да".into(), None)));
        assert_eq!(decode(&encoding_rs::WINDOWS_1251.encode("да").0), Some(("да".into(), Some("windows-1251"))));
        assert_eq!(decode(b"\xff\xfe4\x040\x04"), Some(("да".into(), Some("UTF-16LE"))));
        assert_eq!((decode(b"a\0b"), decode(b"\x7fELF\x02\x01\xff\xff")), (None, None));
    }
    /// The smallest file with two pages, one lying on its side.
    fn paper() -> Vec<u8> {
        let objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Count 2/Kids[3 0 R 4 0 R]>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]/Contents 5 0 R>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>", "<</Length 27>>stream\n1 0 0 rg 0 0 200 300 re f  \nendstream"];
        let (mut s, mut at) = (String::from("%PDF-1.4\n"), vec![]);
        for (i, o) in objs.iter().enumerate() { at.push(s.len()); s += &format!("{} 0 obj{o}endobj\n", i + 1); }
        let x = s.len();
        s += &format!("xref\n0 6\n0000000000 65535 f \n{}trailer<</Size 6/Root 1 0 R>>\nstartxref\n{x}\n%%EOF", at.iter().map(|a| format!("{a:010} 00000 n \n")).collect::<String>());
        s.into_bytes()
    }
    #[test]
    fn a_pdf_tells_its_pages_and_draws_one_as_wide_as_asked() {
        let d = tempfile::tempdir().unwrap();
        let p = file(&d, "a.pdf", paper());
        assert_eq!(pdf(&p).unwrap(), json!({"pages": [[200.0, 300.0], [300.0, 200.0]]}));
        let v = leaf(&p, 0, 400.0, &d.path().join("c")).unwrap();
        assert_eq!((v["w"].as_f64(), v["h"].as_f64()), (Some(400.0), Some(600.0)));
        assert!(leaf(&p, 2, 400.0, &d.path().join("c")).is_err() && pdf(&file(&d, "b.pdf", "нет")).is_err());
    }
    #[test]
    fn a_font_shows_itself() {
        let d = tempfile::tempdir().unwrap();
        let p = std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/herdr/mods/kit/fonts")).unwrap().flatten().map(|e| e.path()).find(|p| kind(p) == Some("font")).unwrap();
        assert_eq!(font(&p, d.path()).unwrap()["shots"][0]["w"], 720.0);
        assert!(font(&file(&d, "x.ttf", "нет"), d.path()).is_err());
    }
    #[tokio::test]
    async fn a_video_frame_keeps_its_size_and_time() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("clip #1.avi");
        assert!(frame(&p, -1.0).await.is_err());
        assert!(frame(&p, f64::NAN).await.is_err());
        if tool("ffmpeg").arg("-version").output().await.is_err() { return }
        run(tool("ffmpeg").args(["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=96x54:rate=16", "-frames:v", "4", "-c:v", "rawvideo", "-threads", "1"]).arg(&p), 10).await.unwrap();
        let first = frame(&p, 0.0).await.unwrap();
        let last = frame(&p, 3.0/16.0).await.unwrap();
        assert_ne!(std::fs::read(&first).unwrap(), std::fs::read(&last).unwrap());
        let pic = imagesize::size(&last).unwrap();
        assert_eq!((pic.width, pic.height), (96, 54));
        assert_eq!(last, frame(&p, 3.0/16.0).await.unwrap());
    }
    #[tokio::test]
    async fn an_archive_lists_what_is_in_it() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir(d.path().join("in")).unwrap();
        std::fs::write(d.path().join("in/a.txt"), "привет").unwrap();
        let to = d.path().join("a.tar.gz");
        assert!(std::process::Command::new("tar").arg("-czf").arg(&to).arg("-C").arg(d.path()).arg("in").status().unwrap().success());
        let v = show(to, "archive", d.path().into()).await.unwrap();
        assert!(v["tables"][0]["rows"].to_string().contains("in/a.txt"));
    }
}
