import { absolute } from "./platform.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { checking, exec, home, pickFolder, props, run } from "herdr";
import { Engine } from "./engine.js";
import { hint, sheet } from "./keys.js";
import { T } from "./lang.js";
import { ago, appName, base, buildProjects, busy, transfers, closable, matches } from "./model.js";
import { asOfNow } from "./conversation.js";
import { Chats } from "./chats.js";
import { Folders } from "./folders.js";
import { known } from "./known.js";
import * as store from "./store.js";
import { here, resumeOf, startOf } from "./agents.js";
import { leads, wrong } from "./talk.js";
import { action } from "./comments.js";
import { fileActions, linkActions, validName } from "./actions.js";
import { appsFor } from "./openers.js";
import { icon, line, mark, programIcon, spinner } from "./ui.js";

/** Arrow keys, Enter and Esc over a list of `{ action }`. */
function keys(view, items) {
  return (e, cx) => {
    const n = items().length;
    if (view.apps && (e.key === "escape" || e.key === "left")) view.back(cx);
    else if (e.key === "escape") store.dismiss();
    else if (e.key === "right" && items()[view.at]?.submenu) items()[view.at].action(cx);
    else if ((e.key === "down" || e.key === "up") && n) {
      view.at = (view.at + (e.key === "down" ? 1 : n - 1)) % n;
      view.scroll?.scroll_to_item(view.at);
    } else if (e.key === "enter") items()[view.at]?.action(cx);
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
    if (props().places) this.projects = this.known();
    if (props().file || props().link) this.scroll = ScrollHandle.new();
    // Only comments need the engine here: what takes time the bar does, a closed menu can't.
    if (props().send) { this.engine = new Engine(cx, [], () => {}); cx.spawn(cx => this.recount(cx, store.waiting(props().send.root))); }
  }
  /** The projects of the sidebar, by what the other parts have heard: there is no time for a link of its own. */
  known() {
    const k = known(), used = k.topics.get("sessions") ?? [];
    return store.projects(store.threads(used, new Folders({ known: k }), k.chats?.list ?? []), used);
  }
  /** Code moves while comments wait: the agent gets the line numbers of now. */
  async recount(cx, list) {
    for (let i = 0; !this.engine.ws && i < 40; i++) await cx.sleep(25);
    this.moved = new Map((await asOfNow(this.engine, list)).map(({ id, a, b, lost }) => [id, { a, b, lost }]));
  }
  back(cx) {
    this.apps = null;
    this.at = this.before ?? 0;
    this.scroll.scroll_to_item(this.at);
    cx.notify();
  }
  /** The menu stays on screen while the system looks up applications. */
  choose(cx, target) {
    if (this.finding) return;
    this.finding = true;
    cx.spawn(async cx => {
      try {
        const apps = await appsFor(target.browser ? null : target.path);
        if (apps === null) { store.dismiss(); store.fileAction("with", target); return; }
        if (!apps.length) { store.say(T("No applications found"), target.path ?? target.url); return; }
        this.before = this.at; this.apps = apps; this.target = target; this.at = 1;
        this.scroll.scroll_to_item(0);
      } catch (e) { store.say(T("Couldn't list applications"), wrong(e).why); }
      finally { this.finding = false; cx.notify(); }
    });
    cx.notify();
  }
  items() {
    const { project, thread: r, copies, through, send, trees, file, link, places, scope: view } = props();
    // `cx` is of the press: the one of the drawing is over by then.
    const item = (glyph, label, action) => ({ glyph, label, action: cx => { store.dismiss(); action(cx); } });
    const fresh = path => [
      item("comment", T("New chat"), () => store.openNew({ project: path, tree: null })),
      item("terminal", T("Terminal"), () => store.start(path, null)),
      ...here().map((a, i) => ({ ...item(null, T`${a.name} in a terminal`, () => store.start(path, startOf(a.id))), agent: a.id, separated: i === 0 })),
    ];
    const copy = (label, value) => item("copy", label, cx => { cx.write_to_clipboard(value); store.say(T("Copied"), value, "info"); });
    if (places) {
      const at = store.here(), others = this.projects.filter(p => absolute(p.path) && ![at.project ?? at.folder, home()].includes(p.path)).slice(0, 7);
      return [
        { ...item("terminal", at.tree ? `${base(at.folder)}, New worktree` : base(at.folder), () => store.startHere()), about: hint("terminal") },
        ...others.map((p, i) => ({ ...item("folder", p.name, () => store.start(p.path, null)), about: p.hint, separated: i === 0 })),
        ...(at.folder === home() ? [] : [{ ...item("folder", T("Home folder"), () => store.start(null, null, home())), separated: true }]),
        { ...item("search", T("Choose a folder…"), () => store.please("pick")), separated: at.folder === home() },
      ];
    }
    const handoff = r && transfers(r).length ? item("handoff", T("Hand off or assign a task…"), () => store.openHandoff(r)) : null;
    if (r) return [
      ...(copies ?? []).map(([label, text]) => item("copy", label, cx => cx.write_to_clipboard(text))),
      ...(through ? [item("handoff", T("Continue from this message…"), () => store.openHandoff({ ...r, through, excerpt: copies.at(-1)?.[1]?.slice(0, 180) ?? "" }))] : []),
      ...(copies && handoff ? [{ ...handoff, separated: copies.length > 0 }] : []),
      ...(r.session ? [item(r.pinned ? "pin-off" : "pin", r.pinned ? T("Unpin") : T("Pin"), () => store.togglePinnedThread(r))] : []),
      ...(r.session ? [item("square-pen", T("Rename"), () => store.please("rename", r))] : r.kind !== "past" ? [item("square-pen", T("Rename"), () => run("tab.rename", { id: r.tab }))] : []),
      ...(r.kind === "agent" && r.session && !busy(r) ? [item("comment", T("Open in the chat"), () => store.please("chat", r))] : []),
      ...(r.kind === "past" && r.session && !r.elsewhere && !busy(r) && resumeOf(r.agent, r.session) ? [item("terminal", T("Continue in a terminal"), () => store.please("terminal", r))] : []),
      ...(r.session ? [item("git-branch", T("Continue in a copy"), () => store.openCopy(r))] : []),
      ...(["idle", "waiting"].includes(r.status) && r.session && !r.under ? [item("unread", T("Mark as unread"), () => store.markUnread(r))] : []),
      ...(absolute(r.project) ? [item("terminal", T("Terminal in this folder"), () => store.start(null, null, r.cwd ?? r.project))] : []),
      item("folder", T("Copy the path"), cx => cx.write_to_clipboard(r.cwd ?? r.project)),
      ...(r.session ? [copy(T("Copy session ID"), r.session)] : []),
      ...(r.chat ? [copy(T("Copy thread ID"), r.chat)] : []),
      ...(!copies && handoff ? [{ ...handoff, separated: true }] : []),
      ...(closable(r) ? [{ ...item("x", T("Close"), () => store.please("away", r)), separated: true }] : []),
    ];
    if (send) {
      const list = store.waiting(send.root).map(n => ({ ...n, ...this.moved?.get(n.id) }));
      return [
        ...(send.pane ? [item("chevron-right", T("Into the open thread"), cx => store.sendHere(cx, list, send.home, send.pane))] : []),
        ...here().map(({ id: agent, name }) => ({ ...item(null, T`New chat with ${name}`, () => store.please("notes", { root: send.root, agent })), agent })),
        { ...item("files", T("Copy as text"), cx => store.copyNotes(cx, list, send.home)), separated: true },
      ];
    }
    if (view) {
      const pick = (s, label, glyph, more) => ({ ...item(view.now === s.id ? "check" : glyph, label, () => store.setScope(view.root, s)), ...more });
      return [pick({ id: "all" }, T("All changes"), "layers"), pick({ id: "work" }, T("Not committed"), "square-pen"),
        ...view.commits.map((c, i) => pick(c, c.title, "git-branch", { separated: i === 0, about: ago(c.at, Date.now()) }))];
    }
    if (trees) return trees.list.map(w => item(w.path === trees.root ? "check" : "git-branch", `${w.branch ?? T("no branch")} · ${base(w.path)}`, () => store.setTree(trees.home, w.path)));
    if (file || link) {
      const target = file ?? { url: leads(link)?.page ?? link };
      if (this.apps) return [
        { glyph: "chevron-left", label: T("Back"), action: cx => this.back(cx) },
        ...this.apps.map((app, i) => ({ ...item("open", app.name, () => store.fileAction(this.target.browser ? "browser" : "with", this.target, app)), separated: !i, about: app.first ? T("Default") : "" })),
      ];
      return (file ? fileActions(file, store.revealed()) : linkActions(link, props().selected)).map(x => {
        if (x.id === "follow") return item(x.glyph, x.label, () => store.openLink(file.link));
        if (["with", "choose-browser", "choose-link"].includes(x.id)) {
          const forApp = x.id === "choose-link" ? { url: leads(file.link).page } : x.id === "choose-browser" ? { ...file, browser: true } : target;
          return { ...x, submenu: true, action: cx => this.choose(cx, forApp), about: this.finding ? "…" : "›" };
        }
        const row = x.value != null ? item(x.glyph, x.label, cx => cx.write_to_clipboard(x.value)) : item(x.glyph, x.label, () => store.fileAction(x.id, target));
        return { ...row, separated: x.separated };
      });
    }
    return [
      ...fresh(project.path),
      { ...item(project.pinned ? "pin-off" : "pin", project.pinned ? T("Unpin") : T("Pin"), () => store.togglePinnedProject(project.path)), separated: true },
      item("folder", T("Copy the path"), cx => cx.write_to_clipboard(project.path)),
      ...(store.addedProjects().includes(project.path) ? [] : [item("folder-plus", T("Add to my list"), () => store.keepProject(project.path))]),
      ...(store.hiddenProjects().includes(project.path) ? [] : [item("x", T("Remove from the list"), () => {
        store.removeProject(project.path);
        if (project.open) store.say(T`${project.name} is out of the list`, T("In the sidebar it stays at the end until its threads are closed"), "info");
      })]),
    ];
  }
  render(t) {
    const items = this.items();
    return v_flex().id("kit-menu").track_focus(this.focus).w_full().min_h(0).p(5).rounded(8).bg(t.popover).text_size(12.8).on_key_down(keys(this, () => items))
      .when(Boolean(this.scroll), el => el.max_h(530).overflow_y_scrollbar().track_scroll(this.scroll))
      .children(items.map((x, i) => {
        const row = h_flex().id(`kit-item-${i}`).h(31).px(8).gap(9).rounded(7).items_center().flex_none().text_color(t.foreground)
          .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer().on_click((_e, cx) => x.action(cx))
          .child(x.agent ? programIcon(t, x) : icon(x.glyph, 14).text_color(t.muted)).child(div().flex_1().min_w(0).truncate().child(x.label)).when(Boolean(x.about), el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(x.about)));
        return x.separated ? v_flex().flex_none().child(line(t).mx(7)).child(row) : row;
      }));
  }
}

