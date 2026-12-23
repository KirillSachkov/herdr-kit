import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { checking, nextCommand, openOverlay, pickFolder, setAgentOrder, window } from "herdr";
import { Engine } from "./engine.js";
import { ago, appName, base, buildProjects, statusText, unfolded } from "./model.js";
import * as store from "./store.js";
import { icon, iconButton, mark, programIcon } from "./ui.js";

const PAGE = 40;
// Under a project: enough to find yesterday's thread, not its whole history.
const FEW = 5;
const openSearch = () => openOverlay({ mod: "kit", kind: "dialog", width: 560, height: 440, props: { view: "search" } });
const openNew = () => openOverlay({ mod: "kit", kind: "dialog", width: 480, height: 400, props: { view: "new" } });
const menu = data => openOverlay({ mod: "kit", kind: "popup", width: 230, props: { view: "menu", ...data } });
// `herdr-app check` has no engine: draw one of each row so it tests the drawing too.
const SAMPLE = [{ agent: "claude", session: "a", title: "Пример", project: "/a", cwd: "/a", updated: Date.now() },
  { agent: "codex", session: "b", title: "Второй", project: "/b", cwd: "/b", updated: 1, live: { pid: 1, app: "orca", busy: true } }];

/** One list, two ways to look at it: threads under their projects, or every thread by urgency and time. */
export class Sidebar {
  constructor(cx) {
    this.sessions = checking() ? SAMPLE : [];
    this.ready = checking();
    this.engine = new Engine(cx, ["sessions"], (_topic, d) => { this.sessions = d; this.projects.learn(d); this.ready = true; });
    this.projects = new store.Projects(this.engine);
    this.hovered = null;
    this.shown = PAGE;
    /** Projects showing more than the first few threads, and how many. */
    this.more = new Map();
    this.scrolls = { projects: ScrollHandle.new(), threads: ScrollHandle.new() };
    // "4 мин" ages on its own.
    cx.timer.every(60_000, cx => { if (window()?.visible) cx.notify(); });
    // For keys.json and `herdr-app do`: kit.search, kit.new, kit.mode.
    if (!checking()) cx.spawn(async cx => {
      for (;;) {
        const c = await nextCommand();
        if (c === "search") openSearch();
        else if (c === "new") openNew();
        else if (c === "mode") store.setMode(store.mode() === "projects" ? "threads" : "projects");
        cx.notify();
      }
    });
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
      .on_click((_e, cx) => { cx.stop_propagation(); action(); cx.notify(); })
      .child(icon(glyph, 12));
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

  top(t, mode) {
    const line = (id, glyph, label, action) => h_flex().id(id).h(30).flex_none().items_center().px(8).gap(9).rounded(7).text_color(t.muted)
      .hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_click(action)
      .child(icon(glyph, 14)).child(div().flex_1().min_w(0).truncate().child(label));
    const side = (id, label) => h_flex().id(`kit-mode-${id}`).flex_1().h(24).items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(mode === id ? t.foreground : t.dim).when(mode === id, el => el.bg(t.selected)).when(mode !== id, el => el.hover(s => s.text_color(t.foreground)))
      .on_click(() => store.setMode(id)).child(label);
    return v_flex().flex_none().px(8)
      .child(line("kit-new", "square-pen", "Новый тред", openNew).h(34).mb(4).border_1().border_color(t.border).bg(t.hover).text_color(t.foreground).hover(s => s.bg(t.selected)))
      .child(line("kit-search", "search", "Поиск", openSearch))
      .child(h_flex().mt(8).mb(6).gap(4).items_center()
        .child(h_flex().flex_1().p(2).rounded(8).bg(t.hover).text_size(12.5).child(side("projects", "Проекты")).child(side("threads", "Треды")))
        .when(mode === "projects", el => el.child(iconButton(t, "kit-add-project", "folder-plus", "Добавить проект", (_e, cx) => this.add(cx), 15))));
  }

  project(t, p, open) {
    const hot = this.hovered === p.path;
    return this.hover(h_flex().id(`project-${p.path}`).h(30).pl(6).pr(8).gap(6).rounded(7).flex_none().items_center().cursor_pointer(), p.path)
      .hover(s => s.bg(t.hover)).tooltip(p.path)
      .on_click(() => { store.choose(p.path); store.setFold(p.path, !open); })
      .on_mouse_down("right", () => menu({ project: { path: p.path, pinned: p.pinned } }))
      .child(icon(open ? "chevron-down" : "chevron-right", 12).text_color(t.dim))
      .child(h_flex().flex_1().min_w(0).gap(6)
        .child(div().min_w(0).truncate().font_medium().text_color(p.open || p.marks.length || open ? t.foreground : t.muted).child(p.name))
        .when(Boolean(p.hint), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(p.hint))))
      .children([this.pin(t, p.path, p.pinned, () => store.togglePinnedProject(p.path)),
        hot && this.small(t, `new-in-${p.path}`, "plus", `Новый тред в ${p.name}`, () => { store.choose(p.path); menu({ project: { path: p.path }, create: true }); })].filter(Boolean))
      // Unfolded, the threads say it themselves.
      .children(open ? [] : p.marks.slice(0, 3).map(s => mark(t, s)));
  }

