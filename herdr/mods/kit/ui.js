import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";

export const icon = (name, size = 14) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

export const iconButton = (t, id, glyph, label, action, size = 14) => h_flex().id(id).size(24).flex_none().items_center().justify_center().rounded(6)
  .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label).accessibility_label(label)
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .on_click((e, cx) => { cx.stop_propagation(); action(e, cx); }).child(icon(glyph, size));

export const heading = (t, title) => h_flex().h(30).flex_none().pl(16).pr(9).gap(2).items_center()
  .text_size(11.5).font_medium().text_color(t.dim).child(div().flex_1().min_w(0).truncate().child(title));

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
