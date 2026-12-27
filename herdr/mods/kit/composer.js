// The message field: text and attached files.
import { div } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import bindings from "./bindings.js";
import { bindTaken } from "./keys.js";
import { unbroken } from "./code.js";
import { Hints } from "./hints.js";
import { T } from "./lang.js";
import { base } from "./model.js";
import { pasted } from "./talk.js";
import { menuFor } from "./file-tools.js";
import * as store from "./store.js";
import { icon, picture } from "./ui.js";

const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

/** The field takes arrows and Enter before anyone; a binding around it comes first. Once per window. */
export function bindKeys(cx) {
  bindTaken(cx);
  const list = ["up", "down", "enter", "tab", "escape"].map(k => ({ keystroke: k, action: `kit_list_${k}`, context: "KitList > Input" }));
  cx.bind_keys([...list, ...["KitWrite", "KitRecall"].map(c => ({ keystroke: "escape", action: "kit_escape", context: `${c} > Input` })), ...["up", "down"].map(k => ({ keystroke: k, action: `kit_recall_${k}`, context: "KitRecall > Input" })),
    ...["KitRecall > Input", "KitMessage > TextView"].flatMap(context =>
      ["pageup", "pagedown", "first", "last"].map(k => ({ keystroke: bindings.local[k], action: `kit_history_${k}`, context }))),
    { keystroke: bindings.local.copy, action: "kit_copy_selection", context: "KitMessage > TextView" },
    { keystroke: bindings.local.prompts, action: "kit_prompts", context: "KitChat" },
    { keystroke: bindings.local.find, action: "kit_find", context: "KitChat" }, { keystroke: "escape", action: "kit_find_close", context: "KitFind > Input" }, { keystroke: "enter", action: "kit_find_next", context: "KitFind > Input" }, { keystroke: "shift-enter", action: "kit_find_back", context: "KitFind > Input" }]);
}

/** An attached file or picture. `drop`: takes it off, for one not sent yet; `menu`: of a right click. */
export function chip(t, id, f, { engine, open, drop, menu } = {}) {
  const x = drop && h_flex().id(`${id}-x`).size(16).items_center().justify_center().rounded(8).cursor_pointer().bg(t.popover).border_1().border_color(t.border).text_color(t.muted).hover(s => s.text_color(t.foreground))
    .tooltip(T("Remove")).accessibility_label(T("Remove")).on_click((_e, cx) => { cx.stop_propagation(); drop(cx); cx.notify(); }).child(icon("x", 10));
  const el = f.image
    ? div().id(id).relative().flex_none().size(56).child(h_flex().size_full().items_center().justify_center().rounded(9).overflow_hidden().border_1().border_color(t.border).bg(t.hover).children([picture(engine, f.path)?.max_w_full().max_h_full()].filter(Boolean)))
      .children(x ? [x.absolute().top(-5).right(-5)] : [])
    : h_flex().id(id).flex_none().h(28).pl(9).pr(x ? 6 : 10).gap(7).max_w(240).items_center().rounded(8).border_1().border_color(t.border).bg(t.hover).text_size(12.5)
      .child(icon(f.glyph ?? "file-text", 13).text_color(t.muted)).child(div().min_w(0).truncate().child(f.name)).children(x ? [x] : []);
  return el.tooltip(f.path ?? f.name).when(Boolean(open), el => el.cursor_pointer().on_click((_e, cx) => open(cx))).when(Boolean(menu), el => el.on_mouse_up("right", menu));
}

