// How the sidebar looks and what everything is set in: a small window of choices, each seen at once behind it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { props } from "herdr";
import { LOOK, LOOKS, lookId } from "./model.js";
import { codes, FACES, font, setFont, terminalFont } from "./font.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

const hasProjects = l => l.list !== "threads", under = l => l.list === "split" || l.list === "projects", nests = l => under(l) && l.under !== "none", folds = l => under(l) && l.under === "threads", hasThreads = l => l.list !== "projects", split = l => l.list === "split";
/** Some threads stand in more than one line: there's room for what they say. */
const tall = l => hasThreads(l) && l.row !== "line" || nests(l) && l.nest !== "line";
// [title, rows of [setting, label, choices, when it does anything]]. The first part is always there, the others unfold.
const PARTS = [
  [null, [
    ["list", "Вид", [["threads", "Треды"], ["projects", "Проекты"], ["both", "Вместе"], ["split", "Две части"]]],
    ["high", "Высота", [[0.85, "Низкая"], [1, "Средняя"], [1.2, "Высокая"]]],
    ["keep", "Тихие", [[1, "1 день"], [3, "3 дня"], [7, "Неделю"], [0, "Всегда"]], l => hasThreads(l) && !(split(l) && l.lower === "live")],
  ]],
  ["Треды", [
    ["own", "Сессии", [[true, "Только Herdr"], [false, "Все"]]],
    ["row", "Строка", [["line", "Одна"], ["two", "Две"], ["card", "Карточка"]], hasThreads],
    ["group", "Группы", [["status", "Статус"], ["time", "Время"], ["none", "Нет"]], hasThreads],
    ["calm", "Недавние", [["line", "Одна строка"], ["same", "Как все"]], tall],
    ["rest", "Сколько", [[3, "3"], [5, "5"], [10, "10"], [0, "Все"]], l => hasThreads(l) && l.group === "status"],
    ["lower", "Какие", [["live", "Активные"], ["all", "Все"]], split],
    // Under its project a thread needs no mark of it.
    ["icon", "Значок", [["agent", "Агент"], ["project", "Папка"], ["letters", "Буквы"], ["none", "Нет"]], hasThreads],
    ["icon", "Значок", [["agent", "Агент"], ["none", "Нет"]], l => !hasThreads(l)],
    ["step", "Ответ", [[true, "Виден"], [false, "Скрыт"]], tall],
    ["branch", "Ветка", [[true, "Видна"], [false, "Скрыта"]], tall],
  ]],
  ["Проекты", [
    ["mine", "Какие", [[true, "Мой список"], [false, "Все недавние"]], hasProjects],
    ["first", "Сверху", [["projects", "Проекты"], ["threads", "Треды"]], split],
    ["mark", "Метка", [["folder", "Папка"], ["letters", "Буквы"], ["none", "Нет"]], hasProjects],
    ["under", "Внутри", [["threads", "Треды"], ["trees", "Worktree"], ["none", "Ничего"]], split],
    ["under", "Внутри", [["threads", "Треды"], ["trees", "Worktree"]], l => l.list === "projects"],
    ["count", "Число", [[true, "Видно"], [false, "Скрыто"]], hasProjects],
    ["unfold", "Раскрыт", [["one", "Один"], ["many", "Несколько"]], folds],
    ["nest", "Тред", [["line", "Одна строка"], ["two", "Две"]], nests],
    ["few", "Тредов", [[3, "3"], [5, "5"], [10, "10"], [0, "Все"]], folds],
  ]],
];
const MIN = 0.85, MAX = 1.3, STEP = 0.05;

