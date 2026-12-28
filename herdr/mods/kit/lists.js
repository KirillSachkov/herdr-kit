import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { checking, run, setAgentOrder, window } from "herdr";
import { spaceDraft } from "./where.js";
import { Chats } from "./chats.js";
import { Engine } from "./engine.js";
import { Folders } from "./folders.js";
import { cap, holding, tip } from "./keys.js";
import { known } from "./known.js";
import { T } from "./lang.js";
import { ago, appName, badges, base, checkouts, closable, lively, loudest, saying, sections, tally, unfolded, usedOf, whereOf } from "./model.js";
import { measured, pointer, zoom } from "./size.js";
import * as store from "./store.js";
import { Motion } from "./motion.js";
import { wrong } from "./talk.js";
import { folder, icon, iconButton, mark, programIcon, tone } from "./ui.js";

const PAGE = 40;
// Beside the threads: the projects in use, the rest by a press.
const SOME = 6;
// However many have finished, those at work stay in sight.
const READY = 8;
const { openMenu: menu, openSearch } = store;
// `herdr-app check` has no engine: draw one of each row so it tests the drawing too.
const SAMPLE = [{ id: "a", agent: "claude", session: "a", title: "Example", project: "/a", cwd: "/a", updated: Date.now(), open: 2, status: "idle" },
  { id: "b", agent: "codex", session: "b", title: "Second", project: "/b", cwd: "/b", updated: 1, open: 3, parent: "a", status: "working" }];

/** The row the window buttons stand in: the sidebar's own button, and a new thread. */
export class Top {
  render(t) {
    const w = window(), lights = w?.platform === "macos" && !w.fullscreen ? 76 / zoom() : 0;
    return h_flex().size_full().pl(8 + lights).pr(8).items_center()
      .child(iconButton(t, "kit-sidebar-hide", "sidebar", T("Hide the sidebar"), () => store.showSidebar(false), 15).size(28).rounded(8))
      .child(div().flex_1())
      .child(iconButton(t, "kit-terminal", "terminal", tip(T("Open the terminal"), "terminal"), () => store.openPlaces(), 15).size(28).rounded(8))
      .child(iconButton(t, "kit-new", "square-pen", tip(T("New thread"), "new"), () => store.openNew(), 15).size(28).rounded(8).text_color(t.foreground));
  }
}

/** Threads under their projects, all threads in a row, or both lists; what a row says is the person's choice (look.js). */
export class Sidebar {
  constructor(cx) {
    this.sessions = [];
    this.chats = new Chats(["line"]);
    if (checking()) this.chats.hear(SAMPLE); else store.startVisits();
    this.spaces = [];
    this.engine = new Engine(cx, ["sessions", "chats", "workspaces"], (topic, d) => { if (topic === "workspaces") { this.spaces = d; return true; } if (topic === "chats") return this.chats.hear(d).shown; this.sessions = d; this.folders.learn(d); });
    this.folders = new Folders(this.engine);
    this.hovered = null;
    this.motion = new Motion();
    /** Rows on their way out. */
    this.going = new Set();
    /** How many rows of a part are drawn. */
    this.shown = new Map();
    /** Projects showing more than the first few threads, and how many. */
    this.more = new Map();
    this.scrolls = { projects: ScrollHandle.new(), threads: ScrollHandle.new(), both: ScrollHandle.new(), upper: ScrollHandle.new(), split: ScrollHandle.new() };
    // "4m" ages on its own.
    cx.timer.every(60_000, cx => { if (window()?.visible) cx.notify(); });
  }

