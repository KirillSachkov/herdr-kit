// An HTML file or a video that lives in the panel. The engine's browser draws it, unseen; here its pictures follow one another, and the mouse and the keys go to it.
import { div, image, View } from "gpui-kit";
import { h_flex, Input, InputState, v_flex } from "gpui-base";
import { appHome, pickFiles, window } from "herdr";
import { fileOf } from "./actions.js";
import { action } from "./comments.js";
import { menuFor } from "./file-tools.js";
import { pressed } from "./keys.js";
import { T } from "./lang.js";
import { locationOf, playerBox, put, samePage, Sizing } from "./preview.js";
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

// The scale belongs to the browser process. A change of window zoom must never restart it.
const SCALE = 2;
let serial = 0;

/** Only the picture: it changes up to forty times a second, and nothing around it has to be drawn again. Without `update`, like a turn. */
class Picture extends View {
  init({ live }, cx) { this.live = live; this.cx = cx; }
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
  constructor(cx, engine, go) {
    Object.assign(this, { cx, engine, go, frames: [], line: [], sizing: new Sizing() });
    this.focus = cx.focus_handle();
    this.view = cx.new(Picture, { live: this });
  }
  use(doc) {
    if (samePage(this.doc, doc)) { this.doc = doc; return; }
    this.close();
    const tab = `file-${Date.now()}-${++serial}`;
    Object.assign(this, { doc, tab, topic: `web:${tab}` });
  }

  /** What the engine tells of it. Whether the part around the picture has something new to draw. */
  hear(d) {
    if (!d || !this.on) return false;
    // A changed viewport also resizes the player around the picture. Other frames draw on their own.
    const last = this.frames.at(-1);
    const layout = d.frame && (d.frame.w !== last?.w || d.frame.h !== last?.h);
    if (d.frame) this.frame(d.frame);
    if (d.cursor) { this.cursor = d.cursor; this.draw(); }
    if (d.copied) this.cx.write_to_clipboard(d.copied);
    if (d.link) this.go(this.doc, d.link, { menu: false });
    if (d.menu) this.go(this.doc, d.menu.url, { menu: true, ...d.menu });
    if (d.unavailable) store.say(T("Couldn't get the image"));
    if (d.download) this.go(this.doc, d.download, { download: true, suggested: d.suggested });
    if (d.downloadFailed) store.say(T("Download failed"));
    if (d.file) store.copySaved(d.file);
    if (d.choose) this.choose(d.choose.many);
    if (d.failed) { this.failed = true; return true; }
    if (d.state === undefined) return Boolean(layout);
    const was = this.state;
    this.state = d.state;
    // The browser ended or was put to rest: whoever looks gets the page again. Not at once a second time.
    if (!d.state && was) { this.frames = []; this.asked = null; if (Date.now() - (this.began ?? 0) < 3000) this.error = T("The browser has closed"); }
    const ask = d.state?.dialog;
    if (!ask) this.field = null; else if (ask.kind === "prompt" && !was?.dialog) { this.field = InputState.new({ value: ask.value ?? "" }); this.field.on("submit", (_e, cx) => { this.reply(true); cx.notify(); }); this.field.focus(); }
    const resized = d.state?.movie?.[0] !== was?.movie?.[0] || d.state?.movie?.[1] !== was?.movie?.[1];
    return layout || resized || !d.state && Boolean(was) || was?.error !== d.state?.error || Boolean(ask || was?.dialog);
  }
  frame(f) {
    if (this.frames.at(-1)?.name === f.name) return;
    this.frames = [...this.frames, f].slice(-DEEP);
    this.draw();
  }
  draw() { this.view.set_props({ live: this }); }

  /** A change of size, theme or file timestamp never navigates the page. */
  show(url, suffix, w, h, night) {
    if (!this.engine.ws || w < 50 || h < 50) return;
    if (!this.on) { this.on = true; this.engine.follow(this.topic); }
    const box = playerBox(this.doc.kind, this.state?.movie, w, h);
    const want = locationOf(url, suffix), look = { width: Math.round(box.w), height: Math.round(box.h), dark: night, scale: SCALE };
    if (this.asked !== want) {
      if (this.error && this.tried === want) return;
      const tab = this.tab;
      if (this.url !== url) this.frames = [];
      this.sizing.reset(look);
      Object.assign(this, { asked: want, tried: want, url, version: this.doc.version, began: Date.now(), error: null, failed: false });
      this.engine.call("web.open", { tab, url, suffix, ...look, dir: `${appHome()}/cache/kit` }, true)
        .then(() => {
          if (this.tab !== tab) return this.engine.call("web.close", { tab }, true);
          if (!this.on) this.act("pause");
        })
        .catch(e => { if (this.tab !== tab || this.asked !== want) return; if (unlinked(e.message)) this.asked = null; else this.error = wrong(e, T("Couldn't open the page")).text; this.redraw(); });
    } else {
      this.sizing.set(look, run => this.cx.timer.after(STILL, run), size => this.call("web.size", size));
    }
  }
  /** Nobody looks any more. `quiet`: what sounds there falls silent. */
  hide(quiet) {
    if (!this.on) return;
    this.on = false; this.held = null; this.sizing.reset();
    if (quiet) this.act("pause");
    this.engine.leave(this.topic);
  }
  /** A closed editor may hold megabytes of source. Retain just the page and its path. */
  park() {
    this.hide(true);
    if (!this.asked || this.error || this.failed || this.state?.dialog) this.close();
    else this.doc = { full: this.doc.full };
  }
  close() {
    if (!this.doc) return;
    this.hide();
    if (this.asked) this.call("web.close");
    Object.assign(this, { tab: null, topic: null, doc: null, asked: null, tried: null, url: null, state: null, field: null, cursor: null, frames: [], error: null, failed: false, line: [], busy: false });
  }
  /** Whether what was asked for is on screen, or why not is known. */
  get ready() { return this.frames.length > 0 || Boolean(this.error || this.state?.error || this.state?.dialog || this.failed); }
  get redraw() { return () => this.cx.notify(); }
  call(op, args = {}) { return this.engine.call(op, { tab: this.tab, ...args }, true).catch(() => {}); }
  act(what, args) { return this.call("web.do", { do: what, ...args }); }
  retry() { this.version = this.doc.version; if (this.error) Object.assign(this, { error: null, tried: null, asked: null }); else this.act("reload"); }

