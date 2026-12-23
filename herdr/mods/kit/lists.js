import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { checking, pickFolder, run, setAgentOrder, settings, window } from "herdr";
import { Engine } from "./engine.js";
import { ago, appName, base, buildProjects, kept, lively, sections, statusText, unfolded } from "./model.js";
import * as store from "./store.js";
import { Motion } from "./motion.js";
import { folder, icon, iconButton, mark, programIcon } from "./ui.js";

const PAGE = 40;
// Beside the threads: the projects in use, the rest by a press.
const SOME = 6;
const { openMenu: menu, openSearch } = store;
// `herdr-app check` has no engine: draw one of each row so it tests the drawing too.
const SAMPLE = [{ agent: "claude", session: "a", title: "Пример", project: "/a", cwd: "/a", updated: Date.now() },
  { agent: "codex", session: "b", title: "Второй", project: "/b", cwd: "/b", updated: 1, live: { pid: 1, app: "orca", busy: true } }];

/** The row the window buttons stand in: the sidebar's own button, and a new thread. */
export class Top {
  render(t) {
    const w = window(), lights = w?.platform === "macos" && !w.fullscreen ? 76 / (settings().zoom || 1) : 0;
    return h_flex().size_full().pt(8).pl(8 + lights).pr(8).items_center()
      .child(iconButton(t, "kit-sidebar-hide", "sidebar", "Скрыть боковую панель", () => { run("layout.hide", { id: "sidebar" }); run("layout.show", { id: "sheet-left-margin" }); }, 15).size(28).rounded(8))
      .child(div().flex_1())
      .child(iconButton(t, "kit-new", "square-pen", "Новый тред ⌘N", () => store.openNew(), 15).size(28).rounded(8).text_color(t.foreground));
  }
}

/** Threads under their projects, all threads in a row, or both lists; what a row says is the person's choice (look.js). */
export class Sidebar {
  constructor(cx) {
    this.sessions = checking() ? SAMPLE : [];
    this.ready = checking();
    this.chats = [];
    this.engine = new Engine(cx, ["sessions", "chats"], (topic, d) => { if (topic === "chats") this.chats = d; else { this.sessions = d; this.projects.learn(d); this.ready = true; } });
    this.projects = new store.Projects(this.engine);
    this.hovered = null;
    this.motion = new Motion();
    /** Rows on their way out. */
    this.going = new Set();
    /** How many rows of a part are drawn. */
    this.shown = new Map();
    /** Projects showing more than the first few threads, and how many. */
    this.more = new Map();
    this.scrolls = { projects: ScrollHandle.new(), threads: ScrollHandle.new(), both: ScrollHandle.new(), upper: ScrollHandle.new(), split: ScrollHandle.new() };
    // "4 мин" ages on its own.
    cx.timer.every(60_000, cx => { if (window()?.visible) cx.notify(); });
  }

