// Comments on lines: the field, the card and the buttons around them.
import { div } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import { breaks, linesLabel } from "./code.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

export const action = (t, id, label, primary, run) => h_flex().id(id).h(26).px(10).flex_none().items_center().rounded(7).text_size(12).cursor_pointer()
  .bg(primary ? t.solid : t.hover).text_color(primary ? t.solid_foreground : t.foreground)
  .hover(s => s.opacity(0.85)).active(s => s.opacity(0.65)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { run(cx); cx.notify(); }).child(label);

const LINE = 20;
const rowsOf = (text, width) => text.split("\n").reduce((n, l) => n + breaks(l, Math.max(16, Math.floor(width / 7.1))).length, 0);

/** Writing one, in a field as tall as its text: Enter adds it, Shift+Enter is a new line, Esc drops it. */
export class Draft {
  /** `target`: { root, path, a, b, quote, old? }, or a saved comment to change. */
  constructor(cx, target, done) {
    this.target = target;
    this.done = done;
    const at = linesLabel(target);
    this.input = TextareaState.new({ placeholder: `Комментарий – ${at[0].toLowerCase()}${at.slice(1)}`, value: target.text ?? "" });
    this.input.set_auto_grow(1, 8);
    this.input.on("change", (_e, cx) => cx.notify());
    this.input.on("submit", (e, cx) => {
      if (e.shift) return;
      // The field has already put the new line in.
      const v = this.input.value(), at = this.input.selected_range().start;
      this.save(v[at - 1] === "\n" ? v.slice(0, at - 1) + v.slice(at) : v);
      cx.notify();
    });
    // The press that opened it gives the keyboard to what's under it; take it once that's over.
    cx.timer.after(30, cx => { if (!this.closed) { this.input.focus(); cx.notify(); } });
  }
  save(text = this.input.value()) {
    text = text.trim();
    if (text && this.target.id) store.editNote(this.target.id, text);
    else if (text) store.addNote({ ...this.target, text });
    this.close();
  }
  close() { if (this.closed) return; this.closed = true; this.input.blur(); this.input.release(); this.done(); }
  height(width) { return Math.min(8, rowsOf(this.input.value(), width - 60)) * LINE + 18; }
  render(t) {
    const full = Boolean(this.input.value().trim());
    return h_flex().id("kit-draft").w_full().pl(11).pr(5).py(4).gap(6).items_end().bg(t.background).border_1().border_color(t.accent).rounded(9)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => { if (e.key === "escape") { this.close(); cx.stop_propagation(); cx.notify(); } })
      .child(div().flex_1().min_w(0).py(2).child(Textarea.new(this.input).w_full().text_size(13).line_height(`${LINE}px`).text_color(t.foreground)))
      .child(h_flex().id("kit-draft-yes").size(24).flex_none().items_center().justify_center().rounded(7).cursor_pointer().bg(full ? t.accent : t.hover).text_color(full ? t.accent_foreground : t.dim)
        .tooltip("Добавить ↵").accessibility_label("Добавить").on_click((_e, cx) => { this.save(); cx.notify(); }).child(icon("arrow-up", 13)));
  }
}

const meta = (n, at, label) => [label && linesLabel({ ...n, ...at }), at.lost && "код изменился", n.sent && "отправлен"].filter(Boolean).join(" · ");
export const noteHeight = (n, at, width, label) => rowsOf(n.text, width - 84) * LINE + 14 + (meta(n, at, label) ? 17 : 0);
/** `at`: where its lines are now. `label`: names them, for a card that stands away from them. `go`: shows them. */
export function noteCard(t, n, at, { go, edit, label }) {
  const about = meta(n, at, label);
  return h_flex().id(`kit-note-${n.id}`).w_full().flex_none().pl(11).pr(5).py(7).gap(6).items_start().rounded(9).bg(t.raised).when(Boolean(n.sent), el => el.opacity(0.6))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(v_flex().id(`kit-note-at-${n.id}`).flex_1().min_w(0).when(Boolean(go), el => el.cursor_pointer().on_click((_e, cx) => { go(at); cx.notify(); }))
      .when(Boolean(about), el => el.child(div().h(17).text_size(11.5).text_color(t.dim).child(about)))
      .child(div().text_size(13).line_height(`${LINE}px`).text_color(t.foreground).child(n.text)))
    .child(h_flex().h(LINE).flex_none().items_center()
      .child(iconButton(t, `kit-note-edit-${n.id}`, "square-pen", "Изменить", (_e, cx) => { edit(n, cx); cx.notify(); }, 12))
      .child(iconButton(t, `kit-note-del-${n.id}`, "x", "Удалить", (_e, cx) => { store.removeNote(n.id); cx.notify(); }, 13)));
}

/** Under the pointer when it has selected something. */
export const bubble = (t, x, y, run) => h_flex().id("kit-bubble").absolute().left(x).top(y).h(28).px(9).gap(6).items_center().rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_lg()
  .text_size(12.5).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .on_click((_e, cx) => { cx.stop_propagation(); run(cx); cx.notify(); }).child(icon("plus", 13).text_color(t.accent)).child("Комментарий");

/** "Отправить 3", or nothing while there's nothing to send. */
export function sendButton(t, place) {
  const n = store.waiting(place.root).length;
  if (!n) return null;
  return action(t, "kit-send", `Отправить ${n}`, true, () => store.chatShown() ? store.sayNotes(place.root) : store.openMenu({ send: { root: place.root, home: place.home, pane: place.pane } }));
}
