// The message field: text, attached files, and the lists that open on "/" and "@".
import { div } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState, Popup, ScrollHandle } from "gpui-base";
import bindings from "./bindings.js";
import { unbroken } from "./code.js";
import { T } from "./lang.js";
import { base } from "./model.js";
import { pasted, pick, wanted } from "./talk.js";
import { FADE } from "./motion.js";
import { icon, picture } from "./ui.js";

const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

/** The field takes arrows and Enter before anyone; a binding around it comes first. Once per window. */
export function bindKeys(cx) {
  const list = ["up", "down", "enter", "tab", "escape"].map(k => ({ keystroke: k, action: `kit_list_${k}`, context: "KitList > Input" }));
  cx.bind_keys([...list, ...["KitWrite", "KitRecall"].map(c => ({ keystroke: "escape", action: "kit_escape", context: `${c} > Input` })), ...["up", "down"].map(k => ({ keystroke: k, action: `kit_recall_${k}`, context: "KitRecall > Input" })),
    { keystroke: bindings.local.find, action: "kit_find", context: "KitChat" }, { keystroke: "escape", action: "kit_find_close", context: "KitFind > Input" }, { keystroke: "enter", action: "kit_find_next", context: "KitFind > Input" }, { keystroke: "shift-enter", action: "kit_find_back", context: "KitFind > Input" }]);
}

/** An attached file or picture. `drop`: takes it off, for one not sent yet. */
export function chip(t, id, f, { engine, open, drop } = {}) {
  const x = drop && h_flex().id(`${id}-x`).size(16).items_center().justify_center().rounded(8).cursor_pointer().bg(t.popover).border_1().border_color(t.border).text_color(t.muted).hover(s => s.text_color(t.foreground))
    .tooltip(T("Remove")).accessibility_label(T("Remove")).on_click((_e, cx) => { cx.stop_propagation(); drop(cx); cx.notify(); }).child(icon("x", 10));
  const el = f.image
    ? div().id(id).relative().flex_none().size(56).child(h_flex().size_full().items_center().justify_center().rounded(9).overflow_hidden().border_1().border_color(t.border).bg(t.hover).children([picture(engine, f.path)?.max_w_full().max_h_full()].filter(Boolean)))
      .children(x ? [x.absolute().top(-5).right(-5)] : [])
    : h_flex().id(id).flex_none().h(28).pl(9).pr(x ? 6 : 10).gap(7).max_w(240).items_center().rounded(8).border_1().border_color(t.border).bg(t.hover).text_size(12.5)
      .child(icon(f.glyph ?? "file-text", 13).text_color(t.muted)).child(div().min_w(0).truncate().child(f.name)).children(x ? [x] : []);
  return el.tooltip(f.path ?? f.name).when(Boolean(open), el => el.cursor_pointer().on_click((_e, cx) => open(cx)));
}

