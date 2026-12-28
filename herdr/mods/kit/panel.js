// What the files and changes views share: which folder the thread on screen works in, and what changed there.
import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Scrollbar } from "gpui-base";
import { checking, panes, spaces, window } from "herdr";
import { Folders } from "./folders.js";
import { keep } from "./known.js";
import { T } from "./lang.js";
import { base, near } from "./model.js";
import * as store from "./store.js";
import { unlinked, wrong } from "./talk.js";
import { icon } from "./ui.js";
import { folderOf, reference, resolveSpace, visibleRoots, single } from "./where.js";

/** The folder of the thread on screen. */
export class Place {
  constructor(engine) { this.engine = engine; this.folders = new Folders(engine); }
  look() {
    if (store.chatShown()) {
      const o = store.opened();
      const d = o.new ? store.draft() : o;
      const ref = reference(d.workspace ?? (!o.new && this.engine.known.chats?.list.find(c => c.id === o.chat)?.workspace));
      if (ref) {
        this.bare = false; this.now = null;
        const w = resolveSpace(this.engine.known.topics.get("workspaces"), ref);
        if (!w) return null;
        const resources = visibleRoots(w,ref), dirs = resources.filter(x => !single(x));
        const selected = dirs.find(x => x.id === store.spaceRoot(ref)) ?? dirs.find(x => x.id === w.primary);
        if (!selected) return null;
        const cwd = selected.path;
        return { workspace: ref, resources, selected, cwd, root: cwd, home: cwd, pane: null, git: selected.kind === "repository" };
      }
      return this.in(o.new ? folderOf(d) : o.cwd, null);
    }
    const space = spaces().find(s => s.active), tab = space?.tabs.find(t => t.active);
    if (space?.machine) return { away: true };
    const here = panes().filter(p => p.tab === tab?.id && p.terminal);
    const p = here.find(p => p.focused) ?? here.find(p => p.pane === this.pane) ?? here[0];
    this.pane = p?.pane;
    // Comments go to an agent; pasted into a shell they would be commands.
    return this.in(p?.cwd ?? space?.folder, p?.program?.agent ? p.pane : null);
  }
  in(cwd, pane) {
    /** There is no folder at all, not one that isn't known yet. */
    this.bare = !cwd;
    if (!cwd) return null;
    const at = this.folders.at(cwd);
    // The last one stays on screen until this one is known.
    if (!at) return this.now ?? null;
    const home = at.top ?? cwd;
    return this.now = { home, root: at.top ? store.treeOf(home) : home, git: Boolean(at.top), pane, cwd };
  }
}

