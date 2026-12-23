// What changed in the checkout on screen: the files, and the diff of the one chosen, comments under their lines.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, nextCommand, settings, window } from "herdr";
import { Engine } from "./engine.js";
import { ago, base, folderRows } from "./model.js";
import { breaks, langOf, locateInDiff, paint, startsFolded, untab, wrap } from "./code.js";
import { Draft, noteCard, noteHeight, sendButton } from "./comments.js";
import { FADE, Motion } from "./motion.js";
import { codeFont, empty, kindColor, MARK, markColor, Place, Repo, Rows, treeName } from "./panel.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

/** From this width the files stand beside the diff, not over it. */
export const WIDE = 760, SIDE = 270;
const HEAD = 34, NAME = 28, SECT = 28, PULL = 9;
const zoom = () => settings().zoom || 1;
const keyOf = (section, f) => `${section}:${f.path}`;
const total = (files, k) => files.reduce((n, f) => n + f[k], 0);

/** Diffs shown in a row go in the order of the list. */
const sorted = new WeakMap();
function inOrder(files) {
  if (!store.tree()) return files;
  if (!sorted.has(files)) sorted.set(files, folderRows(files).filter(x => x.f).map(x => x.f));
  return sorted.get(files);
}

export class Changes {
  constructor(cx) {
    this.motion = new Motion();
    /** By section and path: diffs, each with the version it belongs to, and files the person folded or unfolded. */
    this.diffs = new Map();
    this.folds = new Map();
    /** Closed folders of the tree. */
    this.closed = new Set();
    this.width = this.height = 0;
    /** Moves on when diffs or folds change. */
    this.stamp = 0;
    this.view = new Rows(cx, "kit-diff");
    this.names = new Rows(cx, "kit-changed");
    this.engine = new Engine(cx, [], topic => { this.repo.event(topic); });
    this.place = new Place(this.engine);
    this.repo = new Repo(this.engine, "changes", () => this.fetch());
    this.scope = { id: "all" };
    this.focus = cx.focus_handle();
    this.seen = 0;
    if (checking()) return;
    cx.spawn(async cx => { for (;;) if (await nextCommand() === "close" && !store.inChat()) { if (this.scope.id !== "all") store.setScope(this.repo.root, { id: "all" }); else store.hidePanel(); cx.notify(); } });
    // A file asked for from elsewhere waits here for its diff.
    cx.timer.every(100, cx => {
      if (this.repo.late && !this.repo.away) cx.notify();
      if (!this.aim || !this.repo.data || this.fetching || !this.geom || window()?.visible === false) return;
      const path = this.aim, s = this.sections().find(s => s.files.some(f => f.path === path));
      this.aim = null;
      if (s) this.go(cx, s.id, s.files.find(f => f.path === path));
    });
  }

  /** What is on show: one commit, or everything not in the default branch yet, uncommitted first. */
  sections() {
    const d = this.repo.data, { id } = this.scope;
    if (!d) return [];
    const work = { id: "work", title: "Не в коммите", files: inOrder(d.work) };
    if (id === "work") return work.files.length ? [work] : [];
    if (id !== "all") return this.scope.files?.length ? [{ id, files: inOrder(this.scope.files) }] : [];
    const own = d.base && d.base.split("/").slice(1).join("/") === d.branch;
    return [work, { id: "branch", title: own ? "В коммитах, не отправлено" : "В коммитах ветки", files: inOrder(d.done) }].filter(s => s.files.length);
  }
  /** The file whose diff is open: the one picked, else the first. */
  chosen() {
    const all = this.sections();
    for (const s of all) for (const f of s.files) if (keyOf(s.id, f) === this.active) return { s, f };
    return all.length ? { s: all[0], f: all[0].files[0] } : null;
  }
  folded(key, f, i) { return this.folds.get(key) ?? startsFolded(f, i); }
  look(scope) {
    this.draft?.close();
    this.scope = { ...scope };
    this.active = null;
    this.stamp++;
    if (scope.id === "all" || scope.id === "work") return this.fetch();
    const mine = this.scope;
    this.engine.call("git.commit", { root: this.repo.root, commit: scope.id }).then(files => { mine.files = files; }, e => { mine.error = String(e.message ?? e); })
      .then(() => { this.stamp++; if (this.scope === mine) this.fetch(); });
  }
  /** Shows a file's diff from its top. */
  go(cx, section, f) {
    const key = keyOf(section, f);
    this.draft?.close();
    this.active = key;
    this.folds.set(key, false);
    this.stamp++;
    this.fetch();
    if (!this.geom) return;
    const items = this.items(...this.geom), i = items.findIndex(x => x.k === "file" && x.key === key);
    this.view.heights = items.map(x => x.h);
    this.view.jump(cx, Math.max(0, i));
  }