/** The one-click download uses the original name. This dialog can change both name and folder. */
export class SaveCopy {
  constructor() {
    this.file = props().file;
    const value = this.file.suggested || base(this.file.path);
    this.input = InputState.new({ placeholder: T("File name"), value });
    this.destination = InputState.new({ placeholder: T("Downloads") });
    this.destination.on("submit", () => this.save());
    this.destination.on("change", (_e, cx) => cx.notify());
    this.input.on("submit", () => this.save());
    this.input.on("change", (_e, cx) => cx.notify());
    this.input.focus();
    this.input.set_selected_range({ start: 0, end: value.lastIndexOf(".") > 0 ? value.lastIndexOf(".") : value.length });
  }
  folder() {
    const path = this.destination.value().trim();
    return path === "~" ? home() : path.startsWith("~/") ? home() + path.slice(1) : path;
  }
  save() {
    const name = this.input.value().trim(), folder = this.folder();
    if (folder && !absolute(folder)) return;
    if (!validName(name) || this.saving) return;
    this.saving = true;
    store.dismiss();
    store.fileAction("download", { path: this.file.path, suggested: name, folder: folder || undefined });
  }
  choose(cx) {
    cx.spawn(async cx => {
      try {
        const path = await pickFolder({ prompt: T("Choose") });
        if (path) this.destination.set_value(path);
        this.input.focus();
      } catch (e) { store.say(T("Couldn't select a folder"), wrong(e).why); }
      cx.notify();
    });
  }
  render(t) {
    const dir = this.folder(), bad = !validName(this.input.value().trim()) ? T("Enter a file name without a path") : dir && !absolute(dir) ? T("Enter the full folder path") : null;
    return v_flex().id("kit-save-copy").size_full().p(18).gap(12).rounded(12).bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); store.dismiss(); } })
      .child(div().text_size(15).font_semibold().child(T("Save a copy")))
      .child(h_flex().h(32).flex_none().items_center().px(9).bg(t.hover).rounded(7).child(Input.new(this.input).flex_1().h(25)))
      .child(h_flex().h(32).flex_none().items_center().pl(9).pr(3).gap(7).rounded(7).bg(t.hover)
        .child(icon("folder", 14).text_color(t.dim)).child(Input.new(this.destination).flex_1().min_w(0).h(25))
        .child(action(t, "kit-destination", T("Choose a folder…"), false, cx => this.choose(cx)).text_color(t.accent)))
      .child(div().flex_1().text_size(12).text_color(bad ? t.blocked : t.dim).child(bad || T("If the name is taken, a number will be added.")))
      .child(h_flex().flex_none().justify_end().gap(8).child(action(t, "kit-cancel-copy", T("Cancel"), false, store.dismiss))
        .child(action(t, "kit-save-as", T("Save"), true, () => this.save()).when(Boolean(bad), el => el.opacity(0.45))));
  }
}

