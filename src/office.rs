//! Documents of Word and PowerPoint and notebooks, told in Markdown: their words, tables and pictures, not their look on paper.
use crate::{cache, view::parts};
use anyhow::{Context, Result, bail};
use roxmltree::{Document, Node};
use serde_json::{Value, json};
use std::{collections::HashMap, io::Read, path::{Path, PathBuf}};

/// What a part of a document may take unpacked: a small file can hide gigabytes.
const PART: u64 = 64 << 20;

struct Pack { zip: zip::ZipArchive<std::fs::File>, to: PathBuf }
/// What a part refers to by its id: (address, whether it's outside of the document).
type Links = HashMap<String, (String, bool)>;
impl Pack {
    fn open(p: &Path) -> Result<Self> {
        let f = std::fs::File::open(p).with_context(|| said!("There is no file {0}", p.display()))?;
        Ok(Self { zip: zip::ZipArchive::new(f).context(said!("The document didn't open: it may be protected by a password"))?, to: parts(p)? })
    }
    fn bytes(&mut self, name: &str) -> Option<Vec<u8>> {
        let mut out = Vec::new();
        self.zip.by_name(name).ok()?.take(PART).read_to_end(&mut out).ok()?;
        Some(out)
    }
    fn text(&mut self, name: &str) -> Option<String> { String::from_utf8(self.bytes(name)?).ok() }
    fn links(&mut self, part: &str) -> Links {
        let (dir, name) = part.rsplit_once('/').unwrap_or(("", part));
        let Some(x) = self.text(&format!("{dir}/_rels/{name}.rels")) else { return Links::new() };
        let Ok(d) = Document::parse(&x) else { return Links::new() };
        d.descendants().filter(|n| n.has_tag_name_local("Relationship")).filter_map(|n| {
            let (to, out) = (n.attr("Target")?, n.attr("TargetMode") == Some("External"));
            Some((n.attr("Id")?.to_owned(), (if out { to.to_owned() } else { within(dir, to) }, out)))
        }).collect()
    }
    /// A picture of the document, put where the window can take it.
    fn picture(&mut self, name: &str, about: &str) -> String {
        let end = name.rsplit('.').next().unwrap_or("").to_lowercase();
        if !["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "svg"].contains(&end.as_str()) { return tr!("*(picture {0})*", end) }
        let to = self.to.join(name.replace('/', "-"));
        if !to.exists() { let Some(b) = self.bytes(name) else { return String::new() }; if cache::write(&to, b).is_err() { return String::new() } }
        format!("![{}](<{}>)", plain(about).replace('\n', " "), crate::display_path(&to))
    }
}
fn within(dir: &str, to: &str) -> String {
    if let Some(t) = to.strip_prefix('/') { return t.into() }
    let mut l: Vec<&str> = dir.split('/').filter(|s| !s.is_empty()).collect();
    for s in to.split('/') { match s { ".." => { l.pop(); } "." | "" => {} s => l.push(s) } }
    l.join("/")
}

/// Names without the prefixes the formats put before them.
trait Local<'a> { fn has_tag_name_local(&self, n: &str) -> bool; fn attr(&self, n: &str) -> Option<&'a str>; fn child(&self, n: &str) -> Option<Node<'a, 'a>>; }
impl<'a> Local<'a> for Node<'a, 'a> {
    fn has_tag_name_local(&self, n: &str) -> bool { self.is_element() && self.tag_name().name() == n }
    fn attr(&self, n: &str) -> Option<&'a str> { self.attributes().find(|a| a.name() == n).map(|a| a.value()) }
    fn child(&self, n: &str) -> Option<Node<'a, 'a>> { self.children().find(|c| c.has_tag_name_local(n)) }
}

/// Words that Markdown would take for its own signs.
fn plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() { if "\\`*_[]<>|~$".contains(c) { out.push('\\'); } out.push(c); }
    out
}
/// The same at the start of a line.
fn start(s: String) -> String {
    let digits = s.bytes().take_while(u8::is_ascii_digit).count();
    let mark = s.starts_with(['#', '-', '+', '=']) || digits > 0 && s[digits..].starts_with(['.', ')']);
    if !mark { s } else if digits > 0 { format!("{}\\{}", &s[..digits], &s[digits..]) } else { format!("\\{s}") }
}

