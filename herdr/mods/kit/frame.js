import { nativeWindows } from "./platform.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, nextCommand, panes, pickFolder, playSound, run, spaces, window } from "herdr";
import { Chats } from "./chats.js";
import { BIN, Engine } from "./engine.js";
import { Folders } from "./folders.js";
import { T, Tn, day, grouped } from "./lang.js";
import { captionMode, ago, base, busy, transfers, closable, lastClosed, limitsOf, nextReset, resetTime, weekOf, lookId, LOOKS, nextUp, step, only } from "./model.js";
import { toggle as measure } from "./perf.js";
import { measured, zoom } from "./size.js";
import { all as sides, end as endSide, seen, typing } from "./side.js";
import { left } from "./slots.js";
import { folderOf, releaseForTerminal } from "./where.js";
import * as store from "./store.js";
import { flags, unlinked, wrong } from "./talk.js";
import { nameOf, resumeOf, startOf } from "./agents.js";
import { icon, iconButton, programIcon, spinner } from "./ui.js";

/** The thread on screen and the two panels beside it, in place of a tab strip. */
export class Bar {
  constructor(cx) {
    this.sessions = []; this.chats = new Chats();
    const call = (op, args) => this.engine.call(op, args);
    this.engine = new Engine(cx, ["sessions", "chats", "projects"], (topic, d) => {
      if (topic === "chats") return this.told(d);
      if (topic === "projects") { this.listed = store.hearProjects(d, call).catch(() => {}); return false; }
      this.sessions = d; this.folders.learn(d);
    });
    this.folders = new Folders(this.engine);
    this.wishes = store.wishes.reader(); this.pastes = store.pastes.reader();
    // For keys.json and `herdr-app do`. The bar listens: it's on screen whatever else is hidden.
    store.setRest(() => this.threads(), () => this.chats.list);
    this.cx = cx;
    if (!checking()) cx.spawn(() => store.tellTakes());
    if (!checking()) cx.spawn(async cx => {
      const commands = {
        search: store.openSearch, new: () => store.openNew(), file: store.findFile,
        mode: () => { const { id, name, about, ...l } = LOOKS[(LOOKS.findIndex(x => x.id === lookId(store.look())) + 1) % LOOKS.length]; store.setLook(l); },
        next: () => { const r = nextUp(this.threads()); if (r) store.openThread(r); },
        archive: () => { const r = this.current(); if (r) return this.putAway(r); },
        up: () => this.go(step(store.order(), this.current()?.id, -1)), down: () => this.go(step(store.order(), this.current()?.id, 1)),
        // With the terminals cut in two or more, up and down is between them.
        above: () => this.cut() ? run("pane.go", { direction: "up" }) : commands.up(), below: () => this.cut() ? run("pane.go", { direction: "down" }) : commands.down(),
        rename: () => { const r = this.current(); if (r?.session) store.openRename(r); else if (r && r.kind !== "past") run("tab.rename", { id: r.tab }); },
        write: store.backToThread, keys: store.openKeys,
        sidebar: () => store.showSidebar(Boolean(store.node("sidebar")?.hidden)),
        // A chat on screen hides the terminals: what can't be seen isn't cut.
        "split-right": () => { if (!store.chatShown()) run("pane.split", { direction: "right" }); }, "split-down": () => { if (!store.chatShown()) run("pane.split", { direction: "down" }); },
        // On another machine only Herdr can open one.
        terminal: () => !store.chatShown() && spaces().find(s => s.active)?.machine ? run("tab.new") : store.startHere(),
        // Like a tab of a browser: the last closed one comes back, open.
        reopen: () => { const c = lastClosed(this.chats.list); if (c) store.goTo(c); },
        perf: measure,
        // A chat on screen hides the terminals: a key must not end what can't be seen.
        "end-tab": () => store.covered() ? store.uncover() : typing() ? endSide(cx, typing(), store.backToThread) : this.closeTop(),
        "end-pane": () => commands["end-tab"](),
        // The files and the changes close themselves, when the keyboard is in them.
        close: () => store.covered() ? store.uncover() : store.inChat() || !["files", "changes"].includes(store.panelShown()) ? this.closeTop() : null,
        files: () => this.toggle("files"), changes: () => this.toggle("changes"),
        // The key brings the keyboard first; pressed in the terminal it takes the panel away.
        side: () => typing() ? this.toggle("side") : store.askSide(),
        do: async () => {
          const w = this.wishes();
          if (w) await this.acts[w.what](w.row);
          // With no engine now it hears of them when it's back.
          if (this.engine.ws) await store.tellProjects(call);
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
        if (c.startsWith("saved-")) { store.showSaved(c); continue; }
        // One that fails must not take the keys of all others with it.
        try { await (c.startsWith("tab-") ? store.guests().some(g => g.id === c.slice(4)) && this.toggle(c.slice(4)) : c.startsWith("go-") ? this.go(store.order()[Number(c.slice(3)) - 1]) : commands[c]?.()); } catch (e) { store.say(T("It didn't work"), unlinked(wrong(e).text) ? T("The engine is restarting, try again") : wrong(e).why); }
        cx.notify();
      }
    });
  }
  threads() { return store.threads(this.sessions, this.folders, this.chats.list); }
  /** The thread on screen; null on the page of a new one. */
  current() { const l = this.threads().filter(r => r.active); return l.find(r => r.focused) ?? l.find(r => r.pane && r.pane === this.pane) ?? l[0] ?? null; }
  go(r) { if (r && !r.focused && !(r.active && r.kind === "past")) store.openThread(r); }
  /** Whether the terminals on screen stand side by side. */
  cut() { const l = store.chatShown() ? [] : panes(), at = l.find(p => p.focused)?.tab; return l.filter(p => p.tab === at).length > 1; }
  async putAway(r) {
    if (closable(r)) return store.putAway(r, this.engine);
    if (!store.insisted(r)) return store.say(T("The agent is still working"), T("Press again to stop it and close the thread"));
    // Not waited for: other keys go on meanwhile.
    this.cx.spawn(async cx => { try { await store.stopAndPutAway(r, this.engine, ms => cx.sleep(ms)); } catch (e) { store.say(T("Couldn't close it"), wrong(e).why); } });
  }
  /** The thread itself, when nothing is over it. A key held down closes one, not all of them. */
  async closeTop() {
    const now = Date.now(), held = now - (this.closedAt ?? 0) < 250;
    this.closedAt = now;
    if (held) return;
    const p = store.chatShown() ? null : panes().find(p => p.focused), r = p ? this.threads().find(r => r.pane === p.pane) : this.current();
    // A shell beside an agent has no row of its own.
    if (p && !r) return store.end(p);
    // The page of a new thread goes like an empty tab: to the thread it was opened from.
    if (!r) return this.go(store.order().find(x => x.id === this.last) ?? store.order()[0]);
    // A terminal asks nothing: its session stays on disk.
    return p ? store.putAway(r, this.engine) : this.putAway(r);
  }
  /** What other parts ask for with `store.please`, by name. */
  acts = {
    // The next four are for other mods, too: TAKES in store.js.
    agent: r => store.openGive(r),
    /** A chat by its id, as `kit new` prints it; closed meanwhile, it opens again. */
    thread: r => { const c = this.chats.list.find(c => c.id === r.id); if (c) store.goTo(c, this.threads()); else store.say(T("The thread is gone"), r.id); },
    file: r => store.openFile(null, r.path),
    // The popup has closed by now. Don't hold up keyboard commands for a picker or a large video.
    asset: r => { this.cx.spawn(async cx => {
      try { await this.asset(r, cx); }
      catch (e) { store.say(T("It didn't work"), wrong(e).why); }
    }); },
    /** Words for the message field, not sent. `first`: they are a command, which stands before what is written there. */
    words: r => {
      if (store.chatShown()) return store.words.post(r);
      const { pane } = this.onScreen();
      this.cx.write_to_clipboard(r.text);
      if (!pane) return store.say(T("Copied"), T("Paste it where your agent is"), "info");
      store.pastes.post({ pane }); run("kit.paste");
    },
    rename: r => store.openRename(r),
    away: r => store.putAway(r, this.engine),
    chat: r => { store.openThread({ ...r, kind: "past" }); store.end(r); },
    /** The chat lets go of the conversation, and a terminal goes on with it. */
    terminal: async r => {
      // It may have begun to work since the menu was opened.
      if (["working", "blocked"].includes(this.chats.list.find(c => c.id === r.chat)?.status)) return store.say(T("The agent is still working"), T("Stop it, then the thread can go on in a terminal"));
      const session = await releaseForTerminal(this.engine, r);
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
      if ((await exec(nativeWindows ? BIN : "/bin/test", [nativeWindows ? "is-dir" : "-d", r.folder])).code) return store.say(T("Couldn't open a terminal"), T`The folder is gone: ${r.folder}`);
      const folder = r.tree ? (await this.engine.call("git.new_tree", { root: r.folder, title: "terminal", from: r.tree.from ?? undefined })).path : r.folder;
      await this.start(r.project ?? await this.projectOf(folder), r.argv, folder);
    },
    /** Any folder, chosen by hand. Not waited for: the other keys go on working. */
    pick: () => { pickFolder({ prompt: T("Open") }).then(dir => { if (dir) store.start(null, null, dir); }).catch(e => store.say(T("Couldn't open a terminal"), wrong(e).why)); },
    /** A new chat with the comments of a folder waiting in it. */
    notes: async ({ root, agent }) => {
      const project = await this.projectOf(root);
      store.setAgent(agent);
      store.openNew({ project, tree: root === project ? null : root });
    },
  };
  /** Known for sure, unlike what a list draws; without an engine a folder stands for itself. */
  projectOf(dir) { return this.folders.find(dir).then(r => r.project, () => dir); }
  async asset({ id, file, app }, cx) {
    if (id === "copy-frame" || id === "save-frame") {
      const frame = await this.engine.call("video.frame", { path: file.path, at: file.frame }, true);
      return this.asset({ id: id === "copy-frame" ? "image" : "download", file: frame }, cx);
    }
    const { path, url, line, suffix, from, backTo } = file;
    if (id === "here") return store.openFile(null, path, { a: line, suffix, from, backTo });
    if (id === "file" || id === "image") {
      await this.engine.call("copy", { path, image: id === "image" }, true);
      store.say(T("Copied"), base(path), "info");
    } else if (id === "text") {
      const edit = store.editOf(path);
      const r = edit ? { kind: "text", text: edit.text } : await this.engine.call("read", { path }, true);
      if (r.kind !== "text" || r.part) return store.say(T("Copy failed"), T("Copy the file instead"));
      cx.write_to_clipboard(r.text);
      store.say(T("Copied"), base(path), "info");
    } else if (id === "save") {
      store.openSave(file);
    } else if (id === "download") {
      const saved = await this.engine.call("save.copy", { path, dir: file.folder, name: file.suggested }, true);
      store.copySaved(saved.path);
    } else {
      await store.outside({ path, url, app, suffix: id === "browser" || id === "with" && app ? suffix : undefined, browser: id === "browser", reveal: id === "reveal", choose: id === "with" && !app });
    }
  }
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
    if (!here.length) { if (!store.chatShown() && this.engine.ws) store.openNew(store.opened().new && store.draft().workspace ? store.draft() : undefined); }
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
  /** The thread on screen, for the mods in the panel. `pane`: only where an agent is, pasted into a shell words would be commands. */
  onScreen() {
    if (store.chatShown()) { const o = store.opened(); return { cwd: (o.new ? folderOf(store.draft()) : o.cwd) ?? null, agent: o.new ? store.lastAgent() : o.agent ?? null, chat: true, pane: null }; }
    const space = spaces().find(s => s.active), tab = space?.tabs.find(x => x.active)?.id, l = panes().filter(p => p.tab === tab && p.terminal), p = l.find(p => p.focused) ?? l.find(p => p.pane === this.pane) ?? l[0], agent = p?.program?.agent ?? null;
    return space?.machine ? { away: true } : { cwd: p?.cwd ?? space?.folder ?? null, agent, chat: false, pane: agent && p.pane };
  }
  toggle(id) {
    if (store.panelShown() === id) { const had = typing(); store.hidePanel(); if (had) store.backToThread(); }
    else if (id === "side") store.askSide();
    else store.showPanel(id, id !== "files" || store.fileOpen());
  }
  render(t, cx) {
    const sidebar = store.node("sidebar"), w = window();
    this.follow();
    this.tidy(cx);
    // Only while somebody is there to hear: a value set has the list drawn once more at every switch.
    if (!checking() && store.guests().length) store.tellHere(this.onScreen());
    const rows = this.threads(), all = rows.filter(r => r.active);
    this.visit(all);
    if (all.length) this.last = (all.find(r => r.focused) ?? all[0]).id;
    const o = store.chatShown() ? store.opened() : null;
    const r = o?.new ? { title: T("New thread"), project: store.draft().project } : this.mine(all) ?? (o && { ...o, kind: "past", title: o.title || T("New thread") });
    const open = store.panelShown(), up = r?.parent && this.chats.list.find(c => c.id === r.parent);
    const lights = sidebar?.hidden && w?.platform === "macos" && !w.fullscreen ? 76 / zoom() : 0;
    const controls = captionMode(w, this.room), compact = controls === "compact";
    const caption = (action, glyph, label) => h_flex().id("kit-window-" + action)
      .w(compact ? 28 : 36).h(30).flex_none().items_center().justify_center().rounded(6)
      .hover(s => s.bg(action === "close" ? "#c42b1c" : t.hover))
      // A picture doesn't take the colour its button gets under the pointer.
      .on_hover((over, cx) => { if (over) this.over = action; else if (this.over === action) this.over = null; cx.notify(); })
      .active(s => s.opacity(0.7)).cursor_pointer().tooltip(label).accessibility_label(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); run("window." + action); })
      .child(svg("mods/tabs/win-" + glyph + ".svg").size(compact ? 14 : 16).text_color(this.over !== action ? t.muted : action === "close" ? "#ffffff" : t.foreground));
    const toggle = (id, glyph, label) => h_flex().id(`kit-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
      .text_color(open === id ? t.foreground : t.muted).when(open === id, el => el.bg(t.selected)).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => this.toggle(id))
      .child(typeof glyph === "string" ? icon(glyph, 14) : glyph).accessibility_label(label).when(compact, el => el.tooltip(label)).when(!compact, el => el.child(label));
    return measured(h_flex().id("kit-bar").size_full().pl(12 + lights).pr(8).gap(6).items_center(),
      // Every part of the window hears of it: told once the edge stands still.
      (s, cx) => {
        const width = this.room = Math.round(s.w);
        if (captionMode(w, width) !== controls) cx.notify();
        cx.timer.after(120, () => { if (this.room === width) store.setRoom(width); });
      })
      .when(Boolean(sidebar?.hidden), el => el.child(iconButton(t, "kit-sidebar", "sidebar", T("Show the sidebar"), () => store.showSidebar(true), 15)))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center().when(Boolean(controls), el => el.overflow_hidden()).text_size(13)
        .when(Boolean(r), el => el
          .children(r.project ? [div().flex_none().max_w(200).truncate().text_color(t.muted).child(base(r.project)), div().flex_none().text_color(t.dim).child("/")] : [])
          .children(up ? [h_flex().id("kit-parent").flex_none().max_w(220).cursor_pointer().text_color(t.muted).hover(s => s.text_color(t.foreground)).tooltip(T("Open the parent thread")).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => store.goTo(up, rows)).child(div().min_w(0).truncate().child(only(up.title) || T("New thread"))), div().flex_none().text_color(t.dim).child("/")] : [])
          .child(div().min_w(0).truncate().text_color(t.foreground).when(Boolean(r.session || r.chat), el => el.id("kit-title-menu").on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); store.openMenu({ thread: r }); })).child(r.title))
          .children([
            o?.new && r.project && iconButton(t, "kit-in-terminal", "terminal", T`${nameOf(store.lastAgent())} in a terminal`, () => this.inTerminal()),
            r.kind === "past" && r.session && !r.elsewhere && !busy(r) && iconButton(t, "kit-to-terminal", "terminal", T("Continue in a terminal"), () => store.please("terminal", r)),
            transfers(r).length && iconButton(t, "kit-handoff", "handoff", T("Hand off or assign a task…"), () => store.openHandoff(r)),
            r.kind === "agent" && r.session && !busy(r) && iconButton(t, "kit-to-chat", "comment", T("Open in the chat"), () => store.please("chat", r)),
          ].filter(Boolean))))
      .child(toggle("files", "files", T("Files")))
      .child(toggle("changes", "git-compare", T("Changes")))
      .child(toggle("side", "terminal", T("Terminal")))
      .children(store.guests().map(g => toggle(g.id, svg(g.icon).size(14).flex_none(), g.title)))
      .when(Boolean(controls), el => el.child(h_flex().flex_none().items_center().gap(2).ml(compact ? 0 : 6)
        .child(div().w(1).h(16).mr(compact ? 2 : 8).bg(t.border))
        .child(caption("minimize", "min", T("Minimize")))
        .child(caption("maximize", w.maximized ? "restore" : "max", w.maximized ? T("Restore") : T("Maximize")))
        .child(caption("close", "close", T("Close window")))));
  }
}

const SAMPLE = { claude: { windows: [{ name: "5h", plan: true, percent: 42, resets: 1 }, { name: "Week", plan: true, percent: 91, resets: null }] }, codex: { windows: [], error: "no" } };
function until(resets, now) {
  const at = resetTime(resets);
  if (!at || at <= now) return "";
  const min = Math.ceil((at - now) / 60_000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return d > 0 ? Tn(d, "in {} day", "in {} days") : h > 0 ? T`in ${h}h ${min % 60}m` : T`in ${min}m`;
}

import { watchUpdates, updateButton } from "./updates.js";

/** One line: what's left of each plan, and Herdr's settings. Click for the full breakdown. */
export class Foot {
  constructor(cx) {
    if (!checking()) watchUpdates(cx);
    this.data = checking() ? SAMPLE : null;
    this.engine = new Engine(cx, ["usage"], (_topic, d) => { this.data = d; });
  }
  schedule(cx) {
    const at = store.autoLimits() && nextReset(this.data);
    if (!at) { this.alarm = null; return; }
    if (at === this.alarm) return;
    this.alarm = at;
    cx.spawn(async cx => {
      await cx.sleep(Math.max(1, at - Date.now()));
      if (store.autoLimits() && nextReset(this.data) === at) this.refresh(cx);
    });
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
  render(t, cx) {
    this.schedule(cx);
    const now = Date.now();
    const item = id => {
      const l = limitsOf(this.data?.[id]);
      const about = [nameOf(id), ...l.all.map(w => T`${w.name}: ${Math.max(0, Math.round(100 - w.percent))}% left${until(w.resets, now) && T`, resets ${until(w.resets, now)}`}`)];
      if (l.error) about.push(T`Not updated: ${l.error}`);
      if (this.data?.[id]?.at) about.push(T`Updated: ${ago(this.data[id].at, now)}`);
      const color = l.left === null || l.error ? t.dim : l.left <= 10 ? t.blocked : l.left <= 25 ? t.working : t.muted;
      return h_flex().id(`limit-${id}`).gap(5).items_center().tooltip(about.join("\n"))
        .child(programIcon(t, { agent: id }, 13)).child(div().text_color(color).child(l.left === null ? "–" : `${l.left}%`));
    };
    const narrow = this.narrow;
    return measured(h_flex().id("kit-foot").size_full().px(narrow ? 4 : 8).items_center(),
      ({ w }, cx) => { if (this.narrow !== (w < 268)) { this.narrow = w < 268; cx.notify(); } })
      .border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
      .child(h_flex().id("kit-limits").h(26).px(narrow ? 2 : 8).gap(narrow ? 6 : 11).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { store.openLimits(); this.refresh(cx); })
        .when(!narrow, el => el.child(T("Left"))).child(item("claude")).child(item("codex"))
        .when(Boolean(this.busy), el => el.child(spinner(12))))
      .child(div().flex_1())
      .child(iconButton(t, "kit-mobile", "phone", T("Mobile access"), store.openMobile, 16))
      .child(updateButton(t))
      .child(iconButton(t, "kit-settings", "settings", T("Settings"), () => run("app.settings"), 15));
  }
}

export class Limits {
  constructor(cx) {
    this.days = weekOf(Date.now());
    this.engine = new Engine(cx, ["usage"], (_, data) => { this.data = data; });
  }
  render(t, cx) {
    if (this.engine.ws && !this.asked) {
      this.asked = true;
      cx.spawn(async cx => {
        const days = this.days.map(d => d.toISOString().slice(0, 19));
        try { this.week = await this.engine.call("usage.week", { days, since: +this.days[0] }); }
        catch { this.failed = true; }
        cx.notify();
      });
    }
    const peak = Math.max(1, ...Object.values(this.week ?? {}).flat());
    const row = () => h_flex().items_center().gap(7).h(24).flex_none();
    const stretch = () => div().flex_1().min_w(0).truncate();
    const plan = id => {
      const { all, error } = limitsOf(this.data?.[id]), counts = this.week?.[id];
      return v_flex().gap(2).flex_none()
        .child(row().child(programIcon(t, { agent: id }, 15)).child(stretch().text_color(t.foreground).child(nameOf(id)))
          .child(all.length ? T("Resets") : "–"))
        .children(all.map(w => {
          const at = resetTime(w.resets), d = new Date(at), two = n => String(n).padStart(2, "0");
          const when = at ? `${day(d)}  ${two(d.getHours())}:${two(d.getMinutes())}` : "–";
          return row().child(stretch().child(w.name)).child(div().w(50).text_color(t.foreground).child(`${Math.max(0, Math.round(100 - w.percent))}%`)).child(div().w(112).text_right().child(when));
        }))
        .when(Boolean(error), el => el.child(row().id("problem-" + id).tooltip(error).text_color(t.blocked).child(T("Limits unavailable"))))
        .child(row().mt(3).child(stretch().child(T("Tokens · 7 days"))).child(counts ? grouped(counts.reduce((a, b) => a + b, 0)) : this.failed ? T("Unavailable##tokens") : "…"))
        .when(Boolean(counts), el => el.child(h_flex().w_full().justify_center().children(counts.map((n, i) => {
          const d = this.days[i], label = T`${day(d)} · Tokens: ${grouped(n)}`;
          return v_flex().id(`tokens-${id}-${i}`).w(17).gap(3).items_center().tooltip(label).accessibility_label(label)
            .child(div().size(14).rounded(2).bg(n ? t.ansi2 : t.border).opacity(n ? 0.25 + 0.75 * Math.sqrt(n / peak) : 1))
            .child(div().text_size(10).child(String(d.getDate())));
        }))));
    };
    const auto = store.autoLimits();
    return v_flex().w_full().p(12).gap(10).rounded(8).bg(t.popover).text_color(t.muted).text_size(12)
      .child(plan("claude")).child(div().h(1).bg(t.border)).child(plan("codex"))
      .child(row().id("kit-auto-limits").mt(3).rounded(5).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { store.toggleLimits(); cx.notify(); })
        .child(div().size(16).rounded(4).border_1().border_color(t.border).when(auto, el => el.child(icon("check", 14).text_color(t.foreground))))
        .child(T("At 0%, refresh when the limit resets")));
  }
}