export class Composer {
  /** `host`: { rows, send(cx, swift), paste(cx), long(cx, text), past(), changed(), escape(cx), focused(on) }, and what Hints asks of it. */
  constructor(cx, host) {
    this.host = host;
    this.files = [];
    this.ta = TextareaState.new({ placeholder: host.placeholder });
    this.ta.set_auto_grow(host.rows ?? 1, 12);
    this.hints = new Hints(this.ta, host);
    this.was = "";
    this.ta.on("change", (_e, cx) => {
      const v = this.ta.value(), cut = pasted(this.was, v);
      if (cut) { this.set(v.slice(0, cut[0]) + v.slice(cut[1])); this.host.long(cx, v.slice(...cut)); }
      this.was = this.ta.value();
      if (this.was !== this.recalled) this.recalled = null;
      this.host.changed(cx); this.hints.look(cx); cx.notify();
    });
    this.ta.on("paste_other", (_e, cx) => host.paste(cx));
    this.ta.on("focus", (_e, cx) => { host.focused(true); cx.notify(); });
    this.ta.on("blur", (_e, cx) => { host.focused(false); cx.notify(); });
    this.ta.on("submit", (e, cx) => {
      if (e.shift) return;
      const v = this.ta.value(), at = this.ta.selected_range().start, said = unbroken(v, at);
      if (said !== v) { this.ta.set_value(said); this.ta.set_selected_range({ start: at - 1, end: at - 1 }); }
      host.send(cx, e.secondary);
      cx.notify();
    });
  }
  /** Everything in it, as `set` and `put` take it. */
  get held() { return { text: this.ta.value(), files: this.files }; }
  get text() { return this.ta.value().trim(); }
  get full() { return Boolean(this.text || this.files.length); }
  focus() { this.ta.focus(); }
  /** Earlier messages come back into an empty field: ↑ an older one, ↓ a newer one. */
  recall(d) {
    const l = this.host.past(), n = (this.recalled == null ? -1 : this.nth) + d;
    if (n >= l.length || n < 0 && this.recalled == null) return;
    this.nth = n; this.recalled = n < 0 ? null : l[n];
    this.set(this.recalled ?? "");
  }
  set(text) { this.was = text; this.ta.set_value(text); this.ta.set_selected_range({ start: text.length, end: text.length }); }
  /** Comes into the field before what is there already. */
  put({ text = "", files = [] }) { this.set([text, this.text].filter(Boolean).join("\n\n")); this.files = [...files, ...this.files.filter(f => !files.some(x => x.path === f.path))]; }
  /** Takes away what has gone; what was written after it stays. */
  less({ text, files }) {
    const now = this.ta.value(), rest = now.startsWith(text) ? now.slice(text.length).trimStart() : now, more = this.files.filter(f => !files.includes(f));
    this.clear();
    if (rest || more.length) { this.set(rest); this.files = more; }
  }
  clear() { this.was = ""; this.recalled = null; this.ta.set_value(""); this.files = []; this.hints.close(); }
  release() { this.hints.release(); this.ta.release(); }
  attach(paths) {
    for (const path of paths ?? []) if (!this.files.some(f => f.path === path)) this.files.push({ path, name: base(path), image: IMAGE.test(path) });
    this.host.changed();
  }

  /** `left` and `right`: what stands in the row under the text. `chips`: more of them than the files. `note`: a line over the text. `button`: send or stop. */
  render(t, { width, left, right, chips = [], button, focused, note, motion }) {
    const act = (el, name, run) => el.on_action(name, (_e, cx) => { run(cx); cx.notify(); });
    let field = this.hints.keys(div().id("kit-write").w_full().min_w(0), !this.ta.value() || this.recalled != null ? "KitRecall" : "KitWrite").child(Textarea.new(this.ta).w_full().px(15).pt(13).pb(5).text_size(14).line_height("21px").text_color(t.foreground));
    field = act(field, "kit_escape", cx => this.host.escape(cx));
    field = act(field, "kit_recall_up", () => this.recall(1)); field = act(field, "kit_recall_down", () => this.recall(-1));
    const all = [...chips, ...this.files.map((f, i) => chip(t, `kit-file-${i}`, f, { engine: this.host.engine, open: () => store.openFile(null, f.path), menu: menuFor(f), drop: () => { this.files.splice(i, 1); this.host.changed(); } })).map((x, i) => motion.enter(`chip-${this.files[i].path}`, x, { place: x => x.flex_none() }))];
    const card = v_flex().id("kit-card").w_full().rounded(16).border_1().border_color(focused ? t.input : t.border).bg(t.raised).shadow_sm()
      .on_click(() => this.focus())
      .children(note ? [motion.enter("note", note, { rise: 0 })] : [])
      .when(all.length > 0, el => el.child(h_flex().flex_wrap().gap(8).items_end().px(13).pt(13).children(all)))
      .child(field)
      .child(h_flex().w_full().h(44).pl(8).pr(8).pb(4).gap(3).items_center().children(left).child(div().flex_1()).children(right).child(button));
    return this.hints.over(t, "kit-composer", card, width, motion);
  }
}
