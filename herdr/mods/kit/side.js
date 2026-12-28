import { nativeWindows } from "./platform.js";
// The terminal of the right panel: the tabs above it and what stands there without one. The terminals themselves are blocks of the layout, see slots.js.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, focused, hc, home, layout, run, terminals } from "herdr";
import { BIN, Engine } from "./engine.js";
import { hint } from "./keys.js";
import { known } from "./known.js";
import { T } from "./lang.js";
import { base } from "./model.js";
import { empty, Place } from "./panel.js";
import { blockOf, nameOf, next, openingDelay, pick, room, runs, sides, SLOTS } from "./slots.js";
import * as store from "./store.js";
import { wrong } from "./talk.js";
import { icon, iconButton } from "./ui.js";

const NONE = "side-none";
/** Without those that are closed already: Herdr hears of the end up to half a second later. */
export const all = () => sides(terminals()).filter(x => !known().ended.has(x.address));
/** The slot on screen, 0 for none. */
export const seen = () => { const id = store.node("side-view")?.active ?? NONE; return id === NONE ? 0 : Number(id.slice(5)); };
/** The block may be gone already, see `mend`. */
function show(x) {
  const view = store.node("side-view"), id = x && view?.children.some(c => c.id === blockOf(x.slot)) ? blockOf(x.slot) : NONE;
  if (view && (view.active ?? NONE) !== id) run("layout.select", { stack: "side-view", child: id });
}
/** The terminal of the panel that has the keyboard. While no space is open Herdr doesn't tell: then it's the one that was pressed last, until the chat takes the keyboard. */
export function typing() {
  const f = focused(), key = f ? !f.pane && f.terminal : known().typing;
  return key && store.panelShown() === "side" ? all().find(x => [x.name, x.address].includes(key)) ?? null : null;
}
// Known to the layout by its name.
const focus = x => { known().typing = x.name; run("pane.focus", { terminal: x.name }); };

/** Ends one. A neighbour takes its place; after the last one the panel goes, and `back` gives the keyboard to the thread. */
export async function end(cx, x, back) {
  if (known().ended.has(x.address)) return;
  const n = next(all(), x);
  known().ended.add(x.address);
  if (seen() === x.slot) {
    const up = store.panelShown() === "side";
    store.setSide(x.root, n?.name ?? null);
    show(n);
    if (up && n) focus(n); else if (up) { store.hidePanel(); back?.(); }
    // Herdr takes away the block of one that ends on screen.
    await cx.sleep(150);
  }
  await hc(["kill", x.address]).catch(() => {});
}

/** Ended on screen all the same, by a crash or from outside, terminals took their blocks along. Putting them back redraws the window once. */
async function mend() {
  const l = layout(), view = store.node("side-view", l), first = view.children.find(c => c.id !== NONE);
  const block = n => view.children.find(c => c.id === blockOf(n)) ?? { ...first, id: blockOf(n), type: "block", content: { terminal: nameOf(n) } };
  view.children = [view.children.find(c => c.id === NONE), ...Array.from({ length: SLOTS }, (_, i) => block(i + 1))];
  // By hand it would be refused: a mod's arguments may not be as deep as the layout is.
  const r = await exec(nativeWindows || store.on().wsl ? "herdr-app.exe" : "herdr-app", ["do", "layout.set", JSON.stringify({ layout: l })]);
  if (r.code) throw new Error(r.stderr.trim() || r.stdout.trim());
}

/** Where the terminal of the thread on screen belongs: { root, cwd }; { away } on another machine, null until it's known. */
class Where {
  constructor(engine) { this.place = new Place(engine); }
  look() {
    const p = this.place.look();
    if (p?.away) return p;
    if (p) return { ...p, root: p.home, cwd: p.cwd };
    return this.place.bare ? { root: home(), cwd: home() } : null;
  }
}