  thread(t, r, now, nested) {
    const quiet = r.status === "idle";
    const about = nested ? null : [statusText(r), base(r.project)].filter(Boolean).join(" · ");
    const right = nested && r.elsewhere ? appName(r.elsewhere) : ago(r.at, now);
    return this.hover(h_flex().id(`thread-${r.id}`).h(nested ? 29 : 44).pl(nested ? 24 : 8).pr(8).gap(8).rounded(7).flex_none().items_center().cursor_pointer(), r.id)
      .when(r.active, el => el.bg(t.selected)).when(!r.active, el => el.hover(s => s.bg(t.hover)))
      .tooltip([r.title, statusText(r)].filter(Boolean).join("\n"))
      .on_click(() => store.openThread(r, this.projects.of))
      .on_mouse_down("right", () => menu({ thread: r }))
      .child(programIcon(t, r, nested ? 13 : 14))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_color(r.active || !quiet || r.kind !== "past" ? t.foreground : t.muted).child(r.title))
        .when(Boolean(about), el => el.child(div().truncate().text_size(11.5).text_color(r.status === "blocked" ? t.blocked : t.dim).child(about))))
      .children([r.key && this.pin(t, r.id, r.pinned, () => store.togglePinnedThread(r))].filter(Boolean))
      .when(this.hovered !== r.id && (quiet || !nested), el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(right)))
      .when(!quiet, el => el.child(mark(t, r.status)));
  }

  note(t, text, nested) { return div().pl(nested ? 24 : 8).py(4).flex_none().text_size(12).line_height("18px").text_color(t.dim).child(text); }
  further(t, id, n, nested, action) {
    return h_flex().id(id).h(27).pl(nested ? 24 : 8).flex_none().items_center().rounded(7).text_size(12).text_color(t.dim)
      .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { action(); cx.notify(); }).child(`Ещё ${n}`);
  }

  projectRows(t, all, list, now) {
    const folds = store.folds();
    return list.flatMap(p => {
      const open = unfolded(p, folds);
      if (!open) return [this.project(t, p, false)];
      const own = all.filter(r => r.project === p.path);
      // Everything open here stays in sight, however many there are.
      const live = own.filter(r => r.kind !== "past" || r.status !== "idle" || r.pinned).length;
      const shown = Math.max(live, this.more.get(p.path) ?? FEW), left = own.length - shown;
      return [this.project(t, p, true),
        ...own.slice(0, shown).map(r => this.thread(t, r, now, true)),
        ...(own.length ? [] : [this.note(t, "Тредов пока нет", true)]),
        ...(left > 0 ? [this.further(t, `more-${p.path}`, Math.min(left, 20), true, () => this.more.set(p.path, shown + 20))] : [])];
    });
  }

  threadRows(t, all, now) {
    const left = all.length - this.shown;
    return [...all.slice(0, this.shown).map(r => this.thread(t, r, now, false)),
      ...(left > 0 ? [this.further(t, "more", Math.min(left, PAGE), false, () => { this.shown += PAGE; })] : [])];
  }

  render(t) {
    const mode = store.mode(), now = Date.now();
    const all = store.threads(this.sessions, this.projects);
    // The chosen project follows the thread on screen: a new thread starts there.
    const active = all.find(r => r.active);
    if (active && active.tab !== this.tab) store.choose(active.project);
    this.tab = active?.tab;
    const list = buildProjects({ threads: all, pins: store.pinnedProjects(), extra: store.addedProjects(), now });
    if (this.ready && store.chosen() && !list.some(p => p.path === store.chosen())) store.choose(null);
    // Next and previous agent go down the list as it's drawn.
    const agents = all.filter(r => r.kind === "agent");
    setAgentOrder((mode === "projects" ? list.flatMap(p => agents.filter(r => r.project === p.path)) : agents).map(r => r.terminal));
    const rows = mode === "projects" ? this.projectRows(t, all, list, now) : this.threadRows(t, all, now);
    return v_flex().size_full().min_h(0).text_size(13)
      .child(this.top(t, mode))
      .child(v_flex().id(`kit-${mode}`).flex_1().min_h(0).px(8).pb(8).overflow_y_scrollbar().mode("hover").track_scroll(this.scrolls[mode])
        .children(rows.length ? rows : [this.note(t, this.engine.error ?? (this.ready ? "Пока пусто. Начни новый тред" : "Загружаю…"))]));
  }
}
