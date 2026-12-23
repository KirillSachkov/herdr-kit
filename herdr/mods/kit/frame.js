import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, nextCommand, run, settings, window } from "herdr";
import { Engine } from "./engine.js";
import { ago, base, limitsOf } from "./model.js";
import * as store from "./store.js";
import { icon, iconButton, programIcon } from "./ui.js";

/** The thread on screen and the two panels beside it, in place of a tab strip. */
export class Bar {
  constructor(cx) {
    this.sessions = [];
    this.engine = new Engine(cx, ["sessions"], (_topic, d) => { this.sessions = d; this.projects.learn(d); });
    this.projects = new store.Projects(this.engine);
    // For keys.json and `herdr-app do`. The bar listens: it's on screen whatever else is hidden.
    if (!checking()) cx.spawn(async cx => {
      const commands = {
        search: store.openSearch, new: store.openNew, file: store.findFile,
        mode: () => store.setMode(store.mode() === "projects" ? "threads" : "projects"),
        files: () => this.toggle("files"), changes: () => this.toggle("changes"),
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
        await commands[c]?.();
        cx.notify();
      }
    });
  }
  toggle(id) {
    if (store.panelShown() === id) store.hidePanel();
    else store.showPanel(id, id === "changes" || store.fileOpen());
  }
  render(t) {
    const sidebar = store.node("sidebar"), w = window();
    const all = store.threads(this.sessions, this.projects).filter(r => r.active);
    const r = all.find(r => r.focused) ?? all[0];
    const open = store.panelShown();
    const lights = sidebar?.hidden && w?.platform === "macos" && !w.fullscreen ? (12 + 64) / settings().zoom : 0;
    const toggle = (id, glyph, label) => h_flex().id(`kit-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
      .text_color(open === id ? t.foreground : t.muted).when(open === id, el => el.bg(t.selected)).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => this.toggle(id))
      .child(icon(glyph, 14)).child(label);
    return h_flex().id("kit-bar").size_full().pt(4).pl(12 + lights).pr(8).gap(6).items_center()
      .on_size_change(s => store.setRoom(Math.round(s.width / (settings().zoom || 1))))
      .when(Boolean(sidebar?.hidden), el => el.child(iconButton(t, "kit-sidebar", "sidebar", "Показать боковую панель", () => {
        run("layout.show", { id: "sidebar" });
        run("layout.hide", { id: "sheet-left-margin" });
      }, 15)))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center().text_size(13)
        .when(Boolean(r), el => el
          .child(div().min_w(0).truncate().text_color(t.foreground).child(r.title))
          .child(div().flex_none().max_w(180).truncate().text_color(t.dim).child(base(r.project)))))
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
        .when(Boolean(this.busy), el => el.child(icon("spinner", 12).spin(900))))
      .child(div().flex_1())
      .child(iconButton(t, "kit-settings", "settings", "Настройки", () => run("app.settings"), 15));
  }
}
