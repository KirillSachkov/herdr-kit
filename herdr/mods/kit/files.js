// Files of the thread on screen: a tree with search, and in its place the open file.
import { div, image } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState, Input, InputState, TextView } from "gpui-base";
import { checking, exec, nextCommand, theme, window } from "herdr";
import { Engine } from "./engine.js";
import { base } from "./model.js";
import { isMarkdown, langOf, linesLabel, linesOf, locate, spanOf } from "./code.js";
import { action, Draft, noteCard, sendButton } from "./comments.js";
import { codeFont, empty, MARK, markColor, Place, Repo, Rows, treeName } from "./panel.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

const ROW = 27;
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
    if (checking()) return;
    // The editor doesn't tell when its selection moves.
    cx.timer.every(200, cx => {
      const d = this.doc;
      if (!d?.editor || this.draft || window()?.active === false || store.panelShown() !== "files") return;
      const s = d.editor.selected_range();
      if (s.start === d.at?.start && s.end === d.at?.end) return;
      d.at = s;
      cx.notify();
    });
    cx.spawn(async cx => {
      for (;;) if (await nextCommand() === "close") { if (this.doc) this.back(); else store.hidePanel(); cx.notify(); }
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
    this.leave();
    store.fit("code");
    let d = this.docs.get(full);
    if (!d) {
      d = { root, path, full, kind: "loading" };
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
    if (d.dirty) { d.newer = r; return; }
    d.version = r.version; d.saved = d.text = r.text;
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
    d.editor.on("change", (_e, cx) => { d.text = d.editor.value(); d.dirty = d.text !== d.saved; if (!d.dirty) d.newer = null; cx.notify(); });
  }
  reveal(d) {
    if (!d.goto || !d.editor) return;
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
    const r = d.newer;
    d.newer = null; d.version = r.version;
    if (mine) return this.save(d);
    d.saved = d.text = r.text; d.dirty = false;
    d.editor.set_value(r.text);
  }
  /** A file with nothing to lose is dropped; one with edits waits to be opened again. */
  leave() {
    const d = this.doc;
    this.shown.delete(this.root);
    if (!d || d.dirty) return;
    d.editor?.release();
    this.docs.delete(d.full);
  }
  back() {
    const from = this.doc?.from;
    this.draft?.close();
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
  comment(d) {
    const s = this.selection(d);
    if (!s || this.draft) return;
    this.draft = new Draft({ root: d.root, path: d.path, ...s }, () => { this.draft = null; });
  }
  reading(d) { return isMarkdown(d.path) && !d.source && store.preview(); }

  // Drawing

  render(t, cx) {
    const place = this.place.look();
    if (!place || place.away) return empty(t, place ? "Файлы с другой машины здесь не показываю" : this.engine.error ?? "Открой тред, и здесь будут его файлы");
    this.now = place;
    if (this.repo.follow(place, "work")) {
      this.draft?.close();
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
      if (fresh && r.find) cx.spawn(async cx => { if (this.doc) { this.draft?.close(); this.leave(); store.setFileOpen(false); } this.search.focus(); cx.notify(); });
      else if (fresh && r.root === place.root) cx.spawn(async cx => { await this.show(r.path, r); cx.notify(); });
    }
    const d = this.doc;
    return v_flex().id("kit-files").size_full().min_h(0).text_size(13).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.keystroke === "cmd-s" && d) this.save(d).finally(() => {});
        else if (e.keystroke === "cmd-shift-m" && d) this.comment(d);
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .children(d ? this.file(t, d, place) : this.browser(t, place));
  }

  browser(t, place) {
    const marks = new Map((this.repo.data?.files ?? []).map(f => [f.path, f.m])), dirs = new Set();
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
    const dir = parent(d.path);
    return [
      h_flex().h(36).flex_none().pl(8).pr(10).gap(6).items_center()
        .child(iconButton(t, "kit-back", "chevron-left", d.from ? "К изменениям" : "К списку файлов", () => this.back(), 15))
        .child(h_flex().id("kit-path").flex_1().min_w(0).tooltip(d.full).child(div().min_w(0).truncate().text_color(t.dim).child(dir ? `${dir}/` : "")).child(div().flex_none().max_w(260).truncate().font_medium().child(base(d.path))))
        .children([
          isMarkdown(d.path) && d.kind === "text" && iconButton(t, "kit-preview", reading ? "square-pen" : "file-text", reading ? "Показать исходный текст" : "Показать страницей", () => { d.source = false; d.picked = null; store.setPreview(!reading); }),
          d.dirty && action(t, "kit-save", "Сохранить ⌘S", !d.newer, cx => { this.save(d).finally(() => cx.notify?.()); }),
          sendButton(t, place),
        ].filter(Boolean)),
      ...(d.newer ? [bar("Файл изменился на диске, пока ты его правил", action(t, "kit-theirs", "Взять с диска", false, () => this.take(d, false)), action(t, "kit-mine", "Оставить мой", true, () => this.take(d, true)))] : []),
      ...(d.gone && d.kind === "text" ? [bar("Файла больше нет на диске")] : []),
      ...(d.failed ? [bar(`Не сохранилось: ${d.failed}`)] : []),
      d.kind === "text" ? (reading ? this.page(t, d, placed) : div().flex_1().min_h(0).w_full().pl(6).child(Editor.new(d.editor).font_family(codeFont().family).text_size(codeFont().size).size_full()))
        : d.kind === "image" ? h_flex().flex_1().min_h(0).p(14).items_center().justify_center().child(image(d.full).max_w_full().max_h_full())
          : v_flex().flex_1().child(empty(t, { loading: "Загружаю…", gone: "Такого файла нет", large: "Файл больше 2 МБ, здесь его не открыть", binary: "Это не текст" }[d.kind]))
            .when(d.kind === "large" || d.kind === "binary", el => el.child(h_flex().px(14).child(action(t, "kit-open", "Открыть в программе", false, () => { exec("open", [d.full]).catch(() => {}); })))),
      ...(placed.length || this.draft ? [v_flex().id("kit-notes").flex_none().max_h(300).p(8).gap(6).border_t(1).border_color(t.border).overflow_y_scroll()
        .children([this.draft && !this.draft.target.id && this.draft.render(t), ...placed.map(({ n, at }) => this.draft?.target.id === n.id ? this.draft.render(t)
          : noteCard(t, n, at, { go: at => { d.source = true; d.goto = at; this.reveal(d); }, edit: n => { this.draft?.close(); this.draft = new Draft(n, () => { this.draft = null; }); } }))].filter(Boolean))] : []),
      ...(d.kind === "text" && !this.draft ? [h_flex().h(36).flex_none().pl(14).pr(8).gap(8).items_center().border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
        .child(div().flex_1().child(s ? linesLabel(s) : "Выдели текст, чтобы оставить комментарий"))
        .children(s ? [action(t, "kit-comment", "Комментарий ⌘⇧M", false, () => this.comment(d))] : [])] : []),
    ];
  }

  /** Markdown as a page. Its front matter is data, not text. */
  page(t, d, placed) {
    const skip = /^---\n[\s\S]*?\n---\n/.exec(d.text)?.[0].length ?? 0, text = d.text.slice(skip);
    let view = TextView.markdown(`kit-page-${d.full}`, text).selectable(true).scrollable(true)
      .on_selection_change((s, cx) => {
        d.picked = s?.range ? { ...linesOf(d.text, { start: s.range.start + skip, end: s.range.end + skip }), quote: "" } : null;
        if (d.picked) d.picked.quote = d.picked.a === d.picked.b ? d.text.slice(s.range.start + skip, s.range.end + skip) : d.text.split("\n").slice(d.picked.a - 1, d.picked.b).join("\n");
        cx.notify();
      })
      .on_link_click((url, cx) => {
        if (/^[a-z]+:/i.test(url) && !url.startsWith("file:")) { exec("open", [url]).catch(() => {}); return; }
        const parts = [...(url.startsWith("/") ? [] : parent(d.path).split("/")), ...decodeURIComponent(url.split("#")[0]).split("/")], to = [];
        for (const p of parts) if (p === "..") to.pop(); else if (p && p !== ".") to.push(p);
        if (to.length) cx.spawn(async cx => { await this.show(to.join("/")); cx.notify(); });
      });
    for (const { n, at } of placed) if (!n.sent && !at.lost) { const s = spanOf(d.text, at.a, at.b); if (s.start >= skip) view = view.highlight_range(s.start - skip, s.end - skip, `${t.working}33`); }
    return div().flex_1().min_h(0).w_full().px(18).py(6).child(view.size_full());
  }
}
