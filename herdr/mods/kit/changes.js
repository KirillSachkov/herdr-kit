// What changed in the checkout on screen: the files, and the diff of the one chosen, comments under their lines.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, nextCommand, window } from "herdr";
import { Engine } from "./engine.js";
import { keep } from "./known.js";
import { T } from "./lang.js";
import { base, folderRows } from "./model.js";
import { langOf, paint, untab, wrap } from "./code.js";
import { Draft, noteCard, sendButton } from "./comments.js";
import { build, chosen, folded, keyOf, names, ROOM } from "./diff.js";
import { Motion } from "./motion.js";
import { codeFont } from "./font.js";
import { empty, kindColor, MARK, markColor, rootsBar, Place, Repo, Rows, treeName } from "./panel.js";
import { measured, pointer } from "./size.js";
import * as store from "./store.js";
import { wrong } from "./talk.js";
import { menuFor, thumbnail } from "./file-tools.js";
import { icon, iconButton, pictures, shown } from "./ui.js";

/** From this width the files stand beside the diff, not over it. */
export const WIDE = 760, SIDE = 270;
const PULL = 9;
/** How long the diff before may stay on screen after a press, in milliseconds. */
const PATIENCE = 200;
/** The coloured pieces of a line in its rows: kept with the line until it breaks elsewhere. */
const inked = (r, lang) => { if (r.ink?.ends !== r.ends) r.ink = { ends: r.ends, rows: wrap(paint(r.s, lang, r.w), r.ends) }; return r.ink.rows; };
const total = (files, k) => files.reduce((n, f) => n + f[k], 0);

/** Diffs shown in a row go in the order of the list. */
const sorted = new WeakMap();
function inOrder(files) {
  if (!store.tree()) return files;
  if (!sorted.has(files)) sorted.set(files, folderRows(files).filter(x => x.f).map(x => x.f));
  return sorted.get(files);
}

/** Everything not in the default branch yet, uncommitted first. */
function sectionsOf(d) {
  const own = d.base && d.base.split("/").slice(1).join("/") === d.branch;
  return [{ id: "work", title: T("Not committed"), files: inOrder(d.work) }, { id: "branch", title: own ? T("Committed, not pushed") : T("Commits of the branch"), files: inOrder(d.done) }].filter(s => s.files.length);
}
/** Puts into `diffs` those that are open in the list and new or moved on; false when there were none. `on`: the file on show. */
async function fill(engine, root, all, diffs, folds, on, workspace) {
  const c = chosen(all, on), open = c && keyOf(c.s.id, c.f);
  let n = 0;
  const want = all.map(s => ({ id: s.id, files: s.files.filter(f => { const key = keyOf(s.id, f); return (!folded(folds, key, f, n++) || key === open) && diffs.get(key)?.v !== f.v; }) })).filter(s => s.files.length);
  const got = await Promise.all(want.map(s => engine.call("git.diffs", { root, workspace, scope: s.id, files: s.files.map(f => ({ path: f.path, m: f.m })) })));
  want.forEach((s, i) => {
    for (const f of s.files) {
      const d = got[i][f.path];
      for (const r of d.rows) [r.s, r.w] = untab(r.s, r.w ?? []);
      diffs.set(keyOf(s.id, f), { ...d, v: f.v, lang: langOf(f.path) });
    }
  });
  return want.length > 0;
}
/** Reads the changes of a checkout nobody has looked at yet, while its thread is on screen: opened, they are there at once. */
export async function ahead(engine, root) {
  const { repos, diffs } = engine.known;
  if (!repos.has(root)) keep(repos, root, await engine.call("git.changes", { root }));
  if (diffs.has(root)) return;
  const d = new Map();
  await fill(engine, root, sectionsOf(repos.get(root)), d, new Map(), null);
  keep(diffs, root, d, 6);
}

