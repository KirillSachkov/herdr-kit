// How the sidebar looks and what everything is set in: a small window of choices, each seen at once behind it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { props } from "herdr";
import { LOOK, LOOKS, lookId } from "./model.js";
import { codes, FACES, font, setFont, terminalFont } from "./font.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

const hasProjects = l => l.list !== "threads", under = l => l.list === "split" || l.list === "projects", nests = l => under(l) && l.under !== "none", folds = l => under(l) && l.under === "threads", hasThreads = l => l.list !== "projects", split = l => l.list === "split";
// [title, when it matters, rows of [setting, label, choices, when]]
const PARTS = [
  ["Что в списке", () => true, [
    ["own", "Сессии", [[true, "Только Herdr"], [false, "Все"]]],
    ["mine", "Проекты", [[true, "Мой список"], [false, "Все недавние"]], hasProjects],
    ["keep", "Тихие", [[1, "1 день"], [3, "3 дня"], [7, "Неделю"], [0, "Всегда"]], hasThreads],
  ]],
  ["Список", () => true, [
    ["list", "Вид", [["split", "Две части"], ["both", "Вместе"], ["threads", "Треды"], ["projects", "Проекты"]]],
    ["first", "Сверху", [["projects", "Проекты"], ["threads", "Треды"]], split],
    ["high", "Высота", [[0.85, "Низкая"], [1, "Средняя"], [1.2, "Высокая"]]],
    ["icon", "Значок", [["agent", "Агент"], ["project", "Папка"], ["letters", "Буквы"], ["none", "Нет"]]],
    ["calm", "Недавние", [["line", "Одна строка"], ["same", "Как все"]], l => (l.list === "projects" ? l.nest : l.row) !== "line"],
    ["step", "Ответ", [[true, "Виден"], [false, "Скрыт"]]],
    ["branch", "Ветка", [[true, "Видна"], [false, "Скрыта"]]],
  ]],
  ["Проекты", hasProjects, [
    ["mark", "Метка", [["folder", "Папка"], ["letters", "Буквы"], ["none", "Нет"]]],
    ["under", "Внутри", [["threads", "Треды"], ["trees", "Worktree"], ["none", "Ничего"]], split],
    ["under", "Внутри", [["threads", "Треды"], ["trees", "Worktree"]], l => l.list === "projects"],
    ["count", "Число", [[true, "Видно"], [false, "Скрыто"]]],
    ["unfold", "Раскрыт", [["one", "Один"], ["many", "Несколько"]], folds],
    ["nest", "Тред", [["line", "Одна строка"], ["two", "Две"]], nests],
    ["few", "Тредов", [[3, "3"], [5, "5"], [10, "10"], [0, "Все"]], folds],
  ]],
  ["Треды", hasThreads, [
    ["lower", "Какие", [["live", "Активные"], ["all", "Все"]], split],
    ["row", "Строка", [["line", "Одна"], ["two", "Две"], ["card", "Карточка"]]],
    ["rest", "Сколько", [[3, "3"], [5, "5"], [10, "10"], [0, "Все"]], l => l.group === "status"],
    ["group", "Группы", [["status", "Статус"], ["time", "Время"], ["none", "Нет"]]],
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
    const l = store.look(), now = lookId(l), set = x => (_e, cx) => { store.setLook(x); cx.notify(); };
    const size = d => () => store.setLook({ scale: Math.round(Math.min(MAX, Math.max(MIN, l.scale + d)) * 100) / 100 });
    const row = (label, more) => h_flex().w_full().h(30).flex_none().items_center().child(div().w(66).flex_none().text_color(t.muted).child(label)).child(more);
    const choice = (id, items) => h_flex().flex_1().min_w(0).p(2).gap(1).rounded(8).bg(t.hover).children(items.map(([v, name]) => h_flex().id(`kit-look-${id}-${v}`).flex_auto().h(22).items_center().justify_center().rounded(6).cursor_pointer().text_size(12)
      .text_color(l[id] === v ? t.foreground : t.dim).when(l[id] === v, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)).on_click(set({ [id]: v })).child(name)));
    return this.area("kit-look-list")
      .child(h_flex().w_full().flex_wrap().gap(5).pb(4).children(LOOKS.map(({ id, name, about, ...x }) => h_flex().id(`kit-preset-${id}`).h(26).px(10).items_center().rounded(8).border_1().cursor_pointer()
        .border_color(id === now ? t.input : t.border).text_color(id === now ? t.foreground : t.muted).when(id === now, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)).tooltip(about).on_click(set(x)).child(name))))
      .children(LOOKS.filter(x => x.id === now).map(x => div().pt(2).flex_none().text_size(12).text_color(t.dim).child(x.about)))
      .children(PARTS.filter(([, when]) => when(l)).flatMap(([title, , rows]) => [div().pt(8).pb(3).flex_none().text_size(11.5).text_color(t.dim).child(title), ...rows.filter(([, , , when]) => !when || when(l)).map(([id, label, items]) => row(label, choice(id, items)))]))
      .child(h_flex().w_full().h(34).mt(7).pt(4).flex_none().items_center().border_t(1).border_color(t.border).child(div().w(62).flex_none().text_color(t.muted).child("Размер")).child(iconButton(t, "kit-look-less", "minus", "Мельче", size(-STEP), 13)).child(div().w(44).text_center().child(`${Math.round(l.scale * 100)}%`)).child(iconButton(t, "kit-look-more", "plus", "Крупнее", size(STEP), 13))
        .child(div().flex_1()).child(h_flex().id("kit-look-reset").h(26).px(8).gap(6).items_center().rounded(7).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { store.setLook(LOOK); cx.notify(); }).child(icon("undo", 12)).child("Сбросить")));
  }
}