export class Composer {
  /** `host`: { rows, send(cx, later), paste(cx), long(cx, text), past(), changed(), commands(), find(q), agent() }; `commands` and `find` answer later. */
  constructor(cx, host) {
    this.host = host;
    this.files = [];
    this.list = null;
    this.scroll = ScrollHandle.new();
    this.ta = TextareaState.new({ placeholder: host.placeholder });
    this.ta.set_auto_grow(host.rows ?? 1, 12);
    this.was = "";
    this.ta.on("change", (_e, cx) => {
      const v = this.ta.value(), cut = pasted(this.was, v);
      if (cut) { this.set(v.slice(0, cut[0]) + v.slice(cut[1])); this.host.long(cx, v.slice(...cut)); }
      this.was = this.ta.value();
      if (this.was !== this.recalled) this.recalled = null;
      this.host.changed(cx); this.look(cx); cx.notify();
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
  clear() { this.was = ""; this.recalled = null; this.ta.set_value(""); this.files = []; this.list = null; }
  release() { this.ta.release(); this.scroll.release(); }
  attach(paths) {
    for (const path of paths ?? []) if (!this.files.some(f => f.path === path)) this.files.push({ path, name: base(path), image: IMAGE.test(path) });
    this.host.changed();
  }

  look(cx) {
    const w = wanted(this.ta.value(), this.ta.selected_range().start, this.host.agent());
    if (!w) { this.list = null; return; }
    // Same place, more letters: the old list stays until the new one comes.
    const was = this.list?.kind === w.kind && this.list.start === w.start ? this.list : null;
    const l = this.list = { ...w, items: was?.items ?? [], at: 0 };
    cx.spawn(async cx => {
      const all = await (w.kind === "file" ? this.host.find(w.q) : this.host.commands()).catch(() => []);
      if (this.list !== l) return;
      l.items = w.kind === "file" ? all.slice(0, 40).map(p => ({ name: p })) : pick(all, w.q);
      if (!l.items.length) this.list = null;
      cx.notify();
    });
  }
  take(cx, i = this.list?.at) {
    const l = this.list, x = l?.items[i];
    this.list = null;
    if (!x) return;
    this.ta.set_selected_range({ start: l.start, end: l.end });
    this.ta.replace(`${l.kind === "file" ? "@" : this.host.agent() === "codex" ? "$" : "/"}${x.name} `);
    this.list = null;
    this.focus();
    cx.notify();
  }
  move(d) {
    const l = this.list;
    l.at = (l.at + d + l.items.length) % l.items.length;
    this.scroll.scroll_to_item(l.at);
  }

  menu(t, width) {
    const l = this.list;
    return div().w(width).pb(7).child(v_flex().w_full().max_h(296).p(5).rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_lg().text_size(13)
      .on_mouse_down_out((_e, cx) => { this.list = null; cx.notify(); })
      .child(v_flex().id("kit-list").w_full().max_h(284).overflow_y_scroll().track_scroll(this.scroll).children(l.items.map((x, i) => {
        const dir = l.kind === "file" ? x.name.slice(0, -base(x.name).length - 1) : null;
        return h_flex().id(`kit-list-${i}`).h(30).px(9).gap(9).flex_none().items_center().rounded(7).cursor_pointer().when(i === l.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => this.take(cx, i))
          .child(l.kind === "file" ? icon("file-text", 13).text_color(t.dim) : div().flex_none().text_color(t.dim).child(this.host.agent() === "codex" ? "$" : "/"))
          .child(div().flex_none().max_w(width * 0.5).truncate().child(l.kind === "file" ? base(x.name) : x.name))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(dir ?? x.about ?? ""));
      }))));
  }

  /** `left` and `right`: what stands in the row under the text. `chips`: more of them than the files. `note`: a line over the text. `button`: send or stop. */
  render(t, { width, left, right, chips = [], button, focused, note, motion }) {
    const open = this.list?.items.length > 0;
    const act = (el, name, run) => el.on_action(name, (_e, cx) => { run(cx); cx.notify(); });
    let field = div().id("kit-write").w_full().min_w(0).key_context(open ? "KitList" : !this.ta.value() || this.recalled != null ? "KitRecall" : "KitWrite").child(Textarea.new(this.ta).w_full().px(15).pt(13).pb(5).text_size(14).line_height("21px").text_color(t.foreground));
    field = act(field, "kit_list_up", () => this.move(-1)); field = act(field, "kit_list_down", () => this.move(1));
    field = act(field, "kit_list_enter", cx => this.take(cx)); field = act(field, "kit_list_tab", cx => this.take(cx));
    field = act(field, "kit_list_escape", () => { this.list = null; }); field = act(field, "kit_escape", cx => this.host.escape(cx));
    field = act(field, "kit_recall_up", () => this.recall(1)); field = act(field, "kit_recall_down", () => this.recall(-1));
    const all = [...chips, ...this.files.map((f, i) => chip(t, `kit-file-${i}`, f, { engine: this.host.engine, drop: () => { this.files.splice(i, 1); this.host.changed(); } })).map((x, i) => motion.enter(`chip-${this.files[i].path}`, x, { place: x => x.flex_none() }))];
    const card = v_flex().id("kit-card").w_full().rounded(16).border_1().border_color(focused ? t.input : t.border).bg(t.raised).shadow_sm()
      .on_click(() => this.focus())
      .children(note ? [motion.enter("note", note, { rise: 0 })] : [])
      .when(all.length > 0, el => el.child(h_flex().flex_wrap().gap(8).items_end().px(13).pt(13).children(all)))
      .child(field)
      .child(h_flex().w_full().h(44).pl(8).pr(8).pb(4).gap(3).items_center().children(left).child(div().flex_1()).children(right).child(button));
    return Popup.new("kit-composer", card).anchor("bottom_left").w_full().when(open, el => el.content(motion.enter("list", this.menu(t, width), { rise: 5, how: FADE, place: x => x })));
  }
}
