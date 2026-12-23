// What changed in the checkout on screen: a tree of files over their diffs in one list, comments under their lines.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, nextCommand, settings, window } from "herdr";
import { Engine } from "./engine.js";
import { ago, base, folderRows } from "./model.js";
import { breaks, langOf, locateInDiff, paint, startsFolded, untab, wrap } from "./code.js";
import { Draft, DRAFT_H, noteCard, sendButton } from "./comments.js";
import { codeFont, empty, kindColor, MARK, markColor, Place, Repo, Rows, treeName } from "./panel.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

const HEAD = 34, NAME = 25, SECT = 28, PULL = 7;
const zoom = () => settings().zoom || 1;
const keyOf = (section, f) => `${section}:${f.path}`;
const total = (files, k) => files.reduce((n, f) => n + f[k], 0);

/** The diffs go in the order of the list above them. */
const sorted = new WeakMap();
function inOrder(files) {
  if (store.flat()) return files;
  if (!sorted.has(files)) sorted.set(files, folderRows(files).filter(x => x.f).map(x => x.f));
  return sorted.get(files);
}

export class Changes {
  constructor(cx) {
    /** By section and path: diffs, each with the version it belongs to, and files the person folded or unfolded. */
    this.diffs = new Map();
    this.folds = new Map();
    /** Sections and folders of the file list the person closed or opened. */
    this.shut = new Map();
    this.closed = new Map();
    this.width = this.height = 0;
    /** Moves on when diffs or folds change. */
    this.stamp = 0;
    this.view = new Rows(cx, "kit-diff");
    this.names = new Rows(cx, "kit-changed");
    this.engine = new Engine(cx, [], topic => { this.repo.event(topic); });
    this.place = new Place(this.engine);
    this.repo = new Repo(this.engine, () => this.fetch());
    this.seen = 0;
    if (checking()) return;
    cx.spawn(async cx => { for (;;) if (await nextCommand() === "close") { if (this.commit) this.pick(null); else store.hidePanel(); cx.notify(); } });
    // A file asked for from elsewhere waits here for its diff.
    cx.timer.every(100, cx => {
      if (!this.aim || !this.repo.data || this.fetching || !this.geom || window()?.visible === false) return;
      const path = this.aim, s = this.sections().find(s => s.files.some(f => f.path === path));
      this.aim = null;
      if (s) this.go(cx, s.id, s.files.find(f => f.path === path));
    });
  }

  /** What is on show: one commit, or everything not in the default branch yet, uncommitted first. */
  sections() {
    const d = this.repo.data;
    if (!d) return [];
    if (this.commit) return [{ id: this.commit.id, files: inOrder(this.commit.files ?? []) }];
    const own = d.base && d.base.split("/").slice(1).join("/") === d.branch;
    return [{ id: "work", title: "Не в коммите", files: inOrder(d.work) }, { id: "branch", title: own ? "В коммитах, не отправлено" : "В коммитах ветки", files: inOrder(d.done) }].filter(s => s.files.length);
  }
  isShut(id) { return this.shut.get(id) ?? (id === "commits" && this.sections().length > 0); }
  visible() { return this.sections().filter(s => !this.isShut(s.id)); }
  folded(key, f, i) { return this.folds.get(key) ?? startsFolded(f, i); }
  /** Shows one commit, or everything again. */
  pick(c) {
    this.draft?.close();
    this.commit = c && { ...c };
    this.active = null;
    this.stamp++;
    if (!c) return this.fetch();
    const mine = this.commit;
    return this.engine.call("git.commit", { root: this.repo.root, commit: c.id }).then(files => { mine.files = files; }, e => { mine.error = String(e.message ?? e); })
      .then(() => { this.stamp++; if (this.commit === mine) return this.fetch(); });
  }
  /** Unfolds a file and brings its diff to the top. */
  go(cx, section, f) {
    const key = keyOf(section, f);
    this.active = key;
    this.shut.set(section, false);
    this.folds.set(key, false);
    this.stamp++;
    this.fetch();
    const items = this.items(...this.geom), i = items.findIndex(x => x.k === "file" && x.key === key);
    this.view.heights = items.map(x => x.h);
    if (i >= 0) this.view.jump(cx, i);
  }

