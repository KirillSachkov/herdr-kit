// What an agent wrote, as a page: Herdr's Markdown, with our tables and a copy button on code.
import { div } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { breaks, langOf, paint, untab, wrap } from "./code.js";
import { blocks, definitions, table } from "./markdown.js";
import { codeFont, kindColor } from "./panel.js";
import { iconButton } from "./ui.js";

// The font Herdr ships for its own text has no bold.
export const FACE = ".SystemUIFont";
const memo = new Map();

/** Text between tables and code stays in one piece, so a selection can run through it. */
function pieces(id, text) {
  const was = memo.get(id);
  if (was?.text === text) return was.list;
  const list = [];
  for (const b of blocks(text)) {
    const kind = b.kind === "table" || b.kind === "code" ? b.kind : "text", last = list.at(-1);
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

/** `width`: the room it has, for breaking lines of code. */
export function prose(t, id, text, go, width) {
  return v_flex().w_full().gap(10).font_family(FACE).text_size(14).line_height("22px").text_color(t.foreground).children(pieces(id, text).map((p, i) => {
    const key = `${id}-${i}`;
    if (p.kind === "table") return grid(t, key, p.source, go);
    if (p.kind === "code") return code(t, key, p.source, width);
    return md(key, p.source, go);
  }));
}

/** Herdr's own code stays small when the window is zoomed. */
function code(t, id, source, width) {
  const l = source.split("\n"), lang = langOf(`x.${/^\s*(?:`{3,}|~{3,})\s*([\w+-]*)/.exec(l[0])?.[1] || "txt"}`), body = /^\s*(`{3,}|~{3,})\s*$/.test(l.at(-1)) && l.length > 1 ? l.slice(1, -1) : l.slice(1);
  const cols = Math.max(20, Math.floor((width - 28) / 7.55));
  return div().id(id).w_full().relative().rounded(10).bg(t.surface).border_1().border_color(t.border).px(13).py(10)
    .child(v_flex().w_full().font_family(codeFont().family).text_size(12.5).children(body.flatMap(s => {
      const [line] = untab(s);
      return wrap(paint(line, lang), breaks(line, cols)).map(parts => h_flex().h(19).children(parts.map(([s, kind]) => div().flex_none().whitespace_nowrap().text_color(kindColor(t, kind) ?? t.foreground).child(s))));
    })))
    .child(div().absolute().top(6).right(6).child(iconButton(t, `${id}-copy`, "copy", "Скопировать", (_e, cx) => cx.write_to_clipboard(body.join("\n")), 13)));
}

/** Herdr's own tables break words when the window is zoomed. */
function grid(t, id, source, go) {
  const { rows, align, wide } = table(source);
  return v_flex().w_full().border_1().border_color(t.border).rounded(9).children(rows.map((r, y) => h_flex().w_full().items_stretch()
    .when(y > 0, el => el.border_t(1).border_color(t.border)).when(y === 0, el => el.font_semibold())
    .children(wide.map((n, x) => div().flex_grow(Math.min(60, Math.max(4, n))).flex_basis(0).min_w(0).px(11).py(6)
      .when(align[x] === "right", el => el.text_right()).when(align[x] === "center", el => el.text_center())
      .children(r[x]?.text ? [md(`${id}-${y}-${x}`, r[x].text, go)] : [])))));
}