export class Changes {
  constructor(cx) {
    this.motion = new Motion();
    /** By section and path: diffs, each with the version it belongs to, and files the person folded or unfolded. */
    this.diffs = new Map();
    this.folds = new Map();
    /** Closed folders of the tree. */
    this.closed = new Set();
    /** The same of other checkouts. */
    this.past = new Map();
    // As wide as the panel is going to be: its first drawing has everything in its place.
    this.width = store.panelWidth(); this.height = 0;
    /** Moves on when diffs or folds change. */
    this.stamp = 0;
    this.view = new Rows(cx, "kit-diff", 80);
    this.names = new Rows(cx, "kit-changed", 80);
    this.engine = new Engine(cx, ["workspaces"], topic => { this.repo.event(topic); });
    this.place = new Place(this.engine);
    this.repo = new Repo(this.engine, "changes", () => this.fetch());
    this.scope = { id: "all" };
    this.focus = cx.focus_handle();
    this.asks = store.diffs.reader();
    if (checking()) return;
    cx.spawn(async cx => { for (;;) if (await nextCommand() === "close" && store.panelShown() === "changes" && !store.inChat() && !store.covered()) { if (this.scope.id !== "all") store.setScope(this.repo.root, { id: "all" }); else store.hidePanel(); cx.notify(); } });
    // A file asked for from elsewhere waits here for its diff.
    cx.timer.every(100, cx => {
      if ((this.repo.late || !this.ready && this.at) && !this.repo.away) cx.notify();
      this.resume(cx);
      if (!this.aim || !this.repo.data || this.fetching || !this.geom || window()?.visible === false) return;
      const path = this.aim, s = this.sections().find(s => s.files.some(f => f.path === path));
      this.aim = null;
      if (s) cx.spawn(cx => this.go(cx, s.id, s.files.find(f => f.path === path)));
    });
  }

  /** What is on show: one commit, or everything not in the default branch yet, uncommitted first. */
  sections() {
    const d = this.repo.data, { id } = this.scope;
    if (!d) return [];
    const all = sectionsOf(d);
    return id === "all" ? all : id === "work" ? all.filter(s => s.id === "work") : this.scope.files?.length ? [{ id, files: inOrder(this.scope.files) }] : [];
  }
  /** Another checkout: what was read and folded in the last few of them is there when the person comes back. */
  visit(root) {
    const { diffs, folds, closed, active } = this;
    if (this.at) keep(this.past, this.at, { diffs, folds, closed, active }, 6);
    this.at = root; this.ready = false;
    Object.assign(this, this.past.get(root) ?? { diffs: this.engine.known.diffs.get(root) ?? new Map(), folds: new Map(), closed: new Set(), active: null });
  }
  look(scope) {
    this.draft?.leave();
    this.scope = { ...scope };
    this.active = null;
    this.stamp++;
    if (scope.id === "all" || scope.id === "work") return this.fetch();
    const mine = this.scope;
    this.engine.call("git.commit", { root: this.repo.root, workspace: this.repo.workspace, commit: scope.id }).then(files => { mine.files = files; }, e => { mine.error = wrong(e, T("Couldn't read the commit")).text; })
      .then(() => { this.stamp++; if (this.scope === mine) this.fetch(); });
  }
  /** Shows a file's diff from its top. */
  async go(cx, section, f) {
    const key = keyOf(section, f);
    this.draft?.leave();
    this.folds.set(key, false);
    // The row lights up at once; the diff before stays until this one is read.
    this.next = key;
    if (!this.diffs.has(key)) {
      cx.notify();
      await Promise.race([this.fetch(), cx.sleep(PATIENCE)]);
      if (this.next !== key) return;
    } else this.fetch();
    this.next = null; this.active = key; this.stamp++;
    cx.notify();
    if (!this.geom) return;
    const items = this.items(...this.geom), i = items.findIndex(x => x.k === "file" && x.key === key);
    this.view.heights = items.map(x => x.h);
    this.view.jump(cx, Math.max(0, i));
  }

  /** Asks for diffs that are new or moved on; the old one stays on screen meanwhile. */
  fetch() {
    if (this.fetching) { this.more = true; return this.fetching; }
    return this.fetching = this.read().finally(() => { this.fetching = null; });
  }
  async read() {
    for (;;) {
      this.more = false;
      const { root } = this.repo, all = this.sections(), scope = this.scope, { diffs } = this;
      const known = new Set(all.flatMap(s => s.files.map(f => keyOf(s.id, f))));
      for (const key of diffs.keys()) if (!known.has(key)) diffs.delete(key);
      try {
        if (!await fill(this.engine, root, all, diffs, this.folds, this.next ?? this.active, this.repo.workspace)) return;
        this.error = null;
      } catch (e) { this.error = wrong(e, T("Couldn't read the changes")).text; }
      this.stamp++;
      if (!this.more && root === this.repo.root && scope === this.scope) return;
    }
  }