  /** Asks for diffs that are new or moved on; the old one stays on screen meanwhile. */
  async fetch() {
    if (this.fetching) { this.more = true; return; }
    const { root } = this.repo, all = this.sections(), scope = this.scope, c = this.chosen(), open = c && keyOf(c.s.id, c.f);
    const known = new Set(all.flatMap(s => s.files.map(f => keyOf(s.id, f))));
    for (const key of this.diffs.keys()) if (!known.has(key)) this.diffs.delete(key);
    let n = 0;
    const want = all.map(s => ({ id: s.id, files: s.files.filter(f => { const key = keyOf(s.id, f); return (!this.folded(key, f, n++) || key === open) && this.diffs.get(key)?.v !== f.v; }) })).filter(s => s.files.length);
    if (!want.length) return;
    this.fetching = true; this.more = false;
    try {
      const got = await Promise.all(want.map(s => this.engine.call("git.diffs", { root, scope: s.id, files: s.files.map(f => ({ path: f.path, m: f.m })) })));
      if (root === this.repo.root) want.forEach((s, i) => {
        for (const f of s.files) {
          const d = got[i][f.path];
          for (const r of d.rows) [r.s, r.w] = untab(r.s, r.w ?? []);
          this.diffs.set(keyOf(s.id, f), { ...d, v: f.v, lang: langOf(f.path) });
        }
      });
      this.error = null;
    } catch (e) { this.error = String(e.message ?? e); }
    this.fetching = false;
    this.stamp++;
    if (this.more || root !== this.repo.root || scope !== this.scope) this.fetch();
  }

