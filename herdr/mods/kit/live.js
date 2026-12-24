// A page that lives in the panel. The engine's browser draws it, unseen; here its pictures follow one another, and the mouse and the keys go to it.
import { div, image, View } from "gpui-kit";
import { h_flex, Input, InputState, v_flex } from "gpui-base";
import { appHome, exec, pickFiles, theme, window } from "herdr";
import { action } from "./comments.js";
import { empty } from "./panel.js";
import { inside, zoom } from "./size.js";
import * as store from "./store.js";
import { unlinked, wrong } from "./talk.js";

/** Pictures drawn one over another: the newest may not be read from the disk yet. */
const DEEP = 3;
/** How long the size has to stand before the page takes it. */
const STILL = 90;
const BITS = m => (m.alt ? 1 : 0) | (m.control ? 2 : 0) | (m.platform ? 4 : 0) | (m.shift ? 8 : 0);
const CURSORS = new Set(["pointer", "text", "grab", "grabbing", "crosshair", "move", "not-allowed", "no-drop", "copy", "alias", "context-menu", "vertical-text", "col-resize", "row-resize", "ew-resize", "ns-resize", "nwse-resize", "nesw-resize", "e-resize", "w-resize", "n-resize", "s-resize"]);

/** Dots of a picture to a point: two for a good screen, and more in a window that is zoomed. */
const sharp = () => Math.min(4, Math.max(1, Math.round(zoom() * 20) / 10));

/** Puts one more gesture behind those that wait: of moves only the last counts, turns of the wheel add up. */
export function put(line, e) {
  const was = line.at(-1);
  if (was?.t === "move" && e.t === "move") line[line.length - 1] = e;
  else if (was?.t === "wheel" && e.t === "wheel" && was.mods === e.mods) line[line.length - 1] = { ...e, dx: was.dx + e.dx, dy: was.dy + e.dy };
  else line.push(e);
  return line;
}

/** Only the picture: it changes up to forty times a second, and nothing around it has to be drawn again. */
class Picture extends View {
  init({ live }, cx) { this.live = live; this.cx = cx; }
  update({ live }) { this.live = live; }
  render() {
    const l = this.live, el = div().id(`kit-live-${l.tab}`).size_full().relative().overflow_hidden().track_focus(l.focus)
      .children(l.frames.map(f => image(`cache/kit/${f.name}`).absolute().top(0).left(0).w(f.w).h(f.h)));
    const at = (e, t, more) => { const p = inside(e); if (p) l.send({ t, x: p.x, y: p.y, mods: BITS(e.modifiers), ...more }); };
    for (const b of ["left", "right", "middle"]) {
      el.on_mouse_down(b, (e, cx) => { cx.stop_propagation(); l.focus.focus(); l.held = { button: b, n: e.click_count }; at(e, "down", l.held); });
      el.on_window_mouse_up(b, e => { if (l.held?.button !== b) return; const h = l.held; l.held = null; at(e, "up", h); });
    }
    el.on_window_mouse_move(e => { if (l.held) at(e, "move", l.held); });
    el.on_mouse_move(e => { if (!l.held) at(e, "move", { button: "none" }); });
    el.on_scroll_wheel((e, cx) => { cx.stop_propagation(); at(e, "wheel", { dx: -e.delta.x / zoom(), dy: -e.delta.y / zoom() }); });
    el.on_key_down((e, cx) => { if (l.key(e, cx)) cx.stop_propagation(); });
    return l.cursor && CURSORS.has(l.cursor) ? el[`cursor_${l.cursor.replaceAll("-", "_")}`]() : el;
  }
}

export class Live {
  /** `tab`: its name in the engine. `alone`: a file shown by itself, its links are for the panel. `told()`: its address, name or trouble changed. */
  constructor(cx, engine, tab, { alone = false, go, told } = {}) {
    Object.assign(this, { cx, engine, tab, alone, go, told });
    this.topic = `web:${tab}`; this.frames = []; this.line = []; this.state = null; this.error = null;
    this.focus = cx.focus_handle();
    this.view = cx.new(Picture, { live: this });
  }

  /** What the engine tells of it. Whether the part around the picture has something new to draw. */
  hear(d) {
    if (!d) return false;
    // The first one takes the place of the waiting.
    const first = Boolean(d.frame) && !this.frames.length;
    if (d.frame) this.frame(d.frame);
    if (d.cursor) { this.cursor = d.cursor; this.draw(); }
    if (d.copied) this.cx.write_to_clipboard(d.copied);
    if (d.link) this.go ? this.go(d.link) : store.openLink(d.link);
    if (d.file) store.openFile(null, d.file);
    if (d.choose) this.choose(d.choose.many);
    if (d.failed) { this.failed = true; return true; }
    if (d.state === undefined) return first;
    const was = this.state;
    this.state = d.state;
    // The browser ended or was put to rest: whoever looks gets the page again. Not at once a second time.
    if (!d.state && was) { this.frames = []; this.asked = null; if (Date.now() - (this.began ?? 0) < 3000) this.error = "Браузер закрылся"; }
    const ask = d.state?.dialog;
    if (!ask) this.field = null; else if (ask.kind === "prompt" && !was?.dialog) { this.field = InputState.new({ value: ask.value ?? "" }); this.field.on("submit", (_e, cx) => { this.reply(true); cx.notify(); }); this.field.focus(); }
    this.told?.(d.state, was);
    return true;
  }
  frame(f) {
    if (this.frames.at(-1)?.name === f.name) return;
    this.frames = [...this.frames, f].slice(-DEEP);
    this.draw();
  }
  draw() { this.view.set_props({ live: this }); }