  /** Asks for diffs of unfolded files that are new or moved on; the old one stays on screen meanwhile. */
  async fetch() {
    if (this.fetching) { this.more = true; return; }
    const { root } = this.repo, all = this.visible(), commit = this.commit;
    const known = new Set(this.sections().flatMap(s => s.files.map(f => keyOf(s.id, f))));
    for (const key of this.diffs.keys()) if (!known.has(key)) this.diffs.delete(key);
    let n = 0;
    const want = all.map(s => ({ id: s.id, files: s.files.filter(f => !this.folded(keyOf(s.id, f), f, n++) && this.diffs.get(keyOf(s.id, f))?.v !== f.v) })).filter(s => s.files.length);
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
    if (this.more || root !== this.repo.root || commit !== this.commit) this.fetch();
  }

  /** Everything the diff list draws, as flat items with their heights. Kept between redraws: a hover changes none of it. */
  items(cols, line) {
    const key = [this.repo.data, store.flat(), this.draft, this.stamp, this.width, cols, line, JSON.stringify(store.notes())];
    if (!this.kept || key.some((x, i) => x !== this.kept.key[i])) this.kept = { key, items: this.build(cols, line) };
    return this.kept.items;
  }
  build(cols, line) {
    const out = [], put = (h, x) => out.push({ h, ...x });
    const perRow = Math.max(20, Math.floor((this.width - 44) / 7.2));
    const card = n => 45 + 19 * n.text.split("\n").reduce((s, l) => s + breaks(l, perRow).length, 0);
    const notes = new Map(), all = this.visible();
    for (const n of store.notes()) if (n.root === this.repo.root) notes.set(n.path, (notes.get(n.path) ?? new Set()).add(n));
    let index = 0;
    all.forEach((s, at) => {
      if (all.length > 1) put(HEAD, { k: "sect", s });
      s.files.forEach(f => {
        // A comment is drawn once: where its lines are, else in the last diff of its file.
        const again = all.slice(at + 1).some(s => s.files.some(o => o.path === f.path));
        this.one(put, { s, f, key: keyOf(s.id, f), folded: this.folded(keyOf(s.id, f), f, index++), left: notes.get(f.path) ?? new Set(), again, cols, line, card });
      });
    });
    return out;
  }
  one(put, { s, f, key, folded, left, again, cols, line, card }) {
    const d = this.diffs.get(key);
    put(HEAD, { k: "file", f, key, s, folded, count: left.size });
    if (folded) return;
    const said = d?.error ?? (!d ? this.error ?? "Загружаю…" : d.binary ? "Это не текст" : !d.rows.length ? "Содержимое не изменилось" : null);
    if (said) return put(30, { k: "say", text: said });
    const draft = this.draft && this.draftAt === key ? this.draft : null;
    let drawn = false;
    d.places ??= new Map();
    const where = n => { if (!d.places.has(n.id)) d.places.set(n.id, locateInDiff(d.rows, n)); return d.places.get(n.id); };
    const under = r => {
      for (const n of left) {
        const at = where(n);
        if (!at || at.lost || (n.old ? r.k !== "-" || r.o !== at.b : r.k === "-" || r.n !== at.b)) continue;
        left.delete(n);
        if (draft?.target.id === n.id) { put(DRAFT_H + 8, { k: "draft" }); drawn = true; } else put(card(n) + 8, { k: "note", n, at, key });
      }
      if (draft && !draft.target.id && !drawn && (draft.target.old ? r.k === "-" && r.o === draft.target.b : r.k !== "-" && r.n === draft.target.b)) { put(DRAFT_H + 8, { k: "draft" }); drawn = true; }
    };
    d.rows.forEach((r, j) => {
      if (r.k === "h") return j && put(line + 6, { k: "gap", text: r.s });
      if (r.cols !== cols) { r.cols = cols; r.ends = breaks(r.s, cols); }
      put(line * r.ends.length, { k: "row", r, f, key, j, lang: d.lang });
      under(r);
    });
    if (d.cut) put(30, { k: "say", text: "Показаны первые 3000 строк. Остальное – в самом файле" });
    // Lines outside the diff: the comment still has to be seen.
    if (!again) for (const n of left) put(...(draft?.target.id === n.id ? [DRAFT_H + 8, { k: "draft" }] : [card(n) + 8, { k: "note", n, key, at: where(n) ?? { a: n.a, b: n.b } }]));
  }

