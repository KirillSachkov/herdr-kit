// Files of the thread on screen: a tree with search, and in its place the open file.
import { div, image } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState, Input, InputState, ScrollHandle, Scrollbar, Textarea, TextareaState, TextView } from "gpui-base";
import { checking, exec, nextCommand, settings, theme, window } from "herdr";
import { Engine } from "./engine.js";
import { base } from "./model.js";
import { isMarkdown, langOf, linesLabel, linesOf, locate, spanOf } from "./code.js";
import { action, Draft, DRAFT_H, noteCard, sendButton } from "./comments.js";
import { blocks, caret, definitions, table } from "./markdown.js";
import { codeFont, empty, MARK, markColor, Place, Repo, Rows, treeName } from "./panel.js";
import * as store from "./store.js";
import { icon, iconButton, segments } from "./ui.js";

const ROW = 27;
/** A page is drawn whole; a huge one in portions. */
const PORTION = 300;
// The font Herdr ships for its own text has no bold.
const FACE = ".SystemUIFont", PAGE = 14, LINE = 22, BIG = { h1: 1.8, h2: 1.33, h3: 1.13 };
const CODE = new Set(["code", "front", "table"]);
const zoom = () => settings().zoom || 1;
const parent = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));

export class Files {
  constructor(cx) {
    /** Open folders of each root, and what is in them. */
    this.open = new Map();
    this.entries = new Map();
    /** The file each root shows, and files with unsaved edits by full path. */
    this.shown = new Map();
    this.docs = new Map();
    this.at = 0;
    this.view = new Rows(cx, "kit-tree");
    this.engine = new Engine(cx, [], topic => { if (this.repo.event(topic)) this.reread(); });
    this.place = new Place(this.engine);
    this.repo = new Repo(this.engine);
    this.search = InputState.new({ placeholder: "Найти файл или текст" });
    this.search.on("change", (_e, cx) => { this.at = 0; this.look(cx); cx.notify(); });
    this.search.on("submit", (_e, cx) => { this.pick(this.rows?.[this.at]); cx.notify(); });
    this.seen = 0;
    this.focus = cx.focus_handle();
    if (checking()) return;
    // The editor doesn't tell when its selection moves.
    cx.timer.every(200, cx => {
      const d = this.doc;
      if (!d?.editor || this.draft || window()?.active === false || store.panelShown() !== "files") return;
      const s = d.editor.selected_range();
      if (s.start === d.at?.start && s.end === d.at?.end) return;
      d.at = s;
      if (s.start === s.end) d.plus = null;
      cx.notify();
    });
    cx.spawn(async cx => {
      for (;;) if (await nextCommand() === "close") { if (this.piece) this.finish(); else if (this.doc) this.back(); else store.hidePanel(); cx.notify(); }
    });
  }

  get root() { return this.repo.root; }
  get doc() { return this.shown.get(this.root) ?? null; }

  // The tree

  folders() { let s = this.open.get(this.root); if (!s) this.open.set(this.root, s = new Set([""])); return s; }
  async list(dirs = [...this.folders()]) {
    const root = this.root;
    try {
      const got = await this.engine.call("tree", { root, dirs });
      if (root !== this.root) return;
      for (const d of dirs) this.entries.set(d, got[d] ?? []);
      this.listed = true;
    } catch (e) { this.error = String(e.message ?? e); }
  }
  reread() {
    if (window()?.visible === false) { this.late = true; return; }
    this.late = false;
    this.list();
    if (this.doc) this.sync(this.doc);
    if (this.query) this.look();
  }
  toggle(path) {
    const open = this.folders();
    if (open.delete(path)) return;
    open.add(path);
    this.list([path]);
  }
  tree() {
    const out = [], open = this.folders();
    const walk = (dir, depth) => {
      for (const [name, isDir, ignored] of this.entries.get(dir) ?? []) {
        const path = dir ? `${dir}/${name}` : name;
        out.push({ path, name, depth, dir: Boolean(isDir), ignored: Boolean(ignored), open: Boolean(isDir) && open.has(path) });
        if (isDir && open.has(path)) walk(path, depth + 1);
      }
    };
    walk("", 0);
    return out;
  }

  // Search: names first, then text