  /** Called at every drawing that shows it. `url`: an address or a path; `version`: another one loads it anew. */
  show(url, version, w, h, night) {
    if (!this.engine.ws || w < 50 || h < 50) return;
    if (!this.on) { this.on = true; this.engine.follow(this.topic); }
    const want = `${url}\n${version}`, look = { width: Math.round(w), height: Math.round(h), dark: night, scale: sharp() }, size = JSON.stringify(look);
    // The window was zoomed: only a browser started anew draws as sharply as it takes now.
    if (this.asked === want && this.sharp !== look.scale) this.asked = null;
    if (this.asked !== want) {
      if (this.error && this.tried === want) return;
      const again = this.url === url && Boolean(this.asked);
      if (this.url !== url && this.alone) this.frames = [];
      Object.assign(this, { asked: want, tried: want, sharp: look.scale, url, size, began: Date.now(), error: null, failed: false });
      this.engine.call("web.open", { tab: this.tab, url, ...look, dir: `${appHome()}/cache/kit`, alone: this.alone, again }, true)
        // The old link took the question with it.
        .catch(e => { if (this.asked !== want) return; if (unlinked(e.message)) this.asked = null; else this.error = wrong(e, "Страница не открылась").text; this.redraw(); });
    } else if (this.size !== size && !this.sizing) {
      // The panel is being pulled: a page set anew at every step would only stutter.
      this.sizing = true;
      this.cx.timer.after(STILL, cx => { this.sizing = false; this.size = size; this.call("web.size", look); cx.notify(); });
    }
  }
  /** Nobody looks any more. `quiet`: what sounds there falls silent. */
  hide(quiet) {
    if (!this.on) return;
    this.on = false; this.held = null;
    if (quiet) this.act("pause");
    this.engine.leave(this.topic);
  }
  close() { this.hide(); this.call("web.close"); Object.assign(this, { asked: null, url: null, state: null, frames: [], error: null, failed: false }); }
  /** Whether what was asked for is on screen, or why not is known. */
  get ready() { return this.frames.length > 0 || Boolean(this.error || this.state?.error || this.failed); }
  get redraw() { return () => this.cx.notify(); }
  call(op, args = {}) { return this.engine.call(op, { tab: this.tab, ...args }, true).catch(() => {}); }
  act(what, args) { return this.call("web.do", { do: what, ...args }); }
  retry() { if (this.error) Object.assign(this, { error: null, tried: null, asked: null }); else this.act("reload"); }

  /** One question at a time keeps them in their order; what comes meanwhile goes together. */
  send(e) {
    put(this.line, e);
    if (this.busy) return;
    this.busy = true;
    const l = this.line;
    this.line = [];
    this.call("web.input", { l }).then(() => { this.busy = false; const e = this.line.pop(); if (e) this.send(e); });
  }
  key(e, cx) {
    if (this.state?.dialog) { if (["enter", "escape"].includes(e.key)) { this.reply(e.key === "enter"); this.redraw(); } return true; }
    const main = window()?.platform === "macos" ? e.modifiers.platform : e.modifiers.control;
    if (main && !e.modifiers.alt && e.key === "v") { const text = cx.read_from_clipboard(); if (text) this.act("paste", { text }); return true; }
    if (main && e.key === "r") { this.act("reload"); return true; }
    // Option writes a sign of its own; to the page it isn't a chord.
    const sign = e.key_char && e.key.length === 1 && !main;
    this.send({ t: "key", key: e.key, char: main ? null : e.key_char ?? null, mods: BITS(e.modifiers) & (sign ? ~1 : ~0) });
    return true;
  }
  reply(accept) { this.act("dialog", { accept, text: this.field?.value() ?? "" }); this.field = null; this.focus.focus(); }
  choose(many) { pickFiles({ prompt: "Выбрать", multiple: many }).then(paths => { if (paths?.length) this.act("files", { paths }); }).catch(() => {}); }

  /** The picture and what stands over it, in a box of this size. */
  render(t, w, h, { url = this.state?.url } = {}) {
    const why = this.error ?? this.state?.error, ask = this.state?.dialog;
    return div().w(w).h(h).flex_none().relative().overflow_hidden().children([
      !why && this.view,
      why && v_flex().absolute().inset_0().child(empty(t, why)).child(h_flex().px(14).gap(6).child(action(t, "kit-live-again", "Повторить", true, () => this.retry())).child(action(t, "kit-live-out", "Открыть в браузере", false, () => outside(url)))),
      ask && h_flex().absolute().inset_0().items_start().justify_center().pt(48).bg("#00000055").on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_key_down((e, cx) => { if (e.key === "escape") { this.reply(false); cx.stop_propagation(); cx.notify(); } }).child(this.ask(t, ask, w)),
    ].filter(Boolean));
  }
  ask(t, { kind, text }, w) {
    return v_flex().w(Math.min(380, w - 32)).p(14).gap(12).rounded(12).bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(13).line_height("19px").children([
      v_flex().id("kit-live-said").max_h(240).overflow_y_scroll().child(text || " "),
      this.field && h_flex().h(30).px(8).items_center().rounded(7).bg(t.hover).child(Input.new(this.field).flex_1().h(24)),
      h_flex().justify_end().gap(6).children([kind !== "alert" && action(t, "kit-live-no", "Отмена", false, () => this.reply(false)), action(t, "kit-live-yes", "OK", true, () => this.reply(true))].filter(Boolean)),
    ].filter(Boolean));
  }
}
/** The person's own browser, only when a button says so. */
export const outside = url => { if (url) exec("open", [url]).catch(() => {}); };
