// What changed in the checkout on screen: every file's diff in one list, comments under their lines.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, nextCommand, settings } from "herdr";
import { Engine } from "./engine.js";
import { base } from "./model.js";
import { breaks, langOf, locateInDiff, paint, startsFolded, untab, wrap } from "./code.js";
import { Draft, DRAFT_H, noteCard, sendButton } from "./comments.js";
import { codeFont, empty, kindColor, MARK, markColor, Place, Repo, Rows, treeName } from "./panel.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

const HEAD = 34;

export class Changes {
  constructor(cx) {
    /** Diffs by path, each with the version it belongs to. */
    this.diffs = new Map();
    /** Files the person folded or unfolded. */
    this.folds = new Map();
    this.width = 0;
    /** Moves on when diffs or folds change. */
    this.stamp = 0;
    this.view = new Rows(cx, "kit-diff");
    this.engine = new Engine(cx, [], topic => { this.repo.event(topic); });
    this.place = new Place(this.engine);
    this.repo = new Repo(this.engine, () => this.fetch());
    if (!checking()) cx.spawn(async cx => { for (;;) if (await nextCommand() === "close") { store.hidePanel(); cx.notify(); } });
  }

  files() { return this.repo.data?.files ?? []; }
  folded(f, i) { return this.folds.get(f.path) ?? startsFolded(f, i); }
  /** Asks for diffs of unfolded files that are new or moved on; the old one stays on screen meanwhile. */
  async fetch() {
    if (this.fetching) { this.more = true; return; }
    const { root, scope } = this.repo, all = this.files();
    const want = all.filter((f, i) => !this.folded(f, i) && this.diffs.get(f.path)?.v !== f.v);
    for (const path of this.diffs.keys()) if (!all.some(f => f.path === path)) this.diffs.delete(path);
    if (!want.length) return;
    this.fetching = true; this.more = false;
    try {
      const got = await this.engine.call("git.diffs", { root, scope, files: want.map(f => ({ path: f.path, m: f.m })) });
      if (root === this.repo.root && scope === this.repo.scope) for (const f of want) {
        const d = got[f.path], lang = langOf(f.path);
        for (const r of d.rows) [r.s, r.w] = untab(r.s, r.w ?? []);
        this.diffs.set(f.path, { ...d, v: f.v, lang });
      }
    } catch (e) { this.error = String(e.message ?? e); }
    this.fetching = false;
    this.stamp++;
    if (this.more || root !== this.repo.root || scope !== this.repo.scope) this.fetch();
  }

  /** Everything the list draws, as flat items with their heights. Kept between redraws: a hover changes none of it. */
  items(cols, line) {
    const key = [this.repo.data, this.draft, this.stamp, this.width, cols, line, JSON.stringify(store.notes())];
    if (!this.kept || key.some((x, i) => x !== this.kept.key[i])) this.kept = { key, items: this.build(cols, line) };
    return this.kept.items;
  }
  build(cols, line) {
    const out = [], put = (h, x) => out.push({ h, ...x });
    const perRow = Math.max(20, Math.floor((this.width - 44) / 7.2));
    const card = n => 45 + 19 * n.text.split("\n").reduce((s, l) => s + breaks(l, perRow).length, 0);
    const notes = Map.groupBy ? Map.groupBy(store.notes().filter(n => n.root === this.repo.root), n => n.path) : new Map();
    this.files().forEach((f, i) => {
      const folded = this.folded(f, i), d = this.diffs.get(f.path), left = new Set(notes.get(f.path) ?? []);
      put(HEAD, { k: "file", f, folded, count: left.size });
      if (folded) return;
      const said = d?.error ?? (!d ? "Загружаю…" : d.binary ? "Это не текст" : !d.rows.length ? "Содержимое не изменилось" : null);
      if (said) return put(30, { k: "say", text: said });
      const draft = this.draft?.target.path === f.path ? this.draft : null;
      let drawn = false;
      d.places ??= new Map();
      const where = n => { if (!d.places.has(n.id)) d.places.set(n.id, locateInDiff(d.rows, n)); return d.places.get(n.id); };
      const under = r => {
        for (const n of left) {
          const at = where(n);
          if (!at || at.lost || (n.old ? r.k !== "-" || r.o !== at.b : r.k === "-" || r.n !== at.b)) continue;
          left.delete(n);
          if (draft?.target.id === n.id) { put(DRAFT_H + 8, { k: "draft" }); drawn = true; } else put(card(n) + 8, { k: "note", n, at });
        }
        if (draft && !draft.target.id && !drawn && (draft.target.old ? r.k === "-" && r.o === draft.target.b : r.k !== "-" && r.n === draft.target.b)) { put(DRAFT_H + 8, { k: "draft" }); drawn = true; }
      };
      d.rows.forEach((r, j) => {
        if (r.k === "h") return j && put(line + 6, { k: "gap", text: r.s });
        if (r.cols !== cols) { r.cols = cols; r.ends = breaks(r.s, cols); }
        put(line * r.ends.length, { k: "row", r, f, j, lang: d.lang });
        under(r);
      });
      if (d.cut) put(30, { k: "say", text: "Показаны первые 3000 строк. Остальное – в самом файле" });
      // Lines outside the diff: the comment still has to be seen.
      for (const n of left) put(...(draft?.target.id === n.id ? [DRAFT_H + 8, { k: "draft" }] : [card(n) + 8, { k: "note", n, at: where(n) ?? { a: n.a, b: n.b } }]));
    });
    return out;
  }