  hover(el, id) {
    return el.on_hover((over, cx) => {
      if (over) this.hovered = id;
      else if (this.hovered === id) this.hovered = null;
      else return;
      cx.notify();
    });
  }
  small(t, id, glyph, label, action) {
    return div().id(id).p(3).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.raised).text_color(t.foreground)).tooltip(label).accessibility_label(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); cx.notify(); })
      .child(icon(glyph, 13));
  }
  pin(t, id, pinned, action) {
    const hot = this.hovered === id;
    if (!hot && !pinned) return null;
    return this.small(t, `pin-${id}`, pinned && hot ? "pin-off" : "pin", pinned ? "Открепить" : "Закрепить", action);
  }

  add(cx) {
    cx.spawn(async cx => {
      const dir = await pickFolder({ prompt: "Добавить" });
      if (!dir) return;
      const r = await this.engine.call("root", { dir });
      store.addProject(r.project ?? dir);
      cx.notify();
    });
  }

  top(t) {
    return h_flex().flex_none().h(40).px(8).mb(4).gap(4).items_center()
      .child(h_flex().id("kit-search").h(30).flex_1().min_w(0).px(9).gap(9).items_center().rounded(8).bg(t.hover).text_color(t.dim).hover(s => s.text_color(t.foreground)).cursor_pointer().tooltip("Найти тред или проект").on_click(openSearch)
        .child(icon("search", 13)).child(div().min_w(0).truncate().child("Поиск")))
      .child(iconButton(t, "kit-look", "sliders", "Вид списка", () => store.openLook(), 14).size(28).rounded(8));
  }

  /** The row shrinks away, then the thread is put away for good. */
  close(cx, r) {
    if (this.going.has(r.id)) return;
    this.motion.cx = cx;
    this.going.add(r.id); this.motion.flip(`t-${r.id}`);
    this.motion.after(260, () => { this.going.delete(r.id); store.putAway(r, this.engine); });
  }
  leaving(r, el) { return this.going.has(r.id) ? this.motion.fold(`t-${r.id}`, false, () => el) : el; }

  /** `open`: its threads are under it; undefined where projects stand on their own and a press picks one. */
  project(t, p, open) {
    const { z, y, look: L } = this, hot = this.hovered === p.path, picks = open === undefined, on = picks && this.only === p.path;
    return this.hover(h_flex().id(`project-${p.path}`).w_full().h(y(32)).mt(picks ? 0 : 2).px(8).gap(z(9)).rounded(8).flex_none().items_center().cursor_pointer(), p.path)
      .when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover))).tooltip(p.path)
      .on_click(() => { store.choose(p.path); if (picks) store.setOnly(on ? null : p.path); else this.unfold(p.path, open); })
      .on_mouse_down("right", () => menu({ project: { path: p.path, pinned: p.pinned } }))
      .children(L.mark === "none" ? [] : [folder(t, p.path, z(14), L.mark === "letters")])
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().min_w(0).truncate().when(!picks, el => el.font_medium()).text_color(p.open || p.marks.length || open || on ? t.foreground : t.muted).child(p.name))
        .when(Boolean(p.hint), el => el.child(div().min_w(0).truncate().text_color(t.dim).child(p.hint)))
        .children(picks ? [] : [icon(open ? "chevron-down" : "chevron-right", 11).text_color(t.dim)]))
      .children([this.pin(t, p.path, p.pinned, () => store.togglePinnedProject(p.path)),
        hot && this.small(t, `new-in-${p.path}`, "plus", `Новый тред в ${p.name}`, () => store.openNew({ project: p.path, tree: null }))].filter(Boolean))
      .children(L.count && !hot && p.count ? [div().flex_none().text_size(z(12)).text_color(t.dim).child(String(p.count))] : [])
      // Unfolded, the threads say it themselves.
      .children(open ? [] : p.marks.slice(0, 3).map(s => mark(t, s)));
  }

  unfold(path, open) {
    this.motion.flip(path);
    if (this.look.unfold === "many") { store.setFold(path, !open); return; }
    const was = store.unfoldedOne();
    if (!open && was) this.motion.flip(was);
    store.setUnfoldedOne(open ? "" : path);
  }

  /** `nested`: under its project, in one line or two. `filed`: in the archive. */
  thread(t, r, now, nested, filed) {
    const { z, y, look: L } = this, quiet = r.status === "idle", hot = this.hovered === r.id, row = nested ? L.nest : filed ? "line" : L.row, dent = nested && L.mark !== "none" ? z(23) : 0, urgent = r.status === "blocked" || r.status === "done";
    const where = r.elsewhere ? appName(r.elsewhere) : null, small = z(12), dim = s => div().flex_none().text_size(small).text_color(t.dim).child(s);
    const lead = L.icon === "none" ? null : L.icon === "project" && !nested ? folder(t, r.project, z(14)) : programIcon(t, r, z(14));
    const title = div().min_w(0).truncate().text_color(filed || quiet && !r.active && nested ? t.muted : t.foreground).when(urgent, el => el.font_medium()).child(r.title);
    // Under the pointer the buttons take the place of the time.
    const act = hot ? [
      r.key && !filed && this.small(t, `pin-${r.id}`, r.pinned ? "pin-off" : "pin", r.pinned ? "Открепить" : "Закрепить", () => store.togglePinnedThread(r)),
      filed && store.closed()[r.key] && this.small(t, `back-${r.id}`, "undo", "Вернуть в список", () => store.bringBack(r)),
      !filed && r.status !== "working" && this.small(t, `close-${r.id}`, "x", r.kind === "past" ? "Убрать в архив" : "Закрыть терминал", cx => this.close(cx, r)),
    ].filter(Boolean) : [];
    const said = act.length ? act : [dim(nested && where ? where : ago(r.at, now))], right = h_flex().flex_none().h(z(20)).gap(act.length ? 0 : 6).items_center().children(said).children(!quiet && !act.length ? [mark(t, r.status)] : []);
    const place = [L.group !== "status" && r.status === "blocked" && div().flex_none().text_color(t.blocked).child("Ждёт ответа"), row === "two" && !nested && div().flex_none().max_w(z(130)).truncate().child(base(r.project)), L.branch && r.branch && div().min_w(0).truncate().text_color(row === "two" && !nested ? t.dim : t.muted).child(r.branch), where && div().flex_none().text_color(t.dim).child(where)].filter(Boolean);
    const under = h_flex().min_w(0).gap(5).items_center().text_size(small).line_height(`${z(16)}px`).text_color(t.muted).children(place.flatMap((x, i) => i ? [div().flex_none().text_color(t.dim).child("·"), x] : [x]));
    const box = this.hover((row === "line" ? h_flex().items_center() : row === "two" ? h_flex().items_start() : v_flex()).id(`thread-${r.id}`).w_full().flex_none().rounded(row === "card" ? 10 : 8).cursor_pointer(), r.id)
      .when(r.active, el => el.bg(t.selected)).when(!r.active, el => el.hover(s => s.bg(t.hover)))
      .tooltip([r.title, [base(r.project), r.branch].filter(Boolean).join(" · "), statusText(r)].filter(Boolean).join("\n"))
      .on_click(() => store.openThread(r))
      .on_mouse_down("right", () => menu({ thread: { ...r, filed: Boolean(filed) } }));
    if (row === "line") return box.h(y(30)).pl(8 + dent).pr(8).gap(z(9)).children(lead ? [lead] : [])
      .child(h_flex().flex_1().min_w(0).gap(8).child(title).children(nested ? [] : [div().flex_1().min_w(0).truncate().text_size(small).text_color(t.dim).child(base(r.project))])).child(right);
    if (row === "two") return box.pl(8 + dent).pr(8).pt(z(5) + this.pad).pb(z(6) + this.pad).gap(z(9)).children(lead ? [h_flex().h(z(20)).flex_none().items_center().child(lead)] : [])
      .child(v_flex().flex_1().min_w(0).child(h_flex().w_full().h(z(20)).gap(8).items_center().child(div().flex_1().min_w(0).child(title)).child(right)).child(under));
    // A card says the project first, then the thread, then its branch.
    return box.px(10).pt(z(7) + this.pad).pb(z(8) + this.pad).gap(z(2)).child(h_flex().w_full().h(z(20)).gap(z(7)).items_center().children(lead ? [lead] : []).child(div().flex_1().min_w(0).truncate().text_size(small).text_color(t.muted).child(base(r.project))).child(right))
      .child(title.w_full().text_size(z(13.5)).line_height(`${z(19)}px`).font_medium())
      .child(h_flex().w_full().h(z(17)).items_center().child(div().flex_1().min_w(0).child(under)).children(L.icon === "project" ? [programIcon(t, r, z(12))] : []));
  }

  note(t, text, nested) { return div().pl(nested && this.look.mark !== "none" ? 8 + this.z(23) : 8).py(4).flex_none().text_size(12).line_height("18px").text_color(t.dim).child(text); }
  further(t, id, n, nested, action) {
    return h_flex().id(id).h(28).pl(nested && this.look.mark !== "none" ? 8 + this.z(23) : 8).flex_none().items_center().rounded(7).text_size(12).text_color(t.dim)
      .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { action(); cx.notify(); }).child(`Ещё ${n}`);
  }

  under(t, p, all, now) {
    const own = all.filter(r => r.project === p.path);
    // Everything open here stays in sight, however many there are.
    const live = own.filter(r => r.kind !== "past" || r.status !== "idle" || r.pinned).length;
    const shown = Math.max(live, this.more.get(p.path) ?? (this.look.few || PAGE)), left = own.length - shown;
    return [...own.slice(0, shown).map(r => this.leaving(r, this.thread(t, r, now, true))),
      ...(own.length ? [] : [this.note(t, "Тредов пока нет", true)]),
      ...(left > 0 ? [this.further(t, `more-${p.path}`, Math.min(left, 20), true, () => this.more.set(p.path, shown + 20))] : [])];
  }
  projectRows(t, all, list, now) {
    const folds = store.folds(), one = this.look.unfold === "one" ? store.unfoldedOne() : null;
    return list.flatMap(p => {
      const open = one === null ? unfolded(p, folds) : one === p.path;
      return [this.project(t, p, open), this.motion.fold(p.path, open, () => v_flex().w_full().children(this.under(t, p, all, now)))].filter(Boolean);
    });
  }

  head(t, id, title, n, fold, more = []) {
    return h_flex().id(`kit-sect-${id}`).h(this.z(30)).mt(6).pl(8).pr(5).gap(6).flex_none().items_center().rounded(8).text_size(this.z(12)).text_color(t.dim).child(title).child(div().opacity(0.7).child(String(n)))
      .when(Boolean(fold), el => el.cursor_pointer().hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.motion.cx = cx; fold.flip(); cx.notify(); }).child(icon(fold.open ? "chevron-down" : "chevron-right", 11)))
      .child(div().flex_1()).children(more);
  }
  adder(t) { return iconButton(t, "kit-add-project", "folder-plus", "Добавить проект", (_e, cx) => this.add(cx), 13); }
  /** Projects above the threads; a press leaves only the threads of one. */
  projectPart(t, list) {
    const open = !store.folds().projects, some = this.allProjects ? list : list.filter((p, i) => i < SOME || p.pinned || p.path === this.only);
    return [this.head(t, "projects", "Проекты", list.length, { open, flip: () => { this.motion.flip("projects"); store.setFold("projects", open); } }, [this.adder(t)]),
      this.motion.fold("projects", open, () => v_flex().w_full().gap(1).children([...some.map(p => this.project(t, p)), ...(some.length < list.length ? [this.further(t, "more-projects", list.length - some.length, false, () => { this.allProjects = true; })] : [])]))].filter(Boolean);
  }
  threadRows(t, parts, now) {
    return parts.flatMap(({ id, title, rows }) => {
      const filed = id === "archive", open = !filed || store.archiveOpen(), shown = this.shown.get(id) ?? PAGE, left = rows.length - shown;
      const more = left > 0 ? [this.further(t, `more-${id}`, Math.min(left, PAGE), false, () => this.shown.set(id, shown + PAGE))] : [];
      const head = this.head(t, id, title, rows.length, filed ? { open, flip: () => { this.motion.flip("archive"); store.setArchiveOpen(!open); this.shown.delete(id); if (!open) this.motion.after(240, () => this.scrolls[this.look.list].scroll_to_item(this.sightAt)); } } : null);
      // Unfolded at the very bottom it would stay out of sight: the list goes up to this point, a few rows into it.
      if (filed) return [head, this.sight = div().h(0).flex_none().relative().top(Math.min(rows.length, 7) * this.z(30)), this.motion.fold("archive", open, () => v_flex().w_full().children([...rows.slice(0, shown).map(r => this.thread(t, r, now, false, true)), ...more]))].filter(Boolean);
      return [head, ...rows.slice(0, shown).map(r => this.motion.enter(`${id}-${r.id}`, this.leaving(r, this.thread(t, r, now, false)), { rise: 0, place: x => x.w_full().flex_none() })), ...more];
    });
  }

  render(t, cx) {
    this.motion.begin(cx);
    const L = this.look = store.look(), now = Date.now();
    this.z = n => Math.round(n * L.scale * 2) / 2;
    /** Heights have a knob of their own; `pad` is the same for rows that grow with what's in them. */
    this.y = n => Math.round(n * L.scale * L.high * 2) / 2;
    this.pad = Math.max(-4, Math.round(22 * (L.high - 1) * L.scale) / 2);
    const all = store.threads(this.sessions, this.projects, this.chats);
    // The chosen project follows the thread on screen: a new thread starts there.
    const active = all.find(r => r.active);
    if (active && active.id !== this.tab) store.choose(active.project);
    // A finished thread is seen once it's opened; its row waits for the next one before it goes.
    if (active?.id !== this.tab) this.held = this.done?.has(active?.id) ? active.id : null;
    this.done = new Set(all.filter(r => r.status === "done").map(r => r.id));
    this.tab = active?.id;
    const list = buildProjects({ threads: all, pins: store.pinnedProjects(), extra: store.addedProjects(), now });
    if (this.ready && store.chosen() && !list.some(p => p.path === store.chosen())) store.choose(null);
    this.only = L.list === "both" && list.some(p => p.path === store.only()) ? store.only() : null;
    const closed = store.closed(), split = L.list === "split", part = split && L.lower === "live" ? lively(all, closed, this.held) : this.only ? all.filter(r => r.project === this.only) : all;
    const parts = L.list === "projects" ? [] : sections(part, closed, now, { ...L, held: this.held });
    if (L.count) for (const p of list) p.count = 0;
    const own = kept(all, closed), of = new Map(list.map(p => [p.path, p]));
    if (L.count) for (const r of own) { const p = of.get(r.project); if (p) p.count++; }
    // Next and previous agent go down the list as it's drawn.
    const agents = all.filter(r => r.kind === "agent"), order = parts.length ? parts.flatMap(p => p.rows) : list.flatMap(p => agents.filter(r => r.project === p.path));
    setAgentOrder([...new Set([...order.filter(r => r.kind === "agent"), ...agents])].map(r => r.terminal));
    const none = !all.length && !list.length ? [this.note(t, this.engine.error ?? (this.ready ? "Пока пусто. Начни новый тред" : "Загружаю…"))] : null;
    const tree = () => [this.head(t, "projects", "Проекты", list.length, null, [this.adder(t)]), ...this.projectRows(t, own, list, now)];
    const rows = none ?? (L.list === "projects" ? tree() : [...(L.list === "both" ? this.projectPart(t, list) : []), ...this.threadRows(t, parts, now)]);
    this.sightAt = rows.indexOf(this.sight);
    const area = (id, kids) => v_flex().id(`kit-${id}`).min_h(0).w_full().px(8).pb(8).overflow_y_scrollbar().mode("hover").track_scroll(this.scrolls[id]).children(kids);
    const box = v_flex().size_full().min_h(0).text_size(this.z(13)).child(this.top(t));
    if (none || !split) return box.child(area(L.list, rows).flex_1());
    return box.child(this.halves(t, area("upper", tree()), area("split", rows.length ? rows : [this.note(t, "Сейчас ничего не запущено")]).flex_1()));
  }
  /** Two lists with a line between them to pull. The upper one is no taller than what's in it. */
  halves(t, upper, lower) {
    const zoom = settings().zoom || 1, share = this.pull?.share ?? store.share();
    return v_flex().id("kit-halves").flex_1().min_h(0).w_full()
      .on_size_change((s, cx) => { const h = Math.floor(s.height / zoom); if (h !== this.tall) { this.tall = h; cx.notify(); } })
      .on_window_mouse_move((e, cx) => {
        if (!this.pull) return;
        this.pull.share = Math.max(0.15, Math.min(0.85, this.pull.from + (e.position.y - this.pull.y) / zoom / (this.tall || 600)));
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => { if (!this.pull) return; store.setShare(this.pull.share); this.pull = null; cx.notify(); })
      .child(upper.flex_none().max_h(Math.round((this.tall || 600) * share)).on_size_change(s => { this.upper = s.height / zoom; }))
      .child(div().id("kit-halves-pull").h(11).w_full().flex_none().px(8).cursor_row_resize().flex().items_center().on_mouse_down("left", (e, cx) => { const from = (this.upper || 300) / (this.tall || 600); this.pull = { y: e.position.y, from, share: from }; cx.stop_propagation(); }).child(div().h(1).w_full().bg(t.border)))
      .child(lower);
  }
}
