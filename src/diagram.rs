//! Mermaid diagrams as pictures: drawn here, without a browser.
use anyhow::{Context, Result, bail};
use mermaid_rs_renderer::{RenderOptions, Theme, render_with_options};
use resvg::{tiny_skia::{Pixmap, Transform}, usvg::{ImageHrefResolver, Options, Tree, fontdb::Database}};
use serde_json::{Value, json};
use std::{hash::{DefaultHasher, Hash, Hasher}, path::Path, sync::{Arc, OnceLock}};

/// Two dots a point: sharp on the screens of today.
const SCALE: f32 = 2.0;
const MAX: usize = 20_000;

/// Draws into `dir` and tells the picture's name and its size in points. `look`: the colours of the app.
pub fn draw(source: &str, look: &Value, dir: &Path) -> Result<Value> {
    // Its time grows much faster than the number of arrows: 800 of them take 20 seconds.
    if source.len() > MAX || source.lines().filter(|l| !l.trim().is_empty()).count() > 300 { bail!(said!("The diagram is too big")) }
    let mut h = DefaultHasher::new();
    (source, look.to_string(), env!("CARGO_PKG_VERSION")).hash(&mut h);
    let name = format!("{:016x}.png", h.finish());
    let to = crate::cache::made(dir, &name, || {
        static FONTS: OnceLock<Arc<Database>> = OnceLock::new();
        let fonts = FONTS.get_or_init(|| { let mut d = Database::new();
            d.load_system_fonts();
            // Linux has other letters than macOS, and words without letters are drawn as nothing.
            let known = |n: &str| d.faces().any(|f| f.families.iter().any(|x| x.0 == n));
            if let Some(n) = ["Helvetica", "Arial", "Liberation Sans", "Noto Sans", "DejaVu Sans", "Inter"].into_iter().find(|n| known(n)) { d.set_sans_serif_family(n); }
            Arc::new(d) }).clone();
        let svg = render_with_options(source, RenderOptions { theme: theme(look), ..Default::default() })?;
        // A diagram may name pictures by path: none is read.
        let shut = ImageHrefResolver { resolve_data: Box::new(|_, _, _| None), resolve_string: Box::new(|_, _| None) };
        let tree = Tree::from_str(&svg, &Options { fontdb: fonts, font_family: "Helvetica".into(), image_href_resolver: shut, ..Default::default() })?;
        let (w, h) = (tree.size().width(), tree.size().height());
        let scale = SCALE.min((24_000_000.0 / (w * h)).sqrt());
        let mut p = Pixmap::new((w * scale).ceil() as u32, (h * scale).ceil() as u32).context(said!("The diagram is empty"))?;
        resvg::render(&tree, Transform::from_scale(scale, scale), &mut p.as_mut());
        Ok(p.encode_png()?)
    })?;
    let (w, h) = size(&to).context(said!("There is no picture"))?;
    Ok(json!({"name": name, "w": w as f32 / SCALE, "h": h as f32 / SCALE}))
}
pub fn size(p: &Path) -> Option<(usize, usize)> {
    if p.extension().is_some_and(|e| e == "svg") {
        let s = Tree::from_data(&std::fs::read(p).ok()?, &Options::default()).ok()?.size();
        return Some((s.width().ceil() as usize, s.height().ceil() as usize));
    }
    imagesize::size(p).ok().map(|s| (s.width, s.height))
}

fn theme(look: &Value) -> Theme {
    let mut t = Theme::mermaid_default();
    let c = |k: &str, d: &str| look[k].as_str().unwrap_or(d).to_owned();
    let (text, line, fill, border, soft, note) = (c("text", "#e6e6e6"), c("line", "#8a8a8a"), c("fill", "#2a2a2a"), c("border", "#4a4a4a"), c("soft", "#222222"), c("note", "#333333"));
    t.font_family = "Helvetica, Arial, sans-serif".into();
    t.font_size = 14.0;
    t.background = "none".into();
    for f in [&mut t.primary_text_color, &mut t.text_color, &mut t.pie_title_text_color, &mut t.pie_legend_text_color, &mut t.git_commit_label_color, &mut t.git_tag_label_color] { *f = text.clone(); }
    for f in [&mut t.primary_color, &mut t.sequence_actor_fill, &mut t.secondary_color, &mut t.tertiary_color, &mut t.sequence_activation_fill, &mut t.git_tag_label_background] { *f = fill.clone(); }
    for f in [&mut t.primary_border_color, &mut t.sequence_actor_border, &mut t.cluster_border, &mut t.sequence_note_border, &mut t.sequence_activation_border, &mut t.git_tag_label_border] { *f = border.clone(); }
    for f in [&mut t.line_color, &mut t.sequence_actor_line] { *f = line.clone(); }
    for f in [&mut t.edge_label_background, &mut t.cluster_background, &mut t.git_commit_label_background, &mut t.pie_stroke_color, &mut t.pie_outer_stroke_color] { *f = soft.clone(); }
    t.sequence_note_fill = note;
    let hues: Vec<&str> = look["hues"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    if !hues.is_empty() {
        for (n, c) in t.pie_colors.iter_mut().enumerate() { *c = hues[n % hues.len()].into(); }
        for (n, c) in t.git_colors.iter_mut().enumerate() { *c = hues[n % hues.len()].into(); }
        t.pie_section_text_color = c("ink", "#ffffff");
        t.pie_opacity = 1.0;
    }
    t
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_diagram_becomes_a_picture_and_a_broken_one_an_error() {
        let d = tempfile::tempdir().unwrap();
        let v = draw("flowchart LR\n A[Привет] --> B{Да?}\n", &json!({}), d.path()).unwrap();
        assert!(v["w"].as_f64().unwrap() > 100.0 && d.path().join(v["name"].as_str().unwrap()).metadata().unwrap().len() > 500);
        assert!(draw("это не схема", &json!({}), d.path()).is_err());
    }
}
