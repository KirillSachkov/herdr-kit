import { inScope } from "./where.js";
import { absolute } from "./platform.js";
// Files of the thread on screen: a tree with search, and in its place the open file.
import { div } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState, Input, InputState, ScrollHandle, Scrollbar, TextView } from "gpui-base";
import { checking, nextCommand, theme, window } from "herdr";
import { Engine } from "./engine.js";
import { downloadName, fileOf } from "./actions.js";
import { fileTools, menuFor, pictureFile } from "./file-tools.js";
import { pressed, tip } from "./keys.js";
import { T } from "./lang.js";
import { base, near } from "./model.js";
import { editorLanguage, isMarkdown, linesLabel, quoteOf, locate, spanOf } from "./code.js";
import { action, bubble, Draft, noteCard, sendButton } from "./comments.js";
import { SIDE, WIDE } from "./changes.js";
import { blocks, definitions, pictures, placedLinks, table, target } from "./markdown.js";
import { keep } from "./known.js";
import { Motion } from "./motion.js";
import { empty, MARK, markColor, rootsBar, Place, Repo, Rows, treeName, Turning } from "./panel.js";
import { codeFont, face, fontKey } from "./font.js";
import { diagram, mixed, shares } from "./prose.js";
import { byRight, hearRight, inside, measured, zoom } from "./size.js";
import * as store from "./store.js";
import { fullOf, unlinked, within, wrong } from "./talk.js";
import { icon, iconButton, plus, segments, stood } from "./ui.js";
import { formOf, opener, openOut, Viewer, viewOf } from "./viewer.js";

const ROW = 27;
/** A page opens whole; a huge one in portions. */
const PORTION = 300;
/** So many blocks of it are made in one frame: the first are more than a screen. */
const FRAME = 60;
/** Checkouts whose open file stays ready. */
const CHECKOUTS = 4;
/** How long what was on screen may stay after a press, in milliseconds. */
const PATIENCE = 350;
/** How old the open file may be on screen, in milliseconds. */
const FRESH = 1500;
const PAGE = 14, LINE = 22, LANE = 36;
const parent = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Reads the top of a tree nobody has opened yet, while its thread is on screen. */
export async function aheadTree(engine, root) {
  const { entries } = engine.known;
  if (!entries.has(root)) keep(entries, root, new Map(Object.entries(await engine.call("tree", { root, dirs: [""] }))));
}

export class Files {
  constructor(cx) {
    this.cx = cx;
    this.motion = new Motion();
    /** Open folders of each root, and what is in them. */
    this.open = new Map();
    this.entries = new Map();
    /** The file each root shows, and files with unsaved edits by full path. */
    this.shown = new Map();
    this.docs = new Map();
    this.at = 0; this.wheel = new Turning();
    this.view = new Rows(cx, "kit-tree");
    this.engine = new Engine(cx, ["workspaces"], (topic, d) => { if (topic.startsWith("web:")) return this.viewer.hear(topic, d); if (this.repo.event(topic)) this.reread(); });
    this.place = new Place(this.engine);
    this.repo = new Repo(this.engine, "files");
    this.viewer = new Viewer(cx, this.engine, { show: full => this.visit(cx, full), go: d => (url, cx, how) => this.go(d, url, cx, how) });
    this.search = InputState.new({ placeholder: T("Find a file or text") });
    this.search.on("change", (_e, cx) => { this.at = 0; cx.spawn(cx => this.look(cx)); cx.notify(); });
    this.search.on("submit", (_e, cx) => { this.pick(this.rows?.[this.at]); cx.notify(); });
    this.asks = store.files.reader();
    this.focus = cx.focus_handle();
    if (checking()) return;
    // The wheel redraws at once; this catches the scrollbar.
    cx.timer.every(100, cx => this.follow(cx));
    // The editor doesn't tell when its selection moves.
    cx.timer.every(200, cx => {
      if ((this.late || this.repo.late || !this.listed && this.root) && !this.repo.away) cx.notify();
      const d = this.doc;
      this.resume(cx, d);
      this.viewer.watch(this.repo.away ? null : d, d && this.form(d), this.preparing);
      // What lies outside of the folder, or is ignored by Git, changes without a word.
      if (d && d.kind !== "loading" && !this.repo.away && window()?.active !== false && Date.now() - (d.seenAt ?? 0) > FRESH) { d.seenAt = Date.now(); this.sync(d); }
      if (!d?.editor || this.draft || window()?.active === false || store.panelShown() !== "files") return;
      const s = d.editor.selected_range();
      if (s.start === d.at?.start && s.end === d.at?.end) return;
      d.at = s;
      if (s.start === s.end) d.spot = null;
      cx.notify();
    });
    cx.spawn(async cx => {
      for (;;) if (await nextCommand() === "close" && store.panelShown() === "files" && !store.inChat() && !store.covered()) { if (this.doc) this.back(); else store.hidePanel(); cx.notify(); }
    });
  }

  get root() { return this.repo.root; }
  get doc() { return this.shown.get(this.root) ?? null; }

  // The tree

