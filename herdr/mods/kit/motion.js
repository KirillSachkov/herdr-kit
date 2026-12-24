// Motion of the interface: short, only when something changed, drawn by Herdr itself without running this code.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, window } from "herdr";
import { measured } from "./size.js";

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
  constructor() { this.turn = 0; this.here = new Map(); this.folds = new Map(); this.sizes = new Map(); this.on = new Map(); this.lasts = new Map(); this.fits = new Map(); this.lists = new Map(); }
  /** Before every drawing. `calm`: this one shows something else than the last, so what is in it is just there; motion is for what comes under the person's eyes. */
  begin(cx, calm = !this.turn) {
    this.cx = cx; this.turn++; this.calm = calm;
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
      this.here.set(key, s = { step: this.calm ? 2 : 0 });
      const mine = s;
      if (!this.calm) {
        this.after(FRAME, () => { mine.step = 1; });
        this.after(FRAME + how.duration + 60, () => { mine.step = 2; });
      }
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
    if (!s.gone) {
      const mine = s; s.gone = { out: 1 };
      this.after(FRAME, () => { if (mine.gone) mine.gone.out = 0; }); this.after(FRAME + FADE.duration + 30, () => { if (mine.gone) this.here.delete(key); });
    }
    s.turn = this.turn;
    return [this.box(key, make(), opts.place).when(Boolean(opts.top), x => x.top(opts.top)).opacity(s.gone.out).transition("opacity", FADE)];
  }

  /** What is there or isn't as things go: folds by itself when that changes. */
  turned(key, on, make, gap = 0) {
    const was = this.on.get(key);
    if (was !== undefined && was !== on && !this.calm) this.flip(key);
    if (this.on.size > 400) this.on.clear();
    this.on.set(key, on);
    return this.fold(key, on, make, gap);
  }
  /** A place that something takes and leaves: it unfolds with it, and folds away with what stood there last. `what` goes to `make`; nothing: the place is empty. */
  slot(key, what, make, gap = 0) {
    if (what) this.lasts.set(key, what);
    const last = this.lasts.get(key), el = this.turned(key, Boolean(what), () => last ? make(last) : div(), gap);
    if (!el) this.lasts.delete(key);
    return el;
  }
  /** Rows that come and go one by one, [[id, make]]: a new one makes room, one that left folds away where it stood. */
  rows(key, now) {
    const was = this.lists.get(key), all = now.map(([id, make]) => ({ id, make, on: true }));
    for (const [n, old] of (was ?? []).entries()) if (!now.some(([id]) => id === old.id)) all.splice(n ? all.findIndex(x => x.id === was[n - 1].id) + 1 : 0, 0, { ...old, on: false });
    const drawn = [], left = [];
    for (const x of all) {
      const id = `${key}-${x.id}`;
      if (was && !was.some(o => o.id === x.id)) this.on.set(id, false);
      const el = this.turned(id, x.on, () => x.make(drawn.length));
      if (el) { drawn.push(el); left.push(x); } else this.on.delete(id);
    }
    this.lists.set(key, left);
    return drawn;
  }
  /** What keeps its place while something else is shown in it: goes from the height of the last to the height of this. `stamp`: what is shown. */
  fit(key, stamp, el) {
    let s = this.fits.get(key);
    if (!s || s.turn < this.turn - 1) this.fits.set(key, s = { stamp });
    if (s.stamp !== stamp) {
      s.stamp = stamp;
      if (!still && !this.calm && s.h) { const mine = s.move = { from: s.h, step: 0 }; this.after(FRAME, () => { mine.step = 1; }); this.after(FRAME + MOVE.duration + 40, () => { if (s.move === mine) s.move = null; }); }
    }
    s.turn = this.turn;
    if (this.fits.size > 50) for (const [k, v] of this.fits) if (v.turn < this.turn - 1) this.fits.delete(k);
    return div().id(`fit-${key}`).w_full().flex_none().when(Boolean(s.move), x => x.overflow_hidden().h(s.move.step ? s.h : s.move.from).transition("height", MOVE))
      .child(measured(div().id(`fits-${key}`).w_full().flex_none().child(el), ({ h }) => { s.h = h; }));
  }
  /** What stands in the middle was `from` pixels off a moment ago, because its place got wider or narrower: `shifted` things go from there. */
  shift(from) {
    if (still || !from) return;
    const mine = this.off = { from, step: 0 };
    this.after(FRAME, () => { mine.step = 1; });
    this.after(FRAME + MOVE.duration + 40, () => { if (this.off === mine) this.off = null; });
  }
  shifted(el) { return this.off ? el.relative().left(this.off.step ? 0 : this.off.from).transition("left", MOVE) : el; }
  /** Called by the press that folds or unfolds. */
  flip(key) { if (!still) this.folds.set(key, { step: 0 }); }
  /** What unfolds under its row. `gap`: the space the column puts between its parts, so it doesn't jump. */
  fold(key, open, make, gap = 0) {
    const s = this.folds.get(key);
    if (!open && !s) return null;
    if (s && s.open !== open) Object.assign(s, { open, step: 0, set: false });
    const box = div().id(`fold-${key}`).w_full().flex_none(), inner = measured(div().id(`sized-${key}`).w_full().flex_none().child(make()),
      ({ h }, cx) => { this.sizes.set(key, h); if (s?.wait) { s.wait = false; this.cx = cx; this.go(s, key); cx.notify(); } });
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

/** What is in a side of the window comes in from its edge when that side is opened. Kept by the view that is the whole of it. */
export class Arrival {
  /** `came`: when the side was opened; `from`: how far off it starts. The first drawing after that begins it. */
  put(el, cx, came, from) {
    if (came && came !== this.came) {
      this.came = came;
      if (!still && Date.now() - came < 400) {
        const mine = this.move = { step: 0 };
        cx.spawn(async cx => { await cx.sleep(FRAME); mine.step = 1; cx.notify(); await cx.sleep(MOVE.duration + 40); if (this.move === mine) this.move = null; cx.notify(); });
      }
    }
    return this.move ? el.relative().left(this.move.step ? 0 : from).opacity(this.move.step).transition("left", MOVE).transition("opacity", MOVE) : el;
  }
}

/** The lit part of a switch, sliding to the chosen one. Goes first in a `relative()` row. */
export const pill = (t, id, x, w, h, top = 2, r = 6) => div().id(`${id}-pill`).absolute().top(top).left(x).w(w).h(h).rounded(r).bg(t.selected).when(!still, el => el.transition("left", MOVE).transition("width", MOVE));
