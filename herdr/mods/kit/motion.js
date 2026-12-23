// Motion of the interface: short, only when something changed, drawn by Herdr itself without running this code.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, settings, window } from "herdr";

/** FADE: for what answers a press. MOVE: for what changes its place or size. GLIDE: for a long way. */
export const FADE = { duration: 130, easing: "ease-out" }, MOVE = { duration: 190, easing: "ease-out" }, GLIDE = { duration: 340, easing: "ease-out" };
// A frame has to be drawn with the first value before the next one has something to move from.
const FRAME = 24;
// Taller things are cut here while they move: the rest is off the screen anyway.
const TALL = 900;

let still = false;
/** The Mac's own "Reduce motion" turns all of it off. */
export function askStill() {
  if (window()?.platform !== "macos") return;
  exec("defaults", ["read", "com.apple.universalaccess", "reduceMotion"]).then(r => { still = String(r?.stdout ?? r).trim() === "1"; }, () => {});
}

export class Motion {
  constructor() { this.turn = 0; this.here = new Map(); this.folds = new Map(); this.sizes = new Map(); }
  /** Before every drawing. */
  begin(cx) {
    this.cx = cx; this.turn++;
    if (this.here.size > 200) for (const [k, v] of this.here) if (v.turn < this.turn - 1) this.here.delete(k);
    if (this.sizes.size > 400) this.sizes.clear();
  }
  /** What begins in one drawing shares one waking per moment, however many things come in. */
  after(ms, run) {
    if (this.wakes?.turn !== this.turn) this.wakes = { turn: this.turn, at: new Map() };
    const have = this.wakes.at.get(ms);
    if (have) { have.push(run); return; }
    const all = [run];
    this.wakes.at.set(ms, all);
    const mine = this.wakes.at;
    this.cx.spawn(async cx => { await cx.sleep(ms); mine.delete(ms); for (const f of all) f(); cx.notify(); });
  }

  /** The box a thing comes in with, at rest. `place` puts it: the whole width, if nothing else is said. */
  box(key, el, place = x => x.w_full()) { return place(div().id(`in-${key}`)).child(el); }
  /** Something that wasn't in the drawing before comes in: fades, and moves `rise` down or up to its place.
   *  The box around `el` is there at rest too: what is inside keeps its state only while its way from the root is the same. */
  enter(key, el, { rise = 6, fade = true, how = MOVE, place, top = 0 } = {}) {
    const box = this.box(key, el, place).when(top !== 0, x => x.top(top));
    if (still) return box;
    let s = this.here.get(key);
    if (!s || s.turn < this.turn - 1) {
      this.here.set(key, s = { step: 0 });
      const mine = s;
      this.after(FRAME, () => { mine.step = 1; });
      this.after(FRAME + how.duration + 60, () => { mine.step = 2; });
    }
    s.turn = this.turn;
    if (s.step === 2) return box;
    if (fade) box.opacity(s.step).transition("opacity", how);
    if (rise) box.top(top + (s.step ? 0 : rise)).transition("top", how);
    return box;
  }
  /** The same, and fades out when it's gone. `make` is asked for it until then. */
  presence(key, shown, make, opts = {}) {
    let s = this.here.get(key);
    const was = s && s.turn >= this.turn - 1;
    if (shown) {
      if (was && s.gone) { s.gone = false; s.step = 1; }
      return [this.enter(key, make(), opts)];
    }
    if (!was || still) return [];
    if (!s.gone) { s.gone = true; const mine = s; this.after(FADE.duration + 30, () => { if (mine.gone) this.here.delete(key); }); }
    s.turn = this.turn;
    return [this.box(key, make(), opts.place).when(Boolean(opts.top), x => x.top(opts.top)).opacity(0).transition("opacity", FADE)];
  }

  /** Called by the press that folds or unfolds. */
  flip(key) { if (!still) this.folds.set(key, { step: 0 }); }
  /** What unfolds under its row. `gap`: the space the column puts between its parts, so it doesn't jump. */
  fold(key, open, make, gap = 0) {
    const s = this.folds.get(key);
    if (!open && !s) return null;
    if (s && s.open !== open) Object.assign(s, { open, step: 0, set: false });
    const box = div().id(`fold-${key}`).w_full().flex_none(), inner = div().id("in").w_full().flex_none().child(make())
      .on_size_change((z, cx) => { this.sizes.set(key, z.height / (settings().zoom || 1)); if (s?.wait) { s.wait = false; this.cx = cx; this.go(s, key); cx.notify(); } });
    if (gap) { box.mt(-gap); inner.pt(gap); }
    if (s) {
      const h = this.sizes.get(key), wide = s.step ? open : !open;
      if (!s.set) { s.set = true; if (h) this.go(s, key); else s.wait = true; }
      // Not measured yet: what closes stands as it is for one more frame.
      if (h || open) box.overflow_hidden().h(wide ? Math.min(TALL, h ?? 0) : 0).opacity(wide ? 1 : 0).transition("height", MOVE).transition("opacity", MOVE);
    }
    return box.child(inner);
  }
  go(s, key) {
    const on = () => this.folds.get(key) === s, open = s.open;
    this.after(FRAME, () => { if (s.open === open) s.step = 1; });
    this.after(FRAME + MOVE.duration + 40, () => { if (on() && s.open === open) this.folds.delete(key); });
  }
}

/** The lit part of a switch, sliding to the chosen one. Goes first in a `relative()` row. */
export const pill = (t, id, x, w, h, top = 2, r = 6) => div().id(`${id}-pill`).absolute().top(top).left(x).w(w).h(h).rounded(r).bg(t.selected).when(!still, el => el.transition("left", MOVE).transition("width", MOVE));

const REST = 7, STEP = 80;
/** Words with a light running over them: still going on. Steps of 80 ms cost less than a spinner. */
export function shine(t, id, text, rest = t.dim) {
  const row = h_flex().id(id).flex_none().text_color(rest).accessibility_label(text), l = [...text], n = l.length + 2 + REST;
  if (still) return row.child(text);
  const over = (i, near) => div().absolute().top(0).left(0).text_color(t.foreground).frames(Array.from({ length: n }, (_, f) => near(Math.abs(f - 1 - i)) ? l[i] : ""), STEP);
  return row.children(l.map((c, i) => div().relative().flex_none().whitespace_nowrap().child(c === " " ? "\u00a0" : c)
    .children(c === " " ? [] : [over(i, d => d === 0), over(i, d => d === 1).opacity(0.5)])));
}
