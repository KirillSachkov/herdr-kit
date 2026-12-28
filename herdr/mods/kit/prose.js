// What an agent wrote, as a page: Herdr's Markdown, with our tables and a copy button on code.
import { div } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { action } from "./comments.js";
import { langOf, layers } from "./code.js";
import { T } from "./lang.js";
import { blocks, cited, definitions, linkPaths, pictures, spaceUnder, table } from "./markdown.js";
import { extendWord, wordRows } from "./selection.js";
import { codeFont, face } from "./font.js";
import { kindColor } from "./panel.js";
import { VISUAL, read } from "./spec.js";
import { fileURL } from "./actions.js";
import { pictureFile, thumbnail } from "./file-tools.js";
import { leads, resolve } from "./talk.js";
import { blank, copyButton, drawn, lost, shown } from "./ui.js";

const memo = new Map();
/** Text between tables and code stays in one piece, so a selection can run through it. */
function pieces(id, text) {
  const was = memo.get(id);
  if (was?.text === text) return was.list;
  const list = [];
  for (const b of blocks(text)) {
    const kind = b.kind === "table" || b.kind === "code" ? b.kind : pictures(text.slice(b.start, b.end)) ? "image" : "text", last = list.at(-1);
    if (kind === "text" && last?.kind === "text") last.end = b.end;
    else list.push({ kind, start: b.start, end: b.end });
  }
  const links = definitions(text);
  for (const p of list) { p.body = p.source = text.slice(p.start, p.end); if (links && p.kind === "text") { p.links = `\n\n${links}`; p.source += p.links; } }
  // Only what is on screen is worth keeping.
  if (memo.size > 400) memo.clear();
  memo.set(id, { text, list });
  return list;
}

/** Markdown with the paths in it as links. The words stay the same, so views and their places are counted by the source. */
const said = (look, menu) => (id, source, go) => {
  const text = look?.link ? look.link(source) : linkPaths(source, () => null);
  const view = md(id, text, go);
  return menu ? selectable(view, menu, id, text) : view;
};
const md = (id, source, go) => TextView.markdown(id, source).raw_html(false).selectable(true).on_link_click(go).w_full();

// Herdr 0.1.21 holds a double-click on the first word until release. Let GPUI
// lay out word targets in the same font only while that button is held.
function selectable(view, menu, id, source) {
  const { selections, item, color } = menu, s = selections.parts.get(id);
  let outside;
  const wrap = div().id(`${id}-words`).relative().w_full().key_context("KitMessage")
    .on_mouse_down("left", (e, cx) => {
      selections.begin(id, e);
      if (s?.extended) cx.notify();
    })
    .on_window_mouse_up("left", (e, cx) => {
      outside?.(e, cx);
      if (selections.release(id)) cx.notify();
    });
  view.on_selection_change((selection, cx) => {
    if (selection?.text) menu.pause?.();
    if (selections.report(id, item, selection, source) || s?.extended) cx.notify();
  });
  if (s?.extended) {
    if (s.start < s.anchor.start) view.highlight_range(s.start, s.anchor.start, color);
    if (s.end > s.anchor.end) view.highlight_range(s.anchor.end, s.end, color);
  }
  wrap.child(view);
  if (!s?.rows?.length) return wrap;
  const { rows, press } = s;
  const move = (word, e, cx) => {
    if (s.last === word || selections.parts.get(id) !== s) return;
    if (!s.extended && Math.hypot(e.position.x - press.x, e.position.y - press.y) < 5) return;
    s.last = word;
    Object.assign(s, extendWord(s.anchor, word, rows), { extended: true });
    cx.notify();
  };
  outside = (e, cx) => {
    if (e.local_position?.y < 0) move(rows[0].words[0], e, cx);
    if (e.local_position?.y >= e.bounds?.height) move(rows.at(-1).words.at(-1), e, cx);
  };
  wrap.on_window_mouse_move((e, cx) => { if (e.pressed_button === "left") outside(e, cx); });
  const target = (word, last) => div().flex_none().when(last, el => el.flex_grow_1()).whitespace_nowrap().h(22)
    .child((word.space ? " " : "") + word.text)
    .on_mouse_move((e, cx) => { if (e.pressed_button === "left") move(word, e, cx); })
    .on_mouse_up("left", (e, cx) => move(word, e, cx));
  return wrap.child(v_flex().absolute().top(0).left(0).w_full().opacity(0).children(rows.map(row =>
    h_flex().w_full().flex_wrap().mt(row.gap).pl(row.kind === "quote" ? 14 : row.kind === "item" ? 22 : 0)
      .children(row.words.map((word, j) => target(word, j === row.words.length - 1))))));
}

