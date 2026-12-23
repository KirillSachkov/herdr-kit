import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { checking, exec, props, run } from "herdr";
import { Engine } from "./engine.js";
import { ago, appName, base, buildProjects, matches, statusText } from "./model.js";
import { locate } from "./code.js";
import * as store from "./store.js";
import { icon, mark, programIcon } from "./ui.js";

/** Arrow keys, Enter and Esc over a list of `{ action }`. */
function keys(view, items) {
  return (e, cx) => {
    const n = items().length;
    if (e.key === "escape") store.dismiss();
    else if ((e.key === "down" || e.key === "up") && n) {
      view.at = (view.at + (e.key === "down" ? 1 : n - 1)) % n;
      view.scroll?.scroll_to_item(view.at);
    } else if (e.key === "enter") items()[view.at]?.action();
    else return;
    cx.stop_propagation();
    cx.notify();
  };
}

export class Menu {
  constructor(cx) {
    this.at = 0;
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.engine = new Engine(cx, [], () => {});
    this.projects = new store.Projects(this.engine);
    if (props().send) cx.spawn(cx => this.recount(cx, store.waiting(props().send.root)));
  }
  /** Code moves while comments wait: the agent gets the line numbers of now. */
  async recount(cx, list) {
    this.moved = new Map();
    for (let i = 0; !this.engine.ws && i < 40; i++) await cx.sleep(25);
    for (const path of new Set(list.map(n => n.path))) {
      const r = await this.engine.call("read", { path: `${props().send.root}/${path}` }).catch(() => null);
      if (r?.kind !== "text") continue;
      const lines = r.text.split("\n");
      for (const n of list) if (n.path === path && !n.old) { const { a, b, lost } = locate(lines, n); if (!lost) this.moved.set(n.id, { a, b }); }
    }
  }
  items(cx) {
    const { project, thread: r, create, send, trees, file, scope: view } = props();
    const item = (glyph, label, action, separated) => ({ glyph, label, separated, action: () => { store.dismiss(); action(); } });
    const fresh = path => [
      { ...item(null, "Claude", () => store.start(path, store.NEW.claude, null, this.projects.of)), agent: "claude" },
      { ...item(null, "Codex", () => store.start(path, store.NEW.codex, null, this.projects.of)), agent: "codex" },
      item("terminal", "Терминал", () => store.start(path, null, null, this.projects.of)),
    ];
    if (r) return [
      ...(r.key ? [item(r.pinned ? "pin-off" : "pin", r.pinned ? "Открепить" : "Закрепить", () => store.togglePinnedThread(r))] : []),
      ...(r.kind !== "past" ? [item("square-pen", "Переименовать", () => run("tab.rename", { id: r.tab }))] : []),
      ...(r.session ? [item("git-branch", "Продолжить в копии", () => store.openCopy(r, this.projects.of))] : []),
      item("folder", "Скопировать путь", () => cx.write_to_clipboard(r.cwd ?? r.project)),
      ...(r.kind !== "past" ? [item("x", "Закрыть", () => run("pane.close", { pane: r.pane }), true)] : []),
    ];
    if (create) return fresh(project.path);
    if (send) {
      const list = store.waiting(send.root).map(n => ({ ...n, ...this.moved?.get(n.id) }));
      return [
        ...(send.pane ? [item("chevron-right", "В открытый тред", () => store.sendHere(cx, list, send.home, send.pane))] : []),
        ...["claude", "codex"].map(agent => ({ ...item(null, `Новый тред ${agent === "claude" ? "Claude" : "Codex"}`, () => store.sendNew(list, send.root, agent, this.projects)), agent })),
        { ...item("files", "Скопировать текстом", () => store.copyNotes(cx, list, send.home)), separated: true },
      ];
    }
    if (view) {
      const pick = (s, label, glyph, more) => ({ ...item(view.now === s.id ? "check" : glyph, label, () => store.setScope(view.root, s)), ...more });
      return [pick({ id: "all" }, "Все изменения", "layers"), pick({ id: "work" }, "Не в коммите", "square-pen"),
        ...view.commits.map((c, i) => pick(c, c.title, "git-branch", { separated: i === 0, about: ago(c.at, Date.now()) }))];
    }
    if (trees) return trees.list.map(w => item(w.path === trees.root ? "check" : "git-branch", `${w.branch ?? "без ветки"} · ${base(w.path)}`, () => store.setTree(trees.home, w.path)));
    if (file) return [
      item("files", "Скопировать путь", () => cx.write_to_clipboard(file.path)),
      item("folder", "Показать в Finder", () => { exec("open", ["-R", file.path]).catch(() => {}); }),
    ];
    return [
      ...fresh(project.path),
      { ...item(project.pinned ? "pin-off" : "pin", project.pinned ? "Открепить" : "Закрепить", () => store.togglePinnedProject(project.path)), separated: true },
      item("folder", "Скопировать путь", () => cx.write_to_clipboard(project.path)),
      ...(store.addedProjects().includes(project.path) ? [item("x", "Убрать из списка", () => store.removeProject(project.path))] : []),
    ];
  }
  render(t, cx) {
    const items = this.items(cx);
    return v_flex().id("kit-menu").track_focus(this.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8).on_key_down(keys(this, () => items))
      .children(items.map((x, i) => {
        const row = h_flex().id(`kit-item-${i}`).h(31).px(8).gap(9).rounded(7).items_center().flex_none().text_color(t.foreground)
          .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer().on_click(() => x.action())
          .child(x.agent ? programIcon(t, x) : icon(x.glyph, 14).text_color(t.muted)).child(div().flex_1().min_w(0).truncate().child(x.label)).when(Boolean(x.about), el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(x.about)));
        return x.separated ? v_flex().flex_none().child(div().mx(7).my(4).h(1).bg(t.border)).child(row) : row;
      }));
  }
}