#[derive(Clone, Copy, PartialEq, Default)]
struct Look { bold: bool, italic: bool, gone: bool }
/// Pieces of one line; neighbours that look the same become one.
#[derive(Default)]
struct Line(Vec<(String, Look, Option<String>)>);
impl Line {
    fn add(&mut self, s: &str, look: Look, link: Option<&str>) {
        if let Some(l) = self.0.last_mut() && l.1 == look && l.2.as_deref() == link { l.0 += s; } else { self.0.push((s.into(), look, link.map(str::to_owned))); }
    }
    /// Already Markdown: goes as it is.
    fn raw(&mut self, s: String) { if !s.is_empty() { self.0.push((s, Look { bold: true, italic: true, gone: true }, Some(String::new()))); } }
    fn done(self) -> String {
        self.0.into_iter().map(|(s, l, link)| {
            if link.as_deref() == Some("") { return s }
            let body = s.trim();
            if body.is_empty() { return s }
            let (a, b) = (&s[..s.len() - s.trim_start().len()], &s[s.trim_end().len()..]);
            let m = format!("{}{}{}", if l.gone { "~~" } else { "" }, if l.bold { "**" } else { "" }, if l.italic { "*" } else { "" });
            let inner = format!("{m}{}{}", plain(body), m.chars().rev().collect::<String>());
            format!("{a}{}{b}", match link { Some(to) => format!("[{inner}](<{}>)", to.replace(['<', '>', '\n'], "")), None => inner })
        }).collect::<String>().trim().to_owned()
    }
}
/// A table of ready cells; the first row is its head.
fn grid(rows: Vec<Vec<String>>) -> String {
    let wide = rows.iter().map(Vec::len).max().unwrap_or(0);
    if wide == 0 { return String::new() }
    let line = |r: &[String]| format!("| {} |", (0..wide).map(|i| r.get(i).map_or("", |s| s).replace('\n', " ")).collect::<Vec<_>>().join(" | "));
    let mut out = vec![line(&rows[0]), format!("|{}", " --- |".repeat(wide))];
    out.extend(rows[1..].iter().map(|r| line(r)));
    out.join("\n")
}
/// Blocks one under another; items of one list without a gap.
fn page(l: Vec<(bool, String)>) -> String {
    let mut out = String::new();
    let mut was = false;
    for (item, s) in l.into_iter().filter(|x| !x.1.is_empty()) {
        if !out.is_empty() { out += if item && was { "\n" } else { "\n\n" }; }
        out += &s; was = item;
    }
    out
}
fn on(n: Option<Node>, name: &str) -> bool { n.and_then(|p| p.children().find(|c| c.is_element() && c.tag_name().name() == name)).is_some_and(|b| !matches!(b.attributes().find(|a| a.name() == "val").map(|a| a.value()), Some("0" | "false" | "none"))) }

// Word

struct Word { pack: Pack, links: Links, heads: HashMap<String, usize>, marks: HashMap<String, (String, usize)>, lists: HashMap<(String, usize), bool>, counts: HashMap<(String, usize), usize>, notes: HashMap<String, String> }