  folders() { let s = this.open.get(this.root); if (!s) this.open.set(this.root, s = new Set([""])); return s; }
  async list(dirs = [...this.folders()]) {
    const root = this.root;
    try {
      const got = await this.engine.call("tree", { workspace: this.now?.workspace, root, dirs });
      if (root !== this.root) return;
      for (const d of dirs) this.entries.set(d, got[d] ?? []);
      this.listed = true; this.error = null;
      keep(this.engine.known.entries, root, this.entries);
    } catch (e) { this.error = wrong(e, T("Couldn't read the folder")).text; }
  }
  reread() {
    if (this.repo.away) { this.late = true; return; }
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
      const names = await this.engine.call("find", { workspace: this.now?.workspace, root, q });
      if (!same()) return;
      this.found = { names: names.slice(0, 40), text: this.found?.text ?? [] };
      if (cx) await cx.sleep(150);
      if (!same()) return;
      const text = q.length > 2 ? await this.engine.call("grep", { workspace: this.now?.workspace, root, q }) : [];
      if (same()) this.found = { names: names.slice(0, 40), text: text.slice(0, 200), cut: text.length > 200 };
    } catch (e) { if (same()) this.error = wrong(e, T("The search failed")).text; }
  }
  pick(r) {
    if (!r || r.more) return;
    if (r.dir) this.toggle(r.path);
    else this.show(r.path, r.line ? { a: r.line } : {});
  }

  // The open file

  /** What is on screen stays there until the file is read, for as long as nobody notices. */
  async show(path, more = {}) {
    const root = this.root, full = fullOf(root, path), n = this.nth = (this.nth ?? 0) + 1;
    this.draft?.leave();
    const scope = this.now?.workspace;
    const key = scope ? JSON.stringify([scope,full]) : full;
    const readOnly = scope && (this.now.selected.access !== "write" || !full.startsWith(root+"/"));
    let d = this.docs.get(full);
    if (!d) {
      d = { root, path, full, readOnly, editKey:key, scope, kind: "loading", scroll: ScrollHandle.new(), limit: PORTION };
      this.docs.set(full, d);
    }
    // Back to a page this one was opened from is a step back, not one more step.
    if (!more.back && !chain(more.via).includes(d)) {
      d.via = more.via;
      d.from = more.from;
    }
    if (!more.back) d.suffix = more.suffix ?? "";
    d.goto = more.a ? { a: more.a, b: more.b ?? more.a } : null;
    // A line is a place in the source; the drawn page has none.
    d.source = Boolean(more.a);
    if (d.kind === "loading") await Promise.race([this.sync(d).then(async () => { if (n !== this.nth || root !== this.root) return; this.reveal(d); await this.whole(d, n); }), this.cx.sleep(PATIENCE)]);
    // The source can still be in the history after its browser tab has been evicted.
    else if (d !== this.doc && this.viewer.lives(d, this.form(d)) && !this.viewer.pageOf(d)?.ready) await this.whole(d, n);
    this.mark = null;
    // Another one was asked for meanwhile.
    if (n !== this.nth || root !== this.root) { if (this.shown.get(root) !== d) this.let(d); return; }
    if (this.doc !== d) {
      this.viewer.transition(this.cx, this.doc, d);
      this.leave(d);
    }
    this.shown.delete(root); this.shown.set(root, d);
    this.viewer.watch(d, this.form(d));
    // A file with nothing to lose in a checkout left long ago is read anew when it's needed.
    for (const [at, old] of [...this.shown].slice(0, -CHECKOUTS)) if (old.kind !== "loading" && this.let(old)) this.shown.delete(at);
    this.viewer.hush();
    store.fit("code");
    store.setFileOpen(true);
    // The file takes the keyboard, not the text: the key that closes closes it and not the thread, and a stray key changes nothing. `quiet`: it came by itself, and the person may be writing.
    if (!more.quiet) this.focus.focus();
    this.reveal(d);
    this.cx.notify();
  }
  /** Waits until its first screen can be drawn at once. */
  async whole(d, n) {
    // On a link the panel is already open. Use its measured width, even a one-pixel
    // difference from the estimate causes a second layout of the HTML file.
    const w = this.doc && this.width || Math.floor(store.roomFor("code")), until = Date.now() + PATIENCE;
    this.preparing = d;
    try {
      while (n === this.nth && !this.repo.away && Date.now() < until && this.docs.get(d.full) === d && !this.viewer.ready(theme(), this.cx, d, this.form(d) ?? (this.reading(d) ? "md" : null), w >= WIDE ? w - SIDE : w, (this.height ?? 700) - 42)) await this.cx.sleep(8);
    } finally { if (this.preparing === d) this.preparing = null; }
  }
  /** Reads the file again; unsaved edits stay and the newer version waits for a decision. True when there is something new in it. */
  async sync(d) { const news = await this.renew(d); if (news) this.cx.notify(); return news; }
  async renew(d) {
    let r;
    const first = d.kind === "loading", left = first && !d.readOnly ? store.editOf(d.editKey) : null;
    try { r = await this.engine.call("read", { workspace: d.scope, path: d.full, ...(first || d.gone ? {} : { have: d.version }) }, true); }
    catch (e) {
      if (this.docs.get(d.full) !== d || unlinked(e.message)) return false;
      const news = !d.gone;
      d.gone = true;
      // Edits outlive the file: they can still be put back on the disk.
      if (left) this.recover(d, left); else if (first || d.kind !== "text") d.kind = "gone";
      return news;
    }
    if (this.docs.get(d.full) !== d) return false;
    const back = d.gone;
    d.gone = false;
    if (r.kind === "same") return back;
    d.size = r.size;
    if (r.kind !== "text") { const news = back || d.kind !== r.kind || d.version !== r.version; d.kind = r.kind; d.version = r.version; return news; }
    if (left && left.text !== r.text) { d.saved = r.text; this.recover(d, left); if (r.version !== left.version) d.newer = r; return true; }
    if (left) store.keepEdit(d.editKey, null);
    if (d.kind === "text" && r.version === d.version) return back;
    if (d.dirty) { const news = d.newer?.version !== r.version; d.newer = r; return news; }
    d.version = r.version; d.saved = d.text = r.text; d.range = null; d.look = r.look;
    // A part of a file, or one in other letters, would be spoiled by a save.
    const fixed = Boolean(d.readOnly || r.part || r.letters);
    d.part = r.part; d.letters = r.letters;
    if (d.editor && d.fixed === fixed && d.language === editorLanguage(d.path, r.text)) { const at = d.editor.selected_range(); d.editor.set_value(r.text); if (this.doc === d && at.start) d.editor.set_selected_range({ start: Math.min(at.start, r.text.length), end: Math.min(at.end, r.text.length) }); }
    else {
      d.editor?.release(); d.editor = null; d.fixed = fixed;
      // An editor can take seconds to lay out a large HTML file. The live preview never uses it.
      if (!r.look || d.source) this.edit(d);
    }
    d.kind = "text";
    return true;
  }
  /** Edits that weren't saved when the app or this view went. */
  recover(d, left) { d.version = left.version; d.text = left.text; d.dirty = true; d.range = null; this.edit(d); d.kind = "text"; }
  /** Written down as it's typed, a moment later. */
  keep(cx, d) {
    const n = d.kept = (d.kept ?? 0) + 1;
    cx.timer.after(700, () => { if (d.kept === n && this.docs.get(d.full) === d) this.jot(d); });
  }
  jot(d) { store.keepEdit(d.editKey, d.dirty ? { workspace: d.scope, root: d.root, path: d.path, text: d.text, version: d.version } : null); }
  flush() { this.draft?.leave(); for (const d of this.docs.values()) if (d.kind === "text" && d.dirty) this.jot(d); }
  /** A comment begun here before comes back with its file. */
  resume(cx, d) {
    if (d?.kind !== "text" || this.draft || store.panelShown() !== "files" || window()?.visible === false) return;
    const h = store.halfOf(d.root, d.path, d.scope);
    if (h && !h.old) { this.write(cx, d, h, true); store.keepHalf(d.root, d.path, null, d.scope); cx.notify(); }
  }
  edit(d) {
    const t = theme(), f = codeFont();
    d.language = editorLanguage(d.path, d.text);
    d.editor = EditorState.new({
      language: d.language, value: d.text, readonly: Boolean(d.fixed), font_family: f.family, font_size: f.size, soft_wrap: isMarkdown(d.path), hard_tabs: /^\t/m.test(d.text),
      tab_size: /^\t/m.test(d.text) || /^ {4}\S/m.test(d.text) && !/^ {2}\S/m.test(d.text) ? 4 : 2,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi3, constant: t.ansi6, heading: t.ansi4, link: t.ansi4 },
    });
    d.editor.on("change", (_e, cx) => {
      if (d.editor.value() === d.text) return;
      d.text = d.editor.value(); d.dirty = d.text !== d.saved; d.range = d.spot = null;
      if (!d.dirty) d.newer = null;
      this.keep(cx, d);
      cx.notify();
    });
  }
  showAs(d, page) {
    this.draft?.leave();
    d.source = !page && !isMarkdown(d.path); d.range = d.spot = this.hover = this.over = null;
    if (d.source && !d.editor) this.edit(d);
    // When the focused editor disappears, shortcuts still belong to this file.
    this.focus.focus();
    this.viewer.watch(d, this.form(d));
    if (isMarkdown(d.path)) store.setPreview(page);
  }
  reveal(d) {
    if (!d.goto || d.kind !== "text") return;
    if (!d.editor) this.edit(d);
    d.editor.set_selected_range(spanOf(d.text, d.goto.a, d.goto.b));
    d.at = d.editor.selected_range();
    d.goto = null;
  }
  /** `anew`: the file is gone, make it again. */
  async save(d, anew = false) {
    if (!d || d.readOnly || !d.dirty && !anew || d.saving) return;
    d.saving = true;
    const text = d.text;
    try {
      const scope = this.place.look();
      if (!scope || JSON.stringify(scope.workspace) !== JSON.stringify(d.scope) || scope.workspace && (scope.root !== d.root || scope.selected.access !== "write")) throw new Error(T("Read only"));
      const r = await this.engine.call("write", { workspace: d.scope, path: d.full, text, version: anew ? null : d.version });
      d.version = r.version; d.saved = text; d.dirty = d.text !== text; d.newer = null; d.failed = null; d.gone = false;
      this.jot(d);
    } catch (e) {
      // Somebody wrote it meanwhile, or took it away: the bar over the text asks what to do.
      if (/^(conflict|gone)$/.test(e.message)) { d.failed = null; await this.sync(d); }
      else d.failed = wrong(e, T("Couldn't save the file")).text;
    } finally { d.saving = false; }
  }
  take(d, mine) {
    const r = d.newer;
    d.newer = null; d.version = r.version;
    if (mine) return this.save(d);
    d.saved = d.text = r.text; d.dirty = false; d.range = null;
    d.editor.set_value(r.text);
    this.jot(d);
  }
  /** A file with nothing to lose is dropped; one with edits waits to be opened again. So do the pages that `next` was opened from. */
  leave(next) {
    const d = this.doc, stay = chain(next);
    this.shown.delete(this.root);
    for (const x of chain(d)) if (!stay.includes(x)) this.let(x);
  }
  let(d) {
    if (d.dirty || this.docs.get(d.full) !== d) return false;
    this.docs.delete(d.full);
    this.viewer.pageOf(d)?.park();
    d.editor?.release();
    d.scroll.release();
    return true;
  }
  back(cx) {
    if (this.doc?.single) { this.viewer.turn(this.doc, 0); this.cx.notify(); return; }
    const { from, via } = this.doc ?? {};
    this.draft?.leave();
    if (via && cx) return cx.spawn(async cx => { await this.show(via.path, { back: true }); cx.notify(); });
    this.viewer.hush();
    this.leave();
    store.setFileOpen(false);
    if (from) store.showPanel(from, true);
    else store.fit("list");
  }
  /** Opens what a page refers to; "Back" leads to the page again. */
  visit(cx, path, more = {}) { const via = this.doc; cx.spawn(async cx => { await cx.sleep(1); await this.come({ ...more, path: within(this.root, path), via }); cx.notify(); }); }
  /** Opens what was asked for: the first of the places where it may be. A folder is unfolded in the tree. */
  async come(r) {
    const { root } = this, all = [r.path, ...(r.or ?? [])];
    if (r.backTo && this.doc?.full === r.backTo) r.via = this.doc;
    // Told as the others see it: the root of a project may be a link itself.
    const is = await this.engine.call("exists", { paths: all.map(p => fullOf(root, p)) }, true).catch(() => []), n = Math.max(0, is.findIndex(Boolean)), path = all[n];
    if (root !== this.root) return;
    const inner = path.replace(/\/+$/, "");
    if (is[n] !== "dir" || absolute(inner) && inner !== root) return this.show(path, r);
    if (this.doc) { this.draft?.leave(); this.viewer.hush(); this.leave(); store.setFileOpen(false); store.fit("list"); }
    this.search.set_value(""); this.found = null;
    const open = this.folders(), up = [];
    if (inner !== root) for (let d = inner; d; d = parent(d)) { open.add(d); up.push(d); }
    if (up.length) await this.list(up);
    this.mark = inner;
    const at = this.tree().findIndex(x => x.path === inner);
    if (at >= 0) this.view.reveal(at);
  }

  /** What a comment would be about: the text selected on the page; in the source the cursor's line will do. */
  selection(d) {
    const s = this.reading(d) ? d.range : d.at ?? { start: 0, end: 0 };
    return s ? quoteOf(d.text, s) : null;
  }
  comment(cx, d, s = this.selection(d)) {
    if (s) this.write(cx, d, { root: d.root, path: d.path, a: s.a, b: s.b, quote: s.quote });
  }
  /** `back`: it came back by itself. */
  write(cx, d, target, back = false) {
    // Words of a comment not added yet go over to the new place.
    const text = !target.id && !this.draft?.target.id && this.draft?.input.value().trim();
    if (text) this.draft.close(); else this.draft?.leave();
    this.cards = false;
    this.draft = new Draft(cx, this.engine, { ...target, workspace: d.scope, ...(text ? { text } : {}) }, left => { this.draft = null; d.range = d.spot = null; if (!left) this.focus.focus(); }, back);
  }
  /** A Markdown page, drawn from its text and commented on. */
  reading(d) { return d.kind === "text" && isMarkdown(d.path) && !d.source && store.preview(); }
  /** What the viewer shows instead of a text; null: the text itself, or a page. */
  form(d) { const form = formOf(d); return form === "md" || d.kind === "text" && d.source ? null : form; }

  // Drawing

  render(t, cx) {
    this.motion.begin(cx);
    const place = this.place.look();
    if (!place || place.away) return empty(t, place ? T("Files of another machine aren't shown here") : this.engine.error ?? T("Open a thread to see its files here"));
    if (JSON.stringify(this.now?.workspace) !== JSON.stringify(place.workspace)) {
      this.nth = (this.nth ?? 0) + 1;
      this.draft?.leave(); this.viewer.hush();
      this.shown.clear();
      for (const doc of this.docs.values()) {
        if (doc.dirty) { this.jot(doc); doc.dirty = false; }
        this.let(doc);
      }
      this.found = null; this.at = 0;
      if (this.query) this.search.set_value("");
      store.setFileOpen(false);
    }
    this.now = place;
    if (this.repo.follow(place)) {
      this.draft?.leave();
      this.entries = this.engine.known.entries.get(place.root) ?? new Map(); this.listed = this.entries.size > 0; this.error = null; this.found = null; this.at = 0;
      if (this.query) this.search.set_value("");
      store.setFileOpen(Boolean(this.doc));
    }
    if (!this.listed && !this.listing && this.engine.ws) { this.listing = true; this.list().finally(() => { this.listing = false; }); }
    this.repo.wake();
    if (this.late && !this.repo.away) this.reread();
    const r = this.asks(r => r.find || !r.root || r.root === place.root);
    // A drawing can't make an editor or a scroll, and a spawned task starts at once: wait till it's over.
    if (r?.find) cx.spawn(async cx => { await cx.sleep(1); if (this.doc) { this.draft?.leave(); this.leave(); store.setFileOpen(false); } this.search.set_value(""); this.found = null; this.search.focus(); cx.notify(); });
    else if (r) cx.spawn(async cx => { await cx.sleep(1); await this.come({ ...r, path: within(place.root, r.path) }); cx.notify(); });
    const d = this.doc, wide = d && this.width >= WIDE;
    return measured(hearRight(v_flex().id("kit-files")).size_full().min_h(0).text_size(13).text_color(t.foreground)
      // An open file takes the keyboard for its shortcuts; browsing the tree leaves it in the thread.
      .when(Boolean(d), el => el.track_focus(this.focus))
      .on_key_down((e, cx) => {
        if (d && pressed(e, "save")) this.save(d, Boolean(d.gone));
        else if (d && pressed(e, "reload") && this.viewer.lives(d, this.form(d))) this.viewer.reload(d);
        else if (d && pressed(e, "copy") && this.form(d) === "image") store.fileAction("image", fileOf(d));
        else if (d?.single && pressed(e, "copy")) this.viewer.copyPage(d);
        else if (d?.single && ["escape", "left", "right"].includes(e.key)) this.viewer.turn(d, { left: -1, right: 1, escape: 0 }[e.key]);
        else if (d && pressed(e, "copy") && !["dir", "gone", "loading", "text"].includes(d.kind)) store.fileAction("file", fileOf(d));
        else if (d?.kind === "text" && !this.form(d) && pressed(e, "comment")) this.comment(cx, d);
        else if (e.key === "escape" && this.cards) this.cards = false;
        else return;
        cx.stop_propagation(); cx.notify();
      }), (s, cx) => { const w = Math.floor(s.w), h = Math.floor(s.h); if (w !== this.width || h !== this.height) { this.width = w; this.height = h; cx.notify(); } })
      .children(rootsBar(t, place, true))
      .children(!d ? this.browser(t, place) : !wide ? this.file(t, cx, d, place) : [h_flex().size_full().min_h(0).items_stretch()
        .child(v_flex().flex_1().min_w(0).min_h(0).children(this.file(t, cx, d, place, wide)))
        .child(v_flex().w(SIDE).flex_none().min_h(0).border_l(1).border_color(t.border).children(this.browser(t, place)))]);
  }

  browser(t, place) {
    const marks = new Map((this.repo.data?.work ?? []).map(f => [f.path, f.m])), dirs = new Set();
    for (const p of marks.keys()) for (let d = parent(p); d; d = parent(d)) dirs.add(d);
    const unsaved = new Set([...[...this.docs.values()].filter(d => d.dirty), ...store.edits().filter(e => inScope(e, place.workspace) && !this.docs.has(fullOf(e.root, e.path)))].filter(d => d.root === this.root).map(d => d.path));
    const rows = this.rows = this.query && this.found
      ? [...this.found.names.map(path => ({ path, name: base(path), about: parent(path) })), ...this.found.text.map(([path, line, text]) => ({ path, line, text }))]
      : this.tree();
    if (this.query && this.found?.cut) rows.push({ more: true });
    const row = (r, i) => {
      if (r.more) return h_flex().h(ROW).pl(8).items_center().text_size(12).text_color(t.dim).child(T("There are more matches, narrow the search"));
      const m = marks.get(r.path), at = this.query ? i === this.at : (this.doc ? this.doc.path : this.mark) === r.path;
      return h_flex().id(`file-${i}-${r.path}`).h(ROW).w_full().pl(8 + (r.depth ?? 0) * 14).pr(8).gap(7).items_center().rounded(6).cursor_pointer()
        .when(Boolean(at), el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .drag_paths([`${this.root}/${r.path}`])
        .on_click((_e, cx) => { this.pick(r); cx.notify(); })
        .on_mouse_down("right", place.workspace ? (_e,cx) => cx.stop_propagation() : menuFor({ path: fullOf(this.root, r.path), root: this.root, dir: Boolean(r.dir), line: r.line }))
        .children(r.line ? [
          div().flex_none().max_w(150).truncate().text_color(t.muted).child(`${base(r.path)}:${r.line}`),
          div().flex_1().min_w(0).truncate().font_family(codeFont().family).text_size(11.5).text_color(t.foreground).child(r.text),
        ] : [
          r.dir ? icon(r.open ? "chevron-down" : "chevron-right", 12).text_color(t.dim) : div().w(12).flex_none(),
          icon(r.dir ? "folder" : "file-text", 13).text_color(t.dim),
          h_flex().flex_1().min_w(0).gap(7).child(div().min_w(0).truncate().text_color(r.ignored ? t.dim : m ? markColor(t, m) : t.foreground).child(r.name))
            .when(Boolean(r.about), el => el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(r.about))),
          unsaved.has(r.path) && div().flex_none().text_size(11).text_color(t.working).child(T("not saved")),
          r.dir && dirs.has(r.path) ? div().size(5).rounded(3).flex_none().bg(t.working) : m && div().id(`mark-${r.path}`).flex_none().text_size(11).text_color(markColor(t, m)).tooltip(MARK[m] ?? m).child(m === "?" ? "A" : m),
        ].filter(Boolean));
    };
    return [
      h_flex().h(42).flex_none().px(14).gap(8).items_center().child(h_flex().flex_1().min_w(0).child(treeName(t, this.repo, place))).children([!this.doc && sendButton(t, place)].filter(Boolean)),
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
        : empty(t, this.error ?? this.engine.error ?? (this.query ? T("Nothing found") : this.listed ? T("The folder is empty") : this.repo.slow ? T("Loading…") : "")),
    ];
  }

  file(t, cx, d, place, wide) {
    const all = store.notes(d.scope).filter(n => n.root === d.root && n.path === d.path && !n.old), text = d.kind === "text";
    if (text && (d.placed?.text !== d.text || d.placed.all !== JSON.stringify(all))) {
      const lines = all.length ? d.text.split("\n") : [];
      d.placed = { text: d.text, all: JSON.stringify(all), list: all.map(n => ({ n, at: locate(lines, n) })).sort((x, y) => x.at.a - y.at.a) };
    }
    const placed = text ? d.placed.list : [], reading = this.reading(d), form = this.form(d), s = text && !form ? this.selection(d) : null;
    const bar = (text, ...buttons) => h_flex().flex_none().min_h(38).mx(8).mb(6).pl(12).pr(6).py(5).gap(8).items_center().rounded(9).bg(t.raised).text_size(12.5).child(div().flex_1().min_w(0).child(text)).children(buttons);
    const dir = parent(d.path), changed = [...(this.repo.data?.work ?? []), ...(this.repo.data?.done ?? [])].some(f => f.path === d.path);
    const all_ = formOf(d), page = all_ && (all_ === "md" || text || changed) && viewOf(all_);
    const views = [
      ...(page ? [{ id: "page", ...page, run: () => this.showAs(d, true) }] : []),
      ...(text || !page ? [{ id: "text", glyph: "code", label: T("Text"), run: () => { if (reading || form) this.showAs(d, false); } }] : []),
      ...(changed ? [{ id: "diff", glyph: "git-compare", label: T("Changes"), run: () => store.openChange(d.root, d.path) }] : []),
    ];
    const room = (this.box?.w ?? 500) - 58;
    const card = ({ n, at }, label) => this.draft?.target.id === n.id ? this.draft.render(t, room)
      : noteCard(t, n, at, { label, ...(reading ? {} : { go: at => { d.goto = at; this.reveal(d); } }), edit: (n, cx) => this.write(cx, d, n) });
    const cards = !reading && !form && placed.length > 0;
    const file = fileOf(d), live = this.viewer.lives(d, form), send = sendButton(t, place);
    const width = (wide ? this.width - SIDE : this.width) || 500;
    const tools = width - 122 - (views.length > 1 ? 27 * views.length + 10 : 0) - (d.dirty ? 96 : 0) - (cards || s ? 44 : 0) - (send ? 95 : 0);
    return [
      h_flex().h(42).flex_none().pl(!wide || d.from || d.via ? 8 : 14).pr(10).gap(6).items_center()
        .when(!wide || Boolean(d.from || d.via || d.single), el => el.child(iconButton(t, "kit-back", "chevron-left", d.single ? T("All pages") : d.via ? T`Back, ${base(d.via.path)}` : d.from ? T("Back to the changes") : T("Back to the files"), (_e, cx) => this.back(cx), 15)))
        .child(h_flex().id("kit-path").flex_1().min_w(0).gap(8).items_center().tooltip(d.full).on_mouse_down("right", place.workspace ? (_e,cx) => cx.stop_propagation() : menuFor(file))
          .when(!file.gone, el => el.drag_paths([d.full])).child(div().min_w(0).truncate().font_medium().child(base(d.path))).child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(dir)))
        .children([
          cards && h_flex().id("kit-cards").h(24).px(6).gap(4).flex_none().items_center().rounded(6).cursor_pointer().text_size(12).text_color(t.accent).when(Boolean(this.cards), el => el.bg(t.selected)).hover(s => s.bg(t.hover))
            .tooltip(T("Comments on the file")).on_click((_e, cx) => { this.cards = !this.cards; cx.notify(); }).child(icon("comment", 13)).child(String(placed.length)),
          !cards && s && !this.draft && iconButton(t, "kit-comment", "comment", tip(T`Comment: ${linesLabel(s).toLowerCase()}`, "comment"), (_e, cx) => { this.comment(cx, d); cx.notify(); }),
          views.length > 1 && segments(t, "kit-view", reading || form ? "page" : "text", views),
          !place.workspace && d.kind !== "loading" && !file.gone && fileTools(t, "kit-file", file, tools, live && ((_e, cx) => { this.viewer.reload(d); cx.notify(); }), this.viewer.changed(d)),
          (!place.workspace || place.selected.access === "write") && d.dirty && !d.gone && action(t, "kit-save", tip(T("Save"), "save"), !d.newer, () => { this.save(d); }),
          send,
        ].filter(Boolean)),
      ...(d.newer ? [bar(T("The file changed on disk while you were editing it"), action(t, "kit-theirs", T("Take the one on disk"), false, () => this.take(d, false)), action(t, "kit-mine", T("Keep mine"), true, () => this.take(d, true)))] : []),
      ...(d.gone && text ? [bar(T("The file is no longer on disk"), ...(d.dirty ? [action(t, "kit-drop", T("Discard the edits"), false, () => { d.dirty = false; this.jot(d); this.back(); })] : []), action(t, "kit-again", T("Create it again"), true, () => { this.save(d, true); }))] : []),
      ...(d.failed ? [bar(d.failed)] : []),
      ...(text && !form && d.part ? [bar(T`This is the beginning of the file: the first megabyte of ${Math.round(d.size / 1048576)} MB`)] : text && !form && d.letters ? [bar(T`The file is in ${d.letters}, here it can only be read`)] : []),
      form ? this.motion.box(`${form}-${d.full}`, this.viewer.render(t, cx, d, form, width, (this.height ?? 700) - 42 - (d.newer || d.gone && text ? 44 : 0)), x => x.flex_1().min_h(0).w_full().flex().flex_col())
        : text ? this.motion.box(`${reading ? "page" : "text"}-${d.full}`, reading ? this.page(t, d, placed, card) : this.source(t, d, cards && this.cards ? placed.map(p => card(p, true)) : []), x => x.flex_1().min_h(0).w_full().flex().flex_col())
          : v_flex().flex_1().child(empty(t, { loading: T("Opening…"), gone: T`There is no such file: ${d.full}`, binary: T("This format can't be shown here") }[d.kind]))
            .children(!place.workspace && d.kind === "binary" ? [h_flex().px(14).child(action(t, "kit-open", opener(d), false, () => { openOut(d); }))] : []),
    ];
  }

  /** The space a file is shown in. Knows where the button went up, for the bubble that offers a comment. */
  body(t, d, id, children) {
    const s = d.spot && !this.draft ? this.selection(d) : null, { w = 500, h = 600 } = this.box ?? {};
    return measured(div().id(id).flex_1().min_h(0).w_full().relative().overflow_hidden(), s => { this.box = s; })
      .on_mouse_down("left", (_e, cx) => { this.held = true; d.range = d.spot = null; this.cards = false; cx.notify(); })
      .on_window_mouse_up("left", (e, cx) => {
        if (!this.held) return;
        this.held = false;
        const at = inside(e);
        // The selection settles a moment later than the button.
        if (at) cx.timer.after(40, cx => {
          if (this.doc !== d || this.draft) return;
          const s = this.reading(d) ? d.range : d.at = d.editor.selected_range();
          d.spot = s && s.end > s.start ? at : null;
          cx.notify();
        });
      })
      .on_scroll_wheel((_e, cx) => { this.wheel.turn(); this.follow(cx); if (d.spot || this.hover) { d.spot = this.hover = null; cx.notify(); } })
      .children([...children, s && bubble(t, Math.max(8, Math.min(d.spot.x - 16, w - 132)), d.spot.y + 46 > h ? d.spot.y - 40 : d.spot.y + 12, cx => { d.formY = d.spot.y; this.comment(cx, d); })].filter(Boolean));
  }

  /** The source. The editor doesn't say which line is under the pointer, so the "+" follows it,
   *  and the press goes through to the editor, which puts the cursor on that line. */
  source(t, d, cards) {
    const { h = 600 } = this.box ?? {}, y = this.hover, form = this.draft && !(this.cards && this.draft.target.id) ? this.draft : null;
    return this.body(t, d, "kit-source", [
      div().size_full().pl(2).child(Editor.new(d.editor).font_family(codeFont().family).text_size(codeFont().size).size_full()),
      y != null && !this.draft && div().absolute().left(12).top(y - 9).child(plus(t, "kit-plus", cx => {
        d.formY = y; this.hover = null;
        cx.timer.after(40, cx => { d.at = d.editor.selected_range(); this.comment(cx, d); cx.notify(); });
      })),
      form && div().absolute().left(44).right(14).top(Math.max(6, Math.min((d.formY ?? 0) + 14, h - 180))).child(this.motion.enter("draft", div().w_full().rounded(9).shadow_lg().child(form.render(t, (this.box?.w ?? 500) - 58)))),
      cards.length > 0 && v_flex().id("kit-notes").absolute().top(0).right(10).left(44).max_h(Math.max(120, h * 0.6)).p(6).gap(6).rounded(11).bg(t.popover).border_1().border_color(t.border).shadow_lg().overflow_y_scroll()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).children(cards),
    ].filter(Boolean))
      .on_mouse_move((e, cx) => {
        const y = Math.round(inside(e).y), at = e.pressed_button ? null : y;
        if (at === this.hover || at != null && this.hover != null && Math.abs(at - this.hover) < 2) return;
        this.hover = at;
        cx.notify();
      })
      .on_hover((over, cx) => { if (!over && this.hover != null) { this.hover = null; cx.notify(); } });
  }

  /** Which blocks of the page are drawn: the screen and one and a half around it. Of the rest stand empty places as tall as they were,
   *  once every one has been seen by the layout. While a text is selected all are there: the selection lives in them. */
  around(d, n) {
    const room = `${this.box?.w} ${zoom()} ${fontKey()}`;
    if (d.tall?.text !== d.text || d.tall.room !== room) d.tall = { text: d.text, room, of: [], loose: new Set() };
    const { of, loose } = d.tall, view = d.scroll.viewport_size().height;
    d.tall.range = null;
    if (!view || this.held || d.range) return () => true;
    for (let i = 0; i < n; i++) if (of[i] === undefined) return () => true;
    const top = d.scroll.offset().y, [a, b] = d.tall.range = near(of.slice(0, n), top, view, view * 1.5);
    return i => i >= a && i < b || loose.has(i);
  }
  /** The page was scrolled: draws it when the drawn part is about to end. */
  follow(cx) {
    const d = this.doc, { range, of } = d?.tall ?? {};
    if (!range || store.panelShown() !== "files" || window()?.visible === false || !this.reading(d)) return;
    const view = d.scroll.viewport_size().height, [a, b] = near(of, d.scroll.offset().y, view, view * 0.5);
    if (a < range[0] || Math.min(b, d.limit) > range[1]) cx.notify();
  }

  // Markdown as a page, to read and comment on. Every block is drawn on its own: a "+" stands at its start

  page(t, d, placed, card) {
    if (d.parts?.text !== d.text) d.parts = { text: d.text, list: blocks(d.text), links: definitions(d.text) };
    const list = d.parts.list, most = Math.min(list.length, d.limit), shown = list.slice(0, Math.min(d.limit, d.made ??= FRAME)), draft = this.draft && !this.draft.target.id ? this.draft : null;
    // Comments stand under the block their last line is in; lost ones under the nearest.
    const under = new Map(), home = line => { const i = shown.findIndex(b => b.b >= line); return i < 0 ? shown.length - 1 : i; };
    const put = (i, el) => under.set(i, [...(under.get(i) ?? []), el]);
    for (const p of placed) put(home(p.at.b), card(p));
    if (draft) { put(home(draft.target.b), this.motion.enter("draft", draft.render(t, (this.box?.w ?? 500) - LANE - 16))); placed = [...placed, { n: draft.target, at: draft.target }]; }
    if (d.made < most && !d.making) { d.making = true; this.cx.spawn(async cx => { await cx.sleep(1); d.making = false; d.made += FRAME; cx.notify(); }); }
    const here = this.around(d, shown.length), { of, loose } = d.tall;
    // A comment under a block changes its height as it's written, a picture in it when it has come.
    const whole = (b, i) => { const el = v_flex().id(`kit-block-${i}`).w_full().flex_none(), cards = under.get(i) ?? []; if (cards.length) loose.add(i); return here(i) ? measured(el, ({ h }) => { of[i] = h; }).children([this.block(t, d, b, i, placed), ...cards.map(el => div().pl(LANE).pr(16).py(5).w_full().child(el))]) : el.h(of[i]); };
    return this.body(t, d, "kit-page", [
      v_flex().id(`kit-page-${d.full}`).absolute().inset_0().overflow_y_scroll().track_scroll(d.scroll).pt(2).pb(40).children([
        ...shown.map(whole),
        list.length > d.limit && shown.length === most && h_flex().flex_none().py(14).pl(LANE).child(action(t, "kit-page-more", T`Show ${Math.min(PORTION, list.length - d.limit)} more of ${list.length - d.limit}`, false, () => { d.limit += PORTION; })),
        !list.length && empty(t, T("The file is empty. Switch to \"Text\" to write in it")),
      ].filter(Boolean)),
      Scrollbar.vertical(`kit-page-${d.full}`).absolute().inset_0(),
    ]);
  }
  /** A block or a table's row: under the pointer it gets a "+" in the lane on the left. */
  line(t, d, id, a, b, el, left, top) {
    return el.id(id).relative()
      .on_hover((over, cx) => { if (over) this.over = id; else if (this.over === id) this.over = null; else return; this.wheel.settled(cx); })
      .children(this.over === id && !this.draft && !this.held ? [div().absolute().left(left).top(top).child(plus(t, `${id}-plus`, cx => this.comment(cx, d, { a, b, quote: d.text.split("\n").slice(a - 1, b).join("\n") })).on_mouse_down("left", (_e, cx) => cx.stop_propagation()))] : []);
  }
  block(t, d, b, i, placed) {
    const source = d.text.slice(b.start, b.end), head = /^h(\d)$/.exec(b.kind)?.[1], pad = head ? (i ? (head < 3 ? 14 : 10) : 4) : b.kind === "item" ? 2 : 5;
    const wide = Math.max(100, (this.box?.w ?? 500) - LANE - 20), look = this.look_(d);
    const el = div().w_full().flex_none().pl(LANE).pr(20).pt(pad).pb(head ? 4 : pad).font_family(face()).text_size(PAGE).line_height(`${LINE}px`);
    if (b.kind === "table") return el.child(this.grid(t, d, b, i, source, placed, wide, look));
    if (b.kind === "code" ? /^\s*(`{3,}|~{3,})\s*mermaid\b/.test(source) : pictures(source)) d.tall.loose.add(i);
    if (b.kind === "rule") return el.py(12).child(div().h(1).w_full().bg(t.border));
    return this.line(t, d, `kit-text-${i}`, b.a, b.b, el.child(b.kind === "front"
      ? div().w_full().p(10).rounded(8).bg(t.hover).font_family(codeFont().family).text_size(12).line_height("18px").text_color(t.muted).child(source.replace(/^---\n|\n?---$/g, ""))
      : b.kind === "code" && /^\s*(`{3,}|~{3,})\s*mermaid\b/.test(source) ? diagram(t, `kit-draw-${i}`, source, wide, look)
        : this.drawn(t, d, `${i}`, b.start, b.kind === "code" ? null : source, placed, wide, 600, look) ?? this.text(t, d, `${i}`, b.start, source, placed)), 10, pad + (head === "1" ? 6 : 2));
  }
  /** What pictures and diagrams on a page need. */
  look_(d) {
    const dir = d.full.slice(0, d.full.lastIndexOf("/")) || "/";
    return d.media ??= { engine: this.engine, cwd: dir, root: d.root, backTo: d.full, go: (url, cx) => this.go(d, url, cx), get at() { return d.version; }, show: p => this.visit(this.cx, pictureFile(p).path) };
  }
  /** A text with pictures in it; null: it has none. */
  drawn(t, d, id, start, source, placed, wide, tall, look) {
    const l = source && pictures(source);
    return l && mixed(t, `kit-pics-${id}`, l, wide, tall, look, (key, x) => this.text(t, d, `${id}-${key}`, start + x.start, x.text, placed));
  }
  /** Drawn Markdown whose source starts at `start` of the file. */
  text(t, d, id, start, source, placed) {
    const { links } = d.parts, end = start + source.length, code = /^\s*(`{3,}|~{3,}| {4}|\t)/.test(source);
    // Paths and addresses written as code are links here too; places in the text are still counted by the file.
    const { text, there, back } = placedLinks(source, code ? null : s => stood(this.engine, [parent(d.full), d.root], s));
    let view = TextView.markdown(`kit-md-${d.full}-${id}`, links && !code && source.includes("[") ? `${text}\n\n${links}` : text).selectable(true)
      .on_selection_change((s, cx) => {
        // Every block reports its own part. Clearing is ours: a press on the bubble clears Herdr's selection too.
        if (!s) return;
        const at = source.indexOf(s.text), from = s.range ? back(s.range.start) : Math.max(0, at), to = s.range ? back(s.range.end) : at < 0 ? source.length : at + s.text.length;
        const a = start + Math.min(from, source.length), b = start + Math.min(to, source.length);
        d.range = d.range ? { start: Math.min(d.range.start, a), end: Math.max(d.range.end, b) } : { start: a, end: b };
        cx.notify();
      })
      .on_link_click((url, cx) => this.go(d, url, cx));
    for (const { n, at } of placed) if (!n.sent && !at.lost) {
      const whole = spanOf(d.text, at.a, at.b), k = at.a === at.b && n.quote ? d.text.slice(whole.start, whole.end).indexOf(n.quote) : -1;
      // Whole lines are marked only while the comment is written: later its card shows where it belongs.
      if (n.id && (k < 0 || n.quote.length === whole.end - whole.start)) continue;
      const from = Math.max(start, k < 0 ? whole.start : whole.start + k), to = Math.min(end, k < 0 ? whole.end : whole.start + k + n.quote.length);
      if (from < to) view = view.highlight_range(there(from - start), there(to - start, true), `${t.accent}2e`);
    }
    return view.w_full();
  }
  /** Herdr's own tables break words when the window is zoomed. */
  grid(t, d, b, i, source, placed, room, look) {
    const { rows, align, wide } = table(source), cols = shares(wide);
    return v_flex().w_full().border_1().border_color(t.border).rounded(9).children(rows.map((r, y) => {
      // The line under the head only draws it.
      const line = b.a + (y ? y + 1 : 0);
      return this.line(t, d, `kit-row-${i}-${y}`, line, line, h_flex().w_full().items_stretch()
        .when(y > 0, el => el.border_t(1).border_color(t.border)).when(y === 0, el => el.font_semibold())
        .children(cols.map((c, x) => div().flex_grow(c.grow).flex_basis(0).min_w(0).px(11).py(6)
          .when(align[x] === "right", el => el.text_right()).when(align[x] === "center", el => el.text_center())
          .children(r[x]?.text ? [this.drawn(t, d, `${i}-${y}-${x}`, b.start + r[x].start, r[x].text, placed, Math.max(40, c.part * room - 24), 220, look) ?? this.text(t, d, `${i}-${y}-${x}`, b.start + r[x].start, r[x].text, placed)] : []))), 10 - LANE, 8);
    }));
  }
  go(d, url, cx, how) {
    if (how && this.doc !== d) return;
    if (how?.menu && !url) return store.fileMenu({ ...fileOf(d), selected: how.selected });
    const to = target(d.root, parent(d.path), url);
    if (!to) return;
    if (how?.menu && to.path && fullOf(d.root, to.path) === d.full && !to.line && !to.suffix) {
      return store.fileMenu({ ...fileOf(d), frame: how.frame, selected: how.selected });
    }
    if (how?.download) {
      if (!to.open) store.fileAction("download", { path: fullOf(d.root, to.path), suggested: downloadName(to.path, how.suggested) });
    } else if (how?.menu ?? byRight()) {
      store.linkMenu(this.engine, to.open ? { url: to.open, selected: how?.selected } : { paths: [to.path, ...to.or ?? []].map(p => fullOf(d.root, p)), root: d.root, backTo: d.full, line: to.line, suffix: to.suffix, link: how?.link, resource: how?.resource, frame: how?.frame, linked: true, selected: how?.selected });
    } else if (to.open) store.openLink(to.open);
    else this.visit(cx, to.path, { or: to.or, a: to.line, suffix: to.suffix });
  }
}
/** A file and the pages it was opened from, one from another. */
function chain(d) { const out = []; for (; d; d = d.via) out.push(d); return out; }