/** A thread another program has open: a copy is the safe way in. */
export class Elsewhere {
  constructor(cx) {
    this.at = 0;
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.engine = new Engine(cx, [], () => {});
    this.projects = new store.Projects(this.engine);
  }
  render(t) {
    const { row: r } = props();
    const copy = () => { store.dismiss(); store.openCopy(r, this.projects.of); };
    const button = (id, label, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
      .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .text_size(12.5).font_medium().cursor_pointer().hover(s => s.opacity(0.88)).on_click(action).child(label);
    return v_flex().id("kit-elsewhere").track_focus(this.focus).w_full().p(18).bg(t.popover).text_color(t.foreground).on_key_down(keys(this, () => [{ action: copy }]))
      .child(div().text_size(15).font_semibold().child(`Тред открыт в ${appName(r.elsewhere)}`))
      .child(div().pt(8).text_size(12.8).line_height("19px").text_color(t.muted).child("Чтобы продолжить его здесь, закрой его там. Копия начнётся с этого же места и пойдёт отдельно."))
      .child(h_flex().pt(18).gap(8).justify_end().child(button("kit-cancel", "Отмена", false, store.dismiss)).child(button("kit-copy", "Открыть копию", true, copy)));
  }
}

export class Search {
  constructor(cx) {
    this.at = 0;
    this.query = "";
    this.sessions = [];
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.engine = new Engine(cx, ["sessions"], (_topic, d) => { this.sessions = d; this.projects.learn(d); });
    this.projects = new store.Projects(this.engine);
    this.input = InputState.new({ placeholder: "Название треда или проекта" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value().trim(); this.at = 0; cx.notify(); });
    this.input.on("submit", () => this.found?.[this.at]?.action());
    if (!checking()) this.input.focus();
  }
  results() {
    const threads = store.threads(this.sessions, this.projects);
    const projects = buildProjects({ threads, pins: store.pinnedProjects(), extra: store.addedProjects(), now: Date.now() });
    const go = action => () => { store.dismiss(); action(); };
    return [
      ...(this.query ? projects.filter(p => matches({ name: p.name, project: p.path }, this.query)).slice(0, 5).map(p => ({ id: `p-${p.path}`, project: p, action: go(() => store.choose(p.path)) })) : []),
      ...threads.filter(r => !this.query || matches(r, this.query)).slice(0, 60).map(r => ({ id: `t-${r.id}`, thread: r, action: go(() => store.openThread(r, this.projects.of)) })),
    ];
  }
  render(t) {
    const found = this.found = this.results(), now = Date.now();
    this.at = Math.min(this.at, Math.max(0, found.length - 1));
    return v_flex().id("kit-find").track_focus(this.focus).size_full().min_h(0).bg(t.popover).text_size(13).text_color(t.foreground)
      .on_key_down(keys(this, () => found))
      .child(h_flex().h(46).flex_none().px(15).gap(10).items_center().border_b(1).border_color(t.border)
        .child(icon("search", 15).text_color(t.dim)).child(Input.new(this.input).flex_1().h(30).text_size(14).text_color(t.foreground)))
      .child(v_flex().id("kit-found").flex_1().min_h(0).p(6).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .children(found.length ? found.map((x, i) => h_flex().id(x.id).h(34).px(9).gap(9).rounded(7).flex_none().items_center().cursor_pointer()
          .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).on_click(() => x.action())
          .child(x.project ? icon("folder", 14).text_color(t.muted) : programIcon(t, x.thread))
          .child(div().flex_1().min_w(0).truncate().child(x.project ? x.project.name : x.thread.title))
          .child(div().flex_none().max_w(220).truncate().text_size(11.5).text_color(t.dim)
            .child(x.project ? "проект" : [statusText(x.thread), base(x.thread.project), ago(x.thread.at, now)].filter(Boolean).join(" · ")))
          .when(Boolean(x.thread) && x.thread.status !== "idle", el => el.child(mark(t, x.thread.status))))
          : [div().p(12).text_color(t.dim).child(this.engine.error ?? "Ничего не нашлось")]));
  }
}