pub fn document(p: &Path) -> Result<Value> {
    let mut pack = Pack::open(p)?;
    let x = pack.text("word/document.xml").context(said!("This isn't a Word document"))?;
    let d = Document::parse(&x).context(said!("The document is damaged"))?;
    let links = pack.links("word/document.xml");
    let mut w = Word { links, heads: HashMap::new(), marks: HashMap::new(), lists: HashMap::new(), counts: HashMap::new(), notes: HashMap::new(), pack };
    w.styles();
    w.numbers();
    if let Some(x) = w.pack.text("word/footnotes.xml") && let Ok(d) = Document::parse(&x) {
        for n in d.root_element().children().filter(|n| n.has_tag_name_local("footnote") && n.attr("type").is_none()) {
            let l = w.blocks(n);
            if let Some(id) = n.attr("id") { w.notes.insert(id.into(), page(l).replace('\n', " ")); }
        }
    }
    let body = d.root_element().child("body").context(said!("The document is empty"))?;
    let mut l = w.blocks(body);
    let mut notes: Vec<_> = w.notes.into_iter().collect();
    notes.sort_by_key(|n| n.0.parse::<i64>().unwrap_or(0));
    if !notes.is_empty() { l.push((false, "---".into())); l.extend(notes.into_iter().map(|(n, s)| (false, format!("\\[{n}\\] {s}")))); }
    Ok(json!({"page": page(l)}))
}
impl Word {
    /// Which styles are headings, by the level the document gives them.
    fn styles(&mut self) {
        let Some(x) = self.pack.text("word/styles.xml") else { return };
        let Ok(d) = Document::parse(&x) else { return };
        for s in d.descendants().filter(|n| n.has_tag_name_local("style")) {
            let (Some(id), name) = (s.attr("styleId"), s.child("name").and_then(|n| n.attr("val")).unwrap_or("").to_lowercase()) else { continue };
            // A list may be a style of its own.
            if let Some(n) = s.child("pPr").and_then(|p| p.child("numPr")) && let Some(num) = n.child("numId").and_then(|x| x.attr("val")) {
                self.marks.insert(id.into(), (num.into(), n.child("ilvl").and_then(|x| x.attr("val")?.parse().ok()).unwrap_or(0)));
            }
            let level = if name == "title" { Some(1) } else { name.strip_prefix("heading ").and_then(|n| n.parse::<usize>().ok()).or_else(|| s.child("pPr")?.child("outlineLvl")?.attr("val")?.parse::<usize>().ok().map(|n| n + 1)) };
            if let Some(n) = level.filter(|n| (1..=9).contains(n)) { self.heads.insert(id.into(), n.min(6)); }
        }
    }
    /// Which lists are counted, by their number and depth.
    fn numbers(&mut self) {
        let Some(x) = self.pack.text("word/numbering.xml") else { return };
        let Ok(d) = Document::parse(&x) else { return };
        let mut kinds: HashMap<(&str, usize), bool> = HashMap::new();
        for a in d.descendants().filter(|n| n.has_tag_name_local("abstractNum")) {
            for l in a.children().filter(|n| n.has_tag_name_local("lvl")) {
                let fmt = l.child("numFmt").and_then(|n| n.attr("val")).unwrap_or("bullet");
                if let (Some(id), Some(n)) = (a.attr("abstractNumId"), l.attr("ilvl").and_then(|n| n.parse().ok())) { kinds.insert((id, n), !matches!(fmt, "bullet" | "none")); }
            }
        }
        for n in d.descendants().filter(|n| n.has_tag_name_local("num")) {
            let (Some(id), Some(of)) = (n.attr("numId"), n.child("abstractNumId").and_then(|a| a.attr("val"))) else { continue };
            for i in 0..9 { self.lists.insert((id.into(), i), kinds.get(&(of, i)).copied().unwrap_or(false)); }
        }
    }
    fn blocks(&mut self, at: Node) -> Vec<(bool, String)> {
        let mut out = vec![];
        for n in at.children().filter(Node::is_element) {
            match n.tag_name().name() {
                "p" => out.push(self.paragraph(n)),
                "tbl" => out.push((false, self.table(n))),
                "sdt" => if let Some(c) = n.children().find(|c| c.is_element() && c.tag_name().name() == "sdtContent") { out.extend(self.blocks(c)) },
                "ins" | "smartTag" | "customXml" => out.extend(self.blocks(n)),
                _ => {}
            }
        }
        out
    }
    fn paragraph(&mut self, p: Node) -> (bool, String) {
        fn child<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> { n.children().find(|c| c.is_element() && c.tag_name().name() == name) }
        let val = |n: Node, name: &str| child(n, name).and_then(|x| x.attributes().find(|a| a.name() == "val").map(|a| a.value().to_owned()));
        let look = child(p, "pPr");
        let mut line = Line::default();
        self.words(p, None, &mut line);
        let s = line.done();
        if s.is_empty() { return (false, s) }
        let style = look.and_then(|l| val(l, "pStyle"));
        let head = look.and_then(|l| style.as_ref().and_then(|s| self.heads.get(s).copied()).or_else(|| val(l, "outlineLvl")?.parse::<usize>().ok().filter(|n| *n < 6).map(|n| n + 1)));
        if let Some(n) = head { return (false, format!("{} {}", "#".repeat(n), s.replace('\n', " ").replace("**", ""))) }
        let own = look.and_then(|l| child(l, "numPr")).map(|n| (val(n, "numId").unwrap_or_default(), val(n, "ilvl").and_then(|n| n.parse::<usize>().ok()).unwrap_or(0)));
        if let Some((id, deep)) = own.or_else(|| self.marks.get(style.as_ref()?).cloned()) {
            let deep = deep.min(8);
            if id != "0" {
                self.counts.retain(|k, _| k.0 != id || k.1 <= deep);
                let mark = if self.lists.get(&(id.clone(), deep)).copied().unwrap_or(false) { let c = self.counts.entry((id, deep)).or_default(); *c += 1; format!("{c}.") } else { "-".into() };
                return (true, format!("{}{mark} {}", "    ".repeat(deep), s.replace('\n', " ")));
            }
        }
        (false, s.split('\n').map(|l| start(l.to_owned())).collect::<Vec<_>>().join("  \n"))
    }
    fn words(&mut self, at: Node, link: Option<&str>, line: &mut Line) {
        for n in at.children().filter(Node::is_element) {
            let attr = |k: &str| n.attributes().find(|a| a.name() == k).map(|a| a.value().to_owned());
            match n.tag_name().name() {
                "r" => {
                    let look = n.children().find(|c| c.is_element() && c.tag_name().name() == "rPr");
                    let look = Look { bold: on(look, "b"), italic: on(look, "i"), gone: on(look, "strike") };
                    for c in n.children().filter(Node::is_element) {
                        match c.tag_name().name() {
                            "t" => line.add(c.text().unwrap_or(""), look, link),
                            "tab" => line.add(" ", look, link),
                            "br" | "cr" => line.add("\n", Look::default(), None),
                            "noBreakHyphen" => line.add("-", look, link),
                            "footnoteReference" => if let Some(id) = c.attributes().find(|a| a.name() == "id") { line.raw(format!("\\[{}\\]", id.value())) },
                            "drawing" | "pict" | "object" => self.drawing(c, line),
                            "AlternateContent" => if let Some(c) = c.children().find(|c| c.is_element() && c.tag_name().name() == "Choice") { self.drawing(c, line) },
                            _ => {}
                        }
                    }
                }
                "hyperlink" => { let to = attr("id").and_then(|id| self.links.get(&id)).filter(|l| l.1).map(|l| l.0.clone()); self.words(n, to.as_deref().or(link), line); }
                "oMath" | "oMathPara" => { let s: String = n.descendants().filter(|c| c.is_element() && c.tag_name().name() == "t").filter_map(|c| c.text()).collect(); line.add(&s, Look { italic: true, ..Look::default() }, None); }
                "pPr" | "del" | "moveFrom" => {}
                _ => self.words(n, link, line),
            }
        }
    }
    /// Pictures and the words of text boxes.
    fn drawing(&mut self, at: Node, line: &mut Line) {
        if let Some(b) = at.descendants().find(|n| n.is_element() && n.tag_name().name() == "txbxContent") {
            let s = self.blocks(b).into_iter().map(|b| b.1).filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
            if !s.is_empty() { line.raw(format!("\n{s}\n")); }
            return;
        }
        let about = at.descendants().filter(|n| n.is_element() && n.tag_name().name() == "docPr").find_map(|n| n.attributes().find(|a| a.name() == "descr").map(|a| a.value().to_owned())).unwrap_or_default();
        let ids: Vec<String> = at.descendants().filter(|n| n.is_element() && matches!(n.tag_name().name(), "blip" | "imagedata")).filter_map(|n| n.attributes().find(|a| matches!(a.name(), "embed" | "id")).map(|a| a.value().to_owned())).collect();
        for id in ids { if let Some((to, false)) = self.links.get(&id).cloned() { line.raw(self.pack.picture(&to, &about)); } }
    }
    fn table(&mut self, t: Node) -> String {
        let mut rows = vec![];
        for r in t.children().filter(|n| n.is_element() && n.tag_name().name() == "tr") {
            let mut row = vec![];
            for c in r.children().filter(|n| n.is_element() && n.tag_name().name() == "tc") {
                row.push(self.blocks(c).into_iter().map(|b| b.1).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" "));
                let look = c.children().find(|n| n.is_element() && n.tag_name().name() == "tcPr");
                let span = look.and_then(|p| p.children().find(|n| n.is_element() && n.tag_name().name() == "gridSpan")).and_then(|g| g.attributes().find(|a| a.name() == "val").and_then(|a| a.value().parse::<usize>().ok())).unwrap_or(1);
                row.extend((1..span.min(60)).map(|_| String::new()));
            }
            rows.push(row);
        }
        // A frame around words is no table.
        if rows.len() == 1 && rows[0].len() == 1 { return rows.remove(0).remove(0) }
        if rows.is_empty() { String::new() } else { grid(rows) }
    }
}