  /** What the list of diffs draws, kept between redraws: a hover changes none of it. */
  items(cols, line, room) {
    const key = [this.repo.data, store.tree(), store.all(), this.active, this.draft, this.draft?.height(room - ROOM.side), this.stamp, cols, line, room, pictures(), JSON.stringify(store.notes(this.repo.workspace))];
    if (!this.kept || key.some((x, i) => x !== this.kept.key[i])) this.kept = { key, items: build({
      sections: this.sections(), diffs: this.diffs, folds: this.folds, notes: store.notes(this.repo.workspace).filter(n => n.root === this.repo.root), all: store.all(), active: this.active, error: this.error, cols, line, room, pic: f => this.pic(f),
      draft: this.draft && { at: this.draftAt, target: this.draft.target, height: this.draft.height(room - ROOM.side) },
    }) };
    return this.kept.items;
  }

  /** A changed picture as it is now. */
  pic(f) { return shown(this.engine, `${this.repo.root}/${f.path}`, f.v); }

  // Lines are chosen by their numbers: a click takes one, a drag several.
  grab(x) { this.drag = { key: x.key, path: x.f.path, from: x.j, to: x.j }; }
  over(x, held) { if (this.drag && held && x.key === this.drag.key && x.j !== this.drag.to) { this.drag.to = x.j; return true; } return false; }
  drop(cx) {
    const g = this.drag;
    this.drag = null;
    if (!g) return;
    // The file may have left the list while the button was down.
    const rows = (this.diffs.get(g.key)?.rows ?? []).slice(Math.min(g.from, g.to), Math.max(g.from, g.to) + 1).filter(r => r.k !== "h");
    // Lines that exist now matter more than the removed ones between them.
    const now = rows.filter(r => r.k !== "-"), old = !now.length, take = old ? rows : now, no = r => old ? r.o : r.n;
    if (!take.length) return;
    // Words of a comment not added yet go over to the new place in the same file.
    const text = this.draftAt === g.key && !this.draft?.target.id && this.draft?.input.value().trim();
    if (text) this.draft.close();
    this.write(cx, g.key, { root: this.repo.root, path: g.path, a: no(take[0]), b: no(take[take.length - 1]), quote: take.map(r => r.s).join("\n"), ...(old ? { old } : {}), ...(text ? { text } : {}) });
  }
  write(cx, key, target, back = false) {
    this.draft?.leave();
    this.draftAt = key;
    this.draft = new Draft(cx, this.engine, { ...target, workspace: this.repo.workspace }, left => { this.draft = null; if (!left) this.focus.focus(); }, back);
  }
  /** A comment begun before comes back with the diff it was written under. */
  resume(cx) {
    if (this.draft || this.repo.away || !this.repo.data) return;
    const c = chosen(this.sections(), this.active), h = c && store.halfOf(this.repo.root, c.f.path, this.repo.workspace), key = c && keyOf(c.s.id, c.f);
    if (!h || !this.diffs.get(key)?.rows.some(r => h.old ? r.k === "-" && r.o === h.b : r.k !== "-" && r.n === h.b)) return;
    this.write(cx, key, h, true);
    store.keepHalf(this.repo.root, c.f.path, null, this.repo.workspace);
    cx.notify();
  }
  flush() { this.draft?.leave(); }