  // Lines are chosen by their numbers: a click takes one, a drag several.
  grab(x) { this.drag = { path: x.f.path, from: x.j, to: x.j }; }
  over(x, held) { if (this.drag && held && x.f.path === this.drag.path && x.j !== this.drag.to) { this.drag.to = x.j; return true; } return false; }
  drop() {
    const g = this.drag;
    this.drag = null;
    if (!g) return;
    const rows = this.diffs.get(g.path).rows.slice(Math.min(g.from, g.to), Math.max(g.from, g.to) + 1).filter(r => r.k !== "h");
    // Lines that exist now matter more than the removed ones between them.
    const now = rows.filter(r => r.k !== "-"), old = !now.length, take = old ? rows : now, no = r => old ? r.o : r.n;
    if (!take.length) return;
    this.draft?.close();
    this.draft = new Draft({ root: this.repo.root, path: g.path, a: no(take[0]), b: no(take[take.length - 1]), quote: take.map(r => r.s).join("\n"), ...(old ? { old } : {}) }, () => { this.draft = null; });
  }

  render(t) {
    const place = this.place.look();
    if (!place || place.away) return empty(t, place ? "Изменения с другой машины здесь не показываю" : this.engine.error ?? "Открой тред, и здесь будут его изменения");
    if (!place.git) return empty(t, `${base(place.root)} – не git-репозиторий, изменения сравнить не с чем`);
    if (this.repo.follow(place, store.scope())) { this.diffs.clear(); this.folds.clear(); this.stamp++; this.draft?.close(); this.error = null; }
    this.repo.wake();
    const files = this.files(), sum = k => files.reduce((n, f) => n + f[k], 0), data = this.repo.data;
    const font = codeFont(), line = Math.round(font.size * 1.6), char = font.size * 0.602, gutter = Math.ceil(char * 5) + 14;
    const cols = Math.max(20, Math.floor((this.width - gutter - 26) / char));
    const items = this.width ? this.items(cols, line) : [];
    const side = (id, label) => h_flex().id(`kit-scope-${id}`).h(22).px(9).items_center().rounded(5).cursor_pointer().text_size(12)
      .text_color(this.repo.scope === id ? t.foreground : t.dim).when(this.repo.scope === id, el => el.bg(t.selected)).on_click(() => store.setScope(id)).child(label);
    const draw = (x, i) => {
      if (x.k === "file") return this.head(t, x);
      if (x.k === "say") return div().h(x.h).px(14).pt(6).text_size(12).text_color(t.dim).child(x.text);
      if (x.k === "gap") return h_flex().h(x.h).w_full().pl(gutter + 10).items_center().text_size(11.5).text_color(t.dim).child(div().min_w(0).truncate().child(x.text ? `⋯ ${x.text}` : "⋯"));
      if (x.k === "draft") return div().h(x.h).w_full().px(8).py(4).child(this.draft?.render(t) ?? "");
      if (x.k === "note") return div().h(x.h).w_full().px(8).py(4).child(noteCard(t, x.n, x.at, {
        ...(x.n.old ? {} : { go: at => store.openFile(this.repo.root, x.n.path, { a: at.a, b: at.b, from: "changes" }) }),
        edit: n => { this.draft?.close(); this.draft = new Draft(n, () => { this.draft = null; }); },
      }));
      return this.row(t, x, i, { line, gutter, font });
    };
    return div().id("kit-changes").flex().flex_col().size_full().min_h(0).text_size(13).text_color(t.foreground)
      .on_size_change((s, cx) => { const w = Math.floor(s.width / (settings().zoom || 1)); if (w !== this.width) { this.width = w; cx.notify(); } })
      .on_window_mouse_up("left", (_e, cx) => { if (this.drag) { this.drop(); cx.notify(); } })
      .child(h_flex().h(36).flex_none().pl(14).pr(10).gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).child(treeName(t, this.repo, place)))
        .child(div().flex_none().text_size(12).text_color(t.ansi2).child(sum("add") ? `+${sum("add")}` : ""))
        .child(div().flex_none().text_size(12).text_color(t.ansi1).child(sum("del") ? `−${sum("del")}` : ""))
        .children([sendButton(t, place)].filter(Boolean)))
      .when(Boolean(data?.base), el => el.child(h_flex().flex_none().px(10).pb(6).child(h_flex().p(2).gap(2).rounded(7).bg(t.hover).child(side("work", "Не в коммите")).child(side("branch", "Вся ветка")))))
      .child(items.length ? this.view.render(items.map(x => x.h), i => draw(items[i], i).flex_none())
        : empty(t, this.error ?? this.repo.error ?? this.engine.error ?? (!data ? "Загружаю…" : this.repo.scope === "branch" ? "Ветка ничем не отличается от основной" : data.base ? "Всё в коммитах. Что сделано в ветке – во «Вся ветка»" : "Всё в коммитах, новых изменений нет")));
  }

  head(t, { f, folded, count }) {
    const dir = f.path.slice(0, f.path.length - base(f.path).length);
    return h_flex().id(`diff-${f.path}`).h(HEAD).w_full().pl(10).pr(10).gap(7).items_center().border_t(1).border_color(t.border).bg(t.background).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip(`${MARK[f.m] ?? f.m}: ${f.path}`)
      .on_click((_e, cx) => { this.folds.set(f.path, !folded); this.stamp++; this.fetch(); cx.notify(); })
      .child(icon(folded ? "chevron-right" : "chevron-down", 12).text_color(t.dim))
      .child(h_flex().flex_1().min_w(0).child(div().flex_none().max_w(260).truncate().font_medium().text_color(markColor(t, f.m) === t.working ? t.foreground : markColor(t, f.m)).child(base(f.path))).child(div().pl(7).min_w(0).truncate().text_size(12).text_color(t.dim).child(dir.replace(/\/$/, ""))))
      .children([
        folded && count > 0 && div().flex_none().text_size(11.5).text_color(t.working).child(`Комментарии: ${count}`),
        f.add > 0 && div().flex_none().text_size(12).text_color(t.ansi2).child(`+${f.add}`),
        f.del > 0 && div().flex_none().text_size(12).text_color(t.ansi1).child(`−${f.del}`),
        f.m !== "D" && iconButton(t, `open-${f.path}`, "file-text", "Открыть файл", () => {
          const r = this.diffs.get(f.path)?.rows.find(r => r.k === "+");
          store.openFile(this.repo.root, f.path, { from: "changes", ...(r ? { a: r.n } : {}) });
        }, 13),
      ].filter(Boolean));
  }

  row(t, x, i, { line, gutter, font }) {
    const { r, f } = x, g = this.drag, hot = this.hot === i;
    const chosen = g?.path === f.path && x.j >= Math.min(g.from, g.to) && x.j <= Math.max(g.from, g.to);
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