  /** Everything the diff list draws, as flat items with their heights. Kept between redraws: a hover changes none of it. */
  items(cols, line, room) {
    const key = [this.repo.data, store.tree(), store.all(), this.active, this.draft, this.draft?.height(room - 28), this.stamp, cols, line, room, JSON.stringify(store.notes())];
    if (!this.kept || key.some((x, i) => x !== this.kept.key[i])) this.kept = { key, items: this.build(cols, line, room) };
    return this.kept.items;
  }
  build(cols, line, room) {
    const out = [], put = (h, x) => out.push({ h, ...x }), notes = new Map(), all = this.sections();
    for (const n of store.notes()) if (n.root === this.repo.root) notes.set(n.path, (notes.get(n.path) ?? new Set()).add(n));
    const left = f => notes.get(f.path) ?? new Set(), at = { cols, line, room };
    if (!store.all()) {
      const c = this.chosen();
      if (!c) return out;
      put(4, { k: "pad" });
      this.one(put, { ...at, s: c.s, f: c.f, key: keyOf(c.s.id, c.f), left: left(c.f) });
      return out;
    }
    let index = 0;
    all.forEach((s, i) => {
      if (all.length > 1) put(HEAD, { k: "sect", s });
      for (const f of s.files) {
        const key = keyOf(s.id, f), folded = this.folded(key, f, index++);
        put(HEAD, { k: "file", f, key, folded, count: left(f).size });
        // A comment is drawn once: where its lines are, else in the last diff of its file.
        if (!folded) this.one(put, { ...at, s, f, key, left: left(f), again: all.slice(i + 1).some(s => s.files.some(o => o.path === f.path)) });
      }
    });
    return out;
  }
  one(put, { f, key, left, again, cols, line, room }) {
    const d = this.diffs.get(key);
    const said = d?.error ?? (!d ? this.error ?? "Загружаю…" : d.binary ? "Это не текст" : !d.rows.length ? "Содержимое не изменилось" : null);
    if (said) return put(34, { k: "say", text: said });
    const draft = this.draft && this.draftAt === key ? this.draft : null, card = (n, at, label) => put(noteHeight(n, at, room - 28, label) + 8, { k: "note", n, at, key, label }), form = () => put(draft.height(room - 28) + 10, { k: "draft" });
    let drawn = false;
    d.places ??= new Map();
    const where = n => { if (!d.places.has(n.id)) d.places.set(n.id, locateInDiff(d.rows, n)); return d.places.get(n.id); };
    const under = r => {
      for (const n of left) {
        const at = where(n);
        if (!at || at.lost || (n.old ? r.k !== "-" || r.o !== at.b : r.k === "-" || r.n !== at.b)) continue;
        left.delete(n);
        if (draft?.target.id === n.id) { form(); drawn = true; } else card(n, at);
      }
      if (draft && !draft.target.id && !drawn && (draft.target.old ? r.k === "-" && r.o === draft.target.b : r.k !== "-" && r.n === draft.target.b)) { form(); drawn = true; }
    };
    d.rows.forEach((r, j) => {
      if (r.k === "h") return j && put(line + 6, { k: "gap", text: r.s });
      if (r.cols !== cols) { r.cols = cols; r.ends = breaks(r.s, cols); }
      put(line * r.ends.length, { k: "row", r, f, key, j, lang: d.lang });
      under(r);
    });
    if (d.cut) put(34, { k: "say", text: "Показаны первые 3000 строк. Остальное – в самом файле" });
    // Lines outside the diff: the comment still has to be seen, and says where it belongs.
    if (!again) for (const [n, at] of [...left].map(n => [n, where(n) ?? { a: n.a, b: n.b }]).sort((x, y) => x[1].a - y[1].a)) if (draft?.target.id === n.id) form(); else card(n, at, true);
  }

  /** Rows of the file list. Sections are named only when there are two. */
  list() {
    const out = [], all = this.sections();
    for (const s of all) {
      if (all.length > 1) out.push({ k: "sect", h: SECT, id: s.id, title: s.title, n: s.files.length });
      if (!store.tree()) for (const f of s.files) out.push({ k: "file", h: NAME, id: s.id, f, name: base(f.path), about: f.path.slice(0, -base(f.path).length - 1), depth: 0 });
      else {
        const closed = new Set([...this.closed].filter(k => k.startsWith(`${s.id}:`)).map(k => k.slice(s.id.length + 1)));
        for (const x of folderRows(s.files, closed)) out.push({ k: x.dir ? "dir" : "file", h: NAME, id: s.id, ...x });
      }
    }
    return out;
  }

  // Lines are chosen by their numbers: a click takes one, a drag several.
  grab(x) { this.drag = { key: x.key, path: x.f.path, from: x.j, to: x.j }; }
  over(x, held) { if (this.drag && held && x.key === this.drag.key && x.j !== this.drag.to) { this.drag.to = x.j; return true; } return false; }
  drop(cx) {
    const g = this.drag;
    this.drag = null;
    if (!g) return;
    const rows = this.diffs.get(g.key).rows.slice(Math.min(g.from, g.to), Math.max(g.from, g.to) + 1).filter(r => r.k !== "h");
    // Lines that exist now matter more than the removed ones between them.
    const now = rows.filter(r => r.k !== "-"), old = !now.length, take = old ? rows : now, no = r => old ? r.o : r.n;
    if (!take.length) return;
    this.draft?.close();
    this.draftAt = g.key;
    this.draft = new Draft(cx, { root: this.repo.root, path: g.path, a: no(take[0]), b: no(take[take.length - 1]), quote: take.map(r => r.s).join("\n"), ...(old ? { old } : {}) }, () => { this.draft = null; this.focus.focus(); });
  }

