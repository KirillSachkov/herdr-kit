import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, layout, run, settings, window } from "herdr";
import { Engine } from "./engine.js";
import { ago, base, limitsOf } from "./model.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const c of node?.children ?? []) { const f = find(c, id); if (f) return f; }
  return null;
}

/** The thread on screen and the two panels beside it, in place of a tab strip. */
export class Bar {
  constructor(cx) {
    this.sessions = [];
    this.engine = new Engine(cx, ["sessions"], (_topic, d) => { this.sessions = d; this.projects.learn(d); });
    this.projects = new store.Projects(this.engine);
  }
  render(t) {
    const root = layout(), sidebar = find(root, "sidebar"), panel = find(root, "panel"), body = find(root, "panel-body"), w = window();
    const all = store.threads(this.sessions, this.projects).filter(r => r.active);
    const r = all.find(r => r.focused) ?? all[0];
    const open = panel && !panel.hidden ? body?.active : null;
    const lights = sidebar?.hidden && w?.platform === "macos" && !w.fullscreen ? (12 + 64) / settings().zoom : 0;
    const toggle = (id, glyph, label) => h_flex().id(`kit-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
      .text_color(open === id ? t.foreground : t.muted).when(open === id, el => el.bg(t.selected)).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => {
        if (open === id) return run("layout.hide", { id: "panel" });
        run("layout.select", { stack: "panel-body", child: id });
        run("layout.show", { id: "panel" });
      })
      .child(icon(glyph, 14)).child(label);
    return h_flex().size_full().pt(4).pl(12 + lights).pr(8).gap(6).items_center()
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

export class Limits {
  constructor(cx) {
    this.data = checking() ? SAMPLE : null;
    this.engine = new Engine(cx, ["usage"], (_topic, d) => { this.data = d; });
  }
  render(t) {
    const now = Date.now();
    const cell = w => {
      const p = w ? Math.min(100, Math.round(w.percent)) : null;
      const color = p >= 90 ? t.blocked : p >= 75 ? t.working : t.muted;
      return h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().flex_1().min_w(0).h(4).rounded(2).bg(t.selected).overflow_hidden().when(p !== null, el => el.child(div().h_full().w(`${Math.max(p, 2)}%`).rounded(2).bg(color))))
        .child(div().w(30).flex_none().text_right().child(p === null ? "–" : `${p}%`));
    };
    const line = (id, name) => {
      const l = limitsOf(this.data?.[id]);
      const about = l.all.map(w => `${w.name}: ${Math.round(w.percent)}%${w.resets ? `, сброс ${until(w.resets, now)}` : ""}`);
      if (l.error) about.push(`Не обновилось: ${l.error}`);
      const at = this.data?.[id]?.at;
      if (at) about.push(`Обновлено: ${ago(at, now)}`);
      return h_flex().id(`limit-${id}`).h(19).gap(10).items_center().tooltip(about.join("\n") || "Загружаю…")
        .child(div().w(42).flex_none().text_color(l.error ? t.dim : t.muted).child(name)).child(cell(l.short)).child(cell(l.week));
    };
    return v_flex().size_full().px(16).pt(8).text_size(11.5).text_color(t.dim).border_t(1).border_color(t.border)
      .child(h_flex().h(17).gap(10).items_center().child(div().w(42).flex_none()).child(div().flex_1().child("5 часов")).child(div().flex_1().child("Неделя")))
      .child(line("claude", "Claude")).child(line("codex", "Codex"));
  }
}
