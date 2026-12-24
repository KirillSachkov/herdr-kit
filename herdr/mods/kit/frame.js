import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, exec, nextCommand, panes, pickFolder, playSound, run, spaces, window } from "herdr";
import { Chats } from "./chats.js";
import { Engine } from "./engine.js";
import { Folders } from "./folders.js";
import { ago, base, busy, closable, lastClosed, limitsOf, lookId, LOOKS, nextUp } from "./model.js";
import { toggle as measure } from "./perf.js";
import { measured, zoom } from "./size.js";
import { all as sides, end as endSide, seen, typing } from "./side.js";
import { left } from "./slots.js";
import * as store from "./store.js";
import { flags, plural, unlinked, wrong } from "./talk.js";
import { nameOf, resumeOf, startOf } from "./agents.js";
import { icon, iconButton, programIcon, spinner } from "./ui.js";

/** The thread on screen and the two panels beside it, in place of a tab strip. */
export class Bar {
  constructor(cx) {
    this.sessions = []; this.chats = new Chats();
    this.engine = new Engine(cx, ["sessions", "chats"], (topic, d) => { if (topic === "chats") return this.told(d); this.sessions = d; this.folders.learn(d); });
    this.folders = new Folders(this.engine);
    this.wishes = store.wishes.reader(); this.pastes = store.pastes.reader();
    // For keys.json and `herdr-app do`. The bar listens: it's on screen whatever else is hidden.
    if (!checking()) cx.spawn(async cx => {
      const commands = {
        search: store.openSearch, new: () => store.openNew(), file: store.findFile,
        mode: () => { const { id, name, about, ...l } = LOOKS[(LOOKS.findIndex(x => x.id === lookId(store.look())) + 1) % LOOKS.length]; store.setLook(l); },
        next: () => { const r = nextUp(this.threads()); if (r) store.openThread(r); },
        archive: async () => { const l = this.threads().filter(r => r.active), r = l.find(r => r.focused) ?? l[0]; if (r && closable(r)) await store.putAway(r, this.engine); else if (r) store.say("Агент ещё работает", "Останови его, и тред можно будет закрыть"); },
        // On another machine only Herdr can open one.
        terminal: () => !store.chatShown() && spaces().find(s => s.active)?.machine ? run("tab.new") : store.startHere(),
        // Like a tab of a browser: the last closed one comes back, open.
        reopen: () => { const c = lastClosed(this.chats.list); if (c) store.goTo(c); },
        perf: measure,
        // A chat on screen hides the terminals: a key must not end what can't be seen.
        "end-tab": async () => { if (typing()) return endSide(cx, typing(), store.backToThread); const p = store.chatShown() ? null : panes().find(p => p.focused); if (!p) return; run("tab.close", { confirmed: true }); await this.shut(l => l.tab === p.tab); },
        "end-pane": async () => { if (typing()) return endSide(cx, typing(), store.backToThread); const p = store.chatShown() ? null : panes().find(p => p.focused); if (!p) return; const gone = this.shut(r => r.pane === p.pane); store.end(p); await gone; },
        close: () => store.uncover(),
        files: () => this.toggle("files"), changes: () => this.toggle("changes"),
        // The key brings the keyboard first; pressed in the terminal it takes the panel away.
        side: () => typing() ? this.toggle("side") : store.askSide(),
        do: async () => {
          const w = this.wishes();
          if (w) await this.acts[w.what](w.row);
        },
        paste: async () => {
          const { pane } = this.pastes() ?? {};
          if (!pane) return;
          // The menu gives the keyboard back first.
          await cx.sleep(120);
          run("pane.focus", { pane });
          await cx.sleep(120);
          run("terminal.paste");
        },
      };
      for (;;) {
        const c = await nextCommand();
        // One that fails must not take the keys of all others with it.
        try { await commands[c]?.(); } catch (e) { store.say("Не получилось", unlinked(wrong(e).text) ? "Движок перезапускается, попробуй ещё раз" : wrong(e).why); }
        cx.notify();
      }
    });
  }
  threads() { return store.threads(this.sessions, this.folders, this.chats.list); }
  /** A thread that goes with its terminal is closed like any other: ⌘⇧T brings it back. */
  async shut(of) { for (const r of this.threads()) if (r.kind === "agent" && of(r)) await store.shut(r, this.engine); }
  /** What other parts ask for with `store.please`, by name. */
  acts = {
    rename: r => store.openRename(r),
    away: r => store.putAway(r, this.engine),
    chat: r => { store.openThread({ ...r, kind: "past" }); store.end(r); },
    /** The chat lets go of the conversation, and a terminal goes on with it. */
    terminal: async r => {
      // It may have begun to work since the menu was opened.
      if (["working", "blocked"].includes(this.chats.list.find(c => c.id === r.chat)?.status)) return store.say("Агент ещё работает", "Останови его, и тред можно будет продолжить в терминале");
      const session = (r.chat ? (await this.engine.call("chat.release", { chat: r.chat })).session : null) ?? r.session;
      await this.start(r.project, session ? resumeOf(r.agent, session) : startOf(r.agent), r.cwd);
    },
    /** The agent writes the brief and starts the new thread itself; for one that broke off the engine does. */
    handoff: async r => {
      store.openThread(r);
      store.setHanding({ from: r.chat, at: Date.now() });
      try { await this.engine.call("chat.handoff", { chat: r.chat, agent: r.to }); } catch (e) { store.setHanding(null); throw e; }
    },
    start: async r => {
      // The folder of an old thread may be gone by now.
      if ((await exec("/bin/test", ["-d", r.folder])).code) return store.say("Терминал не открылся", `Папки больше нет: ${r.folder}`);
      const folder = r.tree ? (await this.engine.call("git.new_tree", { root: r.folder, title: "terminal", from: r.tree.from ?? undefined })).path : r.folder;
      await this.start(r.project ?? await this.projectOf(folder), r.argv, folder);
    },
    /** Any folder, chosen by hand. Not waited for: the other keys go on working. */
    pick: () => { pickFolder({ prompt: "Открыть" }).then(dir => { if (dir) store.start(null, null, dir); }).catch(e => store.say("Терминал не открылся", wrong(e).why)); },
    /** A new chat with the comments of a folder waiting in it. */
    notes: async ({ root, agent }) => {
      const project = await this.projectOf(root);
      store.setAgent(agent);
      store.openNew({ project, tree: root === project ? null : root });
    },
  };
  /** Known for sure, unlike what a list draws; without an engine a folder stands for itself. */
  projectOf(dir) { return this.folders.find(dir).then(r => r.project, () => dir); }
  /** A tab in the project's space; the first thread of a project makes the space. */
  async start(project, argv, folder) {
    const ps = panes(), all = spaces().filter(s => !s.machine), of = await Promise.all(all.map(s => this.projectOf(ps.find(p => p.cwd && s.tabs.some(tab => tab.id === p.tab))?.cwd ?? s.folder)));
    const space = all[of.indexOf(project)], args = { folder: folder ?? project, ...(argv ? { argv } : {}) };
    if (space) run("tab.new", { space: space.id, ...args });
    else run("space.new", { name: base(project), ...args });
    store.choose(project);
    store.showTerminals();
  }
  /** The thread that goes on with the work of another one opens, unless the person has gone elsewhere meanwhile. */
  arrive(c) {
    store.setHanding(null);
    const o = store.opened();
    if (store.chatShown() && !o.new && o.chat === c.from) store.goTo(c);
  }
  /** A chat finished or waits while the person looks elsewhere: the same sounds Herdr has for terminals. */
  told(d) {
    const { shown, moved } = this.chats.hear(d), here = moved.length && store.chatShown() && window()?.active !== false ? store.opened().chat : null;
    const h = store.handing, heir = h && this.chats.list.find(c => c.handoff && c.from === h.from && c.open >= h.at);
    if (heir) this.arrive(heir);
    // The answer of a child is its parent's to hear, and its question stands in the parent.
    for (const { was, now } of moved) if (now.id !== here && !(here && now.parent === here) && !(now.parent && now.status === "idle") && (now.status === "blocked" || now.status === "idle" && was === "working")) playSound(now.status === "blocked" ? "blocked" : "done");
    return shown;
  }
  /** Something else brought a terminal up (a notification, a key): show it. One that has closed, by itself too, gives its place to the chat it was opened from. */
  follow() {
    // The keyboard is in the panel beside: what stands in the middle is as it was.
    if (typing()) return;
    const here = panes(), now = here.find(p => p.focused), on = now?.pane ?? null, was = this.pane, gone = Boolean(this.tab) && !here.some(p => p.tab === this.tab);
    this.pane = on; this.tab = now?.tab;
    if (gone && !store.chatShown() && store.backToChat(this.chats.list)) return;
    if (!here.length) { if (!store.chatShown() && this.engine.ws) store.openNew(); }
    else if (store.chatShown() && was !== undefined && on && on !== was && (was === null || here.some(p => p.pane === was))) store.showTerminals();
  }
  /** The thread on screen, of the open ones; with the keyboard in the panel, the one that had it last. */
  mine(all) { return all.find(r => r.focused) ?? all.find(r => r.pane && r.pane === this.pane) ?? all[0]; }
  /** Terminals of the panel whose shell has ended, and quiet ones of closed threads. */
  tidy(cx) {
    if (checking()) return;
    const l = sides(), shut = this.chats.list.filter(c => c.closed > (this.tidied ??= Date.now()));
    const go = l.filter(x => x.over);
    if (shut.length) {
      this.tidied = Math.max(...shut.map(c => c.closed));
      go.push(...left(l, shut.map(c => c.cwd), this.threads().filter(r => !shut.some(c => c.id === r.chat)).map(r => r.cwd ?? ""), store.panelShown() === "side" ? seen() : 0));
    }
    for (const x of go) cx.spawn(async cx => { await cx.sleep(1); await endSide(cx, x, typing()?.address === x.address ? store.backToThread : null); });
  }
  /** What a thread on screen had to tell is told, as soon as the window is in front. */
  visit(all) {
    if (checking() || window()?.active === false) return;
    const r = this.mine(all), came = Boolean(r) && r.key !== this.here;
    this.here = r?.key;
    store.sawThread(r, came);
  }
  /** The new thread as it's set up on screen, only in a terminal. */
  inTerminal() { const a = store.lastAgent(); store.startHere([...startOf(a), ...flags(a, store.taste(a))]); }
  toggle(id) {
    if (store.panelShown() === id) { const had = typing(); store.hidePanel(); if (had) store.backToThread(); }
    else if (id === "side") store.askSide();
    else store.showPanel(id, id !== "files" || store.fileOpen());
  }
  render(t, cx) {
    const sidebar = store.node("sidebar"), w = window();
    this.follow();
    this.tidy(cx);
    const rows = this.threads(), all = rows.filter(r => r.active);
    this.visit(all);
    const o = store.chatShown() ? store.opened() : null;
    const r = o?.new ? { title: "Новый тред", project: store.draft().project } : this.mine(all) ?? (o && { ...o, kind: "past", title: o.title || "Новый тред" });
    const open = store.panelShown(), up = r?.parent && this.chats.list.find(c => c.id === r.parent);
    const lights = sidebar?.hidden && w?.platform === "macos" && !w.fullscreen ? 76 / zoom() : 0;
    const toggle = (id, glyph, label) => h_flex().id(`kit-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
      .text_color(open === id ? t.foreground : t.muted).when(open === id, el => el.bg(t.selected)).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => this.toggle(id))
      .child(icon(glyph, 14)).child(label);
    return measured(h_flex().id("kit-bar").size_full().pl(12 + lights).pr(8).gap(6).items_center(),
      // Every part of the window hears of it: told once the edge stands still.
      (s, cx) => { const w = this.room = Math.round(s.w); cx.timer.after(120, () => { if (this.room === w) store.setRoom(w); }); })
      .when(Boolean(sidebar?.hidden), el => el.child(iconButton(t, "kit-sidebar", "sidebar", "Показать боковую панель", () => store.showSidebar(true), 15)))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center().text_size(13)
        .when(Boolean(r), el => el
          .children(r.project ? [div().flex_none().max_w(200).truncate().text_color(t.muted).child(base(r.project)), div().flex_none().text_color(t.dim).child("/")] : [])
          .children(up ? [h_flex().id("kit-parent").flex_none().max_w(220).cursor_pointer().text_color(t.muted).hover(s => s.text_color(t.foreground)).tooltip("Открыть родительский тред").on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => store.goTo(up, rows)).child(div().min_w(0).truncate().child(up.title || "Новый тред")), div().flex_none().text_color(t.dim).child("/")] : [])
          .child(div().min_w(0).truncate().text_color(t.foreground).child(r.title))
          .children([
            o?.new && r.project && iconButton(t, "kit-in-terminal", "terminal", `${nameOf(store.lastAgent())} в терминале`, () => this.inTerminal()),
            r.kind === "past" && r.session && !r.elsewhere && !busy(r) && iconButton(t, "kit-to-terminal", "terminal", "Продолжить в терминале", () => store.please("terminal", r)),
            r.kind === "past" && r.chat && !r.blank && !r.elsewhere && !busy(r) && iconButton(t, "kit-handoff", "handoff", "Передать в новый тред", () => store.openHandoff(r)),
            r.kind === "agent" && r.session && !busy(r) && iconButton(t, "kit-to-chat", "comment", "Открыть в чате", () => store.please("chat", r)),
          ].filter(Boolean))))
      .when(Boolean(store.page()), el => el.child(toggle("web", "globe", "Страница")))
      .child(toggle("files", "files", "Файлы"))
      .child(toggle("changes", "git-compare", "Изменения"))
      .child(toggle("side", "terminal", "Терминал"));
  }
}

const SAMPLE = { claude: { windows: [{ name: "5 ч", percent: 42, resets: 1 }, { name: "Неделя", percent: 91, resets: null }] }, codex: { windows: [], error: "нет" } };
function until(resets, now) {
  const at = typeof resets === "string" ? Date.parse(resets) : resets;
  if (!at || at <= now) return "";
  const min = Math.ceil((at - now) / 60_000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return d > 0 ? `через ${d} ${plural(d, "день", "дня", "дней")}` : h > 0 ? `через ${h} ч ${min % 60} мин` : `через ${min} мин`;
}

/** One line: what's left of each plan, and Herdr's settings. A click asks again. */
export class Foot {
  constructor(cx) {
    this.data = checking() ? SAMPLE : null;
    this.engine = new Engine(cx, ["usage"], (_topic, d) => { this.data = d; });
  }
  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async cx => {
      try { this.data = await this.engine.call("usage"); } catch {}
      this.busy = false;
      cx.notify();
    });
  }
  render(t) {
    const now = Date.now();
    const item = id => {
      const l = limitsOf(this.data?.[id]);
      const about = [nameOf(id), ...l.all.map(w => `${w.name}: осталось ${Math.max(0, Math.round(100 - w.percent))}%${until(w.resets, now) && `, сброс ${until(w.resets, now)}`}`)];
      if (l.error) about.push(`Не обновилось: ${l.error}`);
      if (this.data?.[id]?.at) about.push(`Обновлено: ${ago(this.data[id].at, now)}`);
      const color = l.left === null || l.error ? t.dim : l.left <= 10 ? t.blocked : l.left <= 25 ? t.working : t.muted;
      return h_flex().id(`limit-${id}`).gap(5).items_center().tooltip(about.join("\n"))
        .child(programIcon(t, { agent: id }, 13)).child(div().text_color(color).child(l.left === null ? "–" : `${l.left}%`));
    };
    return h_flex().size_full().px(8).items_center().border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
      .child(h_flex().id("kit-limits").h(26).px(8).gap(11).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => this.refresh(cx))
        .child("Осталось").child(item("claude")).child(item("codex"))
        .when(Boolean(this.busy), el => el.child(spinner(12))))
      .child(div().flex_1())
      .child(iconButton(t, "kit-settings", "settings", "Настройки", () => run("app.settings"), 15));
  }
}