// PowerPoint

pub fn slides(p: &Path) -> Result<Value> {
    let mut pack = Pack::open(p)?;
    let x = pack.text("ppt/presentation.xml").context(said!("This isn't a presentation"))?;
    let d = Document::parse(&x).context(said!("The presentation is damaged"))?;
    let links = pack.links("ppt/presentation.xml");
    let order: Vec<String> = d.descendants().filter(|n| n.is_element() && n.tag_name().name() == "sldId").filter_map(|n| n.attributes().find(|a| a.name() == "id" && a.namespace().is_some()).and_then(|a| links.get(a.value())).map(|l| l.0.clone())).collect();
    let mut out = vec![];
    for (i, name) in order.iter().enumerate() {
        let Some(x) = pack.text(name) else { continue };
        let Ok(d) = Document::parse(&x) else { continue };
        let links = pack.links(name);
        let (mut title, mut body) = (String::new(), vec![]);
        if let Some(t) = d.descendants().find(|n| n.is_element() && n.tag_name().name() == "spTree") { shapes(&mut pack, &links, t, &mut title, &mut body); }
        if i > 0 { out.push((false, "---".into())); }
        out.push((false, format!("## {}. {}", i + 1, if title.is_empty() { tr!("Slide").into() } else { title.replace('\n', " ") })));
        out.extend(body);
        // What the speaker meant to say.
        if let Some((notes, _)) = links.values().find(|l| l.0.contains("notesSlide")) && let Some(x) = pack.text(notes) && let Ok(d) = Document::parse(&x) {
            let s: Vec<String> = d.descendants().filter(|n| n.is_element() && n.tag_name().name() == "sp" && kind(*n).as_deref() == Some("body")).flat_map(|n| lines(n, &links)).map(|l| l.1).collect();
            if !s.is_empty() { out.push((false, s.iter().map(|l| format!("> {l}")).collect::<Vec<_>>().join("\n>\n"))); }
        }
    }
    if out.is_empty() { bail!(said!("The presentation has no slides")) }
    Ok(json!({"page": page(out)}))
}
/// What place of the slide a shape takes: "title", "body"… None: it stands on its own.
fn kind(n: Node) -> Option<String> {
    let ph = n.children().find(|c| c.is_element() && c.tag_name().name() == "nvSpPr")?.descendants().find(|c| c.is_element() && c.tag_name().name() == "ph")?;
    Some(ph.attributes().find(|a| a.name() == "type").map_or("body", |a| a.value()).to_owned())
}
/// Paragraphs of a shape or a cell, with their depth.
fn lines(n: Node, links: &Links) -> Vec<(usize, String)> {
    n.descendants().filter(|n| n.is_element() && n.tag_name().name() == "p").filter_map(|p| {
        let mut line = Line::default();
        for r in p.children().filter(Node::is_element) {
            match r.tag_name().name() {
                "r" | "fld" => {
                    let look = r.children().find(|c| c.is_element() && c.tag_name().name() == "rPr");
                    let yes = |k: &str| look.and_then(|l| l.attributes().find(|a| a.name() == k).map(|a| a.value() != "0" && a.value() != "noStrike")).unwrap_or(false);
                    let to = look.and_then(|l| l.children().find(|c| c.is_element() && c.tag_name().name() == "hlinkClick")).and_then(|h| h.attributes().find(|a| a.name() == "id")).and_then(|a| links.get(a.value())).filter(|l| l.1);
                    let s: String = r.children().filter(|c| c.is_element() && c.tag_name().name() == "t").filter_map(|c| c.text()).collect();
                    line.add(&s, Look { bold: yes("b"), italic: yes("i"), gone: yes("strike") }, to.map(|l| l.0.as_str()));
                }
                "br" => line.add(" ", Look::default(), None),
                _ => {}
            }
        }
        let deep = p.children().find(|c| c.is_element() && c.tag_name().name() == "pPr").and_then(|c| c.attributes().find(|a| a.name() == "lvl").and_then(|a| a.value().parse().ok())).unwrap_or(0);
        Some((deep, line.done())).filter(|l| !l.1.is_empty())
    }).collect()
}
fn shapes(pack: &mut Pack, links: &Links, at: Node, title: &mut String, out: &mut Vec<(bool, String)>) {
    for n in at.children().filter(Node::is_element) {
        match n.tag_name().name() {
            "sp" => {
                let (k, l) = (kind(n), lines(n, links));
                match k.as_deref() {
                    Some("title" | "ctrTitle") if title.is_empty() => *title = l.into_iter().map(|l| l.1.replace("**", "")).collect::<Vec<_>>().join(" "),
                    Some("sldNum" | "dt" | "ftr" | "hdr") => {}
                    Some("body" | "obj") if l.len() > 1 => { out.push((false, String::new())); out.extend(l.into_iter().map(|(d, s)| (true, format!("{}- {s}", "    ".repeat(d))))); }
                    _ => out.extend(l.into_iter().map(|l| (false, start(l.1)))),
                }
            }
            "pic" => {
                let about = n.descendants().find(|c| c.is_element() && c.tag_name().name() == "cNvPr").and_then(|c| c.attributes().find(|a| a.name() == "descr").map(|a| a.value().to_owned())).unwrap_or_default();
                let id = n.descendants().find(|c| c.is_element() && c.tag_name().name() == "blip").and_then(|b| b.attributes().find(|a| a.name() == "embed").map(|a| a.value().to_owned()));
                if let Some((to, false)) = id.and_then(|id| links.get(&id)) { out.push((false, pack.picture(to, &about))); }
            }
            "graphicFrame" => if let Some(t) = n.descendants().find(|c| c.is_element() && c.tag_name().name() == "tbl") {
                let rows: Vec<Vec<String>> = t.children().filter(|r| r.is_element() && r.tag_name().name() == "tr").map(|r| r.children().filter(|c| c.is_element() && c.tag_name().name() == "tc").map(|c| lines(c, links).into_iter().map(|l| l.1).collect::<Vec<_>>().join(" ")).collect()).collect();
                if !rows.is_empty() { out.push((false, grid(rows))); }
            },
            "grpSp" => shapes(pack, links, n, title, out),
            "AlternateContent" => if let Some(c) = n.children().find(|c| c.is_element() && c.tag_name().name() == "Choice") { shapes(pack, links, c, title, out) },
            _ => {}
        }
    }
}