const AGENTS = [["claude", "Claude"], ["codex", "Codex"], ["shell", "Терминал"]];

/** A new thread: who, then where. Enter starts it in the project on screen; Tab changes the agent. */
export class Create {
  constructor(cx) {
    this.at = 0;
    this.query = "";
    this.sessions = [];
    this.agent = store.lastAgent();
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.engine = new Engine(cx, ["sessions"], (_topic, d) => { this.sessions = d; this.projects.learn(d); });
    this.projects = new store.Projects(this.engine);
    this.input = InputState.new({ placeholder: "В каком проекте?" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value().trim(); this.at = 0; cx.notify(); });
    this.input.on("submit", () => this.found?.[this.at]?.action());
    if (checking()) return;
    cx.bind_keys([{ keystroke: "tab", action: "kit_next_agent", context: "KitNew > Input" }, { keystroke: "tab", action: "kit_next_agent", context: "KitNew" }]);
    this.input.focus();
  }
  pick(agent, cx) { this.agent = agent; store.setAgent(agent); this.input.focus(); cx.notify(); }
  render(t) {
    const threads = store.threads(this.sessions, this.projects), chosen = store.chosen();
    const found = this.found = buildProjects({ threads, pins: store.pinnedProjects(), extra: store.addedProjects(), now: Date.now() })
      .filter(p => !this.query || matches({ name: p.name, project: p.path }, this.query))
      .sort((a, b) => (b.path === chosen) - (a.path === chosen))
      .map(p => ({ ...p, action: () => { store.dismiss(); store.setFold(p.path, true); store.start(p.path, store.NEW[this.agent], null, this.projects.of); } }));
    this.at = Math.min(this.at, Math.max(0, found.length - 1));
    return v_flex().id("kit-create").key_context("KitNew").track_focus(this.focus).size_full().min_h(0).bg(t.popover).text_size(13).text_color(t.foreground)
      .on_key_down(keys(this, () => found))
      .on_action("kit_next_agent", (_e, cx) => this.pick(AGENTS[(AGENTS.findIndex(a => a[0] === this.agent) + 1) % AGENTS.length][0], cx))
      .child(h_flex().p(10).pb(4).gap(6).flex_none().children(AGENTS.map(([id, name]) => h_flex().id(`kit-agent-${id}`).flex_1().h(34).gap(8).items_center().justify_center().rounded(8)
        .border_1().border_color(this.agent === id ? t.accent : t.border).when(this.agent === id, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => this.pick(id, cx))
        .child(id === "shell" ? icon("terminal", 14).text_color(t.muted) : programIcon(t, { agent: id })).child(name))))
      .child(h_flex().h(42).flex_none().px(17).gap(10).items_center().border_b(1).border_color(t.border)
        .child(icon("folder", 14).text_color(t.dim)).child(Input.new(this.input).flex_1().h(28).text_size(13.5).text_color(t.foreground)))
      .child(v_flex().id("kit-where").flex_1().min_h(0).p(6).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .children(found.length ? found.map((p, i) => h_flex().id(`where-${p.path}`).h(32).px(11).gap(8).rounded(7).flex_none().items_center().cursor_pointer()
          .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).on_click(() => p.action())
          .child(div().flex_none().child(p.name)).child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(p.hint ?? "")))
          : [div().p(12).text_color(t.dim).child(this.engine.error ?? "Такого проекта нет. Добавь его в боковой панели")]));
  }
}