export class Look {
  constructor(cx) { this.focus = cx.focus_handle(); this.focus.focus(); this.tab = "list"; }
  render(t) {
    const tabs = h_flex().flex_none().gap(2).px(10).pt(9).children([["list", "Список"], ["fonts", "Шрифты"]].map(([id, name]) => h_flex().id(`kit-look-tab-${id}`).h(26).px(10).items_center().rounded(7).cursor_pointer().font_medium()
      .text_color(this.tab === id ? t.foreground : t.dim).when(this.tab === id, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.tab = id; cx.notify(); }).child(name)));
    return v_flex().id("kit-look").track_focus(this.focus).w_full().when(Boolean(props()?.tall), el => el.max_h(props().tall)).rounded(8).bg(t.popover).text_size(12.5).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { store.dismiss(); cx.stop_propagation(); } }).child(tabs).child(this.tab === "fonts" ? this.fonts(t) : this.list(t));
  }
  area(id) { return v_flex().id(id).w_full().min_h(0).px(12).pt(9).pb(8).overflow_y_scrollbar().mode("always"); }

  /** Every typeface is shown in itself. */
  fonts(t) {
    const now = font(), title = text => div().pt(6).pb(3).flex_none().text_size(11.5).text_color(t.dim).child(text);
    const row = (key, [family, name, about], shown = family) => h_flex().id(`kit-font-${key}-${family}`).w_full().h(34).px(9).gap(8).flex_none().items_center().rounded(8).cursor_pointer().hover(s => s.bg(t.hover)).when(now[key] === family, el => el.bg(t.selected))
      .on_click((_e, cx) => { setFont({ [key]: family }); cx.notify(); }).child(div().flex_1().min_w(0).truncate().font_family(shown).text_size(key === "ui" ? 14 : 13).child(name)).child(div().flex_none().text_size(11.5).text_color(t.dim).child(about));
    return this.area("kit-look-fonts").child(title("Интерфейс и ответы")).children(FACES.map(x => row("ui", x)))
      .child(title("Код")).child(row("code", [null, "Как в терминале", terminalFont()], terminalFont())).children(codes().map(x => row("code", x)));
  }
  list(t) {
    const l = { ...store.look() }, now = lookId(l), set = x => (_e, cx) => { store.setLook(x); cx.notify(); };
    const size = d => () => store.setLook({ scale: Math.round(Math.min(MAX, Math.max(MIN, l.scale + d)) * 100) / 100 });
    const row = (label, more) => h_flex().w_full().h(30).flex_none().items_center().child(div().w(66).flex_none().text_color(t.muted).child(label)).child(more);
    const choice = (id, items) => h_flex().flex_1().min_w(0).p(2).gap(1).rounded(8).bg(t.hover).children(items.map(([v, name]) => h_flex().id(`kit-look-${id}-${v}`).flex_auto().h(22).items_center().justify_center().rounded(6).cursor_pointer().text_size(12)
      .text_color(l[id] === v ? t.foreground : t.dim).when(l[id] === v, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)).on_click(set({ [id]: v })).child(name)));
    // In a list of projects these two marks of a thread are the same as the agent's.
    if (l.list === "projects" && l.icon !== "none") l.icon = "agent";
    const on = (id, name, about, picked, run) => h_flex().id(`kit-preset-${id}`).h(26).px(10).items_center().rounded(8).border_1().border_color(picked ? t.input : t.border).text_color(picked ? t.foreground : t.muted).when(picked, el => el.bg(t.selected)).tooltip(about)
      .when(Boolean(run), el => el.cursor_pointer().hover(s => s.text_color(t.foreground)).on_click(run)).child(name);
    const parts = PARTS.map(([title, rows]) => [title, rows.filter(([, , , when]) => !when || when(l))]).filter(([title, rows]) => rows.length && (!title || this.more));
    return this.area("kit-look-list")
      .child(h_flex().w_full().flex_wrap().gap(5).pb(4).children([...LOOKS.map(({ id, name, about, ...x }) => on(id, name, about, id === now, set(x))), ...(now ? [] : [on("own", "Свой", "Собран из настроек ниже", true, null)])]))
      .child(div().pt(2).pb(4).flex_none().text_size(12).text_color(t.dim).child(LOOKS.find(x => x.id === now)?.about ?? "Свой вид из настроек ниже"))
      .children(parts.flatMap(([title, rows]) => [...(title ? [div().pt(8).pb(3).flex_none().text_size(11.5).text_color(t.dim).child(title)] : []), ...rows.map(([id, label, items]) => row(label, choice(id, items)))]))
      .child(h_flex().id("kit-look-all").h(28).mt(4).gap(5).flex_none().items_center().cursor_pointer().text_color(t.dim).hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.more = !this.more; cx.notify(); }).child(this.more ? "Меньше настроек" : "Все настройки").child(icon(this.more ? "chevron-down" : "chevron-right", 11)))
      .child(h_flex().w_full().h(34).mt(7).pt(4).flex_none().items_center().border_t(1).border_color(t.border).child(div().w(62).flex_none().text_color(t.muted).child("Размер")).child(iconButton(t, "kit-look-less", "minus", "Мельче", size(-STEP), 13)).child(div().w(44).text_center().child(`${Math.round(l.scale * 100)}%`)).child(iconButton(t, "kit-look-more", "plus", "Крупнее", size(STEP), 13))
        .child(div().flex_1()).child(h_flex().id("kit-look-reset").h(26).px(8).gap(6).items_center().rounded(7).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { store.setLook(LOOK); cx.notify(); }).child(icon("undo", 12)).child("Сбросить")));
  }
}