  /** The list of files above the diffs, and the commits to look into. */
  list() {
    const out = [], flat = store.flat(), d = this.repo.data;
    for (const s of this.sections()) {
      const open = !s.title || !this.isShut(s.id);
      if (s.title) out.push({ k: "sect", h: SECT, id: s.id, title: s.title, n: s.files.length, add: total(s.files, "add"), del: total(s.files, "del"), open });
      if (!open) continue;
      if (flat) for (const f of s.files) out.push({ k: "file", h: NAME, id: s.id, f, name: base(f.path), about: f.path.slice(0, -base(f.path).length - 1), depth: 0 });
      else {
        let closed = this.closed.get(s.id);
        if (!closed) this.closed.set(s.id, closed = new Set());
        for (const x of folderRows(s.files, closed)) out.push({ k: x.dir ? "dir" : "file", h: NAME, id: s.id, ...x });
      }
    }
    if (!this.commit && d?.commits.length) {
      const open = !this.isShut("commits");
      out.push({ k: "sect", h: SECT, id: "commits", title: d.base ? "Коммиты ветки" : "Последние коммиты", n: d.base ? d.commits.length : 0, add: 0, del: 0, open });
      if (open) for (const c of d.commits) out.push({ k: "commit", h: NAME, c });
    }
    return out;
  }

  // Lines are chosen by their numbers: a click takes one, a drag several.
  grab(x) { this.drag = { key: x.key, path: x.f.path, from: x.j, to: x.j }; }
  over(x, held) { if (this.drag && held && x.key === this.drag.key && x.j !== this.drag.to) { this.drag.to = x.j; return true; } return false; }
  drop() {
    const g = this.drag;
    this.drag = null;
    if (!g) return;
    const rows = this.diffs.get(g.key).rows.slice(Math.min(g.from, g.to), Math.max(g.from, g.to) + 1).filter(r => r.k !== "h");
    // Lines that exist now matter more than the removed ones between them.
    const now = rows.filter(r => r.k !== "-"), old = !now.length, take = old ? rows : now, no = r => old ? r.o : r.n;
    if (!take.length) return;
    this.draft?.close();
    this.draftAt = g.key;
    this.draft = new Draft({ root: this.repo.root, path: g.path, a: no(take[0]), b: no(take[take.length - 1]), quote: take.map(r => r.s).join("\n"), ...(old ? { old } : {}) }, () => { this.draft = null; });
  }

