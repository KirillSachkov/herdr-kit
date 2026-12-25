// How heavy the window is, measured in the window itself: `herdr-app do kit.perf` turns it on and off.
// On, every five seconds each part says in the app's log what it cost: grep kit-perf.
import { setShared, shared } from "herdr";

const KEY = "kit.perf", EVERY = 5000, TICK = 16;
export const measuring = () => shared(KEY) === true;
export const toggle = () => setShared(KEY, !measuring());

/** Times what one copy of the mod does: "draw" is its render, "hear" a message of the engine. */
export class Meter {
  constructor(name) { this.name = name; this.clear(); }
  clear() { this.since = Date.now(); this.of = {}; this.stall = 0; this.last = 0; }
  time(what, run) {
    const t = Date.now();
    try { return run(); } finally {
      const ms = Date.now() - t, s = this.of[what] ??= { n: 0, sum: 0, max: 0, slow: 0 };
      s.n++; s.sum += ms; if (ms > s.max) s.max = ms; if (ms > 8) s.slow++;
    }
  }
  /** Runs while measuring is on. One copy also watches how late a 16 ms timer comes: that is how long the window stood still. */
  watch(cx) {
    this.watching = true;
    cx.spawn(async cx => {
      this.clear();
      const tell = () => {
        const l = Object.entries(this.of).map(([k, s]) => `${k} n=${s.n} avg=${(s.sum / s.n).toFixed(1)} max=${s.max} slow=${s.slow}`);
        if (l.length || this.stall) console.info(`kit-perf ${this.name}: ${l.join("; ")}${this.name === "bar" ? `; stall=${this.stall}` : ""}`);
        this.clear();
      };
      while (measuring()) {
        await cx.sleep(this.name === "bar" ? TICK : 500);
        const now = Date.now();
        if (this.last) this.stall = Math.max(this.stall, now - this.last - TICK);
        this.last = this.name === "bar" ? now : 0;
        if (now - this.since >= EVERY) tell();
      }
      tell();
      this.watching = false;
    });
  }
}