  hover(el, id) {
    return el.on_hover((over, cx) => {
      if (over) this.hovered = id;
      else if (this.hovered === id) this.hovered = null;
      else return;
      cx.notify();
    });
  }
  small(t, id, glyph, label, action) {
    return div().id(id).p(3).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.raised).text_color(t.foreground)).tooltip(label).accessibility_label(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); cx.notify(); })
      .child(icon(glyph, 13));
  }
  pin(t, id, pinned, action) {
    const hot = this.hovered === id;
    if (!hot && !pinned) return null;
    return this.small(t, `pin-${id}`, pinned && hot ? "pin-off" : "pin", pinned ? T("Unpin") : T("Pin"), action);
  }

  add(cx) {
    cx.spawn(async cx => {
      try { await store.askProject(this.folders); } catch (e) { store.say(T("Couldn't add the project"), wrong(e).why); }
      cx.notify();
    });
  }

  top(t) {
    return h_flex().flex_none().h(40).px(8).mb(4).gap(4).items_center()
      .child(h_flex().id("kit-search").h(30).flex_1().min_w(0).px(9).gap(9).items_center().rounded(8).bg(t.hover).text_color(t.dim).hover(s => s.text_color(t.foreground)).cursor_pointer().tooltip(T("Find a thread or project")).on_click(openSearch)
        .child(icon("search", 13)).child(div().min_w(0).truncate().child(T("Search"))))
      .child(iconButton(t, "kit-look", "sliders", T("Look of the list"), () => store.openLook(this.high ? Math.floor(this.high) - 14 : undefined), 14).size(28).rounded(8));
  }

  /** The row shrinks away while the engine closes the thread. One it doesn't close comes back. */
  close(cx, r) {
    if (this.going.has(r.id)) return;
    this.motion.cx = cx;
    this.going.add(r.id); this.motion.flip(`t-${r.id}`);
    cx.spawn(async cx => {
      await cx.sleep(200);
      try { await store.putAway(r, this.engine); } catch (e) { store.say(T("Couldn't close it"), wrong(e).why); }
      // The list hears of it a moment after the answer.
      await cx.sleep(200);
      this.going.delete(r.id);
      cx.notify();
    });
  }
  /** Folded away already, it still has a place in the list until the engine says it's closed. */
  leaving(r, el) { return this.going.has(r.id) ? this.motion.fold(`t-${r.id}`, false, () => el) ?? div() : el; }

  /** Letters and colours of the projects; the same while the projects are. */
  badgesOf(own, rest) {
    const key = `${own.join("\n")}\n\n${rest.join("\n")}`;
    if (this.badged?.key !== key) this.badged = { key, all: badges(own, rest) };
    return this.badged.all;
  }

  /** `open`: its threads are under it; undefined where projects stand on their own and a press picks one. */
  project(t, p, open) {
    const { z, y, look: L } = this, hot = this.hovered === p.path, picks = open === undefined, on = picks && this.only === p.path;
    return this.hover(h_flex().id(`project-${p.path}`).w_full().h(y(32)).mt(picks ? 0 : 2).px(8).gap(z(9)).rounded(8).flex_none().items_center().cursor_pointer(), p.path)
      .when(on, el => el.bg(t.selected)).when(!on, el => el.hover(s => s.bg(t.hover))).tooltip(p.path)
      .on_click(() => { store.choose(p.path); if (picks) store.setOnly(on ? null : p.path); else this.unfold(p.path, open); })
      .on_mouse_down("right", () => menu({ project: { path: p.path, name: p.name, pinned: p.pinned, open: p.open || p.marks.length > 0 } }))
      .children(L.mark === "none" ? [] : [folder(t, p.path, z(14), L.mark === "letters", this.badges.get(p.path))])
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().min_w(0).truncate().when(!picks, el => el.font_medium()).text_color(p.open || p.marks.length || open || on ? t.foreground : t.muted).child(p.name))
        .when(Boolean(p.hint), el => el.child(div().min_w(0).truncate().text_color(t.dim).child(p.hint)))
        .children(picks ? [] : [icon(open ? "chevron-down" : "chevron-right", 11).text_color(t.dim)]))
      .children([this.pin(t, p.path, p.pinned, () => store.togglePinnedProject(p.path)),
        hot && this.small(t, `new-in-${p.path}`, "plus", T`New thread in ${p.name}`, () => store.openNew({ project: p.path, tree: null }))].filter(Boolean))
      .children(L.count && !hot && p.count ? [div().flex_none().text_size(z(12)).text_color(t.dim).child(String(p.count))] : [])
      // Unfolded, the threads say it themselves.
      .children(open ? [] : tally(p.marks).map(([s, n]) => h_flex().flex_none().gap(2).items_center().text_size(z(12)).text_color(t.muted).child(mark(t, s)).children(n > 1 ? [String(n)] : [])));
  }

  unfold(path, open) {
    this.motion.flip(path);
    if (this.look.unfold === "many" || this.look.under === "trees") { store.setFold(path, !open); return; }
    const was = store.unfoldedOne();
    if (!open && was) this.motion.flip(was);
    store.setUnfoldedOne(open ? "" : path);
  }

  /** A thread and its children under it. Folded, it speaks for them. */
  family(t, r, now, nested) {
    if (!r.kids) return this.leaving(r, this.thread(t, r, now, nested));
    const key = `kids-${r.chat}`, open = store.folds()[key] !== false;
    const fold = { open, n: r.kids.length, flip: cx => { this.motion.cx = cx; this.motion.flip(key); store.setFold(key, !open); } };
    return this.leaving(r, v_flex().w_full().flex_none().child(this.thread(t, r, now, nested, { fold }))
      .children([this.motion.fold(key, open, () => v_flex().w_full().children(r.kids.map(k => this.leaving(k, this.thread(t, k, now, nested, { of: r })))))].filter(Boolean)));
  }
  /** `nested`: under its project, in one line or two. `fold`: of its children, { open, n, flip }; `of`: the thread it's a child of. */
  thread(t, r, now, nested, { fold, of } = {}) {
    const { z, y, look: L } = this, state = fold && !fold.open ? loudest(r) : r.status, quiet = state === "idle", hot = this.hovered === r.id, row = of || quiet && L.calm === "line" ? "line" : nested ? L.nest : L.row, dent = (nested && L.mark !== "none" ? z(23) : 0) + (of ? z(row === "line" && L.row === "card" && !nested ? 18 : 23) : 0), urgent = ["blocked", "failed", "done"].includes(state);
    const where = r.elsewhere ? appName(r.elsewhere) : null, small = z(12), dim = s => div().flex_none().text_size(small).text_color(t.dim).child(s);
    const lead = L.icon === "none" ? null : ["project", "letters"].includes(L.icon) && !nested && !of ? folder(t, r.project, z(14), L.icon === "letters", this.badges.get(r.project)) : programIcon(t, r, z(14));
    const title = div().min_w(0).truncate().text_color(quiet && !r.active && (nested || of || L.calm === "line") ? t.muted : t.foreground).when(urgent, el => el.font_medium()).child(r.title);
    // Under the pointer the buttons take the place of the time; the mark stays.
    const act = hot ? [
      r.session && this.small(t, `pin-${r.id}`, r.pinned ? "pin-off" : "pin", r.pinned ? T("Unpin") : T("Pin"), () => store.togglePinnedThread(r)),
      closable(r) && this.small(t, `close-${r.id}`, "x", T("Close"), cx => this.close(cx, r)),
    ].filter(Boolean) : [];
    // In two lines the name has the first one to itself; in one line a mark tells enough.
    this.seq.push(r);
    // While ⌘ or Ctrl is held, the first nine say which digit opens them.
    const nth = holding() ? store.placeOf(r) : null;
    const time = dim(nested && where ? where : ago(r.at, now)), said = act.length ? act : row === "two" || row === "line" && !quiet ? [] : [time], right = h_flex().flex_none().h(z(20)).gap(6).items_center().child(h_flex().flex_none().items_center().children(said)).children(nth ? [cap(t, nth, small)] : quiet ? [] : [mark(t, state)])
      .children(fold ? [h_flex().id(`kids-${r.id}`).h(z(20)).px(5).gap(2).mr(-5).flex_none().items_center().rounded(5).text_size(small).text_color(t.dim).hover(s => s.bg(t.raised).text_color(t.foreground)).tooltip(fold.open ? T("Collapse the child threads") : T("Show the child threads")).accessibility_label(T("Child threads"))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { cx.stop_propagation(); fold.flip(cx); cx.notify(); }).children(fold.open ? [] : [String(fold.n)]).child(icon(fold.open ? "chevron-down" : "chevron-right", 11))] : []);
    // What it asks or has said tells more than its branch.
    const say = L.step ? saying(r) : null, ink = ["blocked", "failed"].includes(r.status) ? tone(t, r.status) : (row === "card" ? t.muted : t.dim);
    const place = [row === "two" && !nested && div().flex_none().max_w(z(130)).truncate().child(whereOf(r)), say && div().flex_1().min_w(0).truncate().text_color(ink).child(say), !say && L.branch && r.branch && div().min_w(0).truncate().text_color(row === "two" && !nested ? t.dim : t.muted).child(r.branch), where && !(nested && row === "two") && div().flex_none().text_color(t.dim).child(where)].filter(Boolean);
    const under = h_flex().min_w(0).gap(5).items_center().text_size(small).line_height(`${z(16)}px`).text_color(t.muted).children(place.flatMap((x, i) => i ? [div().flex_none().text_color(t.dim).child("·"), x] : [x]));
    const box = this.hover((row === "line" ? h_flex().items_center() : row === "two" ? h_flex().items_start() : v_flex()).id(`thread-${r.id}`).w_full().flex_none().rounded(row === "card" ? 10 : 8).cursor_pointer(), r.id)
      .when(r.active, el => el.bg(t.selected)).when(!r.active, el => el.hover(s => s.bg(t.hover)))
      .on_click(() => store.openThread(r))
      .on_mouse_down("right", () => menu({ thread: r }));
    if (row === "line") return box.h(y(30)).pl(8 + dent).pr(8).gap(z(9)).children(lead ? [lead] : [])
      .child(h_flex().flex_1().min_w(0).gap(8).child(title).children(nested && !of || of?.project === r.project ? [] : [div().flex_1().min_w(z(36)).truncate().text_size(small).text_color(t.dim).child(whereOf(r))])).child(right);
    if (row === "two") return box.pl(8 + dent).pr(8).pt(z(5) + this.pad).pb(z(6) + this.pad).gap(z(9)).children(lead ? [h_flex().h(z(20)).flex_none().items_center().child(lead)] : [])
      .child(v_flex().flex_1().min_w(0).child(h_flex().w_full().h(z(20)).gap(8).items_center().child(div().flex_1().min_w(0).child(title)).child(right)).child(h_flex().w_full().gap(8).items_center().child(div().flex_1().min_w(0).child(under)).child(time)));
    // A card says the project first, then the thread, then its branch. The letters begin where the title does.
    if (lead && L.icon === "letters") lead.ml(0);
    return box.px(10).pt(z(7) + this.pad).pb(z(8) + this.pad).gap(z(2)).child(h_flex().w_full().h(z(20)).gap(z(7)).items_center().children(lead ? [lead] : []).child(div().flex_1().min_w(0).truncate().text_size(small).text_color(t.muted).child(whereOf(r))).child(right))
      .child(title.w_full().text_size(z(13.5)).line_height(`${z(19)}px`).font_medium())
      .child(h_flex().w_full().h(z(17)).gap(8).items_center().child(div().flex_1().min_w(0).child(under)).children(["project", "letters"].includes(L.icon) ? [programIcon(t, r, z(12))] : []));
  }

  note(t, text, nested) { return div().pl(nested && this.look.mark !== "none" ? 8 + this.z(23) : 8).py(4).flex_none().text_size(12).line_height("18px").text_color(t.dim).child(text); }
  further(t, id, n, nested, action) {
    return h_flex().id(id).h(28).pl(nested && this.look.mark !== "none" ? 8 + this.z(23) : 8).flex_none().items_center().rounded(7).text_size(12).text_color(t.dim)
      .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { action(); cx.notify(); }).child(T`${n} more`);
  }

  /** A checkout of a project with the threads open in it. The one on screen is framed. */
  checkout(t, p, c, now) {
    const { z, y } = this, id = `${p.path}-${c.path}`, here = c.rows.some(r => r.active), [first] = tally(c.rows.map(r => r.status))[0] ?? [], start = () => store.openNew({ project: p.path, tree: c.main ? null : c.path });
    const row = this.hover(h_flex().id(`tree-${id}`).w_full().h(y(30)).pl(8).pr(8).gap(z(9)).flex_none().items_center().rounded(8).cursor_pointer(), id)
      .when(!here, el => el.hover(s => s.bg(t.hover))).tooltip(T`${c.path}\nPress to start a new thread here`).on_click(start)
      .child(h_flex().w(z(14)).flex_none().justify_center().child(first ? mark(t, first) : div().size(7).rounded(4).bg(c.rows.length ? t.ansi2 : t.input)))
      .child(div().min_w(0).truncate().text_color(c.rows.length ? t.foreground : t.muted).child(c.branch ?? base(c.path)))
      .child(h_flex().h(z(17)).px(5).flex_none().items_center().rounded(5).border_1().border_color(t.border).text_size(z(10.5)).text_color(t.dim).child(c.main ? T("main##checkout") : "worktree"))
      .child(div().flex_1()).children(this.hovered === id ? [this.small(t, `new-at-${id}`, "plus", T`New thread in ${c.branch ?? base(c.path)}`, start)] : []);
    return v_flex().w_full().flex_none().rounded(10).border_1().border_color(here ? t.border : "#00000000").when(here, el => el.bg(t.hover)).child(row).children(c.rows.map(r => this.leaving(r, this.thread(t, r, now, true))));
  }

  under(t, p, all, now) {
    const mine = all.filter(r => r.project === p.path), own = mine.filter(r => !r.under);
    if (this.look.under === "trees") return checkouts(p.path, mine, dir => this.folders.at(dir)?.top, this.folders.checkouts(p.path)).map(c => this.checkout(t, p, c, now));
    // Everything open here stays in sight, however many there are.
    const live = own.filter(r => r.kind !== "past" || loudest(r) !== "idle" || r.pinned).length;
    const shown = Math.max(live, this.more.get(p.path) ?? (this.look.few || PAGE)), left = own.length - shown;
    return [...own.slice(0, shown).map(r => this.family(t, r, now, true)),
      ...(own.length ? [] : [this.note(t, T("No threads yet"), true)]),
      ...(left > 0 ? [this.further(t, `more-${p.path}`, Math.min(left, 20), true, () => this.more.set(p.path, shown + 20))] : [])];
  }
  projectRows(t, all, list, now) {
    const folds = store.folds(), one = this.look.unfold === "one" ? store.unfoldedOne() : null, under = this.look.list === "split" && this.look.first === "threads";
    return list.flatMap(p => {
      // Under the live threads a project unfolds only when asked: what goes on in it is already above.
      const open = this.look.under === "trees" ? folds[p.path] !== false : one === null ? under ? folds[p.path] === true : unfolded(p, folds) : one === p.path;
      return [this.project(t, p, open), this.motion.fold(p.path, open, () => v_flex().w_full().children(this.under(t, p, all, now)))].filter(Boolean);
    });
  }

  head(t, id, title, n, fold, more = []) {
    return h_flex().id(`kit-sect-${id}`).h(this.z(30)).mt(6).pl(8).pr(5).gap(6).flex_none().items_center().rounded(8).text_size(this.z(12)).text_color(t.dim).child(title).child(div().opacity(0.7).child(String(n)))
      .when(Boolean(fold), el => el.cursor_pointer().hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.motion.cx = cx; fold.flip(); cx.notify(); }).child(icon(fold.open ? "chevron-down" : "chevron-right", 11)))
      .child(div().flex_1()).children(more);
  }
  adder(t) { return iconButton(t, "kit-add-project", "folder-plus", T("Add a project"), (_e, cx) => this.add(cx), 13); }
  spaceRows(t) {
    const open = !store.folds().spaces;
    const rows = [this.head(t, "spaces", T("Workspaces"), this.spaces.filter(w => !w.archived).length,
      { open, flip: () => store.setFold("spaces", open) },
      [iconButton(t, "kit-create-space", "plus", T("New workspace"), () => store.editSpace(), 14)])];
    if (!open) return rows;
    const groups = this.spaces.slice().sort((a,b) => Number(a.archived)-Number(b.archived) || Number(b.pinned)-Number(a.pinned));
    for (const w of groups) {
      const key = "workspace-" + w.id, expanded = Boolean(store.folds()[key]);
      const chats = this.chats.list.filter(c => c.workspace?.id === w.id);
      const tint = ({ green:t.done, blue:t.accent, red:t.danger, grey:t.muted })[w.color.toLowerCase()] ?? t.accent;
      const press = (id, run) => h_flex().id(key+id).h(27).min_w(0).items_center().gap(5).px(6).rounded(6)
        .cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e,cx) => { run(); cx.notify(); });
      rows.push(h_flex().w_full().items_center().gap(3)
        .child(press("-more", () => store.setFold(key,!expanded)).flex_1().tooltip(w.description || w.name)
          .child(icon(expanded ? "chevron-down" : "chevron-right",11).text_color(t.muted))
          .child(div().text_color(tint).child(w.icon.slice(0,3) || (w.pinned ? "★" : "◆")))
          .child(div().min_w(0).truncate().child((w.archived ? T("Archived") + " · " : "") + w.name))
          .child(div().text_color(t.dim).text_size(11).child(String(chats.length))))
        .children(w.archived ? [] : [iconButton(t,key+"-new","plus",T("New thread"),()=>store.openNew(spaceDraft(w)),12)])
        .child(press("-edit", () => store.editSpace(w.id)).child("…").tooltip(T("Workspace settings"))));
      if (expanded) for (const c of chats)
        rows.push(press("-chat-"+c.id, () => store.goTo(c)).pl(26)
          .when(store.opened().chat === c.id, el => el.bg(t.selected))
          .child(div().truncate().child(c.title || T("New thread"))));
    }
    return rows;
  }
  /** Projects above the threads; a press leaves only the threads of one. */
  projectPart(t, list) {
    const open = !store.folds().projects, some = this.allProjects || this.look.mine || this.look.list === "split" ? list : list.filter((p, i) => i < SOME || p.pinned || p.path === this.only);
    return [this.head(t, "projects", T("Projects"), list.length, { open, flip: () => { this.motion.flip("projects"); store.setFold("projects", open); } }, [this.adder(t)]),
      this.motion.fold("projects", open, () => v_flex().w_full().gap(1).children([...some.map(p => this.project(t, p)), ...(some.length < list.length ? [this.further(t, "more-projects", list.length - some.length, false, () => { this.allProjects = true; })] : [])]))].filter(Boolean);
  }
  threadRows(t, parts, now) {
    return parts.flatMap(({ id, title, rows: all }) => {
      // One on its way out has left the list already: the list itself folds it away.
      const rows = all.filter(r => !this.going.has(r.id));
      const shown = this.shown.get(id) ?? (id === "check" ? READY : PAGE), left = rows.length - shown;
      const more = left > 0 ? [this.further(t, `more-${id}`, Math.min(left, PAGE), false, () => this.shown.set(id, shown + PAGE))] : [];
      const head = this.head(t, id, title, rows.length);
      return [head, ...this.motion.rows(id, rows.filter((r, i) => i < shown || r.active).map(r => [r.chat ?? r.id, () => this.family(t, r, now, false)])), ...more];
    });
  }

  render(t, cx) {
    const L = store.look(), now = Date.now();
    // Another look of the same threads: nothing has come.
    this.seq = [];
    known().numbers = this.engine.redraw;
    this.motion.begin(cx, L !== this.look && JSON.stringify(L) !== JSON.stringify(this.look));
    this.look = L;
    this.z = n => Math.round(n * L.scale * 2) / 2;
    /** Heights have a knob of their own; `pad` is the same for rows that grow with what's in them. */
    this.y = n => Math.round(n * L.scale * L.high * 2) / 2;
    this.pad = Math.max(-4, Math.round(22 * (L.high - 1) * L.scale) / 2);
    const all = store.threads(this.sessions, this.folders, this.chats.list), ready = this.chats.heard;
    // The chosen project follows the thread on screen: a new thread starts there.
    const active = all.find(r => r.active);
    if (active && active.id !== this.tab) store.choose(active.project);
    // Opened, a finished thread has nothing more to tell: its row stays where it was pressed until another one is opened, or until it goes on.
    if (active?.id !== this.tab) { const status = this.told?.get(active?.id); this.held = status ? { id: active.id, status } : null; }
    else if (["working", "blocked"].includes(active?.status)) this.held = null;
    this.told = new Map(all.filter(r => ["done", "failed"].includes(r.status)).map(r => [r.id, r.status]));
    this.tab = active?.id;
    // Where the threads have no list of their own, a project outside the person's list shows up while something goes on in it.
    const list = store.projects(all, this.sessions, L.list === "projects"), own = [...new Set([...store.pinnedProjects(), ...store.addedProjects()])];
    this.badges = this.badgesOf(own, [...new Set([...usedOf(this.sessions), ...all].map(r => r.project))].sort());
    // One taken out of the list, with no threads either: nothing to start there.
    if (ready && this.sessions.length && store.chosen() && ![...list, ...all, ...usedOf(this.sessions)].some(x => (x.path ?? x.project) === store.chosen())) store.choose(null);
    const split = L.list === "split", picks = L.list === "both" || split && L.under === "none";
    this.only = picks && list.some(p => p.path === store.only()) ? store.only() : null;
    const of = new Map(list.map(p => [p.path, p])), chosen = this.only ? all.filter(r => r.project === this.only) : all, part = split && L.lower === "live" ? lively(chosen, this.held) : chosen;
    const parts = L.list === "projects" ? [] : sections(part, now, { ...L, held: this.held });
    if (L.count) for (const p of list) p.count = 0;
    if (L.count) for (const r of all) { const p = of.get(r.project); if (p) p.count++; }
    // Next and previous agent go down the list as it's drawn.
    const agents = all.filter(r => r.kind === "agent"), order = parts.length ? parts.flatMap(p => p.rows) : list.flatMap(p => agents.filter(r => r.project === p.path));
    setAgentOrder([...new Set([...order.filter(r => r.kind === "agent"), ...agents])].map(r => r.terminal));
    const none = !all.length && !list.length ? [this.note(t, this.engine.error ?? (ready ? T("Nothing here yet. Start a new thread") : T("Loading…")))] : null;
    const tree = () => [this.head(t, "projects", T("Projects"), list.length, null, [this.adder(t)]), ...this.projectRows(t, all, list, now)];
    const rows = [...this.spaceRows(t), ...(none ?? (L.list === "projects" ? tree() : [...(L.list === "both" ? this.projectPart(t, list) : []), ...this.threadRows(t, parts, now)]))];
    const area = (id, kids, bar = "hover") => v_flex().id(`kit-${id}`).min_h(0).w_full().px(8).pb(8).overflow_y_scrollbar().mode(bar).track_scroll(this.scrolls[id]).children(kids);
    // A row that moved away from under a still pointer never hears that it left.
    const box = measured(v_flex().id("kit-list").size_full().min_h(0).on_hover((over, cx) => { if (over || this.hovered === null) return; this.hovered = null; cx.notify(); }), s => { this.high = s.h; }).text_size(this.z(13)).child(this.top(t));
    if (none || !split) store.setOrder(this.seq);
    if (none || !split) return box.child(area(L.list, rows).flex_1());
    const first = this.seq; this.seq = [];
    const live = rows.length ? rows : [this.note(t, T("Nothing is running now"))], top = picks ? this.projectPart(t, list) : tree(), [upper, lower] = L.first === "threads" ? [live, top] : [top, live];
    store.setOrder(L.first === "threads" ? [...first, ...this.seq] : [...this.seq, ...first]);
    // Cut in the middle of the window, a list has to show that there is more of it.
    return box.child(this.halves(t, area("upper", upper, "always"), area("split", lower, "always").flex_1()));
  }
  /** Two lists with a line between them to pull. The upper one is no taller than what's in it. */
  halves(t, upper, lower) {
    const share = this.pull?.share ?? store.share();
    return measured(v_flex().id("kit-halves").flex_1().min_h(0).w_full(), (s, cx) => { const h = Math.floor(s.h); if (h !== this.tall) { this.tall = h; cx.notify(); } })
      .on_window_mouse_move((e, cx) => {
        if (!this.pull) return;
        this.pull.share = Math.max(0.15, Math.min(0.85, this.pull.from + (pointer(e).y - this.pull.y) / (this.tall || 600)));
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => { if (!this.pull) return; store.setShare(this.pull.share); this.pull = null; cx.notify(); })
      .child(measured(v_flex().w_full().flex_none().child(upper).max_h(Math.round((this.tall || 600) * share)), s => { this.upper = s.h; }))
      .child(div().id("kit-halves-pull").h(11).w_full().flex_none().px(8).cursor_row_resize().flex().items_center().on_mouse_down("left", (e, cx) => { const from = (this.upper || 300) / (this.tall || 600); this.pull = { y: pointer(e).y, from, share: from }; cx.stop_propagation(); }).child(div().h(1).w_full().bg(t.border)))
      .child(lower);
  }
}