  get query() { return this.search.value().trim(); }
  async look(cx) {
    const q = this.query, root = this.root, n = this.asked = (this.asked ?? 0) + 1;
    if (!q) { this.found = null; return; }
    const same = () => n === this.asked && root === this.root;
    try {
      const names = await this.engine.call("find", { root, q });
      if (!same()) return;
      this.found = { names: names.slice(0, 40), text: this.found?.text ?? [] };
      if (cx) await new Promise(done => cx.timer.after(150, done));
      if (!same()) return;
      const text = q.length > 2 ? await this.engine.call("grep", { root, q }) : [];
      if (same()) this.found = { names: names.slice(0, 40), text: text.slice(0, 200) };
    } catch (e) { if (same()) this.error = String(e.message ?? e); }
  }
  pick(r) {
    if (!r) return;
    if (r.dir) this.toggle(r.path);
    else this.show(r.path, r.line ? { a: r.line } : {});
  }

  // The open file

  async show(path, more = {}) {
    const root = this.root, full = `${root}/${path}`;
    this.draft?.close();
    this.finish();
    this.leave();
    store.fit("code");
    let d = this.docs.get(full);
    if (!d) {
      d = { root, path, full, kind: "loading", scroll: ScrollHandle.new(), undo: [], limit: PORTION };
      this.docs.set(full, d);
    }
    d.from = more.from; d.goto = more.a ? { a: more.a, b: more.b ?? more.a } : null;
    // A line is a place in the source; the drawn page has none.
    d.source = Boolean(more.a);
    this.shown.set(root, d);
    store.setFileOpen(true);
    if (d.kind === "loading") await this.sync(d);
    this.reveal(d);
  }
  /** Reads the file again; unsaved edits stay and the newer version waits for a decision. */
  async sync(d) {
    let r;
    try { r = await this.engine.call("read", { path: d.full }); }
    catch (e) {
      if (!String(e.message).startsWith("Движок")) { d.gone = true; if (d.kind === "loading") d.kind = "gone"; }
      return;
    }
    if (this.docs.get(d.full) !== d) return;
    d.gone = false;
    if (r.kind !== "text") { d.kind = r.kind; return; }
    if (d.kind === "text" && r.version === d.version) return;
    if (d.dirty || this.piece?.d === d) { d.newer = r; return; }
    d.version = r.version; d.saved = d.text = r.text; d.undo = []; d.picked = null;
    if (d.editor) { const at = d.editor.selected_range(); d.editor.set_value(r.text); if (this.doc === d && at.start) d.editor.set_selected_range({ start: Math.min(at.start, r.text.length), end: Math.min(at.end, r.text.length) }); }
    else this.edit(d);
    d.kind = "text";
  }
  edit(d) {
    const t = theme(), f = codeFont();
    d.editor = EditorState.new({
      language: langOf(d.path), value: d.text, font_family: f.family, font_size: f.size, soft_wrap: isMarkdown(d.path), hard_tabs: /^\t/m.test(d.text),
      tab_size: /^\t/m.test(d.text) || /^ {4}\S/m.test(d.text) && !/^ {2}\S/m.test(d.text) ? 4 : 2,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi3, constant: t.ansi6, heading: t.ansi4, link: t.ansi4 },
    });
    d.editor.on("change", (_e, cx) => {
      // Text put there by the page is no edit.
      if (this.reading(d) || d.editor.value() === d.text) return;
      d.undo = [];
      this.change(d, d.editor.value());
      cx.notify();
    });
  }
  change(d, text) {
    d.text = text; d.dirty = text !== d.saved; d.picked = null;
    if (!d.dirty) d.newer = null;
  }
  /** Page or source. Both show the same text; the source takes over what was changed on the page. */
  showAs(d, page) {
    this.draft?.close();
    this.finish();
    d.source = false; d.picked = d.plus = null;
    if (!page && d.editor.value() !== d.text) d.editor.set_value(d.text);
    store.setPreview(page);
  }
  reveal(d) {
    if (!d.goto || !d.editor) return;
    if (d.editor.value() !== d.text) d.editor.set_value(d.text);
    d.editor.set_selected_range(spanOf(d.text, d.goto.a, d.goto.b));
    d.at = d.editor.selected_range();
    d.goto = null;
  }
  async save(d) {
    if (!d?.dirty || d.saving) return;
    d.saving = true;
    const text = d.text;
    try {
      const r = await this.engine.call("write", { path: d.full, text, version: d.version });
      d.version = r.version; d.saved = text; d.dirty = d.text !== text; d.newer = null; d.failed = null;
    } catch (e) {
      if (String(e.message).includes("conflict")) await this.sync(d);
      else d.failed = String(e.message ?? e);
    } finally { d.saving = false; }
  }
  take(d, mine) {
    this.finish();
    const r = d.newer;
    d.newer = null; d.version = r.version;
    if (mine) return this.save(d);
    d.saved = d.text = r.text; d.dirty = false; d.undo = []; d.picked = null;
    d.editor.set_value(r.text);
  }
  /** A file with nothing to lose is dropped; one with edits waits to be opened again. */
  leave() {
    const d = this.doc;
    this.shown.delete(this.root);
    if (!d || d.dirty) return;
    d.editor?.release();
    d.scroll.release();
    this.docs.delete(d.full);
  }
  back() {
    const from = this.doc?.from;
    this.draft?.close();
    this.finish();
    this.leave();
    store.setFileOpen(false);
    if (from) store.showPanel(from, true);
    else store.fit("list");
  }

  selection(d) {
    if (this.reading(d)) return d.picked ?? null;
    const s = d.at ?? { start: 0, end: 0 }, at = linesOf(d.text, s);
    // Whole lines for a bare cursor, the selected words within one line, whole lines for several.
    const lines = d.text.split("\n").slice(at.a - 1, at.b), quote = at.a === at.b && s.end > s.start ? d.text.slice(s.start, s.end).replace(/\n$/, "") : lines.join("\n");
    return { ...at, quote };
  }
  comment(d, s = this.selection(d)) {
    // Only what a comment keeps: a selection on the page also knows where it was drawn.
    if (s) s = { a: s.a, b: s.b, quote: s.quote };
    if (!s || this.draft) return;
    this.finish();
    this.write(d, { root: d.root, path: d.path, ...s });
  }
  write(d, target) {
    this.draft?.close();
    this.draft = new Draft(target, () => { this.draft = null; d.picked = d.plus = null; });
  }

  // Editing on the page: one block at a time turns into its source and back

  /** The page's blocks; the one being edited is `piece`, whatever its text parses to. */
  parts(d) {
    const p = this.piece?.d === d ? this.piece : null;
    if (d.parts?.text === d.text && d.parts.piece === p) return d.parts.list;
    let list;
    if (!p) list = blocks(d.text);
    else {
      const line = d.text.slice(0, p.start).split("\n").length, lines = d.text.slice(0, p.end).split("\n").length;
      const after = blocks(d.text.slice(p.end)).map(b => ({ ...b, start: b.start + p.end, end: b.end + p.end, a: b.a + lines - 1, b: b.b + lines - 1 }));
      list = [...blocks(d.text.slice(0, p.start)), { kind: p.kind, start: p.start, end: p.end, a: line, b: lines, piece: true }, ...after];
    }
    d.parts = { text: d.text, piece: p, list };
    d.links = definitions(d.text);
    return list;
  }
  /** `at`: where the cursor goes, from the block's start. */
  begin(d, b, at, before = d.text) {
    const value = d.text.slice(b.start, b.end).replace(/\r/g, "");
    const input = TextareaState.new({ value });
    input.set_auto_grow(1, 400);
    const p = this.piece = { d, start: b.start, end: b.end, kind: b.kind, input, before };
    input.on("change", (_e, cx) => {
      if (this.piece !== p) return;
      const v = d.text.includes("\r\n") ? input.value().replace(/\n/g, "\r\n") : input.value();
      const text = d.text.slice(0, p.start) + v + d.text.slice(p.end);
      p.end = p.start + v.length;
      this.change(d, text);
      cx.notify();
    });
    input.focus();
    input.set_selected_range({ start: at, end: at });
    d.picked = null;
  }
  /** Back to the drawn text. Says what was cut when an emptied block went away with its blank lines. */
  finish() {
    const p = this.piece;
    if (!p) return null;
    const { d } = p, value = d.text.slice(p.start, p.end);
    this.piece = null;
    let cut = null;
    if (!value.trim()) {
      const gap = /^\s*\n/.exec(d.text.slice(p.end))?.[0].length ?? 0;
      cut = { from: p.start, by: p.end - p.start + gap };
      this.change(d, p.fresh ? p.before : d.text.slice(0, p.start) + d.text.slice(p.end + gap));
    } else if (p.fresh && p.before.endsWith("\n") && !d.text.endsWith("\n")) this.change(d, `${d.text}\n`);
    if (d.text !== p.before) d.undo.push(p.before);
    p.input.release();
    return cut;
  }
  /** A new paragraph after the last one. */
  append(d) {
    const before = d.text, text = before.trimEnd();
    this.change(d, text ? `${text}\n\n` : "");
    this.begin(d, { kind: "text", start: d.text.length, end: d.text.length }, 0, before);
    this.piece.fresh = true;
  }
  undo(d) {
    this.finish();
    if (d.undo.length) this.change(d, d.undo.pop());
  }
  reading(d) { return isMarkdown(d.path) && !d.source && store.preview(); }

  // Drawing

  render(t, cx) {
    const place = this.place.look();
    if (!place || place.away) return empty(t, place ? "Файлы с другой машины здесь не показываю" : this.engine.error ?? "Открой тред, и здесь будут его файлы");
    this.now = place;
    if (this.repo.follow(place)) {
      this.draft?.close();
      this.finish();
      this.entries = new Map(); this.listed = false; this.error = null; this.found = null; this.at = 0;
      if (this.query) this.search.set_value("");
      store.setFileOpen(Boolean(this.doc));
    }
    if (!this.listed && !this.listing && this.engine.ws) { this.listing = true; this.list().finally(() => { this.listing = false; }); }
    this.repo.wake();
    if (this.late && window()?.visible !== false) this.reread();
    const r = store.request();
    if (r && r.at > this.seen) {
      const fresh = Date.now() - r.at < 5000;
      if (!fresh || r.find || r.root === place.root) this.seen = r.at;
      if (fresh && r.find) cx.spawn(async cx => { if (this.doc) { this.draft?.close(); this.finish(); this.leave(); store.setFileOpen(false); } this.search.focus(); cx.notify(); });
      else if (fresh && r.root === place.root) cx.spawn(async cx => { await this.show(r.path, r); cx.notify(); });
    }
    const d = this.doc;
    return v_flex().id("kit-files").size_full().min_h(0).text_size(13).text_color(t.foreground)
      // An open file takes the keyboard for its shortcuts; browsing the tree leaves it in the thread.
      .when(Boolean(d), el => el.track_focus(this.focus))
      .on_key_down((e, cx) => {
        if (e.keystroke === "cmd-s" && d) this.save(d).finally(() => {});
        else if (e.keystroke === "cmd-shift-m" && d) this.comment(d);
        else if (e.keystroke === "cmd-z" && d && !this.piece && this.reading(d)) this.undo(d);
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .children(d ? this.file(t, d, place) : this.browser(t, place));
  }

  browser(t, place) {
    const marks = new Map((this.repo.data?.work ?? []).map(f => [f.path, f.m])), dirs = new Set();
    for (const p of marks.keys()) for (let d = parent(p); d; d = parent(d)) dirs.add(d);
    const unsaved = new Set([...this.docs.values()].filter(d => d.dirty && d.root === this.root).map(d => d.path));
    const rows = this.rows = this.query && this.found
      ? [...this.found.names.map(path => ({ path, name: base(path), about: parent(path) })), ...this.found.text.map(([path, line, text]) => ({ path, line, text }))]
      : this.tree();
    const row = (r, i) => {
      const m = marks.get(r.path), at = this.query && i === this.at;
      return h_flex().id(`file-${i}-${r.path}`).h(ROW).w_full().pl(8 + (r.depth ?? 0) * 14).pr(8).gap(7).items_center().rounded(6).cursor_pointer()
        .when(Boolean(at), el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .drag_paths([`${this.root}/${r.path}`])
        .on_click((_e, cx) => { this.pick(r); cx.notify(); })
        .on_mouse_down("right", () => store.openMenu({ file: { path: `${this.root}/${r.path}` } }))
        .children(r.line ? [
          div().flex_none().max_w(150).truncate().text_color(t.muted).child(`${base(r.path)}:${r.line}`),
          div().flex_1().min_w(0).truncate().font_family(codeFont().family).text_size(11.5).text_color(t.foreground).child(r.text),
        ] : [
          r.dir ? icon(r.open ? "chevron-down" : "chevron-right", 12).text_color(t.dim) : div().w(12).flex_none(),
          icon(r.dir ? "folder" : "file-text", 13).text_color(t.dim),
          h_flex().flex_1().min_w(0).gap(7).child(div().min_w(0).truncate().text_color(r.ignored ? t.dim : m ? markColor(t, m) : t.foreground).child(r.name))
            .when(Boolean(r.about), el => el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(r.about))),
          unsaved.has(r.path) && div().flex_none().text_size(11).text_color(t.working).child("не сохранён"),
          r.dir && dirs.has(r.path) ? div().size(5).rounded(3).flex_none().bg(t.working) : m && div().id(`mark-${r.path}`).flex_none().text_size(11).text_color(markColor(t, m)).tooltip(MARK[m] ?? m).child(m === "?" ? "A" : m),
        ].filter(Boolean));
    };
    return [
      h_flex().h(36).flex_none().px(14).gap(8).items_center().child(h_flex().flex_1().min_w(0).child(treeName(t, this.repo, place))).children([sendButton(t, place)].filter(Boolean)),
      h_flex().h(30).mx(8).mb(6).px(8).gap(8).flex_none().items_center().rounded(7).bg(t.hover)
        .on_key_down((e, cx) => {
          const n = this.rows?.length ?? 0;
          if (e.key === "escape") { this.search.set_value(""); this.found = null; this.search.blur(); }
          else if ((e.key === "down" || e.key === "up") && n) { this.at = (this.at + (e.key === "down" ? 1 : n - 1)) % n; this.view.reveal(this.at); }
          else return;
          cx.stop_propagation(); cx.notify();
        })
        .child(icon("search", 13).text_color(t.dim)).child(Input.new(this.search).flex_1().h(24).text_size(12.5).text_color(t.foreground)),
      rows.length ? this.view.render(rows.map(() => ROW), i => div().px(6).w_full().flex_none().child(row(rows[i], i)))
        : empty(t, this.error ?? this.engine.error ?? (this.query ? "Ничего не нашлось" : this.listed ? "Папка пуста" : "Загружаю…")),
    ];
  }

  file(t, d, place) {
    const all = store.notes().filter(n => n.root === d.root && n.path === d.path && !n.old);
    if (d.kind === "text" && (d.placed?.text !== d.text || d.placed.all !== JSON.stringify(all))) {
      const lines = d.text.split("\n");
      d.placed = { text: d.text, all: JSON.stringify(all), list: all.map(n => ({ n, at: locate(lines, n) })).sort((x, y) => x.at.a - y.at.a) };
    }
    const placed = d.kind === "text" ? d.placed.list : [], reading = this.reading(d), s = d.kind === "text" ? this.selection(d) : null;
    const bar = (text, ...buttons) => h_flex().flex_none().min_h(36).px(14).py(5).gap(8).items_center().bg(t.raised).text_size(12.5).child(div().flex_1().min_w(0).child(text)).children(buttons);
    const dir = parent(d.path), changed = [...(this.repo.data?.work ?? []), ...(this.repo.data?.done ?? [])].some(f => f.path === d.path);
    const views = [
      ...(isMarkdown(d.path) && d.kind === "text" ? [{ id: "page", glyph: "file-text", label: "Страница", run: () => this.showAs(d, true) }] : []),
      { id: "text", glyph: "code", label: "Текст", run: () => { if (reading) this.showAs(d, false); } },
      ...(changed ? [{ id: "diff", glyph: "git-compare", label: "Изменения", run: () => { this.finish(); store.openChange(d.root, d.path); } }] : []),
    ];
    const card = ({ n, at }) => this.draft?.target.id === n.id ? this.draft.render(t)
      : noteCard(t, n, at, { ...(reading ? {} : { go: at => { d.goto = at; this.reveal(d); } }), edit: n => this.write(d, n) });
    // A new comment in the source floats by the lines it's about.
    const floating = !reading && this.draft && !this.draft.target.id && d.plus != null;
    return [
      h_flex().h(36).flex_none().pl(8).pr(10).gap(6).items_center()
        .child(iconButton(t, "kit-back", "chevron-left", d.from ? "К изменениям" : "К списку файлов", () => this.back(), 15))
        .child(h_flex().id("kit-path").flex_1().min_w(0).tooltip(d.full).child(div().min_w(0).truncate().text_color(t.dim).child(dir ? `${dir}/` : "")).child(div().flex_none().max_w(260).truncate().font_medium().child(base(d.path))))
        .children([
          reading && d.undo.length > 0 && !this.piece && iconButton(t, "kit-undo", "undo", "Отменить правку ⌘Z", () => this.undo(d)),
          (views.length > 1) && segments(t, "kit-view", reading ? "page" : "text", views),
          d.dirty && action(t, "kit-save", "Сохранить ⌘S", !d.newer, cx => { this.save(d).finally(() => cx.notify?.()); }),
          sendButton(t, place),
        ].filter(Boolean)),
      ...(d.newer ? [bar("Файл изменился на диске, пока ты его правил", action(t, "kit-theirs", "Взять с диска", false, () => this.take(d, false)), action(t, "kit-mine", "Оставить мой", true, () => this.take(d, true)))] : []),
      ...(d.gone && d.kind === "text" ? [bar("Файла больше нет на диске")] : []),
      ...(d.failed ? [bar(`Не сохранилось: ${d.failed}`)] : []),
      d.kind === "text" ? (reading ? this.page(t, d, placed, card) : this.source(d).child(Editor.new(d.editor).font_family(codeFont().family).text_size(codeFont().size).size_full()).children(this.beside(t, d, s, floating)))
        : d.kind === "image" ? h_flex().flex_1().min_h(0).p(14).items_center().justify_center().child(image(d.full).max_w_full().max_h_full())
          : v_flex().flex_1().child(empty(t, { loading: "Загружаю…", gone: "Такого файла нет", large: "Файл больше 2 МБ, здесь его не открыть", binary: "Это не текст" }[d.kind]))
            .when(d.kind === "large" || d.kind === "binary", el => el.child(h_flex().px(14).child(action(t, "kit-open", "Открыть в программе", false, () => { exec("open", [d.full]).catch(() => {}); })))),
      ...(!reading && (placed.length || this.draft && !floating) ? [v_flex().id("kit-notes").flex_none().max_h(300).p(8).gap(6).border_t(1).border_color(t.border).overflow_y_scroll()
        .children([!floating && this.draft && !this.draft.target.id && this.draft.render(t), ...placed.map(card)].filter(Boolean))] : []),
      ...(d.kind === "text" && !this.draft ? [h_flex().h(36).flex_none().pl(14).pr(8).gap(8).items_center().border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
        .child(div().flex_1().child(s ? linesLabel(s) : this.piece ? "Esc – закончить правку" : "Клик – править, выделение – комментировать"))
        .children(s ? [action(t, "kit-comment", "Комментарий ⌘⇧M", false, () => this.comment(d))] : [])] : []),
    ];
  }

  // The source with a "+" by the selection

  source(d) {
    return div().id("kit-source").flex_1().min_h(0).w_full().pl(6).relative()
      .on_size_change(size => { this.tall = size.height / zoom(); })
      .on_mouse_down("left", () => { this.held = true; if (!this.draft) d.plus = null; })
      .on_window_mouse_up("left", (e, cx) => {
        if (!this.held) return;
        this.held = false;
        const y = (e.local_position?.y ?? 0) / zoom(), s = d.editor?.selected_range();
        if (this.draft || !s || s.start === s.end) return;
        d.at = s; d.plus = y;
        cx.notify();
      })
      .on_scroll_wheel((_e, cx) => { if (d.plus != null && !this.draft) { d.plus = null; cx.notify(); } });
  }
  beside(t, d, s, floating) {
    if (d.plus == null) return [];
    const most = (this.tall ?? 400) - 8;
    if (floating) return [div().absolute().right(14).left(40).top(Math.max(4, Math.min(d.plus + 12, most - DRAFT_H))).shadow_lg().rounded(8).child(this.draft.render(t))];
    return s && !this.draft ? [this.plus(t, () => this.comment(d)).right(14).top(Math.max(4, Math.min(d.plus - 12, most - 24)))] : [];
  }
  plus(t, run) {
    return h_flex().id("kit-plus").absolute().size(24).items_center().justify_center().rounded(6).border_1().border_color(t.border).bg(t.raised).text_color(t.foreground).shadow_sm().cursor_pointer()
      .hover(s => s.bg(t.hover)).tooltip("Оставить комментарий").accessibility_label("Оставить комментарий")
      // On the press: by the click Herdr has already dropped the selection.
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); run(); cx.notify(); }).child(icon("plus", 14));
  }

  // Markdown as a page: every block is drawn on its own, a click turns it into text to edit

  page(t, d, placed, card) {
    const list = this.parts(d), shown = list.slice(0, d.limit), draft = this.draft && !this.draft.target.id ? this.draft : null;
    // Comments stand under the block their last line is in; lost ones under the nearest.
    const under = new Map(), home = line => { let i = shown.findIndex(b => b.b >= line); return i < 0 ? shown.length - 1 : i; };
    const put = (i, el) => under.set(i, [...(under.get(i) ?? []), el]);
    for (const p of placed) put(home(p.at.b), card(p));
    if (draft) { put(home(draft.target.b), draft.render(t)); placed = [...placed, { n: draft.target, at: draft.target }]; }
    const rows = shown.map((b, i) => v_flex().id(`kit-block-${i}`).w_full().flex_none().children([this.block(t, d, b, i, placed), ...(under.get(i) ?? []).map(el => div().pl(18).pr(12).py(4).w_full().child(el))]));
    return div().flex_1().min_h(0).w_full().relative()
      .on_window_mouse_up("left", (e, cx) => this.release(d, e, cx))
      .child(v_flex().id(`kit-page-${d.full}`).absolute().inset_0().overflow_y_scroll().track_scroll(d.scroll).py(8).children([
        ...rows,
        list.length > d.limit
          ? h_flex().flex_none().p(18).child(action(t, "kit-page-more", `Показать ещё ${Math.min(PORTION, list.length - d.limit)} из ${list.length - d.limit}`, false, () => { d.limit += PORTION; }))
          : div().id("kit-page-end").flex_1().min_h(90).w_full().cursor_text().on_click((_e, cx) => { if (this.ended) { this.ended = false; return; } this.append(d); cx.notify(); }),
      ]))
      .child(Scrollbar.vertical(`kit-page-${d.full}`).absolute().inset_0());
  }
  block(t, d, b, i, placed) {
    if (b.piece) return this.editing(t, d);
    const source = d.text.slice(b.start, b.end), g = this.press, across = g?.to != null && i >= Math.min(g.i, g.to) && i <= Math.max(g.i, g.to);
    const p = d.picked, inside = p && p.b >= b.a && p.a <= b.b, last = inside && p.b <= b.b;
    const plus = !this.draft && !g && !this.piece && (p ? last : this.over === i);
    return div().id(`kit-text-${i}`).relative().w_full().flex_none().pl(18).pr(42).py(b.kind[0] === "h" ? 7 : 4).cursor_text().font_family(FACE).text_size(PAGE).line_height(`${LINE}px`)
      .when(Boolean(across || inside && p.whole), el => el.bg(`${t.accent}22`))
      .on_hover((over, cx) => { if (over) this.over = i; else if (this.over === i) this.over = null; else return; cx.notify(); })
      .on_mouse_down("left", (e, cx) => {
        const cut = this.cut, start = cut && b.start > cut.from ? b.start - cut.by : b.start;
        this.cut = null;
        this.press = { i, start, b, x: e.position.x, y: e.position.y, at: e.local_position, bounds: e.bounds, clicks: e.click_count };
        if (d.picked) { d.picked = null; cx.notify(); }
      })
      .on_mouse_move((e, cx) => {
        const g = this.press;
        if (!g || e.pressed_button !== "left" || (g.to ?? g.i) === i) return;
        g.to = i;
        cx.notify();
      })
      .child(this.drawn(t, d, b, i, source, placed))
      .children(plus ? [this.plus(t, () => this.comment(d, p ?? { a: b.a, b: b.b, quote: source })).right(10).top(p?.y != null ? Math.max(2, p.y - 12) : 2)] : []);
  }
  drawn(t, d, b, i, source, placed) {
    if (b.kind === "front") return div().w_full().p(10).rounded(8).bg(t.hover).font_family(codeFont().family).text_size(12).line_height("18px").text_color(t.muted).child(source.replace(/^---\n|\n?---$/g, ""));
    if (b.kind === "rule") return div().w_full().py(10).child(div().h(1).w_full().bg(t.border));
    if (b.kind === "table") return this.grid(t, d, b, i, source, placed);
    return this.text(t, d, `${i}`, b.start, source, placed);
  }
  /** Drawn Markdown whose source starts at `start` of the file. */
  text(t, d, id, start, source, placed) {
    let view = TextView.markdown(`kit-md-${d.full}-${id}`, d.links && !source.startsWith("```") && source.includes("[") ? `${source}\n\n${d.links}` : source).selectable(true)
      .on_selection_change((s, cx) => {
        // A press anywhere clears Herdr's selection, on our comment button too; a press on the page forgets ours.
        if (!s?.range || this.press?.to != null || d.picked?.whole) return;
        const at = { start: start + Math.min(s.range.start, source.length), end: start + Math.min(s.range.end, source.length) }, l = linesOf(d.text, at);
        d.picked = { ...l, y: this.lift, quote: l.a === l.b ? d.text.slice(at.start, at.end) : d.text.split("\n").slice(l.a - 1, l.b).join("\n") };
        cx.notify();
      })
      .on_link_click((url, cx) => { this.press = null; this.go(d, url, cx); });
    const end = start + source.length;
    for (const { n, at } of placed) if (!n.sent && !at.lost) {
      const whole = spanOf(d.text, at.a, at.b), k = at.a === at.b && n.quote ? d.text.slice(whole.start, whole.end).indexOf(n.quote) : -1;
      const from = Math.max(start, k < 0 ? whole.start : whole.start + k), to = Math.min(end, k < 0 ? whole.end : whole.start + k + n.quote.length);
      if (from < to) view = view.highlight_range(from - start, to - start, `${t.working}33`);
    }
    return view.w_full();
  }
  /** Herdr's own tables break words when the window is zoomed. */
  grid(t, d, b, i, source, placed) {
    const { rows, align, wide } = table(source);
    return div().w_full().my(3).border_1().border_color(t.border).rounded(8).overflow_hidden().children(rows.map((r, y) => h_flex().w_full().items_stretch()
      .when(y > 0, el => el.border_t(1).border_color(t.border)).when(y === 0, el => el.bg(t.hover).font_semibold())
      .children(wide.map((n, x) => div().flex_grow(Math.min(60, Math.max(4, n))).flex_basis(0).min_w(0).px(10).py(6).when(x > 0, el => el.border_l(1).border_color(t.border))
        .when(align[x] === "right", el => el.text_right()).when(align[x] === "center", el => el.text_center())
        .children(r[x]?.text ? [this.text(t, d, `${i}-${y}-${x}`, b.start + r[x].start, r[x].text, placed)] : [])))));
  }
  editing(t, d) {
    const { input, kind } = this.piece, code = CODE.has(kind), size = code ? codeFont().size : PAGE * (BIG[kind] ?? 1);
    return div().id("kit-piece").w_full().flex_none().pl(10).pr(34).py(2)
      .on_mouse_down_out((_e, cx) => { this.cut = this.finish(); this.ended = true; cx.timer.after(400, () => { this.ended = false; }); cx.notify(); })
      .on_key_down((e, cx) => { if (e.key !== "escape") return; this.finish(); this.focus.focus(); cx.stop_propagation(); cx.notify(); })
      .child(div().w_full().px(8).py(3).rounded(7).bg(t.hover).child(Textarea.new(input).w_full().text_size(size).text_color(t.foreground)
        .font_family(code ? codeFont().family : FACE).when(kind[0] === "h", el => el.font_semibold())));
  }
  /** The button is up: a plain click starts editing, a drag has chosen text or whole blocks. */
  release(d, e, cx) {
    const g = this.press;
    if (!g) return;
    this.lift = g.bounds ? (e.position.y - g.bounds.y) / zoom() : null;
    if (g.to != null && g.to !== g.i) {
      const list = this.parts(d), a = list[Math.min(g.i, g.to)], b = list[Math.max(g.i, g.to)];
      this.press = null;
      if (a && b) d.picked = { a: a.a, b: b.b, quote: d.text.slice(a.start, b.end), whole: true };
      return cx.notify();
    }
    const still = Math.abs(e.position.x - g.x) + Math.abs(e.position.y - g.y) < 5;
    // A link or a selection reports itself a moment later than the button.
    cx.timer.after(30, cx => {
      if (this.press !== g) return;
      this.press = null;
      if (d.picked) d.picked.y = this.lift;
      else if (still && g.clicks === 1 && !this.draft && this.doc === d && this.reading(d)) {
        const b = this.parts(d).find(b => b.start === g.start && !b.piece);
        if (b) {
          const size = PAGE * (BIG[b.kind] ?? 1), k = zoom(), line = LINE * (BIG[b.kind] ?? 1);
          const at = g.at ? caret(d.text.slice(b.start, b.end), b.kind, { x: g.at.x / k - 18, y: g.at.y / k - 4, width: (g.bounds?.width ?? 500) / k - 60, size, line }) : b.end - b.start;
          this.begin(d, b, at);
        }
      }
      cx.notify();
    });
  }
  go(d, url, cx) {
    if (/^[a-z]+:/i.test(url) && !url.startsWith("file:")) { exec("open", [url]).catch(() => {}); return; }
    const parts = [...(url.startsWith("/") ? [] : parent(d.path).split("/")), ...decodeURIComponent(url.split("#")[0]).split("/")], to = [];
    for (const p of parts) if (p === "..") to.pop(); else if (p && p !== ".") to.push(p);
    if (to.length) cx.spawn(async cx => { await this.show(to.join("/")); cx.notify(); });
  }
}
