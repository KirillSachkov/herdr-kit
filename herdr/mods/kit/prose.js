// What an agent wrote, as a page: Herdr's Markdown, with our tables and a copy button on code.
import { div } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { langOf, layers } from "./code.js";
import { blocks, definitions, table } from "./markdown.js";
import { codeFont, kindColor } from "./panel.js";
import { blank, coming, copyButton, drawn, shot, shown } from "./ui.js";

// The font Herdr ships for its own text has no bold.
export const FACE = ".SystemUIFont";
const memo = new Map();
/** A picture on its own line that lies on this disk. */
const IMAGE = /^\s*!\[([^\]]*)\]\(<?(?!https?:|data:)([^)>]+\.(?:png|jpe?g|gif|webp))>?(?:\s+"[^"]*")?\)\s*$/i;

/** Text between tables and code stays in one piece, so a selection can run through it. */
function pieces(id, text) {
  const was = memo.get(id);
  if (was?.text === text) return was.list;
  const list = [];
  for (const b of blocks(text)) {
    const kind = b.kind === "table" || b.kind === "code" ? b.kind : IMAGE.test(text.slice(b.start, b.end)) ? "image" : "text", last = list.at(-1);
    if (kind === "text" && last?.kind === "text") last.end = b.end;
    else list.push({ kind, start: b.start, end: b.end });
  }
  const links = definitions(text);
  for (const p of list) { p.source = text.slice(p.start, p.end); if (links && p.kind === "text") p.source += `\n\n${links}`; }
  // Only what is on screen is worth keeping.
  if (memo.size > 400) memo.clear();
  memo.set(id, { text, list });
  return list;
}

const md = (id, source, go) => TextView.markdown(id, source).raw_html(false).selectable(true).on_link_click(go).w_full();

/** While it's written: what is there already in one piece, and the last paragraph, which fades in. Only that one is read anew with every word. */
function growing(id, text) {
  const list = pieces(id, text), last = list.at(-1);
  if (last?.kind !== "text") return list;
  const b = blocks(last.source).filter(b => b.kind !== "table" && b.kind !== "code"), cut = b.at(-1);
  if (!cut || b.length < 2) return [...list.slice(0, -1), { ...last, fresh: last.start }];
  return [...list.slice(0, -1), { ...last, source: last.source.slice(0, cut.start).trimEnd() }, { ...last, source: last.source.slice(cut.start), fresh: last.start + cut.start }];
}

/** `width`: the room it has, for breaking lines of code. `look`: { engine, cwd, show(picture) }, for pictures and diagrams.
 *  `motion`: it's being written, new paragraphs come in softly. */
