import { nativeWindows, slash } from "./platform.js";
// The link to herdr-kitd. Each view copy has its own socket: when the copy goes, so does the link.
import { WebSocket } from "websocket";
import { exec, home, checking } from "herdr";
import { keep, known } from "./known.js";
import { T } from "./lang.js";
import { inTurn, once } from "./mail.js";
import { EARLY, GONE, unlinked } from "./talk.js";

export const BIN = (nativeWindows ? slash(home()) : home()) + "/.local/bin/herdr-kitd" + (nativeWindows ? ".exe" : "");
const paths = (key, value) => typeof value === "string" && ["cwd","dir","root","project","path","folder"].includes(key) && value[1] === ":" ? slash(value) : value;
const LINKS = Symbol.for("herdr-kit.links");
/** The newest build of this mod that has a link. A hot reload leaves copies of the older ones behind: most until they are collected, some for good and on screen. */
const NEWEST = Symbol.for("herdr-kit.newest");
const BUILD = (globalThis[NEWEST] ?? 0) + 1;
const ACK = '{"ack":1}';
/** How long a copy has to show that it's on screen: it is asked to draw itself, and what nobody sees isn't drawn. */
const PROOF = 500;
/** After so long a write isn't heard of any more: it takes a frame. */
const LOST = 3000;
const sleep = (cx, ms) => new Promise(done => cx.timer.after(ms, done));

export class Engine {
  /** `topics`: what to follow. `on(topic, data)`: runs before the redraw; false means there is nothing new to draw. */
  constructor(cx, topics, on) {
    this.topics = topics;
    this.on = on;
    this.error = null;
    this.known = known();
    this.redraw = () => cx.notify();
    this.calls = new Map();
    this.n = 0;
    /** A word of the engine is being worked on. No other call can see it up, unless Herdr cut that one short. */
    this.reading = false;
    this.cuts = 0;
    if (!checking()) { cx.spawn(cx => this.stay(cx)); cx.timer.every(1000, cx => { this.revive(cx); if (this.ws) this.send.free(LOST); }); }
  }

  /** What other copies have heard already, for the first drawing. */
  recall() {
    for (const t of this.topics) { const d = t === "chats" ? this.known.chats?.list.slice() : this.known.topics.get(t); if (d) this.on(t, d); }
  }
  /** Lists only: what is said of one chat or folder is for who follows it. */
  heard(topic, d) {
    if (["sessions", "catalog", "usage"].includes(topic)) keep(this.known.topics, topic, d);
    return this.on(topic, d);
  }

