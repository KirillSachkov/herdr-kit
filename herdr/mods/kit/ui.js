import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome } from "herdr";

const OURS = new Set(["code", "list", "tree", "comment", "arrow-up", "arrow-down", "open", "shield", "copy", "globe", "tool", "agent", "think", "stop", "image"]);
export const icon = (name, size = 14) => svg(`mods/${OURS.has(name) ? "kit" : "workspace-chrome"}/${name}.svg`).size(size).flex_none();

export const iconButton = (t, id, glyph, label, action, size = 14) => h_flex().id(id).size(24).flex_none().items_center().justify_center().rounded(6)
  .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label).accessibility_label(label)
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .on_click((e, cx) => { cx.stop_propagation(); action(e, cx); }).child(icon(glyph, size));

/** A few views of one thing, one of them on: [{ id, glyph, label, run }]. */
export const segments = (t, id, now, items) => h_flex().flex_none().p(2).gap(1).rounded(7).bg(t.hover).children(items.map(x => h_flex().id(`${id}-${x.id}`).w(26).h(20).items_center().justify_center().rounded(5).cursor_pointer()
  .text_color(x.id === now ? t.foreground : t.dim).when(x.id === now, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)).tooltip(x.label).accessibility_label(x.label)
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { cx.stop_propagation(); x.run(cx); cx.notify(); }).child(icon(x.glyph, 13))));

/** The "+" at the start of a line. Its place is up to whoever draws it. */
export const plus = (t, id, run) => h_flex().id(id).size(18).flex_none().items_center().justify_center().rounded(5).bg(t.accent).text_color(t.accent_foreground).cursor_pointer()
  .hover(s => s.opacity(0.85)).tooltip("Комментарий к строке").accessibility_label("Комментарий к строке").on_click((_e, cx) => { cx.stop_propagation(); run(cx); cx.notify(); }).child(icon("plus", 12));

/** Working spins, waiting and finished are dots; quiet threads get none. */
export function mark(t, status) {
  const cell = h_flex().size(12).flex_none().items_center().justify_center();
  if (status === "working") return cell.child(icon("spinner", 12).text_color(t.working).spin(900));
  if (status === "blocked" || status === "done") return cell.child(div().size(7).rounded(4).bg(t[status]));
  return cell;
}

export function programIcon(t, r, size = 14) {
  const p = r.program ?? { icon: `icons/${r.agent}.svg`, tint: false };
  if (!p.icon) return icon("terminal", size).text_color(t.muted);
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(t.muted) : image(p.icon).size(size).flex_none();
}

/** Pictures of the engine, by what was asked for: Herdr draws only what lies in its own folder. null: on its way. */
const made = new Map();
function make(engine, key, op, args, again) {
  const v = made.get(key);
  // A file that wasn't there may have come since.
  if (v !== undefined && !(again && v?.failed && Date.now() - v.at > 5000) || !engine?.ws) return v ?? null;
  if (made.size > 600) made.clear();
  made.set(key, null);
  engine.call(op, { ...args, dir: `${appHome()}/cache/kit` }).then(v => made.set(key, v), e => made.set(key, { failed: String(e.message ?? e), at: Date.now() }));
  return null;
}
/** { name, w, h } of a picture from anywhere on the disk; null until it's there. */
export function shown(engine, path, version = "") { const p = make(engine, `${path}\0${version}`, "picture", { path }, true); return p?.name ? p : null; }
export function picture(engine, path, version) { const p = shown(engine, path, version); return p && image(`cache/kit/${p.name}`); }
/** The same of a Mermaid source, or { failed }. */
export const drawn = (engine, source, look) => make(engine, `mermaid\0${look.text}${look.fill}\0${source}`, "diagram", { source, look });

/** A picture no larger than the room for it; a press shows it large. */
export function shot(t, id, p, maxW, maxH, open) {
  const k = Math.min(1, maxW / (p.w || maxW), maxH / (p.h || maxH)), w = Math.round((p.w || maxW) * k), h = Math.round((p.h || maxH) * k);
  return div().id(id).w(w).h(h).flex_none().when(Boolean(open), el => el.cursor_pointer().tooltip("Показать крупно").on_click((_e, cx) => { cx.stop_propagation(); open(cx); cx.notify(); })).child(image(`cache/kit/${p.name}`).w(w).h(h).rounded(9));
}
