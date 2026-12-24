// Menus that open from a button of the chat. One at a time; closed, it gives the keyboard back.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Popover } from "gpui-base";
import { FADE } from "./motion.js";
import { icon } from "./ui.js";

export class Menus {
  /** `back()`: puts the keyboard where it was. `now`: the one that is open. */
  constructor(motion, back) { this.motion = motion; this.back = back; this.now = null; }
  close() { this.now = null; this.back(); }

  /** A quiet button with a menu that opens from it. `items` are drawn only while it's open, `opened` runs once then. */
  menu(t, id, label, { width = 250, anchor = "bottom_left", about, items, opened }) {
    const on = this.now === id;
    return Popover.new(`kit-pop-${id}`).anchor(anchor).open(on)
      .on_open_change((open, cx) => { this.now = open ? id : this.now === id ? null : this.now; if (!open) this.back(); else opened?.(cx); cx.notify(); })
      .trigger(h_flex().id(`kit-${id}`).h(28).max_w(260).px(8).gap(6).flex_none().items_center().rounded(8).cursor_pointer().text_size(12.5).text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.hover))
        .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(about).accessibility_label(about).children(label))
      .content(!on ? div() : this.motion.enter(`menu-${id}`, v_flex().id(`kit-menu-${id}`).w(width).max_h(420).p(5).my(6).rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_lg().text_size(13).text_color(t.foreground).overflow_y_scroll().children(items()), { rise: anchor.startsWith("top") ? -5 : 5, how: FADE, place: x => x }));
  }
  /** A line of a menu. `lead` stands before the words, `tail` is a quiet word after them. */
  item(t, id, on, label, about, run, lead, tail) {
    return h_flex().id(id).w_full().px(9).py(about ? 6 : 0).when(!about, el => el.h(31)).gap(9).flex_none().items_center().rounded(8).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { run(cx); this.close(); cx.notify(); })
      .children(lead ? [lead] : [])
      .child(v_flex().flex_1().min_w(0).child(div().truncate().child(label)).when(Boolean(about), el => el.child(div().text_size(12).line_height("16px").text_color(t.dim).child(about))))
      .children(tail ? [div().flex_none().text_size(12).text_color(t.dim).child(tail)] : [])
      .child(div().w(14).flex_none().children(on ? [icon("check", 13).text_color(t.accent)] : []));
  }
}
/** What tells that a button has a menu. */
export const down = t => icon("chevron-down", 11).text_color(t.dim);
/** A field over a long list. */
export const sift = (t, state) => h_flex().h(32).px(9).gap(8).flex_none().items_center().child(icon("search", 13).text_color(t.dim)).child(Input.new(state).flex_1().h(26).text_size(13).text_color(t.foreground));