/** A chat's own name: one field, Enter keeps it. */
export class Rename {
  constructor(cx) {
    const { row } = props();
    this.engine = new Engine(cx, [], () => {});
    this.input = InputState.new({ placeholder: T("Name"), value: row.title });
    this.input.on("submit", (_e, cx) => cx.spawn(async () => {
      const title = this.input.value().trim();
      // What failed keeps the window: the new name is still in it.
      try {
        if (title) {
          const { chat } = row.chat ? row : await this.engine.call("chat.new", { agent: row.agent, session: row.session, cwd: row.cwd, title: row.title, updated: 0, open: false });
          await this.engine.call("chat.set", { chat, title });
        }
        store.dismiss();
      } catch (e) { store.say(T("Couldn't rename it"), wrong(e).why); }
    }));
    if (checking()) return;
    this.input.focus();
    this.input.set_selected_range({ start: 0, end: row.title.length });
  }
  render(t) {
    return h_flex().id("kit-rename").size_full().px(16).gap(10).items_center().rounded(8).bg(t.popover).on_key_down((e, cx) => { if (e.key === "escape") { store.dismiss(); cx.stop_propagation(); } })
      .child(icon("square-pen", 15).text_color(t.dim)).child(Input.new(this.input).flex_1().h(32).text_size(14).text_color(t.foreground));
  }
}