  /** One question at a time keeps them in their order; what comes meanwhile goes together. */
  send(e) {
    put(this.line, e);
    this.flush();
  }
  flush() {
    if (this.busy || !this.line.length) return;
    this.busy = true;
    const l = this.line, tab = this.tab;
    this.line = [];
    this.call("web.input", { l }).then(() => { if (tab === this.tab) { this.busy = false; this.flush(); } });
  }
  key(e, cx) {
    if (this.state?.dialog) { if (["enter", "escape"].includes(e.key)) { this.reply(e.key === "enter"); this.redraw(); } return true; }
    const main = window()?.platform === "macos" ? e.modifiers.platform : e.modifiers.control;
    if (pressed(e, "copy") && ["audio", "video"].includes(this.doc.kind)) { store.fileAction("file", { path: this.doc.full }); return true; }
    if (main && !e.modifiers.alt && e.key === "v") { const text = cx.read_from_clipboard(); if (text) this.act("paste", { text }); return true; }
    if (pressed(e, "reload")) { this.retry(); this.redraw(); return true; }
    // Option writes a sign of its own; to the page it isn't a chord.
    const sign = e.key_char && e.key.length === 1 && !main;
    this.send({ t: "key", key: e.key, char: main ? null : e.key_char ?? null, mods: BITS(e.modifiers) & (sign ? ~1 : ~0) });
    return true;
  }
  reply(accept) { this.act("dialog", { accept, text: this.field?.value() ?? "" }); this.field = null; this.focus.focus(); }
  choose(many) { const tab = this.tab; pickFiles({ prompt: T("Choose"), multiple: many }).then(paths => { if (this.tab === tab && paths?.length) this.act("files", { paths }); }).catch(() => {}); }

  /** The picture and what stands over it, in a box of this size. */
  render(t, w, h, { url, still }) {
    const why = this.error ?? this.state?.error, ask = this.state?.dialog;
    const frame = this.frames.at(-1), media = frame && ["video", "audio"].includes(this.doc.kind);
    return div().id("kit-live-area").w(w).h(h).flex_none().relative().overflow_hidden()
      .when(Boolean(media), el => el.on_mouse_down("right", menuFor(fileOf(this.doc)))).children([
      !why && still && image(`cache/kit/${still.name}`).absolute().top(0).left(0).w(still.w).h(still.h),
      !why && frame && (media ? div().absolute().left(Math.round((w - frame.w) / 2)).top(Math.round((h - frame.h) / 2)).w(frame.w).h(frame.h).child(this.view) : this.view),
      why && v_flex().absolute().inset_0().child(empty(t, why)).child(h_flex().px(14).gap(6).child(action(t, "kit-live-again", T("Try again"), true, () => this.retry())).child(action(t, "kit-live-out", T("Open in the browser"), false, () => store.outside({ path: url, browser: true, suffix: this.doc.suffix })))),
      ask && h_flex().absolute().inset_0().items_start().justify_center().pt(48).bg("#00000055").on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_key_down((e, cx) => { if (e.key === "escape") { this.reply(false); cx.stop_propagation(); cx.notify(); } }).child(this.ask(t, ask, w)),
    ].filter(Boolean));
  }
  ask(t, { kind, text }, w) {
    return v_flex().w(Math.min(380, w - 32)).p(14).gap(12).rounded(12).bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(13).line_height("19px").children([
      v_flex().id("kit-live-said").max_h(240).overflow_y_scroll().child(text || " "),
      this.field && h_flex().h(30).px(8).items_center().rounded(7).bg(t.hover).child(Input.new(this.field).flex_1().h(24)),
      h_flex().justify_end().gap(6).children([kind !== "alert" && action(t, "kit-live-no", T("Cancel"), false, () => this.reply(false)), action(t, "kit-live-yes", "OK", true, () => this.reply(true))].filter(Boolean)),
    ].filter(Boolean));
  }
}