/** Text that is written before the person's eyes, by its place: `done` letters of it stand in one view, `front`, what comes after them in a view for each paragraph. */
const flows = new Map();
/** READ: how long Herdr may take to read a text, in milliseconds. FEW: paragraphs worth putting together while more of them come. */
const READ = 150, FEW = 4;
/** Paragraphs with their places; a list is one, its items stand closer. */
function paragraphs(text) {
  const out = [];
  for (const b of blocks(text)) if (b.kind === "item" && out.at(-1)?.kind === "item") out.at(-1).end = b.end; else out.push({ kind: b.kind, start: b.start, end: b.end });
  return out;
}
/** Herdr reads Markdown beside the drawing: given new words, a view shows the old ones for one more frame, and a new view shows nothing. So a paragraph that is finished stays in its own view,
 *  and they are put together out of sight; the whole takes their place once it's read. In one piece a selection runs through all of it. */
function flow(key, p, go, motion, live, look, menu) {
  const md = said(look, menu);
  let s = flows.get(key);
  const { body, links = "" } = p, now = Date.now(), all = from => paragraphs(body.slice(from)).map(b => ({ start: b.start + from, end: b.end + from }));
  if (s && !body.startsWith(s.head)) { flows.delete(key); s = null; }
  if (!s) {
    if (!live) return md(key, p.source, go);
    if (flows.size > 200) flows.delete(flows.keys().next().value);
    s = { front: 0, done: all(0).at(-1)?.start ?? 0, next: null, born: new Map() };
    s.head = body.slice(0, s.done);
    flows.set(key, s);
  }
  if (s.next && now - s.next.at >= READ) { s.front = 1 - s.front; s.done = s.next.to; s.head = body.slice(0, s.done); s.next = null; }
  const rest = all(s.done);
  for (const b of rest) if (!s.born.has(b.start)) s.born.set(b.start, now);
  if (!s.next && rest.length) {
    const wet = rest.findIndex((b, i) => live && i === rest.length - 1 || now - s.born.get(b.start) < SLOW.duration + 80), dry = wet < 0 ? rest.length : wet;
    if (live ? dry >= FEW : dry === rest.length) s.next = { to: rest[dry]?.start ?? body.length, at: now };
  }
  // Looks again by itself when there's something to wait for.
  if ((s.next || !live && rest.length) && !s.waits) { s.waits = true; motion.after(s.next ? READ + 10 : SLOW.duration, () => { s.waits = false; }); }
  const whole = (n, to) => div().id(`${key}-whole-${n}`).w_full().child(md(`${key}-f${n}`, body.slice(0, to).trimEnd() + links, go));
  // As far apart as they'll be in one piece: nothing moves when they are put together.
  const space = b => b.start ? spaceUnder(body.slice(0, b.start), body.slice(b.start, b.end)) : 0;
  return v_flex().id(`${key}-flow`).w_full().relative().children([
    ...(s.done ? [whole(s.front, s.done)] : []),
    ...rest.map(b => motion.enter(`${key}-${b.start}`, md(`${key}-at-${b.start}`, body.slice(b.start, b.end) + links, go), { rise: 0, how: SLOW, place: x => x.w_full().mt(space(b)) })),
    ...(s.next ? [whole(1 - s.front, s.next.to).absolute().top(0).left(0).opacity(0)] : []),
  ]);
}

/** `width`: the room it has, for breaking lines of code. `look`: { engine, cwd, show(picture), visual(key, source, width), say(text) }, for pictures, diagrams and visuals.
 *  `menu`: the chat handles a right click and the selection inside a message.
 *  `motion`: of a view where text may be written live; `live`: it's being written now, new paragraphs come in softly. */
