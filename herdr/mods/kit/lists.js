import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { checking, nextCommand, openOverlay, pickFolder, setAgentOrder, window } from "herdr";
import { Engine } from "./engine.js";
import { ago, base, buildProjects, statusText } from "./model.js";
import * as store from "./store.js";
import { heading, icon, iconButton, mark, programIcon } from "./ui.js";

const PAGE = 40;
const openSearch = () => openOverlay({ mod: "kit", kind: "dialog", width: 560, height: 440, props: { view: "search" } });
// `herdr-app check` has no engine: draw one of each row so it tests the drawing too.
const SAMPLE = [{ agent: "claude", session: "a", title: "Пример", project: "/a", cwd: "/a", updated: Date.now() },
  { agent: "codex", session: "b", title: "Второй", project: "/b", cwd: "/b", updated: 1, live: { pid: 1, app: "orca", busy: true } }];

/** Sessions, followed live, and the threads made of them. */
class Threads {
  constructor(cx) {
    this.sessions = checking() ? SAMPLE : [];
    this.ready = checking();
    this.engine = new Engine(cx, ["sessions"], (_topic, d) => { this.sessions = d; this.projects.learn(d); this.ready = true; });
    this.projects = new store.Projects(this.engine);
    this.hovered = null;
    this.scroll = ScrollHandle.new();
    // "4 мин" ages on its own.
    cx.timer.every(60_000, cx => { if (window()?.visible) cx.notify(); });
  }
  threads() { return store.threads(this.sessions, this.projects); }

  hover(el, id) {
    return el.on_hover((over, cx) => {
      if (over) this.hovered = id;
      else if (this.hovered === id) this.hovered = null;
      else return;
      cx.notify();
    });
  }
  pin(t, id, pinned, action) {
    if (this.hovered !== id && !pinned) return null;
    const hot = this.hovered === id;
    return div().id(`pin-${id}`).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.raised).text_color(t.foreground)).tooltip(pinned ? "Открепить" : "Закрепить")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); action(); cx.notify(); })
      .child(icon(pinned && hot ? "pin-off" : "pin", 12));
  }
  list(id, rows) {
    return v_flex().id(id).flex_1().min_h(0).px(8).pb(8).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll).children(rows);
  }
  empty(t, text) { return div().px(8).py(4).text_size(12).line_height("18px").text_color(t.dim).child(text); }
}

export class ProjectList extends Threads {
  search(t) {
    return h_flex().id("kit-search").mx(8).h(28).flex_none().items_center().px(9).gap(8).rounded(7).bg(t.hover).text_color(t.dim)
      .hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
      .on_click(openSearch)
      .child(icon("search", 13)).child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Найти тред или проект"));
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

  row(t, p, all) {
    const on = p.path === store.chosen();
    return this.hover(h_flex().id(`project-${p.path}`).h(30).px(8).gap(7).rounded(7).flex_none().items_center().cursor_pointer(), p.path)
      .when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover)))
      .tooltip(p.path)
      .on_click(() => {
        store.choose(p.path);
        // Files and Changes follow the shown thread: go to this project's latest open one.
        const open = all.filter(r => r.project === p.path && r.kind !== "past").sort((a, b) => b.at - a.at);
        if (open.length && !open.some(r => r.active)) store.openThread(open[0], this.projects.of);
      })
      .on_mouse_down("right", () => openOverlay({ mod: "kit", kind: "popup", width: 230, props: { view: "menu", project: { path: p.path, pinned: p.pinned } } }))
      .child(h_flex().flex_1().min_w(0).gap(6)
        .child(div().min_w(0).truncate().text_color(on || p.open ? t.foreground : t.muted).child(p.name))
        .when(Boolean(p.hint), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(p.hint))))
      .children([this.pin(t, p.path, p.pinned, () => store.togglePinnedProject(p.path))].filter(Boolean))
      .children(p.marks.slice(0, 3).map(s => mark(t, s)));
  }

  render(t) {
    const all = this.threads();
    // The chosen project follows the thread on screen.
    const shown = all.find(r => r.active);
    if (shown && shown.tab !== this.tab) store.choose(shown.project);
    this.tab = shown?.tab;
    const list = buildProjects({ threads: all, pins: store.pinnedProjects(), extra: store.addedProjects(), now: Date.now() });
    // Its last terminal is closed and there is no history: nothing to choose any more.
    if (this.ready && store.chosen() && !list.some(p => p.path === store.chosen())) store.choose(null);
    return v_flex().size_full().min_h(0).text_size(13)
      .child(this.search(t))
      .child(heading(t, "Проекты").mt(4).child(iconButton(t, "kit-add-project", "plus", "Добавить проект", (_e, cx) => this.add(cx), 15)))
      .child(this.list("kit-projects", list.length ? list.map(p => this.row(t, p, all))
        : [this.empty(t, this.engine.error ?? (this.ready ? "Добавь первый проект кнопкой +" : "Загружаю…"))]));
  }
}