  render(t) {
    const place = this.place.look();
    if (!place || place.away) return empty(t, place ? "Изменения с другой машины здесь не показываю" : this.engine.error ?? "Открой тред, и здесь будут его изменения");
    if (!place.git) return empty(t, `${base(place.root)} – не git-репозиторий, изменения сравнить не с чем`);
    if (this.repo.follow(place)) { this.diffs.clear(); this.folds.clear(); this.shut.clear(); this.closed.clear(); this.stamp++; this.draft?.close(); this.error = this.commit = this.active = null; }
    this.repo.wake();
    const ask = store.changeRequest();
    if (ask && ask.at > this.seen) {
      this.seen = ask.at;
      if (Date.now() - ask.at < 5000 && ask.root === place.root) { this.commit = null; this.aim = ask.path; }
    }
    const data = this.repo.data, commit = this.commit;
    const font = codeFont(), line = Math.round(font.size * 1.6), char = font.size * 0.602, gutter = Math.ceil(char * 5) + 14;
    const cols = Math.max(20, Math.floor((this.width - gutter - 26) / char));
    this.geom = this.width ? [cols, line] : null;
    const items = this.geom ? this.items(cols, line) : [], list = this.list();
    const full = list.reduce((n, x) => n + x.h, 0) + 6, most = Math.max(80, this.height - 160);
    const tall = this.tall = Math.min(full, most, this.pull?.h ?? store.split() ?? Math.max(120, this.height * 0.4));
    const draw = (x, i) => {
      if (x.k === "file") return this.head(t, x, i);
      if (x.k === "sect") return h_flex().h(x.h).w_full().px(14).items_center().border_t(i ? 1 : 0).border_color(t.border).text_size(12).font_medium().text_color(t.muted).child(x.s.title);
      if (x.k === "say") return div().h(x.h).px(14).pt(6).text_size(12).text_color(t.dim).child(x.text);
      if (x.k === "gap") return h_flex().h(x.h).w_full().pl(gutter + 10).items_center().text_size(11.5).text_color(t.dim).child(div().min_w(0).truncate().child(x.text ? `⋯ ${x.text}` : "⋯"));
      if (x.k === "draft") return div().h(x.h).w_full().px(8).py(4).child(this.draft?.render(t) ?? "");
      if (x.k === "note") return div().h(x.h).w_full().px(8).py(4).child(noteCard(t, x.n, x.at, {
        ...(x.n.old ? {} : { go: at => store.openFile(this.repo.root, x.n.path, { a: at.a, b: at.b, from: "changes" }) }),
        edit: n => { this.draft?.close(); this.draftAt = x.key; this.draft = new Draft(n, () => { this.draft = null; }); },
      }));
      return this.row(t, x, i, { line, gutter, font });
    };
    const said = this.repo.error ?? this.engine.error ?? commit?.error ?? (!data || commit && !commit.files ? "Загружаю…" : commit ? "В этом коммите нет изменений файлов" : this.sections().length ? "Разделы свёрнуты" : data.commits.length ? "Всё в коммитах. Чтобы посмотреть изменения коммита, выбери его в списке" : "Изменений нет");
    return div().id("kit-changes").flex().flex_col().size_full().min_h(0).text_size(13).text_color(t.foreground)
      .on_size_change((s, cx) => { const w = Math.floor(s.width / zoom()), h = Math.floor(s.height / zoom()); if (w !== this.width || h !== this.height) { this.width = w; this.height = h; cx.notify(); } })
      .on_window_mouse_move((e, cx) => {
        if (!this.pull) return;
        this.pull.h = Math.max(SECT, Math.min(full, most, this.pull.from + (e.position.y - this.pull.y) / zoom()));
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => {
        if (this.pull) { store.setSplit(this.pull.h); this.pull = null; } else if (this.drag) this.drop(); else return;
        cx.notify();
      })
      .child(h_flex().h(36).flex_none().pl(commit ? 8 : 14).pr(10).gap(8).items_center()
        .children([
          commit && iconButton(t, "kit-commit-back", "chevron-left", "Ко всем изменениям", () => this.pick(null), 15),
          commit ? h_flex().id("kit-commit").flex_1().min_w(0).gap(7).tooltip(commit.title).child(div().min_w(0).truncate().font_medium().child(commit.title)).child(div().flex_none().text_size(12).text_color(t.dim).child(`${commit.id.slice(0, 7)} · ${ago(commit.at, Date.now())}`))
            : h_flex().flex_1().min_w(0).child(treeName(t, this.repo, place)),
          this.sections().length > 0 && iconButton(t, "kit-flat", store.flat() ? "tree" : "list", store.flat() ? "Показать деревом" : "Показать списком", () => store.setFlat(!store.flat())),
          sendButton(t, place),
        ].filter(Boolean)))
      .children(list.length ? [
        div().flex().flex_col().h(tall).flex_none().w_full().child(this.names.render(list.map(x => x.h), i => this.name(t, list[i], i).flex_none())),
        div().id("kit-pull").h(PULL).w_full().flex_none().cursor_row_resize().hover(s => s.bg(t.hover)).pt(Math.floor(PULL / 2))
          .on_mouse_down("left", (e, cx) => { this.pull = { y: e.position.y, from: this.tall, h: this.tall }; cx.stop_propagation(); }).child(div().h(1).w_full().bg(t.border)),
      ] : [])
      .child(items.length ? this.view.render(items.map(x => x.h), i => draw(items[i], i).flex_none()) : empty(t, said));
  }

  /** A row of the file list. */
  name(t, x, i) {
    const sums = (add, del) => [add > 0 && div().flex_none().text_size(11.5).text_color(t.ansi2).child(`+${add}`), del > 0 && div().flex_none().text_size(11.5).text_color(t.ansi1).child(`−${del}`)];
    const row = h_flex().id(`changed-${i}`).h(x.h).w_full().pr(12).gap(6).items_center().cursor_pointer().hover(s => s.bg(t.hover));
    if (x.k === "sect") return row.pl(10).text_size(12).font_medium().text_color(t.muted)
      .on_click((_e, cx) => { this.shut.set(x.id, x.open); this.stamp++; this.fetch(); cx.notify(); })
      .child(icon(x.open ? "chevron-down" : "chevron-right", 12).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().child(x.n ? `${x.title} · ${x.n}` : x.title)).children(sums(x.add, x.del).filter(Boolean));
    if (x.k === "commit") return row.pl(28).tooltip(`${x.c.title}\n${x.c.id.slice(0, 7)}`)
      .on_click((_e, cx) => { cx.spawn(async cx => { await this.pick(x.c); cx.notify(); }); cx.notify(); })
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(x.c.title)).child(div().flex_none().text_size(11.5).text_color(t.dim).child(ago(x.c.at, Date.now())));
    const left = (this.commit ? 12 : 26) + x.depth * 13;
    if (x.k === "dir") return row.pl(left)
      .on_click((_e, cx) => { const c = this.closed.get(x.id); if (!c.delete(x.path)) c.add(x.path); cx.notify(); })
      .child(icon(x.open ? "chevron-down" : "chevron-right", 11).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(x.name));
    const { f } = x, key = keyOf(x.id, f), count = store.notes().filter(n => n.root === this.repo.root && n.path === f.path && !n.sent).length;
    return row.pl(left).when(this.active === key, el => el.bg(t.selected)).tooltip(`${MARK[f.m] ?? f.m}: ${f.path}`)
      .drag_paths([`${this.repo.root}/${f.path}`])
      .on_click((_e, cx) => { this.go(cx, x.id, f); cx.notify(); })
      .on_mouse_down("right", () => store.openMenu({ file: { path: `${this.repo.root}/${f.path}` } }))
      .child(icon("file-text", 12).text_color(t.dim))
      .child(h_flex().flex_1().min_w(0).gap(7).child(div().min_w(0).truncate().text_size(12.5).text_color(markColor(t, f.m) === t.working ? t.foreground : markColor(t, f.m)).child(x.name))
        .when(Boolean(x.about), el => el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(x.about))))
      .children([count > 0 && div().flex_none().px(5).rounded(4).bg(`${t.working}30`).text_size(11).text_color(t.working).child(String(count)), ...sums(f.add, f.del),
        div().w(10).flex_none().text_size(11).text_right().text_color(markColor(t, f.m)).child(f.m === "?" ? "A" : f.m)].filter(Boolean));
  }

  head(t, { f, key, folded, count }, i) {
    const dir = f.path.slice(0, f.path.length - base(f.path).length);
    return h_flex().id(`diff-${key}`).h(HEAD).w_full().pl(10).pr(10).gap(7).items_center().border_t(i ? 1 : 0).border_color(t.border).bg(t.background).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip(`${MARK[f.m] ?? f.m}: ${f.path}`)
      .on_click((_e, cx) => { this.folds.set(key, !folded); this.stamp++; this.fetch(); cx.notify(); })
      .child(icon(folded ? "chevron-right" : "chevron-down", 12).text_color(t.dim))
      .child(h_flex().flex_1().min_w(0).child(div().flex_none().max_w(260).truncate().font_medium().text_color(markColor(t, f.m) === t.working ? t.foreground : markColor(t, f.m)).child(base(f.path))).child(div().pl(7).min_w(0).truncate().text_size(12).text_color(t.dim).child(dir.replace(/\/$/, ""))))
      .children([
        folded && count > 0 && div().flex_none().text_size(11.5).text_color(t.working).child(`Комментарии: ${count}`),
        f.add > 0 && div().flex_none().text_size(12).text_color(t.ansi2).child(`+${f.add}`),
        f.del > 0 && div().flex_none().text_size(12).text_color(t.ansi1).child(`−${f.del}`),
        f.m !== "D" && iconButton(t, `open-${key}`, "file-text", "Открыть файл", () => {
          const r = this.diffs.get(key)?.rows.find(r => r.k === "+");
          store.openFile(this.repo.root, f.path, { from: "changes", ...(r ? { a: r.n } : {}) });
        }, 13),
      ].filter(Boolean));
  }

  row(t, x, i, { line, gutter, font }) {
    const { r } = x, g = this.drag, hot = this.hot === i;
    const chosen = g?.key === x.key && x.j >= Math.min(g.from, g.to) && x.j <= Math.max(g.from, g.to);
    const tint = r.k === "+" ? t.ansi2 : r.k === "-" ? t.ansi1 : null;
    return h_flex().id(`line-${i}`).h(x.h).w_full().items_start().font_family(font.family).text_size(font.size).line_height(`${line}px`)
      .when(Boolean(tint), el => el.bg(`${tint}20`)).when(chosen, el => el.bg(`${t.working}40`))
      .on_hover((over, cx) => { if (over) this.hot = i; else if (this.hot === i) this.hot = null; else return; cx.notify(); })
      .on_mouse_move((e, cx) => { if (this.over(x, e.pressed_button === "left")) cx.notify(); })
      .child(h_flex().id(`no-${i}`).w(gutter).h(line).pr(8).flex_none().items_center().justify_end().text_color(hot ? t.foreground : t.dim).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.grab(x); cx.notify(); })
        .children(hot && !g ? [icon("plus", 12).text_color(t.accent)] : []).child(div().min_w(font.size * 2.4).text_right().child(String(r.k === "-" ? r.o : r.n))))
      .child(div().flex_1().min_w(0).children(wrap(paint(r.s, x.lang, r.w), r.ends).map(parts => h_flex().h(line).children(parts.map(([s, kind, changed]) =>
        div().flex_none().whitespace_nowrap().text_color(kindColor(t, kind) ?? t.foreground).when(changed && Boolean(tint), el => el.bg(`${tint}40`)).child(s))))));
  }
}