  render(t, cx) {
    this.motion.begin(cx);
    const place = this.place.look();
    if (!place || place.away) return empty(t, place ? T("Changes of another machine aren't shown here") : this.engine.error ?? T("Open a thread to see its changes here"));
    if (!place.git) return div().flex().flex_col().size_full().children(rootsBar(t,place)).child(empty(t, T`${base(place.root)} isn't a git repository, there is nothing to compare the changes with`));
    if (this.repo.follow(place)) { this.visit(place.root); this.stamp++; this.draft?.leave(); this.error = this.next = null; this.scope = { id: "all" }; }
    this.repo.wake();
    // The names may be known from the files beside; the diffs are asked for without waiting for them again.
    if (!this.ready && this.repo.data && this.engine.ws && !this.fetching) this.fetch();
    const ask = this.asks(r => r.root === place.root);
    if (ask) { this.aim = ask.path; if (store.scopeOf(place.root).id !== "all") store.setScope(place.root, { id: "all" }); }
    const scope = store.scopeOf(place.root);
    if (scope.id !== this.scope.id && this.engine.ws) this.look(scope);
    const data = this.repo.data, all = this.sections(), files = all.flatMap(s => s.files), wide = this.width >= WIDE, room = this.width - (wide ? SIDE + 1 : 0);
    const font = codeFont(), line = Math.round(font.size * 1.65), char = font.size * 0.602, gutter = Math.ceil(char * 5) + 16;
    const cols = Math.max(20, Math.floor((room - gutter - 22) / char));
    this.geom = this.width ? [cols, line, room] : null;
    const items = this.geom ? this.items(cols, line, room) : [], list = names(all, store.tree(), this.closed);
    const said = this.repo.error ?? this.engine.error ?? this.scope.error ?? (!data || !["all", "work"].includes(this.scope.id) && !this.scope.files ? T("Loading…") : !["all", "work"].includes(this.scope.id) ? T("No files changed in this commit") : T("Everything is committed. Earlier commits are in the \"All changes\" menu"));
    const now = chosen(all, this.active), one = !store.all() && now, diff = () => this.motion.box(`diff-${one ? keyOf(one.s.id, one.f) : "all"}`, this.view.render(items.map(x => x.h), i => this.item(t, items[i], i, { line, gutter, font }).flex_none()), x => x.flex().flex_col().flex_1().min_w(0).min_h(0));
    // Once for all rows: looking it up goes through every file.
    this.on = this.next ?? (now && keyOf(now.s.id, now.f));
    // All of it comes at once: the names, the numbers and the diff.
    this.ready ||= Boolean(this.repo.error ?? this.error ?? this.scope.error) || (files.length ? Boolean(this.geom) && (one ? this.diffs.has(this.on) : !this.fetching) : Boolean(data) && !this.fetching);
    const here = this.ready || this.repo.slow, left = () => this.names.render(list.map(x => x.h), i => this.name(t, list[i], i).flex_none());
    const full = list.reduce((n, x) => n + x.h, 0), most = Math.max(ROOM.name * 3, this.height - 200);
    const tall = this.tall = Math.min(full, most, this.pull?.h ?? store.split() ?? Math.max(ROOM.name * 4, this.height * 0.35));
    return measured(div().id("kit-changes").flex().flex_col().size_full().min_h(0).text_size(13).text_color(t.foreground)
      // A click brings the keyboard here, so that the key closes the panel and not the thread next to it.
      .track_focus(this.focus), (s, cx) => { const w = Math.floor(s.w), h = Math.floor(s.h); if (w !== this.width || h !== this.height) { this.width = w; this.height = h; cx.notify(); } })
      .on_window_mouse_move((e, cx) => {
        if (!this.pull) return;
        this.pull.h = Math.max(ROOM.name * 2, Math.min(full, most, this.pull.from + pointer(e).y - this.pull.y));
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => {
        if (this.pull) { store.setSplit(this.pull.h); this.pull = null; } else if (this.drag) this.drop(cx); else return;
        cx.notify();
      })
      .children(rootsBar(t, place))
      .child(this.header(t, place, here ? data : null, here ? files : []))
      .children(!here ? [] : !files.length ? [empty(t, said)] : wide
        ? [h_flex().flex_1().min_h(0).w_full().items_stretch().border_t(1).border_color(t.border).child(diff())
          .child(div().flex().flex_col().w(SIDE).flex_none().min_h(0).py(6).border_l(1).border_color(t.border).child(left()))]
        : [div().flex().flex_col().h(tall).flex_none().w_full().child(left()),
          div().id("kit-pull").h(PULL).w_full().flex_none().cursor_row_resize().flex().items_center()
            .on_mouse_down("left", (e, cx) => { this.pull = { y: pointer(e).y, from: this.tall, h: this.tall }; cx.stop_propagation(); }).child(div().h(1).w_full().bg(t.border)),
          diff()]);
  }

  header(t, place, data, files) {
    const { id, title } = this.scope, add = total(files, "add"), del = total(files, "del");
    const toggle = (key, glyph, label, on, run) => iconButton(t, key, glyph, label, (_e, cx) => { run(); cx.notify(); }).when(on, el => el.bg(t.selected).text_color(t.foreground));
    return h_flex().h(42).flex_none().pl(8).pr(10).gap(6).items_center()
      .child(h_flex().id("kit-scope").h(28).min_w(0).px(7).gap(6).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click(() => store.openMenu({ scope: { root: place.root, now: id, commits: (data?.commits ?? []).slice(0, 12).map(c => ({ id: c.id, title: c.title, at: c.at })) } }, 340))
        .child(div().min_w(0).truncate().font_medium().child(id === "all" ? T("All changes") : id === "work" ? T("Not committed") : title ?? id.slice(0, 7)))
        .when(files.length > 0, el => el.child(div().flex_none().text_color(t.dim).child(String(files.length)))).child(icon("chevron-down", 12).text_color(t.dim)))
      .child(div().flex_1())
      .children([
        add > 0 && div().flex_none().text_size(12).text_color(t.ansi2).child(`+${add}`),
        del > 0 && div().flex_none().text_size(12).text_color(t.ansi1).child(`−${del}`),
        (data?.trees?.length ?? 0) > 1 && h_flex().max_w(180).min_w(0).pl(6).child(treeName(t, this.repo, place, true)),
        files.length > 1 && toggle("kit-all", "layers", store.all() ? T("Show one file") : T("Show all files in a row"), store.all(), () => { store.setAll(!store.all()); this.stamp++; }),
        files.length > 1 && toggle("kit-tree-view", "tree", store.tree() ? T("Show as a list") : T("Show as a tree"), store.tree(), () => store.setTreeView(!store.tree())),
        div().w(2).flex_none(),
        sendButton(t, place),
      ].filter(Boolean));
  }

  /** A row of the file list. */
  name(t, x, i) {
    if (x.k === "sect") return h_flex().h(x.h).w_full().px(14).pt(4).gap(6).items_center().text_size(11.5).text_color(t.dim).child(x.title).child(String(x.n));
    const row = h_flex().id(`changed-${i}`).h(x.h).mx(6).pl(8 + x.depth * 14).pr(8).gap(8).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover));
    if (x.k === "dir") return row.on_click((_e, cx) => { const k = `${x.id}:${x.path}`; if (!this.closed.delete(k)) this.closed.add(k); cx.notify(); })
      .child(icon(x.open ? "chevron-down" : "chevron-right", 12).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(x.name));
    const { f } = x, key = keyOf(x.id, f), color = markColor(t, f.m), on = this.on === key;
    const count = store.notes(this.repo.workspace).filter(n => n.root === this.repo.root && n.path === f.path && !n.sent).length;
    return row.when(Boolean(on), el => el.bg(t.selected)).tooltip(`${MARK[f.m] ?? f.m}: ${f.path}`)
      .drag_paths([`${this.repo.root}/${f.path}`])
      .on_hover((over, cx) => { if (over) this.under = key; else if (this.under === key) this.under = null; else return; this.names.settled(cx); })
      .on_click((e, cx) => { if (e.click_count === 2 && f.m !== "D") this.openFile(f, key); else cx.spawn(cx => this.go(cx, x.id, f)); cx.notify(); })
      .on_mouse_down("right", menuFor(this.file(f)))
      .child(icon("file-text", 14).text_color(color))
      .child(h_flex().flex_1().min_w(0).gap(8).child(div().min_w(0).truncate().text_color(t.foreground).child(x.name))
        .when(Boolean(x.about), el => el.child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(x.about))))
      .children([
        this.under === key && f.m !== "D" && iconButton(t, `open-${i}`, "open", T("Open the file"), () => this.openFile(f, key), 13),
        count > 0 && h_flex().flex_none().gap(3).items_center().text_size(11.5).text_color(t.accent).child(icon("comment", 12)).child(String(count)),
        f.add > 0 && div().flex_none().text_size(12).text_color(t.ansi2).child(`+${f.add}`),
        f.del > 0 && div().flex_none().text_size(12).text_color(t.ansi1).child(`−${f.del}`),
        div().w(11).flex_none().text_size(12).text_right().font_medium().text_color(color).child(f.m === "?" ? "A" : f.m),
      ].filter(Boolean));
  }
  file(f) { return { path: `${this.repo.root}/${f.path}`, root: this.repo.root, gone: f.m === "D", from: "changes" }; }
  openFile(f, key) {
    const r = this.diffs.get(key)?.rows?.find(r => r.k === "+");
    store.openFile(this.repo.root, f.path, { from: "changes", ...(r && r.n > 1 ? { a: r.n } : {}) });
  }

  /** An item of the diff list. */
  item(t, x, i, at) {
    if (x.k === "file") return this.head(t, x, i);
    if (x.k === "sect") return h_flex().h(x.h).w_full().px(14).items_center().border_t(i ? 1 : 0).border_color(t.border).text_size(12).text_color(t.dim).child(x.s.title);
    if (x.k === "pad") return div().h(x.h);
    if (x.k === "say") return div().h(x.h).px(14).pt(10).text_size(12.5).text_color(t.dim).child(x.text);
    if (x.k === "pic") {
      const p = this.pic(x.f);
      return h_flex().h(x.h).w_full().px(14).py(12).items_start().children(p ? [thumbnail(t, `kit-pic-${i}`, p, (this.geom?.[2] ?? 500) - 28, x.h - 24, () => this.openFile(x.f, ""), this.file(x.f))] : [div().text_size(12.5).text_color(t.dim).child(T("Loading…"))]);
    }
    if (x.k === "gap") return h_flex().h(x.h).w_full().pl(at.gutter).items_center().text_size(11.5).text_color(t.dim).child(div().min_w(0).truncate().child(x.text ? `⋯ ${x.text}` : "⋯"));
    if (x.k === "draft") return div().h(x.h).w_full().px(14).py(5).child(this.draft ? this.motion.enter("draft", this.draft.render(t, (this.geom?.[2] ?? 500) - 28)) : "");
    if (x.k === "note") return div().h(x.h).w_full().px(14).py(4).child(noteCard(t, x.n, x.at, { label: x.label,
      edit: (n, cx) => this.write(cx, x.key, n),
    }));
    return this.row(t, x, i, at);
  }
  /** A file's name over its diff, when all are shown in a row. */
  head(t, { f, key, folded, count }, i) {
    const name = base(f.path);
    return h_flex().id(`diff-${key}`).h(ROOM.head).w_full().pl(10).pr(10).gap(7).items_center().border_t(i ? 1 : 0).border_color(t.border).cursor_pointer().hover(s => s.bg(t.hover))
      .on_mouse_down("right", menuFor(this.file(f)))
      .on_click((_e, cx) => { this.folds.set(key, !folded); this.stamp++; this.fetch(); cx.notify(); })
      .child(icon(folded ? "chevron-right" : "chevron-down", 12).text_color(t.dim))
      .child(h_flex().flex_1().min_w(0).gap(8).child(div().min_w(0).truncate().font_medium().child(name)).child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(f.path.slice(0, -name.length - 1))))
      .children([
        folded && count > 0 && div().flex_none().text_size(11.5).text_color(t.accent).child(T`Comments: ${count}`),
        f.add > 0 && div().flex_none().text_size(12).text_color(t.ansi2).child(`+${f.add}`),
        f.del > 0 && div().flex_none().text_size(12).text_color(t.ansi1).child(`−${f.del}`),
        f.m !== "D" && iconButton(t, `open-${key}`, "open", T("Open the file"), () => this.openFile(f, key), 13),
      ].filter(Boolean));
  }

  row(t, x, i, { line, gutter, font }) {
    const { r } = x, g = this.drag, hot = this.hot === i;
    const chosen = g?.key === x.key && x.j >= Math.min(g.from, g.to) && x.j <= Math.max(g.from, g.to);
    const tint = r.k === "+" ? t.ansi2 : r.k === "-" ? t.ansi1 : null;
    return h_flex().id(`line-${i}`).h(x.h).w_full().items_start().font_family(font.family).text_size(font.size).line_height(`${line}px`)
      .when(Boolean(tint), el => el.bg(`${tint}1a`)).when(chosen, el => el.bg(`${t.accent}33`))
      .on_hover((over, cx) => { if (over) this.hot = i; else if (this.hot === i) this.hot = null; else return; this.view.settled(cx); })
      .on_mouse_move((e, cx) => { if (this.over(x, e.pressed_button === "left")) cx.notify(); })
      .child(h_flex().id(`no-${i}`).w(gutter).h(line).pr(10).flex_none().items_center().justify_end().text_color(t.dim).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.grab(x); cx.notify(); })
        .child(hot && !g && !this.draft ? h_flex().size(18).items_center().justify_center().rounded(5).bg(t.accent).text_color(t.accent_foreground).child(icon("plus", 12)) : String(r.k === "-" ? r.o : r.n)))
      .child(div().flex_1().min_w(0).children(inked(r, x.lang).map(parts => h_flex().h(line).children(parts.map(([s, kind, changed]) =>
        div().flex_none().whitespace_nowrap().text_color(kindColor(t, kind) ?? t.foreground).when(changed && Boolean(tint), el => el.bg(`${tint}40`)).child(s))))));
  }
}