export class ThreadList extends Threads {
  constructor(cx) {
    super(cx);
    this.shown = PAGE;
    // For keys.json and `herdr-app do`: kit.search, kit.new, kit.only.
    if (!checking()) cx.spawn(async cx => {
      for (;;) {
        const c = await nextCommand();
        if (c === "search") openSearch();
        else if (c === "new") this.create();
        else if (c === "only") store.toggleOnly();
        cx.notify();
      }
    });
  }
  create() {
    const path = store.chosen();
    if (path) openOverlay({ mod: "kit", kind: "popup", width: 230, props: { view: "menu", project: { path }, create: true } });
  }

  row(t, r, now) {
    const quiet = r.status === "idle";
    const about = [statusText(r), store.only() ? null : base(r.project)].filter(Boolean).join(" · ");
    return this.hover(h_flex().id(`thread-${r.id}`).h(about ? 44 : 30).px(8).gap(8).rounded(7).flex_none().items_center().cursor_pointer(), r.id)
      .when(r.active, el => el.bg(t.selected)).when(!r.active, el => el.hover(s => s.bg(t.hover)))
      .on_click(() => store.openThread(r, this.projects.of))
      .on_mouse_down("right", () => openOverlay({ mod: "kit", kind: "popup", width: 230, props: { view: "menu", thread: r } }))
      .child(programIcon(t, r))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_color(r.active || !quiet || r.kind !== "past" ? t.foreground : t.muted).child(r.title))
        .when(Boolean(about), el => el.child(div().truncate().text_size(11.5).text_color(r.status === "blocked" ? t.blocked : t.dim).child(about))))
      .children([r.key && this.pin(t, r.id, r.pinned, () => store.togglePinnedThread(r))].filter(Boolean))
      .when(this.hovered !== r.id, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(ago(r.at, now))))
      .when(!quiet, el => el.child(mark(t, r.status)));
  }

  render(t) {
    const project = store.chosen(), only = store.only() && project;
    const all = this.threads();
    // Next and previous agent go down this list.
    setAgentOrder(all.filter(r => r.kind === "agent").map(r => r.terminal));
    const list = only ? all.filter(r => r.project === project) : all;
    const now = Date.now(), left = list.length - this.shown;
    const rows = list.slice(0, this.shown).map(r => this.row(t, r, now));
    if (left > 0) rows.push(h_flex().id("kit-more").h(28).px(8).flex_none().items_center().rounded(7).text_size(12).text_color(t.dim)
      .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { this.shown += PAGE; cx.notify(); }).child(`Показать ещё ${Math.min(left, PAGE)}`));
    return v_flex().size_full().min_h(0).text_size(13)
      .child(heading(t, "Треды").mt(6)
        .when(Boolean(project), el => el.child(div().id("kit-only").max_w(130).h(22).px(6).flex().items_center().rounded(6).cursor_pointer()
          .text_color(only ? t.foreground : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(only ? "Показать все проекты" : `Показать только ${base(project)}`)
          .on_click(() => { this.shown = PAGE; store.toggleOnly(); })
          .child(div().min_w(0).truncate().child(only ? base(project) : "Все"))))
        .child(iconButton(t, "kit-new-thread", "plus", project ? `Новый тред в ${base(project)}` : "Сначала выбери проект",
          () => this.create(), 15)))
      .child(this.list("kit-threads", rows.length ? rows
        : [this.empty(t, this.engine.error ?? (this.ready ? "Тредов пока нет. Начни новый кнопкой +" : "Загружаю…"))]));
  }
}