  async stay(cx) {
    for (let wait = 300; ; wait = Math.min(wait * 2, 10_000)) {
      // Nobody sees this copy: its link would only cost. `drawn` brings it back.
      if (globalThis[NEWEST] > BUILD && !await this.shown(cx, [this])) { this.parked = true; return; }
      try {
        await this.serve(cx, () => { wait = 300; });
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.lose();
      cx.notify();
      await sleep(cx, wait);
    }
  }

  /** The link is gone: whoever waits for an answer hears of it. */
  lose() {
    for (const { fail } of this.calls.values()) fail(new Error(GONE));
    this.calls.clear();
    this.ws = null;
  }
  /** Herdr cuts a call that runs past half a second, and nothing in it goes on after that, not even a `finally`: nobody would read this link again. So it is made anew; one that is cut again and again waits longer each time. */
  revive(cx) {
    if (!this.reading) return;
    this.reading = false;
    const { link } = this, now = Date.now();
    this.cuts = now - (this.cutAt ?? 0) < 60_000 ? this.cuts + 1 : 0;
    this.cutAt = now;
    globalThis[LINKS]?.delete(link);
    link?.ws.close().catch(() => {});
    this.lose();
    cx.notify();
    cx.spawn(async cx => { await sleep(cx, Math.min(300 * 2 ** this.cuts, 10_000)); await this.stay(cx); });
  }

  /** At every drawing of the part this link is for. */
  drawn(cx) {
    this.seen = true;
    if (!this.parked) return;
    this.parked = false;
    cx.spawn(async cx => { await sleep(cx, 1); await this.stay(cx); });
  }
  /** Whether some of these copies are on screen; `seen` tells which. */
  async shown(cx, engines) {
    for (const e of engines) { e.seen = false; try { e.redraw(); } catch { /* a copy that is gone */ } }
    await sleep(cx, PROOF);
    return engines.some(e => e.seen);
  }
  /** Takes the links of older copies nobody sees. */
  async succeed(cx, links) {
    const old = [...links].filter(l => l.build < BUILD && l.engine);
    if (old.length) await this.shown(cx, old.map(l => l.engine));
    for (const l of old) if (!l.engine.seen) { links.delete(l); l.ws.close().catch(() => {}); }
  }

  async serve(cx, ok) {
    const links = (globalThis[LINKS] ??= new Set());
    // Where another copy is connected this one can be too: no need to ask for the engine by a process.
    if (!links.size || !this.known.at) {
      const r = await exec(BIN, ["ensure"], { timeout: 10_000 });
      if (r.code !== 0) throw new Error(r.stderr.trim() || T("herdr-kitd didn't start"));
      this.known.at = JSON.parse(r.stdout);
    }
    const { port, token } = this.known.at;
    const ws = await WebSocket.connect(`ws://127.0.0.1:${port}/`).catch(e => { this.known.at = null; throw e; });
    this.redraw = () => cx.notify();
    const link = this.link = { build: BUILD, ws, engine: this };
    links.add(link);
    if (BUILD > (globalThis[NEWEST] ?? 0)) { globalThis[NEWEST] = BUILD; cx.spawn(cx => this.succeed(cx, links)); }
    try {
      // Herdr holds a few writes at a time and refuses the rest: a burst of questions would lose some.
      this.send = inTurn(text => ws.write(text));
      await this.send(JSON.stringify({ token }));
      this.ws = ws;
      this.sub = topic => this.call("sub", { topic }).then(d => { if (this.heard(topic, d) !== false) cx.notify(); }, e => {
        // A folder that can't be followed can still be read, or isn't there any more: its view finds out which.
        if (/^(repo|dir):/.test(topic) && !unlinked(e.message) && this.heard(topic, null) !== false) cx.notify();
      });
      for (const topic of this.topics) this.sub(topic);
      // A view that follows nothing yet waits for the link to ask its first question.
      cx.notify();
      for (;;) {
        const m = await ws.read();
        this.reading = true;
        // Before the work: the next message is already on its way.
        this.send(ACK).catch(() => {});
        let news = this.error !== null;
        const take = () => { for (const v of JSON.parse(m, nativeWindows ? paths : undefined)) {
          if (v.ev) { if (this.heard(v.ev, v.data) !== false) news = true; } else {
            const c = this.calls.get(v.id);
            if (!c?.quiet) news = true;
            this.calls.delete(v.id);
            if (v.ok) c?.done(v.data);
            else c?.fail(Object.assign(new Error(v.error), { said: v.said, code: v.code }));
          }
        } };
        if (this.meter?.watching) this.meter.time("hear", take); else take();
        this.error = null;
        ok();
        if (news) cx.notify();
        this.reading = false;
      }
    } finally {
      this.reading = false;
      links.delete(link);
      ws.close().catch(() => {});
    }
  }

  /** `quiet`: whoever asks draws the answer, if there is anything new in it. */
  call(op, args = {}, quiet = false) {
    if (!this.ws) return Promise.reject(new Error(EARLY));
    const id = ++this.n;
    return new Promise((done, fail) => {
      this.calls.set(id, { done, fail, quiet });
      this.send(JSON.stringify({ id, op, ...args }, nativeWindows ? paths : undefined)).catch(fail);
    });
  }

  /** For what must not happen twice: see `once` in mail.js. */
  once(cx, op, args) { return once({ call: (op, args) => this.call(op, args), linked: () => Boolean(this.ws), rest: ms => sleep(cx, ms) }, op, args); }

  /** Topics that change while the copy lives, such as the folder on screen. */
  follow(topic) { this.topics.push(topic); if (this.ws) this.sub(topic); }
  leave(topic) {
    this.topics = this.topics.filter(t => t !== topic);
    if (this.ws) this.call("unsub", { topic }).catch(() => {});
  }

  close() { this.ws?.close().catch(() => {}); }
}