  render(t, cx) {
    this.motion.begin(cx);
    const place = this.place.look();
    if (!place || place.away) return empty(t, place ? "Изменения с другой машины здесь не показываю" : this.engine.error ?? "Открой тред, и здесь будут его изменения");
    if (!place.git) return empty(t, `${base(place.root)} – не git-репозиторий, изменения сравнить не с чем`);
    if (this.repo.follow(place)) { this.diffs.clear(); this.folds.clear(); this.closed.clear(); this.stamp++; this.draft?.close(); this.error = this.active = null; this.scope = { id: "all" }; }
    this.repo.wake();
    const ask = store.changeRequest();
    if (ask && ask.at > this.seen) {
      this.seen = ask.at;
      if (Date.now() - ask.at < 5000 && ask.root === place.root) { this.aim = ask.path; if (store.scopeOf(place.root).id !== "all") store.setScope(place.root, { id: "all" }); }
    }
    const scope = store.scopeOf(place.root);
    if (scope.id !== this.scope.id && this.engine.ws) this.look(scope);
    const data = this.repo.data, all = this.sections(), files = all.flatMap(s => s.files), wide = this.width >= WIDE, room = this.width - (wide ? SIDE + 1 : 0);
    const font = codeFont(), line = Math.round(font.size * 1.65), char = font.size * 0.602, gutter = Math.ceil(char * 5) + 16;
    const cols = Math.max(20, Math.floor((room - gutter - 22) / char));
    this.geom = this.width ? [cols, line, room] : null;
    const items = this.geom ? this.items(cols, line, room) : [], list = this.list();
    const said = this.repo.error ?? this.engine.error ?? this.scope.error ?? (!data || !["all", "work"].includes(this.scope.id) && !this.scope.files ? "Загружаю…" : !["all", "work"].includes(this.scope.id) ? "В этом коммите нет изменений файлов" : "Всё в коммитах. Прошлые коммиты – в меню «Все изменения»");
    const now = this.chosen(), one = !store.all() && now, diff = () => this.motion.enter(`diff-${one ? keyOf(one.s.id, one.f) : "all"}`, this.view.render(items.map(x => x.h), i => this.item(t, items[i], i, { line, gutter, font }).flex_none()), { rise: 0, how: FADE, place: x => x.flex().flex_col().flex_1().min_w(0).min_h(0) });
    // Once for all rows: looking it up goes through every file.
    this.on = now && keyOf(now.s.id, now.f);
    const names = () => this.names.render(list.map(x => x.h), i => this.name(t, list[i], i).flex_none());
    const full = list.reduce((n, x) => n + x.h, 0), most = Math.max(NAME * 3, this.height - 200);
    const tall = this.tall = Math.min(full, most, this.pull?.h ?? store.split() ?? Math.max(NAME * 4, this.height * 0.35));
    return div().id("kit-changes").flex().flex_col().size_full().min_h(0).text_size(13).text_color(t.foreground)
      // A click brings the keyboard here, so that ⌘W closes the panel and not the thread next to it.
      .track_focus(this.focus)
      .on_size_change((s, cx) => { const w = Math.floor(s.width / zoom()), h = Math.floor(s.height / zoom()); if (w !== this.width || h !== this.height) { this.width = w; this.height = h; cx.notify(); } })
      .on_window_mouse_move((e, cx) => {
        if (!this.pull) return;
        this.pull.h = Math.max(NAME * 2, Math.min(full, most, this.pull.from + (e.position.y - this.pull.y) / zoom()));
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => {
        if (this.pull) { store.setSplit(this.pull.h); this.pull = null; } else if (this.drag) this.drop(cx); else return;
        cx.notify();
      })
      .child(this.header(t, place, data, files))
      .children(!files.length ? [empty(t, said)] : wide
        ? [h_flex().flex_1().min_h(0).w_full().items_stretch().border_t(1).border_color(t.border).child(diff())
          .child(div().flex().flex_col().w(SIDE).flex_none().min_h(0).py(6).border_l(1).border_color(t.border).child(names()))]
        : [div().flex().flex_col().h(tall).flex_none().w_full().child(names()),
          div().id("kit-pull").h(PULL).w_full().flex_none().cursor_row_resize().flex().items_center()
            .on_mouse_down("left", (e, cx) => { this.pull = { y: e.position.y, from: this.tall, h: this.tall }; cx.stop_propagation(); }).child(div().h(1).w_full().bg(t.border)),
          diff()]);
  }

  header(t, place, data, files) {
    const { id, title } = this.scope, add = total(files, "add"), del = total(files, "del");
    const toggle = (key, glyph, label, on, run) => iconButton(t, key, glyph, label, (_e, cx) => { run(); cx.notify(); }).when(on, el => el.bg(t.selected).text_color(t.foreground));
    return h_flex().h(42).flex_none().pl(8).pr(10).gap(6).items_center()
      .child(h_flex().id("kit-scope").h(28).min_w(0).px(7).gap(6).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click(() => store.openMenu({ scope: { root: place.root, now: id, commits: (data?.commits ?? []).slice(0, 12).map(c => ({ id: c.id, title: c.title, at: c.at })) } }, 340))
        .child(div().min_w(0).truncate().font_medium().child(id === "all" ? "Все изменения" : id === "work" ? "Не в коммите" : title ?? id.slice(0, 7)))
        .when(files.length > 0, el => el.child(div().flex_none().text_color(t.dim).child(String(files.length)))).child(icon("chevron-down", 12).text_color(t.dim)))
      .child(div().flex_1())
      .children([
        add > 0 && div().flex_none().text_size(12).text_color(t.ansi2).child(`+${add}`),
        del > 0 && div().flex_none().text_size(12).text_color(t.ansi1).child(`−${del}`),
        (data?.trees?.length ?? 0) > 1 && h_flex().max_w(180).min_w(0).pl(6).child(treeName(t, this.repo, place, true)),
        files.length > 1 && toggle("kit-all", "layers", store.all() ? "Показать один файл" : "Показать все файлы подряд", store.all(), () => { store.setAll(!store.all()); this.stamp++; }),
        files.length > 1 && toggle("kit-tree-view", "tree", store.tree() ? "Показать списком" : "Показать деревом", store.tree(), () => store.setTreeView(!store.tree())),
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
    const count = store.notes().filter(n => n.root === this.repo.root && n.path === f.path && !n.sent).length;
    return row.when(Boolean(on), el => el.bg(t.selected)).tooltip(`${MARK[f.m] ?? f.m}: ${f.path}`)
      .drag_paths([`${this.repo.root}/${f.path}`])
      .on_hover((over, cx) => { if (over) this.under = key; else if (this.under === key) this.under = null; else return; cx.notify(); })
      .on_click((e, cx) => { if (e.click_count === 2 && f.m !== "D") this.openFile(f, key); else this.go(cx, x.id, f); cx.notify(); })
      .on_mouse_down("right", () => store.openMenu({ file: { path: `${this.repo.root}/${f.path}` } }))
      .child(icon("file-text", 14).text_color(color))
      .child(h_flex().flex_1().min_w(0).gap(8).child(div().min_w(0).truncate().text_color(t.foreground).child(x.name))
        .when(Boolean(x.about), el => el.child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(x.about))))
      .children([
        this.under === key && f.m !== "D" && iconButton(t, `open-${i}`, "open", "Открыть файл", () => this.openFile(f, key), 13),
        count > 0 && h_flex().flex_none().gap(3).items_center().text_size(11.5).text_color(t.accent).child(icon("comment", 12)).child(String(count)),
        f.add > 0 && div().flex_none().text_size(12).text_color(t.ansi2).child(`+${f.add}`),
        f.del > 0 && div().flex_none().text_size(12).text_color(t.ansi1).child(`−${f.del}`),
        div().w(11).flex_none().text_size(12).text_right().font_medium().text_color(color).child(f.m === "?" ? "A" : f.m),
      ].filter(Boolean));
  }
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
    if (x.k === "gap") return h_flex().h(x.h).w_full().pl(at.gutter).items_center().text_size(11.5).text_color(t.dim).child(div().min_w(0).truncate().child(x.text ? `⋯ ${x.text}` : "⋯"));
    if (x.k === "draft") return div().h(x.h).w_full().px(14).py(5).child(this.draft ? this.motion.enter("draft", this.draft.render(t)) : "");
    if (x.k === "note") return div().h(x.h).w_full().px(14).py(4).child(noteCard(t, x.n, x.at, { label: x.label,
      edit: (n, cx) => { this.draft?.close(); this.draftAt = x.key; this.draft = new Draft(cx, n, () => { this.draft = null; this.focus.focus(); }); },
    }));
    return this.row(t, x, i, at);
  }
  /** A file's name over its diff, when all are shown in a row. */
  head(t, { f, key, folded, count }, i) {
    const name = base(f.path);
    return h_flex().id(`diff-${key}`).h(HEAD).w_full().pl(10).pr(10).gap(7).items_center().border_t(i ? 1 : 0).border_color(t.border).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { this.folds.set(key, !folded); this.stamp++; this.fetch(); cx.notify(); })
      .child(icon(folded ? "chevron-right" : "chevron-down", 12).text_color(t.dim))
      .child(h_flex().flex_1().min_w(0).gap(8).child(div().min_w(0).truncate().font_medium().child(name)).child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(f.path.slice(0, -name.length - 1))))
      .children([
        folded && count > 0 && div().flex_none().text_size(11.5).text_color(t.accent).child(`Комментарии: ${count}`),
        f.add > 0 && div().flex_none().text_size(12).text_color(t.ansi2).child(`+${f.add}`),
        f.del > 0 && div().flex_none().text_size(12).text_color(t.ansi1).child(`−${f.del}`),
        f.m !== "D" && iconButton(t, `open-${key}`, "open", "Открыть файл", () => this.openFile(f, key), 13),
      ].filter(Boolean));
  }

  row(t, x, i, { line, gutter, font }) {
    const { r } = x, g = this.drag, hot = this.hot === i;
    const chosen = g?.key === x.key && x.j >= Math.min(g.from, g.to) && x.j <= Math.max(g.from, g.to);
    const tint = r.k === "+" ? t.ansi2 : r.k === "-" ? t.ansi1 : null;
    return h_flex().id(`line-${i}`).h(x.h).w_full().items_start().font_family(font.family).text_size(font.size).line_height(`${line}px`)
      .when(Boolean(tint), el => el.bg(`${tint}1a`)).when(chosen, el => el.bg(`${t.accent}33`))
      .on_hover((over, cx) => { if (over) this.hot = i; else if (this.hot === i) this.hot = null; else return; cx.notify(); })
      .on_mouse_move((e, cx) => { if (this.over(x, e.pressed_button === "left")) cx.notify(); })
      .child(h_flex().id(`no-${i}`).w(gutter).h(line).pr(10).flex_none().items_center().justify_end().text_color(t.dim).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.grab(x); cx.notify(); })
        .child(hot && !g && !this.draft ? h_flex().size(18).items_center().justify_center().rounded(5).bg(t.accent).text_color(t.accent_foreground).child(icon("plus", 12)) : String(r.k === "-" ? r.o : r.n)))
      .child(div().flex_1().min_w(0).children(wrap(paint(r.s, x.lang, r.w), r.ends).map(parts => h_flex().h(line).children(parts.map(([s, kind, changed]) =>
        div().flex_none().whitespace_nowrap().text_color(kindColor(t, kind) ?? t.foreground).when(changed && Boolean(tint), el => el.bg(`${tint}40`)).child(s))))));
  }
}