/** All panels use the same selected checkout. A document opens as a file, never as its parent folder. */
export function rootsBar(t, place, files = false) {
  if (!place?.workspace) return [];
  const items = place.resources.filter(r => files || !single(r));
  return [h_flex().id("kit-resource-roots").w_full().h(32).flex_none().items_center().px(7).gap(4).overflow_scroll()
    .children(items.map(r => h_flex().id("kit-root-" + r.id).h(24).flex_none().px(7).rounded(6).gap(4).items_center().cursor_pointer().text_size(12)
      .when(r.id === place.selected.id, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .tooltip(r.path + " · " + (r.access === "write" ? T("Read and write") : T("Read only")))
      .child((r.access === "read" ? "◦ " : "") + r.alias)
      .on_click((_e,cx) => { if (single(r)) store.openFile(place.root,r.path); else store.chooseRoot(place.workspace,r.id); cx.notify(); })))];
}

/** Changed files of one checkout, followed live. */
export class Repo {
  /** `part`: whose tab of the panel it feeds. While that isn't on screen nothing is read. */
  constructor(engine, part, moved) { this.engine = engine; this.part = part; this.moved = moved; }
  get away() { return window()?.visible === false || store.panelShown() !== this.part; }
  get topic() { return `${this.git ? "repo" : "dir"}:${this.root}`; }
  follow(place) {
    const same = JSON.stringify(this.workspace) === JSON.stringify(place.workspace);
    if (same && place.root === this.root && place.git === this.git) return false;
    this.workspace = place.workspace;
    if (this.root) this.engine.leave(this.topic);
    this.root = place.root; this.home = place.home; this.git = place.git;
    this.data = this.engine.known.repos.get(this.root) ?? null; this.error = null; this.late = false; this.since = Date.now();
    // Outside git there's nothing to compare, only files that come and go.
    this.engine.follow(this.topic);
    return true;
  }
  /** Runs for every event of the engine; true when it was about this folder. */
  event(topic) {
    if (topic !== this.topic) return false;
    if (this.git) this.load();
    return true;
  }
  async load() {
    if (this.busy || this.away) { this.late = true; return; }
    this.busy = true; this.late = false;
    const { root, workspace } = this;
    try {
      const data = await this.engine.call("git.changes", { root, workspace });
      if (root === this.root && workspace === this.workspace) {
        this.data = data; this.error = null;
        keep(this.engine.known.repos, root, data);
        this.moved?.(data);
      }
    } catch (e) {
      if (root === this.root && workspace === this.workspace) {
        this.error = wrong(e, T("Couldn't read the changes")).text;
        // The checkout was removed: back to the thread's own.
        if (root !== this.home && !unlinked(this.error)) store.setTree(this.home, this.home);
      }
    } finally { this.busy = false; }
    if (this.late || root !== this.root) this.load();
  }
  /** What comes in a moment needs no word about waiting. */
  get slow() { return Date.now() - this.since > 300; }
  /** Called while drawing: what changed behind a hidden window is read when it shows. */
  wake() { if (this.late && !this.busy) this.load(); }
}

/** How long after a turn of the wheel a list is still moving, in milliseconds. */
const STILL = 120;
/** Something that is turned by the wheel under a still pointer: another row is under it with every turn, and what a row
 *  shows there waits until the rows stand. */
export class Turning {
  turn() { this.at = Date.now(); }
  settled(cx) {
    if (Date.now() - (this.at ?? 0) > STILL) { cx.notify(); return; }
    if (this.waits) return;
    this.waits = true;
    const look = cx => { const left = this.at + STILL - Date.now(); if (left > 0) cx.timer.after(left + 5, look); else { this.waits = false; cx.notify(); } };
    look(cx);
  }
}
/** A long list with rows that take clicks: Herdr's own virtual list allows no handlers inside.
 *  Rows near the screen are real, the rest is empty space of the same height. */
export class Rows {
  /** `few`: so many rows are drawn all at once. `own`: it scrolls by itself, with a bar. In something that scrolls sideways both have to know both ways: an area that knows one takes the wheel's other way for it, too. */
  constructor(cx, id, few = 250, own = true) {
    this.id = id; this.few = few; this.own = own;
    this.scroll = ScrollHandle.new(); this.wheel = new Turning();
    this.range = [0, 0];
    this.top = 0;
    // The wheel redraws at once; this catches the scrollbar and the first layout.
    if (!checking()) cx.timer.every(100, cx => this.check(cx));
  }
  check(cx) {
    if (!this.heights || this.whole || window()?.visible === false) return;
    const top = this.scroll.offset().y, view = this.scroll.viewport_size().height;
    if (!view || (top === this.top && view === this.view)) return;
    this.top = top; this.view = view;
    const [a, b] = near(this.heights, top, view, view * 0.5);
    if (a < this.range[0] || b > this.range[1]) cx.notify();
  }
  settled(cx) { this.wheel.settled(cx); }
  reveal(i) { if (this.whole) this.scroll.scroll_to_item(i + 1); }
  /** Puts a row at the top. Herdr scrolls only as far as needed to show a child, so it's shown
   *  an empty one that starts there and is as tall as the view. */
  jump(cx, i) {
    let y = 0;
    for (let k = 0; k < i; k++) y += this.heights[k];
    this.mark = y; this.top = y;
    this.scroll.scroll_to_item(0);
    cx.timer.after(120, cx => { this.mark = null; cx.notify(); });
    cx.notify();
  }
  /** Back to the top: something else is shown in it. */
  home() { this.top = 0; this.scroll.scroll_to_item(0); }
  render(heights, row) {
    this.heights = heights;
    this.whole = heights.length <= this.few;
    const [a, b] = this.range = this.whole ? [0, heights.length] : near(heights, this.top, this.view ?? 1000, (this.view ?? 1000) * 1.5);
    const sum = (from, to) => { let h = 0; for (let i = from; i < to; i++) h += heights[i]; return h; };
    const rows = [];
    for (let i = a; i < b; i++) rows.push(row(i));
    return div().flex_1().min_h(0).relative()
      .child(v_flex().id(this.id).absolute().inset_0()[this.own ? "overflow_y_scroll" : "overflow_scroll"]().track_scroll(this.scroll).on_scroll_wheel((_e, cx) => { this.wheel.turn(); this.check(cx); })
        .children([this.mark == null ? div().absolute().size(0) : div().absolute().top(this.mark).left(0).w(1).h(Math.max(1, this.scroll.viewport_size().height)), ...(a ? [div().flex_none().h(sum(0, a))] : []), ...rows, ...(b < heights.length ? [div().flex_none().h(sum(b, heights.length))] : [])]))
      .children(this.own ? [Scrollbar.vertical(this.id).absolute().inset_0()] : []);
  }
}

/** The checkout on screen; a choice when the repository has several. */
export function treeName(t, repo, place, short) {
  const list = repo.data?.trees ?? [], many = !place.workspace && list.length > 1;
  return h_flex().id("kit-tree-name").h(24).min_w(0).gap(6).px(6).ml(-6).items_center().rounded(6)
    .when(many, el => el.cursor_pointer().hover(s => s.bg(t.hover)).tooltip(T("Choose a worktree"))
      .on_click(() => store.openMenu({ trees: { list, root: place.root, home: place.home } })))
    .children(short ? [icon("git-branch", 12).text_color(t.dim)] : [div().min_w(0).truncate().font_medium().child(base(many ? list[0].path : place.root))])
    .when(Boolean(short || repo.data?.branch), el => el.child(div().min_w(0).truncate().text_color(t.dim).child(repo.data?.branch ?? base(place.root))))
    .when(many, el => el.child(icon("chevron-down", 12).text_color(t.dim)));
}

export const MARK = { "?": T("New##file"), A: T("New##file"), M: T("Changed##file"), D: T("Deleted##file"), U: T("Conflict"), T: T("Changed##file") };
export const markColor = (t, m) => m === "?" || m === "A" ? t.ansi2 : m === "D" || m === "U" ? t.ansi1 : t.working;
export const kindColor = (t, kind) => ({ keyword: t.ansi5, string: t.ansi2, comment: t.dim, number: t.ansi3 })[kind];
export const empty = (t, text) => div().p(14).text_size(12.5).line_height("19px").text_color(t.dim).child(text);