/** The list of the keys, as they are set now. */
export class Keys {
  constructor(cx) { this.focus = cx.focus_handle(); if (!checking()) this.focus.focus(); this.scroll = ScrollHandle.new(); }
  render(t) {
    const parts = sheet(), key = k => div().flex_none().px(6).rounded(5).border_1().border_color(t.border).bg(t.hover).text_size(12).line_height("19px").text_color(t.foreground).child(k);
    const part = p => v_flex().w_full().gap(1).child(div().h(28).text_size(12).text_color(t.dim).child(p.title))
      .children(p.rows.map(([what, l]) => h_flex().w_full().min_h(28).gap(10).items_center().child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(what)).child(h_flex().flex_none().gap(5).children(l.map(key)))));
    // Two columns of about the same height, the threads alone in the first.
    return v_flex().id("kit-keys").track_focus(this.focus).size_full().min_h(0).rounded(8).bg(t.popover).text_size(13).on_key_down((e, cx) => { if (e.key === "escape") { store.dismiss(); cx.stop_propagation(); } })
      .child(h_flex().h(46).flex_none().px(18).items_center().border_b(1).border_color(t.border).child(div().flex_1().font_medium().child(T("Keyboard shortcuts")))
        .child(h_flex().id("kit-keys-all").h(26).px(9).items_center().rounded(7).cursor_pointer().text_size(12.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(() => { store.dismiss(); run("app.help"); }).child(T("All keys of Herdr"))))
      .child(h_flex().id("kit-keys-list").flex_1().min_h(0).items_start().gap(28).px(18).py(12).overflow_y_scrollbar().track_scroll(this.scroll)
        .child(v_flex().flex_1().min_w(0).gap(14).children(parts.slice(0, 1).concat(parts.slice(3)).map(part))).child(v_flex().flex_1().min_w(0).gap(14).children(parts.slice(1, 3).map(part))));
  }
}

