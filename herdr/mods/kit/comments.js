// Comments on lines: the form, the card and the button that sends them.
import { div } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import { linesLabel } from "./code.js";
import * as store from "./store.js";

const action = (t, id, label, primary, run) => h_flex().id(id).h(26).px(10).flex_none().items_center().rounded(6).text_size(12).cursor_pointer()
  .border_1().border_color(primary ? t.solid : t.border).bg(primary ? t.solid : t.background).text_color(primary ? t.solid_foreground : t.muted)
  .hover(s => s.opacity(0.85)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { run(cx); cx.notify(); }).child(label);

/** Writing one: Enter adds it, Shift+Enter is a new line, Esc drops it. */
export class Draft {
  /** `target`: { root, path, a, b, quote, old? }, or a saved comment to change. */
  constructor(target, done) {
    this.target = target;
    this.done = done;
    this.input = TextareaState.new({ placeholder: "Что поправить или объяснить?", value: target.text ?? "" });
    this.input.set_auto_grow(2, 6);
    this.input.on("submit", (e, cx) => {
      if (e.shift) return;
      // The field has already put the new line in.
      const v = this.input.value(), at = this.input.selected_range().start;
      this.save(v[at - 1] === "\n" ? v.slice(0, at - 1) + v.slice(at) : v);
      cx.notify();
    });
    this.input.focus();
  }
  save(text = this.input.value()) {
    text = text.trim();
    if (text && this.target.id) store.editNote(this.target.id, text);
    else if (text) store.addNote({ ...this.target, text });
    this.close();
  }
  close() { if (this.closed) return; this.closed = true; this.input.blur(); this.input.release(); this.done(); }
  render(t) {
    return v_flex().id("kit-draft").w_full().p(10).gap(8).bg(t.raised).border_1().border_color(t.border).rounded(8)
      .on_key_down((e, cx) => { if (e.key === "escape") { this.close(); cx.stop_propagation(); cx.notify(); } })
      .child(div().text_size(11.5).text_color(t.working).child(linesLabel(this.target)))
      .child(Textarea.new(this.input).w_full().h(54).text_size(13).text_color(t.foreground))
      .child(h_flex().gap(6).justify_end().child(action(t, "kit-draft-no", "Отмена", false, () => this.close())).child(action(t, "kit-draft-yes", "Добавить", true, () => this.save())));
  }
}
export const DRAFT_H = 142;

/** `at`: where its lines are now. `go`: shows them. */
export function noteCard(t, n, at, { go, edit }) {
  const link = (id, label, run) => div().id(`${id}-${n.id}`).flex_none().text_color(t.dim).cursor_pointer().hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { run(); cx.notify(); }).child(label);
  return v_flex().id(`kit-note-${n.id}`).w_full().flex_none().px(10).py(8).gap(3).rounded(8).bg(t.raised).when(Boolean(n.sent), el => el.opacity(0.6))
    .child(h_flex().gap(10).text_size(11.5)
      .child(div().id(`kit-note-at-${n.id}`).flex_1().min_w(0).truncate().text_color(n.sent ? t.dim : t.working).when(Boolean(go), el => el.cursor_pointer().on_click((_e, cx) => { go(at); cx.notify(); }))
        .child(`${linesLabel({ ...n, ...at })}${at.lost ? " · код изменился" : ""}${n.sent ? " · отправлен" : ""}`))
      .child(link("kit-note-edit", "Изменить", () => edit(n))).child(link("kit-note-del", "Удалить", () => store.removeNote(n.id))))
    .child(div().text_size(13).line_height("19px").text_color(t.foreground).child(n.text));
}

/** "Отправить: 3", or nothing while there's nothing to send. */
export function sendButton(t, place) {
  const n = store.waiting(place.root).length;
  if (!n) return null;
  return action(t, "kit-send", `Отправить: ${n}`, true, () => store.openMenu({ send: { root: place.root, home: place.home, pane: place.pane } }));
}
export { action };