// Notebooks

fn fence(lang: &str, s: &str) -> String {
    let mut n = 3;
    while s.contains(&"`".repeat(n)) { n += 1; }
    format!("{0}{lang}\n{1}\n{0}", "`".repeat(n), s.trim_end())
}
pub fn notebook(p: &Path) -> Result<Value> {
    let v: Value = serde_json::from_slice(&std::fs::read(p).with_context(|| said!("There is no file {0}", p.display()))?).context(said!("The notebook is damaged"))?;
    let to = parts(p)?;
    // Text comes as lines or in one piece.
    let text = |v: &Value| match v { Value::Array(l) => l.iter().filter_map(Value::as_str).collect::<String>(), v => v.as_str().unwrap_or("").to_owned() };
    let colours = regex::Regex::new("\u{1b}\\[[0-9;]*[A-Za-z]")?;
    let lang = v["metadata"]["kernelspec"]["language"].as_str().or(v["metadata"]["language_info"]["name"].as_str()).unwrap_or("python");
    let mut out = vec![];
    let mut n = 0;
    // Older ones keep their cells in sheets.
    for c in v["cells"].as_array().or(v["worksheets"][0]["cells"].as_array()).context(said!("This isn't a notebook"))? {
        let source = text(if c["source"].is_null() { &c["input"] } else { &c["source"] });
        if c["cell_type"] != "code" { out.push((false, source.trim().to_owned())); continue }
        if !source.trim().is_empty() { out.push((false, fence(lang, &source))); }
        for o in c["outputs"].as_array().into_iter().flatten() {
            let data = if o["data"].is_object() { &o["data"] } else { o };
            let drawn = [("image/png", "png"), ("image/jpeg", "jpg"), ("image/svg+xml", "svg"), ("png", "png")].into_iter().find(|(k, _)| !data[k].is_null()).and_then(|(k, end)| {
                let s = text(&data[k]);
                let bytes = if end == "svg" { s.into_bytes() } else { data_encoding::BASE64.decode(s.split_whitespace().collect::<String>().as_bytes()).ok()? };
                n += 1;
                let f = to.join(format!("{n}.{end}"));
                if !f.exists() { cache::write(&f, bytes).ok()?; }
                Some(format!("![](<{}>)", crate::display_path(&f)))
            });
            let said = if let Some(t) = o["traceback"].as_array() { t.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n") } else { text(if o["text"].is_null() { &data["text/plain"] } else { &o["text"] }) };
            let md = text(&data["text/markdown"]);
            out.push((false, match drawn { Some(d) => d, None if !md.is_empty() => md, None if said.trim().is_empty() => String::new(), None => {
                let said = colours.replace_all(&said, "");
                fence("", &if said.chars().count() > 20_000 { format!("{}\n…", said.chars().take(20_000).collect::<String>()) } else { said.into_owned() })
            } }));
        }
    }
    Ok(json!({"page": page(out)}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    fn pack(d: &tempfile::TempDir, name: &str, files: &[(&str, &str)]) -> PathBuf {
        let p = d.path().join(name);
        let mut z = zip::ZipWriter::new(std::fs::File::create(&p).unwrap());
        for (n, s) in files { z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(s.as_bytes()).unwrap(); }
        z.finish().unwrap();
        p
    }
    const W: &str = "xmlns:w='w' xmlns:r='r' xmlns:a='a' xmlns:wp='wp'";
    #[test]
    fn a_word_document_keeps_its_headings_lists_tables_and_pictures() {
        let d = tempfile::tempdir().unwrap();
        let body = "<w:p><w:pPr><w:pStyle w:val='H'/></w:pPr><w:r><w:t>Отчёт</w:t></w:r></w:p>
            <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Все</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space='preserve'>го </w:t></w:r><w:r><w:t>2*3 и </w:t></w:r><w:hyperlink r:id='l'><w:r><w:t>сайт</w:t></w:r></w:hyperlink><w:del><w:r><w:delText>лишнее</w:delText></w:r></w:del></w:p>
            <w:p><w:pPr><w:numPr><w:ilvl w:val='0'/><w:numId w:val='1'/></w:numPr></w:pPr><w:r><w:t>раз</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val='L'/></w:pPr><w:r><w:t>два</w:t></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>а</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>б|в</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr><w:gridSpan w:val='2'/></w:tcPr><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            <w:p><w:r><w:drawing><wp:docPr descr='Схема'/><a:blip r:embed='p'/></w:drawing></w:r></w:p><w:p><w:r><w:t>1. не список</w:t></w:r></w:p>";
        let p = pack(&d, "a.docx", &[
            ("word/document.xml", &format!("<w:document {W}><w:body>{body}</w:body></w:document>")),
            ("word/styles.xml", &format!("<w:styles {W}><w:style w:styleId='H'><w:name w:val='heading 1'/></w:style><w:style w:styleId='L'><w:name w:val='List Number'/><w:pPr><w:numPr><w:numId w:val='1'/></w:numPr></w:pPr></w:style></w:styles>")),
            ("word/numbering.xml", &format!("<w:numbering {W}><w:abstractNum w:abstractNumId='7'><w:lvl w:ilvl='0'><w:numFmt w:val='decimal'/></w:lvl></w:abstractNum><w:num w:numId='1'><w:abstractNumId w:val='7'/></w:num></w:numbering>")),
            ("word/_rels/document.xml.rels", "<R><Relationship Id='l' Target='https://a.b' TargetMode='External'/><Relationship Id='p' Target='media/i.png'/></R>"),
            ("word/media/i.png", "png"),
        ]);
        let v = document(&p).unwrap();
        let s = v["page"].as_str().unwrap();
        assert!(s.starts_with("# Отчёт\n\n**Всего** 2\\*3 и [сайт](<https://a.b>)\n\n1. раз\n2. два\n\n| а | б\\|в |\n| --- | --- |\n| 1 |  |\n\n![Схема](<"), "{s}");
        assert!(s.ends_with("word-media-i.png>)\n\n1\\. не список"), "{s}");
        let _ = std::fs::remove_dir_all(parts(&p).unwrap());
        assert!(document(&pack(&d, "b.docx", &[("x", "")])).is_err());
    }
    #[test]
    fn slides_come_in_the_order_of_the_show() {
        let d = tempfile::tempdir().unwrap();
        let slide = |t: &str| format!("<p:sld xmlns:p='p' xmlns:a='a'><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type='title'/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>{t}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph idx='1'/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>раз</a:t></a:r></a:p><a:p><a:pPr lvl='1'/><a:r><a:t>два</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>");
        let p = pack(&d, "a.pptx", &[
            ("ppt/presentation.xml", "<p:presentation xmlns:p='p' xmlns:r='r'><p:sldIdLst><p:sldId id='256' r:id='b'/><p:sldId id='257' r:id='a'/></p:sldIdLst></p:presentation>"),
            ("ppt/_rels/presentation.xml.rels", "<R><Relationship Id='a' Target='slides/slide1.xml'/><Relationship Id='b' Target='/ppt/slides/slide2.xml'/></R>"),
            ("ppt/slides/slide1.xml", &slide("Итог")), ("ppt/slides/slide2.xml", &slide("Начало")),
        ]);
        assert_eq!(slides(&p).unwrap()["page"], "## 1. Начало\n\n- раз\n    - два\n\n---\n\n## 2. Итог\n\n- раз\n    - два");
        let _ = std::fs::remove_dir_all(parts(&p).unwrap());
    }
    #[test]
    fn a_notebook_shows_its_code_and_what_it_said() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.ipynb");
        std::fs::write(&p, json!({"metadata": {"kernelspec": {"language": "python"}}, "cells": [
            {"cell_type": "markdown", "source": ["# Анализ\n", "текст"]},
            {"cell_type": "code", "source": "print(1)", "outputs": [{"output_type": "stream", "text": ["1\n"]}, {"output_type": "display_data", "data": {"image/png": "cG5n\n", "text/plain": "<Figure>"}}, {"output_type": "error", "traceback": ["\u{1b}[31mValueError\u{1b}[0m"]}]}]}).to_string()).unwrap();
        let v = notebook(&p).unwrap();
        let s = v["page"].as_str().unwrap();
        assert!(s.starts_with("# Анализ\nтекст\n\n```python\nprint(1)\n```\n\n```\n1\n```\n\n![](<") && s.ends_with("/1.png>)\n\n```\nValueError\n```"), "{s}");
        assert_eq!(std::fs::read(parts(&p).unwrap().join("1.png")).unwrap(), b"png");
        let _ = std::fs::remove_dir_all(parts(&p).unwrap());
    }
}
