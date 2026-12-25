// How the sidebar looks and what everything is set in: a small window of choices, each seen at once behind it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, props } from "herdr";
import { BIN } from "./engine.js";
import { T } from "./lang.js";
import { LOOK, LOOKS, lookId } from "./model.js";
import { codes, FACES, font, setFont, terminalFont } from "./font.js";
import { tip } from "./keys.js";
import { known } from "./known.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

const hasProjects = l => l.list !== "threads", under = l => l.list === "split" || l.list === "projects", nests = l => under(l) && l.under !== "none", folds = l => under(l) && l.under === "threads", hasThreads = l => l.list !== "projects", split = l => l.list === "split";
/** Some threads stand in more than one line: there's room for what they say. */
const tall = l => hasThreads(l) && l.row !== "line" || nests(l) && l.nest !== "line";
// [title, rows of [setting, label, choices, when it does anything, what the label means]]. The first part is always there, the others unfold.
const PARTS = [
  [null, [
    ["list", T("List##look"), [["threads", T("Threads")], ["projects", T("Projects")], ["both", T("Both")], ["split", T("Two parts")]]],
    ["high", T("Height"), [[0.85, T("Low##height")], [1, T("Medium")], [1.2, T("High##height")]]],
  ]],
  [T("Threads"), [
    ["row", T("Row"), [["line", T("One##line")], ["two", T("Two##line")], ["card", T("Card")]], hasThreads],
    ["group", T("Groups"), [["none", T("None")], ["status", T("Status")], ["time", T("Time")]], hasThreads],
    ["calm", T("Idle"), [["same", T("Like the rest")], ["line", T("One line")]], tall, T("Threads where nothing goes on and nothing waits for you")],
    ["lower", T("Which"), [["live", T("Active")], ["all", T("All")]], split],
    // Under its project a thread needs no mark of it.
    ["icon", T("Icon"), [["agent", T("Agent")], ["project", T("Folder")], ["letters", T("Letters")], ["none", T("None")]], hasThreads],
    ["icon", T("Icon"), [["agent", T("Agent")], ["none", T("None")]], l => !hasThreads(l)],
    ["step", T("Answer"), [[true, T("Shown")], [false, T("Hidden")]], tall],
    ["branch", T("Branch"), [[true, T("Shown##branch")], [false, T("Hidden##branch")]], tall],
  ]],
  [T("Projects"), [
    ["mine", T("Which"), [[true, T("My list")], [false, T("All recent")]], hasProjects],
    ["first", T("On top"), [["projects", T("Projects")], ["threads", T("Threads")]], split],
    ["mark", T("Mark"), [["folder", T("Folder")], ["letters", T("Letters")], ["none", T("None")]], hasProjects],
    ["under", T("Inside"), [["threads", T("Threads")], ["trees", "Worktree"], ["none", T("Nothing##inside")]], split],
    ["under", T("Inside"), [["threads", T("Threads")], ["trees", "Worktree"]], l => l.list === "projects"],
    ["count", T("Count"), [[true, T("Shown##count")], [false, T("Hidden##count")]], hasProjects],
    ["unfold", T("Unfold"), [["one", T("One##project")], ["many", T("Several")]], folds],
    ["nest", T("Thread"), [["line", T("One line")], ["two", T("Two##line")]], nests],
    ["few", T("Threads##many"), [[3, "3"], [5, "5"], [10, "10"], [0, T("All")]], folds],
  ]],
];
const MIN = 0.85, MAX = 1.3, STEP = 0.05;

