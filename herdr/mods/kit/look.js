// How the sidebar looks: a small window of choices, each seen at once in the list behind it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { LOOKS, lookId } from "./model.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

const ROWS = [
  ["list", "Список", [["both", "Вместе"], ["threads", "Треды"], ["projects", "Проекты"]]],
  ["row", "Строка", [["line", "Одна"], ["two", "Две"], ["card", "Карточка"]]],
  ["icon", "Значок", [["agent", "Агент"], ["project", "Проект"], ["none", "Нет"]]],
  ["group", "Группы", [["status", "Статус"], ["time", "Время"], ["none", "Нет"]]],
  ["branch", "Ветка", [[true, "Видна"], [false, "Скрыта"]]],
  ["keep", "В архив", [[1, "1 дн"], [3, "3 дн"], [7, "7 дн"], [0, "Нет"]]],
];
const MIN = 0.85, MAX = 1.3, STEP = 0.05;

export class Look {
  constructor(cx) { this.focus = cx.focus_handle(); this.focus.focus(); }
  render(t) {
    const l = store.look(), now = lookId(l), set = x => (_e, cx) => { store.setLook(x); cx.notify(); };
    const size = d => () => store.setLook({ scale: Math.round(Math.min(MAX, Math.max(MIN, l.scale + d)) * 100) / 100 });
    const row = (label, more) => h_flex().w_full().h(34).flex_none().items_center().child(div().w(66).flex_none().text_color(t.muted).child(label)).child(more);
    const choice = (id, items) => h_flex().flex_1().min_w(0).p(2).gap(1).rounded(8).bg(t.hover).children(items.map(([v, name]) => h_flex().id(`kit-look-${id}-${v}`).flex_1().h(24).items_center().justify_center().rounded(6).cursor_pointer().text_size(12.5)
      .text_color(l[id] === v ? t.foreground : t.dim).when(l[id] === v, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)).on_click(set({ [id]: v })).child(name)));
    return v_flex().id("kit-look").track_focus(this.focus).w_full().px(12).pt(11).pb(9).bg(t.popover).text_size(13).text_color(t.foreground).on_key_down((e, cx) => { if (e.key === "escape") { store.dismiss(); cx.stop_propagation(); } })
      .child(h_flex().w_full().flex_wrap().gap(5).pb(9).mb(5).border_b(1).border_color(t.border).children(LOOKS.map(({ id, name, ...x }) => h_flex().id(`kit-preset-${id}`).h(27).px(10).items_center().rounded(8).border_1().cursor_pointer().text_size(12.5)
        .border_color(id === now ? t.input : t.border).text_color(id === now ? t.foreground : t.muted).when(id === now, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)).on_click(set(x)).child(name))))
      .children(ROWS.filter(([id]) => l.list !== "projects" || !["row", "group", "keep"].includes(id)).map(([id, label, items]) => row(label, choice(id, items))))
      .child(row("Размер", h_flex().flex_1().gap(2).items_center().child(iconButton(t, "kit-look-less", "minus", "Мельче", size(-STEP), 13)).child(div().w(44).text_center().child(`${Math.round(l.scale * 100)}%`)).child(iconButton(t, "kit-look-more", "plus", "Крупнее", size(STEP), 13))
        .child(div().flex_1()).child(h_flex().id("kit-look-reset").h(26).px(8).gap(6).items_center().rounded(7).cursor_pointer().text_size(12.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { store.resetLook(); cx.notify(); }).child(icon("undo", 12)).child("Сбросить"))));
  }
}