export function prose(t, id, text, go, width, look, { motion, live = false, menu } = {}) {
  text = cited(text);
  const list = pieces(id, text);
  const el = page(t, list.map((p, i) => p.kind === "text" && motion ? flow(`${id}-${i}`, p, go, motion, live && i === list.length - 1, look, menu) : piece(t, `${id}-${i}`, p, go, width, look, menu)));
  return menu ? el.id(`${id}-message`).on_mouse_up("right", (_e, cx) => menu.open(cx)) : el;
}
const SLOW = { duration: 420, easing: "ease-out" };
const page = (t, kids) => v_flex().w_full().gap(10).font_family(face()).text_size(14).line_height("22px").text_color(t.foreground).children(kids);
function piece(t, key, p, go, width, look, menu) {
  if (p.kind === "table") return grid(t, key, p.source, go, width, look, menu);
  if (p.kind === "image" && look) return mixed(t, key, pictures(p.source), width, 420, look, (id, x) => said(look, menu)(id, x.text, go));
  if (p.kind === "code" && look && /^\s*(`{3,}|~{3,})\s*mermaid\b/.test(p.source)) return diagram(t, key, p.source, width, look);
  if (p.kind === "code" && look?.visual && VISUAL.test(p.source)) return visual(t, key, p.source, width, look);
  if (p.kind === "code") return code(t, key, p.source, width, menu);
  return said(look, menu)(key, p.source, go);
}

/** Words and pictures of one text, one under another; pictures that go one after another stand side by side. `say` draws the words. */
export function mixed(t, key, list, width, tall, look, say) {
  const rows = [];
  for (const x of list) if (x.pic && rows.at(-1)?.[0].pic) rows.at(-1).push(x); else rows.push([x]);
  // Whole pixels: a hair too wide, the last one would go under the rest.
  const share = n => n < 2 ? width : Math.floor((width - 8 * (Math.min(n, width < 480 ? 2 : 3) - 1)) / Math.min(n, width < 480 ? 2 : 3)) - 1;
  return v_flex().w_full().gap(8).children(rows.map((r, i) => r[0].pic ? h_flex().w_full().flex_wrap().items_start().gap(8).children(r.map((x, k) => drawing(t, `${key}-${i}-${k}`, x, share(r.length), tall, look))) : say(`${key}-${i}`, r[0])));
}
function drawing(t, key, x, width, tall, look) {
  const full = resolve(look.cwd, x.pic), pic = shown(look.engine, full, look.at), room = Math.min(width, x.wide ?? width);
  if (pic) {
    const to = x.link && leads(x.link);
    const link = to?.path ? fileURL(resolve(look.cwd, to.path), to.suffix || (to.line ? "#L" + to.line : "")) : to?.page ?? to?.out;
    return thumbnail(t, key, pic, room, tall, cx => link && look.go ? look.go(x.link, cx) : look.show({ ...pic, path: full }), { path: full, root: look.root, backTo: look.backTo, link });
  }
  return lost(full, look.at) ? div().id(key).text_size(12.5).text_color(t.dim).child(T`There is no picture ${x.pic}`) : blank(t, key, Math.min(room, 320), Math.min(tall, 200));
}

/** What an agent drew with our own blocks. The view comes a moment later: none can be made during a drawing. */
function visual(t, key, source, width, look) {
  const r = read(source);
  if (r.error) return v_flex().w_full().gap(6).child(code(t, key, source, width)).child(h_flex().gap(8).items_center().text_size(12.5).text_color(t.dim).child(T`Couldn't draw it: ${r.error}`).child(action(t, `${key}-fix`, T("Ask to fix it"), false, () => look.say(T`The visual block couldn't be drawn: ${r.error}. Fix it.`)).h(24)));
  const view = r.spec && look.visual(key, source, width);
  if (view === "none") return code(t, key, source, width);
  if (view) return div().id(`${key}-visual`).w_full().child(view);
  return div().id(`${key}-wait`).w_full().h(120).relative().child(blank(t, `${key}-blank`, width, 120)).child(h_flex().absolute().inset_0().items_center().justify_center().text_size(13).text_color(t.muted).child(r.growing ? T`Drawing: ${r.growing}` : T("Drawing…")));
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
function code(t, id, source, width, menu) {
  const p = paintedCode(source, width);
  return div().id(id).w_full().relative().rounded(10).bg(t.surface).border_1().border_color(t.border).px(13).py(10)
    .when(Boolean(menu), el => el.on_mouse_up("right", (_e, cx) => menu.open(cx, p.text)))
    .child(div().w_full().relative().font_family(codeFont().family).text_size(12.5).line_height("19px").whitespace_nowrap()
      .children(p.layers.map(({ kind, text }, n) => div().when(n > 0, el => el.absolute().top(0).left(0)).text_color(kindColor(t, kind) ?? t.foreground).child(text || " "))))
    .child(div().absolute().top(6).right(6).child(copyButton(t, `${id}-copy`, T("Copy"), p.text)));
}

/** "#rrggbbaa" over another colour: the renderer of diagrams knows no transparency. */
function solid(c, under) {
  const n = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)), a = c.length > 7 ? parseInt(c.slice(7, 9), 16) / 255 : 1, u = n(under);
  return `#${n(c).map((v, i) => Math.round(v * a + u[i] * (1 - a)).toString(16).padStart(2, "0")).join("")}`;
}
/** A Mermaid diagram; its source while it's being written, and when it can't be drawn. */
export function diagram(t, id, source, width, look) {
  const l = source.trimEnd().split("\n"), whole = l.length > 2 && /^\s*(`{3,}|~{3,})\s*$/.test(l.at(-1)), body = l.slice(1, whole ? -1 : undefined).join("\n"), bg = solid(t.surface, "#000000"), c = k => solid(t[k], bg);
  const d = whole ? drawn(look.engine, body, { text: c("foreground"), line: c("muted"), fill: c("raised"), border: c("input"), soft: bg, note: c("hover"), ink: bg, hues: ["ansi4", "ansi2", "ansi3", "ansi5", "ansi6", "ansi1"].map(c) }) : null;
  if (!whole || d?.failed) return code(t, id, source, width);
  return h_flex().id(`${id}-box`).w_full().min_h(90).relative().justify_center().items_center().p(16).rounded(10).bg(t.surface).border_1().border_color(t.border)
    .child(d ? thumbnail(t, `${id}-pic`, d, width - 34, 460, () => look.show({ ...d }), { ...pictureFile(d), backTo: look.backTo }) : div().text_color(t.dim).child(T("Drawing the diagram…")))
    .child(div().absolute().top(6).right(6).child(copyButton(t, `${id}-copy`, T("Copy the source of the diagram"), body)));
}

/** What Markdown would read as more than plain words. A cell without it is a plain text: a Markdown view of its own costs ten times more, and a table has a hundred. */
const RICH = /[*_`~[\]<>\\&]|https?:|www\.|^\s*(?:#|[-+]\s|\d+[.)]\s)/;
/** Words in a cell. */
export const cell = (id, text, go, look, menu) => RICH.test(text) ? said(look, menu)(id, text, go) : div().w_full().child(text);
/** How a table's columns share its width. */
export const shares = wide => { const l = wide.map(n => Math.min(60, Math.max(4, n))), all = l.reduce((a, b) => a + b, 0); return l.map(grow => ({ grow, part: grow / all })); };
/** Herdr's own tables break words when the window is zoomed. */
function grid(t, id, source, go, width = 700, look = null, menu) {
  const { rows, align, wide } = table(source), cols = shares(wide);
  const inCell = (id, text, w) => { const l = look && pictures(text); return l ? mixed(t, id, l, Math.max(40, w), 220, look, (id, x) => cell(id, x.text, go, look, menu)) : cell(id, text, go, look, menu); };
  return v_flex().id(id).w_full().relative().border_1().border_color(t.border).rounded(9).children(rows.map((r, y) => h_flex().w_full().items_stretch()
    .when(y > 0, el => el.border_t(1).border_color(t.border)).when(y === 0, el => el.font_semibold())
    .children(cols.map((c, x) => div().flex_grow(c.grow).flex_basis(0).min_w(0).px(11).py(6)
      .when(align[x] === "right", el => el.text_right()).when(align[x] === "center", el => el.text_center())
      .children(r[x]?.text ? [inCell(`${id}-${y}-${x}`, r[x].text, c.part * width - 24)] : [])))))
    .child(div().absolute().top(5).right(5).rounded(6).bg(t.background).child(copyButton(t, `${id}-copy`, T("Copy the table"), source.trim())));
}