export class Side {
  constructor(cx) {
    this.engine = new Engine(cx, ["workspaces"], () => {});
    this.where = new Where(this.engine);
    this.asks = store.side.reader();
  }
  async open(at, cx, target) {
    if (this.busy) return;
    this.busy = true;
    try {
      if ((await exec(nativeWindows ? BIN : "/bin/test", [nativeWindows ? "is-dir" : "-d", at.cwd])).code) return store.say(T("Couldn't open a terminal"), T`The folder is gone: ${at.cwd}`);
      if (target !== store.sideTarget()) return;
      const blocks = store.node("side-view").children.map(c => Number(c.id.slice(5))).filter(Boolean), r = room(sides(terminals()), blocks, seen());
      if (!r && blocks.length < SLOTS) { await mend(); if (target === store.sideTarget()) store.askSide(true); return; }
      if (!r) return store.say(T("Couldn't open a terminal"), T("Something runs in every one of them. Close one"));
      if (r.gone) { await end(cx, r.gone); await cx.sleep(100); if (target !== store.sideTarget()) return; }
      const ran = await hc(runs(r.slot, at.root, at.cwd));
      if (ran.code) throw new Error(ran.stderr.trim() || ran.stdout.trim());
      const x = JSON.parse(ran.stdout);
      store.setSide(at.root, x.name);
      if (target !== store.sideTarget()) return;
      show(r);
      // It's on screen at once, but takes the keyboard only when Herdr has heard of it, up to half a second later.
      for (let i = 0; i < 100 && !all().some(y => y.address === x.address); i++) await cx.sleep(20);
      await cx.sleep(20);
      if (seen() === r.slot && store.panelShown() === "side" && target === store.sideTarget()) focus(x);
    } catch (e) { store.say(T("Couldn't open a terminal"), wrong(e).why); } finally { this.busy = false; cx.notify(); }
  }
  render(t, cx) {
    const at = this.where.look(), list = all(), here = at?.root ? list.filter(x => x.root === at.root && !x.over) : [], now = at?.root ? pick(list, at.root, store.sideOf(at.root)) : null;
    // One that has just ended stays until the bar has put something in its place, or closed the panel.
    if (at && !this.busy && !list.some(x => x.over && x.slot === seen())) show(now);
    const ask = at?.root && !this.busy ? this.asks() : null;
    if (ask) cx.spawn(async cx => {
      await cx.sleep(1);
      if (ask.target !== store.sideTarget()) return;
      if (now && !ask.fresh) focus(now);
      else await this.open(at, cx, ask.target);
    });
    const word = x => x.busy ? x.program : base(x.cwd ?? x.root), same = here.map(word);
    const tab = (x, i) => {
      const on = x.name === now?.name, nth = same.slice(0, i).filter(w => w === same[i]).length;
      return h_flex().id(`side-${x.name}`).h(28).min_w(0).max_w(190).pl(8).pr(on ? 3 : 8).gap(6).items_center().rounded(7).cursor_pointer().tooltip(x.cwd ?? "")
        .text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.selected)).hover(s => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
        .on_click(() => { store.setSide(x.root, x.name); show(x); focus(x); })
        .child(icon("terminal", 13).text_color(x.busy ? t.done : t.dim)).child(div().min_w(0).truncate().child(nth ? `${same[i]} ${nth + 1}` : same[i]))
        .when(on, el => el.child(iconButton(t, `side-end-${x.name}`, "x", T("Close the terminal"), (_e, cx) => { cx.spawn(async cx => { await cx.sleep(1); await end(cx, x, store.backToThread); }); }, 12).size(20)));
    };
    return h_flex().id("kit-side").size_full().pl(8).pr(10).gap(4).items_center().text_size(12.5)
      // Below the tabs is the terminal.
      .on_mouse_down_out((e, cx) => { const p = e.local_position, b = e.bounds; known().typing = now && p && p.y > 0 && p.x > 0 && p.x < (b?.size?.width ?? b?.width ?? 1e6) ? now.name : null; cx.notify(); })
      .children(at?.workspace ? [h_flex().id("kit-side-root").h(24).px(6).rounded(6).items_center().cursor_pointer().bg(t.hover)
        .tooltip(at.cwd + " · " + T("Independent terminal. Click to switch folders."))
        .child(at.selected.alias + " ›").on_click((_e,cx) => {
          const dirs = at.resources.filter(r => ["folder","repository"].includes(r.kind));
          store.chooseRoot(at.workspace, dirs[(dirs.indexOf(at.selected)+1)%dirs.length].id); cx.notify();
        })] : [])
      .children(here.map(tab))
      .when(here.length > 0, el => el.child(iconButton(t, "kit-side-new", "plus", T("One more terminal"), () => store.askSide(true))))
      .child(div().flex_1());
  }
}

/** In place of a terminal, where there is none. */
export class Bare {
  constructor(cx) { this.engine = new Engine(cx, ["workspaces"], () => {}); this.where = new Where(this.engine); }
  render(t, cx) {
    const at = this.where.look();
    if (at?.away) return empty(t, T`The thread is on another machine. This opens a terminal for it: ${hint("terminal")}`);
    if (!at) return div().size_full();
    // Hide the button only in the requested folder. A failed launch may never cause another frame.
    const request = store.sideAsked(), wait = openingDelay(request, store.sideTarget());
    if (wait) {
      if (this.waiting !== request.at) {
        this.waiting = request.at;
        cx.timer.after(wait, cx => {
          if (this.waiting !== request.at) return;
          this.waiting = null;
          cx.notify();
        });
      }
      return div().size_full();
    }
    return v_flex().size_full().items_center().justify_center().gap(10).pb(60).text_size(12.5).text_color(t.dim)
      .child(icon("terminal", 22)).child(div().max_w("90%").truncate().child(base(at.cwd)))
      .child(h_flex().id("kit-side-open").h(30).px(12).items_center().rounded(8).bg(t.hover).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.selected)).active(s => s.opacity(0.7))
        .on_click(() => store.askSide()).child(T("Open the terminal")));
  }
}