export class Look {
  constructor(cx) { this.focus = cx.focus_handle(); this.focus.focus(); this.tab = known().tab ?? "list"; known().tab = null; this.speech = null; this.trouble = null; if (this.tab === "speech") this.speak(cx); }
  render(t) {
    const tabs = h_flex().flex_none().gap(2).px(10).pt(9).children([["list", T("List")], ["fonts", T("Fonts")], ["speech", T("Language")]].map(([id, name]) => h_flex().id(`kit-look-tab-${id}`).h(26).px(10).items_center().rounded(7).cursor_pointer().font_medium()
      .text_color(this.tab === id ? t.foreground : t.dim).when(this.tab === id, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.tab = id; if (id === "speech" && !this.speech) this.speak(cx); cx.notify(); }).child(name)))
      .child(div().flex_1()).child(h_flex().id("kit-look-keys").h(26).px(8).items_center().rounded(7).cursor_pointer().text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip(tip(T("Keyboard shortcuts"), "keys")).on_click(() => { store.dismiss(); store.openKeys(); }).child(T("Keys")));
    return v_flex().id("kit-look").track_focus(this.focus).w_full().when(Boolean(props()?.tall), el => el.max_h(props().tall)).rounded(8).bg(t.popover).text_size(12.5).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { store.dismiss(); cx.stop_propagation(); } }).child(tabs).child(this.tab === "fonts" ? this.fonts(t) : this.tab === "speech" ? this.languages(t) : this.list(t));
  }
  area(id) { return v_flex().id(id).w_full().min_h(0).px(12).pt(9).pb(8).overflow_y_scrollbar().mode("always"); }

  /** What is chosen, or a new choice. It's one for the window and the engine, so the engine's program keeps it: it writes it into the mod, and Herdr loads the mod anew. */
  speak(cx, to) {
    // The window is loaded anew after it, and this one with it: it comes back to where it was.
    if (to) { this.speech = to; known().tab = "speech"; }
    cx.spawn(async cx => {
      try { const r = await exec(BIN, ["lang", ...(to ? [to] : [])], { timeout: 10_000 }); if (r.code !== 0) throw new Error(r.stderr.trim()); this.speech = r.stdout.includes("auto") ? "auto" : r.stdout.trim(); this.trouble = null; }
      catch (e) { this.trouble = String(e.message ?? e); }
      cx.notify();
    });
  }
  /** Each in its own words: who can't read this one finds the other. */
  languages(t) {
    return this.area("kit-look-speech").children([["auto", T("Same as the system")], ["en", "English"], ["ru", "Русский"]].map(([id, name]) => h_flex().id(`kit-speech-${id}`).w_full().h(34).px(9).flex_none().items_center().rounded(8).cursor_pointer().hover(s => s.bg(t.hover)).when(this.speech === id, el => el.bg(t.selected))
      .on_click((_e, cx) => { this.speak(cx, id); cx.notify(); }).child(name)))
      .child(div().pt(6).px(9).flex_none().text_size(11.5).text_color(this.trouble ? t.blocked : t.dim).child(this.trouble ?? T("What agents have already done stays in the language it was written in")));
  }

  /** Every typeface is shown in itself. */
  fonts(t) {
    const now = font(), title = text => div().pt(6).pb(3).flex_none().text_size(11.5).text_color(t.dim).child(text);
    const row = (key, [family, name, about], shown = family) => h_flex().id(`kit-font-${key}-${family}`).w_full().h(34).px(9).gap(8).flex_none().items_center().rounded(8).cursor_pointer().hover(s => s.bg(t.hover)).when(now[key] === family, el => el.bg(t.selected))
      .on_click((_e, cx) => { setFont({ [key]: family }); cx.notify(); }).child(div().flex_1().min_w(0).truncate().font_family(shown).text_size(key === "ui" ? 14 : 13).child(name)).child(div().flex_none().text_size(11.5).text_color(t.dim).child(about));
    return this.area("kit-look-fonts").child(title(T("Interface and answers"))).children(FACES.map(x => row("ui", x)))
      .child(title(T("Code"))).child(row("code", [null, T("Same as the terminal"), terminalFont()], terminalFont())).children(codes().map(x => row("code", x)));
  }
  list(t) {
    const l = { ...store.look() }, now = lookId(l), set = x => (_e, cx) => { store.setLook(x); cx.notify(); };
    const size = d => () => store.setLook({ scale: Math.round(Math.min(MAX, Math.max(MIN, l.scale + d)) * 100) / 100 });
    const row = (id, label, more, about) => h_flex().w_full().h(30).flex_none().items_center().child(div().id(`kit-look-of-${id}`).w(66).flex_none().text_color(t.muted).when(Boolean(about), el => el.tooltip(about)).child(label)).child(more);
    const choice = (id, items) => h_flex().flex_1().min_w(0).p(2).gap(1).rounded(8).bg(t.hover).children(items.map(([v, name]) => h_flex().id(`kit-look-${id}-${v}`).flex_auto().h(22).items_center().justify_center().rounded(6).cursor_pointer().text_size(12)
      .text_color(l[id] === v ? t.foreground : t.dim).when(l[id] === v, el => el.bg(t.selected)).hover(s => s.text_color(t.foreground)).on_click(set({ [id]: v })).child(name)));
    // In a list of projects these two marks of a thread are the same as the agent's.
    if (l.list === "projects" && l.icon !== "none") l.icon = "agent";
    const on = (id, name, about, picked, run) => h_flex().id(`kit-preset-${id}`).h(26).px(10).items_center().rounded(8).border_1().border_color(picked ? t.input : t.border).text_color(picked ? t.foreground : t.muted).when(picked, el => el.bg(t.selected)).tooltip(about)
      .when(Boolean(run), el => el.cursor_pointer().hover(s => s.text_color(t.foreground)).on_click(run)).child(name);
    const parts = PARTS.map(([title, rows]) => [title, rows.filter(([, , , when]) => !when || when(l))]).filter(([title, rows]) => rows.length && (!title || this.more));
    return this.area("kit-look-list")
      .child(h_flex().w_full().flex_wrap().gap(5).pb(4).children([...LOOKS.map(({ id, name, about, ...x }) => on(id, name, about, id === now, set(x))), ...(now ? [] : [on("own", T("Your own"), T("Made of the settings below"), true, null)])]))
      .child(div().pt(2).pb(4).flex_none().text_size(12).text_color(t.dim).child(LOOKS.find(x => x.id === now)?.about ?? T("A look of your own, made of the settings below")))
      .children(parts.flatMap(([title, rows]) => [...(title ? [div().pt(8).pb(3).flex_none().text_size(11.5).text_color(t.dim).child(title)] : []), ...rows.map(([id, label, items, , about]) => row(id, label, choice(id, items), about))]))
      .child(h_flex().id("kit-look-all").h(28).mt(4).gap(5).flex_none().items_center().cursor_pointer().text_color(t.dim).hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.more = !this.more; cx.notify(); }).child(this.more ? T("Fewer settings") : T("All settings")).child(icon(this.more ? "chevron-down" : "chevron-right", 11)))
      .child(h_flex().w_full().h(34).mt(7).pt(4).flex_none().items_center().border_t(1).border_color(t.border).child(div().w(62).flex_none().text_color(t.muted).child(T("Size"))).child(iconButton(t, "kit-look-less", "minus", T("Smaller"), size(-STEP), 13)).child(div().w(44).text_center().child(`${Math.round(l.scale * 100)}%`)).child(iconButton(t, "kit-look-more", "plus", T("Larger"), size(STEP), 13))
        .child(div().flex_1()).child(h_flex().id("kit-look-reset").h(26).px(8).gap(6).items_center().rounded(7).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { store.setLook(LOOK); cx.notify(); }).child(icon("undo", 12)).child(T("Reset"))));
  }
}