export function prose(t, id, text, go, width, look, motion) {
  if (motion) return page(t, growing(id, text).map((p, i) => {
    const el = piece(t, p.fresh === undefined ? `${id}-${i}` : `${id}-at-${p.fresh}`, p, go, width, look);
    return p.fresh === undefined ? el : motion.enter(`${id}-${p.fresh}`, el, { rise: 0, how: SLOW });
  }));
  return page(t, pieces(id, text).map((p, i) => piece(t, `${id}-${i}`, p, go, width, look)));
}
const SLOW = { duration: 420, easing: "ease-out" };
const page = (t, kids) => v_flex().w_full().gap(10).font_family(FACE).text_size(14).line_height("22px").text_color(t.foreground).children(kids);
function piece(t, key, p, go, width, look) {
  if (p.kind === "table") return grid(t, key, p.source, go);
  if (p.kind === "image" && look) {
    const [, , path] = IMAGE.exec(p.source), full = path.startsWith("/") ? path : `${look.cwd}/${path.replace(/^\.\//, "")}`, pic = shown(look.engine, full);
    return pic ? shot(t, key, pic, width, 420, () => look.show({ ...pic, path: full })) : coming(full) ? blank(t, key, Math.min(width, 320), 200) : md(key, `[${path}](${path})`, go);
  }
  if (p.kind === "code" && look && /^\s*(`{3,}|~{3,})\s*mermaid\b/.test(p.source)) return diagram(t, key, p.source, width, look);
  if (p.kind === "code") return code(t, key, p.source, width);
  return md(key, p.source, go);
}

/** Painted code, by its text and the room for it. */
const painted = new Map();
function paintedCode(source, width) {
  const key = `${width}\0${source}`, have = painted.get(key);
  if (have) return have;
  const l = source.split("\n"), lang = langOf(`x.${/^\s*(?:`{3,}|~{3,})\s*([\w+-]*)/.exec(l[0])?.[1] || "txt"}`), body = /^\s*(`{3,}|~{3,})\s*$/.test(l.at(-1)) && l.length > 1 ? l.slice(1, -1) : l.slice(1);
  if (painted.size > 300) painted.clear();
  const made = { text: body.join("\n"), layers: layers(body, lang, Math.max(20, Math.floor((width - 28) / 7.55))) };
  painted.set(key, made);
  return made;
}
/** Herdr's own code stays small when the window is zoomed. */
function code(t, id, source, width) {
  const p = paintedCode(source, width);
  return div().id(id).w_full().relative().rounded(10).bg(t.surface).border_1().border_color(t.border).px(13).py(10)
    .child(div().w_full().relative().font_family(codeFont().family).text_size(12.5).line_height("19px").whitespace_nowrap()
      .children(p.layers.map(({ kind, text }, n) => div().when(n > 0, el => el.absolute().top(0).left(0)).text_color(kindColor(t, kind) ?? t.foreground).child(text || " "))))
    .child(div().absolute().top(6).right(6).child(copyButton(t, `${id}-copy`, "Скопировать", p.text)));
}

/** "#rrggbbaa" over another colour: the renderer of diagrams knows no transparency. */
function solid(c, under) {
  const n = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)), a = c.length > 7 ? parseInt(c.slice(7, 9), 16) / 255 : 1, u = n(under);
  return `#${n(c).map((v, i) => Math.round(v * a + u[i] * (1 - a)).toString(16).padStart(2, "0")).join("")}`;
}
/** A Mermaid diagram; its source while it's being written, and when it can't be drawn. */
function diagram(t, id, source, width, look) {
  const l = source.trimEnd().split("\n"), whole = l.length > 2 && /^\s*(`{3,}|~{3,})\s*$/.test(l.at(-1)), body = l.slice(1, whole ? -1 : undefined).join("\n"), bg = solid(t.surface, "#000000"), c = k => solid(t[k], bg);
  const d = whole ? drawn(look.engine, body, { text: c("foreground"), line: c("muted"), fill: c("raised"), border: c("input"), soft: bg, note: c("hover"), ink: bg, hues: ["ansi4", "ansi2", "ansi3", "ansi5", "ansi6", "ansi1"].map(c) }) : null;
  if (!whole || d?.failed) return code(t, id, source, width);
  return h_flex().id(`${id}-box`).w_full().min_h(90).relative().justify_center().items_center().p(16).rounded(10).bg(t.surface).border_1().border_color(t.border)
    .child(d ? shot(t, `${id}-pic`, d, width - 34, 460, () => look.show({ ...d, grow: true })) : div().text_color(t.dim).child("Рисую схему…"))
    .child(div().absolute().top(6).right(6).child(copyButton(t, `${id}-copy`, "Скопировать код схемы", body)));
}

/** What Markdown would read as more than plain words. A cell without it is a plain text: a Markdown view of its own costs ten times more, and a table has a hundred. */
const RICH = /[*_`~[\]<>\\&]|https?:|www\.|^\s*(?:#|[-+]\s|\d+[.)]\s)/;
/** Herdr's own tables break words when the window is zoomed. */
function grid(t, id, source, go) {
  const { rows, align, wide } = table(source);
  return v_flex().id(id).w_full().relative().border_1().border_color(t.border).rounded(9).children(rows.map((r, y) => h_flex().w_full().items_stretch()
    .when(y > 0, el => el.border_t(1).border_color(t.border)).when(y === 0, el => el.font_semibold())
    .children(wide.map((n, x) => div().flex_grow(Math.min(60, Math.max(4, n))).flex_basis(0).min_w(0).px(11).py(6)
      .when(align[x] === "right", el => el.text_right()).when(align[x] === "center", el => el.text_center())
      .children(r[x]?.text ? [RICH.test(r[x].text) ? md(`${id}-${y}-${x}`, r[x].text, go) : div().w_full().child(r[x].text)] : [])))))
    .child(div().absolute().top(5).right(5).rounded(6).bg(t.background).child(copyButton(t, `${id}-copy`, "Скопировать таблицу", source.trim())));
}