export class Search {
  constructor(cx) {
    this.at = 0;
    this.query = "";
    this.sessions = [];
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.chats = new Chats();
    this.engine = new Engine(cx, ["sessions", "chats"], (topic, d) => { if (topic === "chats") return this.chats.hear(d).shown; this.sessions = d; this.folders.learn(d); });
    this.folders = new Folders(this.engine);
    this.input = InputState.new({ placeholder: T("Thread, project or ID") });
    this.input.on("change", (_e, cx) => { this.query = this.input.value().trim(); this.at = 0; this.dig(cx); cx.notify(); });
    this.input.on("submit", () => this.found?.[this.at]?.action());
    if (!checking()) this.input.focus();
  }
  /** The list holds only the newest threads; the engine looks through all of them, however old. */
  dig(cx) {
    const q = this.query;
    this.digging = q.length > 1;
    if (!this.digging) { this.old = []; return; }
    cx.spawn(async cx => {
      await cx.sleep(220);
      if (this.query !== q) return;
      const l = await this.engine.call("sessions.find", { q, also: this.chats.list.filter(c => c.named && c.session && matches(c, q)).map(c => `${c.agent}:${c.session}`) }).catch(() => []);
      if (this.query !== q) return;
      this.old = l; this.oldOf = q; this.folders.learn(l); this.digging = false; cx.notify();
    });
  }
  results() {
    // What the engine has found fits by the name it had before it was renamed, too.
    const have = new Set(this.sessions.map(s => s.session)), found = new Set(this.oldOf === this.query ? this.old.map(s => s.session) : []), threads = store.threads([...this.sessions, ...(this.old ?? []).filter(s => !have.has(s.session))], this.folders, this.chats.list, true).sort((a, b) => b.at - a.at);
    const projects = buildProjects({ threads, pins: store.pinnedProjects(), extra: store.addedProjects(), hidden: store.hiddenProjects(), now: Date.now() });
    const go = action => () => { store.dismiss(); action(); };
    return [
      ...(this.query ? projects.filter(p => matches({ name: p.name, project: p.path }, this.query)).slice(0, 5).map(p => ({ id: `p-${p.path}`, project: p, action: go(() => store.openNew({ project: p.path, tree: null })) })) : []),
      ...threads.filter(r => !this.query || matches(r, this.query) || found.has(r.session) || r.had?.some(s => found.has(s))).slice(0, 60).map(r => ({ id: `t-${r.id}`, thread: r, action: go(() => store.openThread(r)) })),
    ];
  }
  render(t) {
    const found = this.found = this.results(), now = Date.now();
    this.at = Math.min(this.at, Math.max(0, found.length - 1));
    return v_flex().id("kit-find").track_focus(this.focus).size_full().min_h(0).rounded(8).bg(t.popover).text_size(13).text_color(t.foreground)
      .on_key_down(keys(this, () => found))
      .child(h_flex().h(46).flex_none().px(15).gap(10).items_center().border_b(1).border_color(t.border)
        .child(icon("search", 15).text_color(t.dim)).child(Input.new(this.input).flex_1().h(30).text_size(14).text_color(t.foreground)))
      .child(v_flex().id("kit-found").flex_1().min_h(0).p(6).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .children(found.length ? found.map((x, i) => h_flex().id(x.id).h(34).px(9).gap(9).rounded(7).flex_none().items_center().cursor_pointer()
          .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).on_click(() => x.action())
          .child(x.project ? icon("folder", 14).text_color(t.muted) : programIcon(t, x.thread))
          .child(div().flex_1().min_w(0).truncate().child(x.project ? x.project.name : x.thread.title))
          .child(div().flex_none().max_w(220).truncate().text_size(11.5).text_color(t.dim)
            .child(x.project ? T("new thread in the project") : [x.thread.elsewhere && T`in ${appName(x.thread.elsewhere)}`, base(x.thread.project), ago(x.thread.at, now)].filter(Boolean).join(" · ")))
          .when(Boolean(x.thread) && x.thread.status !== "idle", el => el.child(mark(t, x.thread.status))))
          : this.digging ? [] : this.engine.error || this.chats.heard ? [div().p(12).text_color(t.dim).child(this.engine.error ?? T("Nothing found"))] : [])
        .children(this.digging ? [h_flex().h(34).px(9).gap(9).flex_none().items_center().text_color(t.dim).child(spinner(13)).child(T("Searching old threads too"))] : []));
  }
}
