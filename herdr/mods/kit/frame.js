import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, nextCommand, panes, playSound, run, settings, window } from "herdr";
import { Engine } from "./engine.js";
import { ago, base, lastAway, limitsOf } from "./model.js";
import { toggle as measure } from "./perf.js";
import * as store from "./store.js";
import { icon, iconButton, programIcon, spinner } from "./ui.js";

/** The thread on screen and the two panels beside it, in place of a tab strip. */
export class Bar {
  constructor(cx) {
    this.sessions = []; this.chats = [];
    this.engine = new Engine(cx, ["sessions", "chats"], (topic, d) => { if (topic === "chats") this.told(d); else { this.sessions = d; this.projects.learn(d); } });
    this.projects = new store.Projects(this.engine);
    // For keys.json and `herdr-app do`. The bar listens: it's on screen whatever else is hidden.
    if (!checking()) cx.spawn(async cx => {
      const commands = {
        search: store.openSearch, new: () => store.openNew(), file: store.findFile,
        mode: () => { const l = ["split", "both", "threads", "projects"]; store.setLook({ list: l[(l.indexOf(store.look().list) + 1) % l.length] }); },
        archive: () => { const r = store.threads(this.sessions, this.projects, this.chats).find(r => r.active && r.kind === "past" && r.key); if (r && r.status !== "working") store.putAway(r, this.engine); },
        // Like a closed tab of a browser: the last one put away comes back, open.
        reopen: () => { const r = lastAway(store.threads(this.sessions, this.projects, this.chats), store.closed()); if (r) store.reopen(r); },
        perf: measure,
        files: () => this.toggle("files"), changes: () => this.toggle("changes"),
        do: async () => {
          const { what, row: r } = store.pleased() ?? {};
          try {
            if (what === "rename") store.openRename(r);
            else if (what === "terminal") await this.toTerminal(r);
            else if (what === "chat") { store.openThread({ ...r, kind: "past" }); run("pane.close", { pane: r.pane }); }
          } catch (e) { store.say("Не получилось", String(e.message ?? e)); }
        },
        paste: async () => {
          const { pane, at } = store.pasteTo() ?? {};
          if (!pane || Date.now() - at > 3000) return;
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
        try { await commands[c]?.(); } catch (e) { store.say("Не получилось", String(e?.message ?? e)); }
        cx.notify();
      }
    });
  }
  /** The chat lets go of the conversation, and a terminal goes on with it. */
  async toTerminal(r) {
    const session = r.chat ? (await this.engine.call("chat.release", { chat: r.chat })).session : r.session;
    store.start(r.project, session ? store.RESUME[r.agent](session) : store.NEW[r.agent], r.cwd, this.projects.of);
  }
  /** A chat finished or waits while the person looks elsewhere: the same sounds Herdr has for terminals. */
  told(chats) {
    const now = store.chatShown() && window()?.active !== false ? store.opened().chat : null;
    for (const c of chats) {
      const was = this.chats.find(x => x.id === c.id)?.status;
      if (was && was !== c.status && c.id !== now && (c.status === "blocked" || c.status === "idle" && was === "working")) playSound(c.status === "blocked" ? "blocked" : "done");
    }
    this.chats = chats;
  }
  /** Something else brought a terminal up (a notification, a key): show it. Closing one changes nothing here. */
  follow() {
    const here = panes(), on = here.find(p => p.focused)?.pane ?? null, was = this.pane;
    this.pane = on;
    if (!here.length) { if (!store.chatShown() && this.engine.ws) store.openNew(); }
    else if (store.chatShown() && was !== undefined && on && on !== was && (was === null || here.some(p => p.pane === was))) store.showTerminals();
  }
  toggle(id) {
    if (store.panelShown() === id) store.hidePanel();
    else store.showPanel(id, id === "changes" || store.fileOpen());
  }
  render(t) {
    const sidebar = store.node("sidebar"), w = window();
    this.follow();
    const all = store.threads(this.sessions, this.projects, this.chats).filter(r => r.active);
    const o = store.chatShown() ? store.opened() : null;
    const r = o?.new ? { title: "Новый тред", project: store.draft().project } : all.find(r => r.focused) ?? all[0] ?? (o && { ...o, kind: "past", title: o.title || "Новый тред" });
    const open = store.panelShown();
    const lights = sidebar?.hidden && w?.platform === "macos" && !w.fullscreen ? (12 + 64) / settings().zoom : 0;
    const toggle = (id, glyph, label) => h_flex().id(`kit-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
      .text_color(open === id ? t.foreground : t.muted).when(open === id, el => el.bg(t.selected)).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => this.toggle(id))
      .child(icon(glyph, 14)).child(label);
    return h_flex().id("kit-bar").size_full().pt(4).pl(12 + lights).pr(8).gap(6).items_center()
      // Every part of the window hears of it: told once the edge stands still.
      .on_size_change((s, cx) => { const w = this.room = Math.round(s.width / (settings().zoom || 1)); cx.timer.after(120, () => { if (this.room === w) store.setRoom(w); }); })
      .when(Boolean(sidebar?.hidden), el => el.child(iconButton(t, "kit-sidebar", "sidebar", "Показать боковую панель", () => {
        run("layout.show", { id: "sidebar" });
        run("layout.hide", { id: "sheet-left-margin" });
      }, 15)))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center().text_size(13)
        .when(Boolean(r), el => el
          .children(r.project ? [div().flex_none().max_w(200).truncate().text_color(t.muted).child(base(r.project)), div().flex_none().text_color(t.dim).child("/")] : [])
          .child(div().min_w(0).truncate().text_color(t.foreground).child(r.title))
          .children([
            o?.new && r.project && iconButton(t, "kit-in-terminal", "terminal", `${NAMES[store.lastAgent()]} в терминале`, () => { const d = store.draft(); store.start(d.project, store.NEW[store.lastAgent()], d.tree && d.tree !== "new" ? d.tree : d.project, this.projects.of); }),
            r.kind === "past" && r.session && !r.elsewhere && iconButton(t, "kit-to-terminal", "terminal", "Продолжить в терминале", () => store.please("terminal", r)),
            r.kind === "agent" && r.session && r.status !== "working" && iconButton(t, "kit-to-chat", "comment", "Открыть в чате", () => store.please("chat", r)),
          ].filter(Boolean))))
      .child(toggle("files", "files", "Файлы"))
      .child(toggle("changes", "git-compare", "Изменения"));
  }
}

const SAMPLE = { claude: { windows: [{ name: "5 ч", percent: 42, resets: 1 }, { name: "Неделя", percent: 91, resets: null }] }, codex: { windows: [], error: "нет" } };
const plural = (n, one, few, many) => { const a = n % 100, b = n % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many; };
function until(resets, now) {
  const at = typeof resets === "string" ? Date.parse(resets) : resets;
  if (!at || at <= now) return "";
  const min = Math.ceil((at - now) / 60_000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return d > 0 ? `через ${d} ${plural(d, "день", "дня", "дней")}` : h > 0 ? `через ${h} ч ${min % 60} мин` : `через ${min} мин`;
}

const NAMES = { claude: "Claude", codex: "Codex" };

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
      const about = [NAMES[id], ...l.all.map(w => `${w.name}: осталось ${Math.max(0, Math.round(100 - w.percent))}%${until(w.resets, now) && `, сброс ${until(w.resets, now)}`}`)];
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
