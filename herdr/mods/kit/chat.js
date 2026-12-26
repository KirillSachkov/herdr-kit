// The chat in the middle: a new one, or a conversation with an agent.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle, Scrollbar } from "gpui-base";
import { checking, home, pickFiles, window } from "herdr";
import { Chats } from "./chats.js";
import { action } from "./comments.js";
import { bindKeys, chip, Composer } from "./composer.js";
import { asOfNow, Conversation, outgoing } from "./conversation.js";
import { Engine } from "./engine.js";
import { aim, around, HEAD, markAt, PAD, plan, portion } from "./feed.js";
import { Folders } from "./folders.js";
import { fontKey } from "./font.js";
import { ahead } from "./changes.js";
import { aheadTree } from "./files.js";
import { Fresh } from "./fresh.js";
import { tip } from "./keys.js";
import { point, T } from "./lang.js";
import { down, Menus, sift } from "./menus.js";
import { appName, base, feedMenu, only } from "./model.js";
import { prose } from "./prose.js";
import { keep, known } from "./known.js";
import { measured, zoom } from "./size.js";
import * as store from "./store.js";
import { absent, agentOf, here, inShell, loginOf, modesOf, nameOf } from "./agents.js";
import { EFFORTS, handover, letter, modelName, leads, parts, resolve, speedsOf, suits, unlinked, upNext, within, wrong } from "./talk.js";
import { FADE, GLIDE, MOVE, Motion, pill } from "./motion.js";
import { changes, drop, output, Turn } from "./turn.js";
import { icon, iconButton, line, linked, mark, pictures, relinked, shot, shown, programIcon, spinner } from "./ui.js";
import { folderOf, startOf, there, where } from "./where.js";
import { going, tray } from "./work.js";

const WIDTH = 736;
/** Turns drawn at once; earlier ones come by a button. */
const TURNS = 10, ITEMS = 200;
// The parts of the feed: earlier turns, a mark, the rest, its end.
const MARK = 2, END = 4;
/** When a thread that has just come is let alone with its panel, in milliseconds. */
const AHEAD = 300;
/** Conversations kept ready to be shown at once; the engine has the others. */
const PAGES = 8;
/** How long the page before may stay on screen after a press, in milliseconds. */
const PATIENCE = 220;

/** How much of what is drawn lies under the view. */
const under = s => s.content_size().height - s.offset().y - s.viewport_size().height;
/** Whether a view shows this already. The things in a turn are replaced when they change, so it's enough to compare which they are. */
const same = (s, w) => s.look === w.look && s.near === w.near && s.x.user === w.x.user && s.x.rest.length === w.x.rest.length && s.x.rest.every((i, n) => i === w.x.rest[n]);

/** What is unfolded on a page. `rev` moves with every change: one thing folded and another unfolded are as many as before. */
class Open extends Set {
  rev = 0;
  add(id) { if (!this.has(id)) this.rev++; return super.add(id); }
  delete(id) { const had = super.delete(id); if (had) this.rev++; return had; }
  flip(id) { if (!this.delete(id)) this.add(id); }
}

export class Chat {
  constructor(cx) {
    this.sessions = []; this.chats = new Chats(); this.catalog = {};
    /** Good at any time, unlike the one a press brings. */
    this.cx = cx;
    /** Everything known about a chat on this screen, by the engine's id; "new" is the one being written. */
    this.pages = new Map();
    this.motion = new Motion();
    this.menus = new Menus(this.motion, () => this.now?.composer.focus());
    this.engine = new Engine(cx, ["chats", "catalog", "sessions"], (topic, d) => this.hear(topic, d));
    this.folders = new Folders(this.engine);
    this.fresh = new Fresh(this);
    this.focus = store.keyboard.feed = cx.focus_handle();
    this.said = store.said.reader(false); this.words = store.words.reader(false);
    if (!checking()) { bindKeys(cx); this.fresh.fields(); }
    this.models = InputState.new({ placeholder: T("Find a model") }); this.models.on("change", (_e, cx) => cx.notify());
    this.query = InputState.new({ placeholder: T("Find in the chat") });
    if (checking()) { this.sample(cx); return; }
    this.query.on("change", (_e, cx) => this.search(cx));
    for (const [e, on] of [["focus", true], ["blur", false]]) this.query.on(e, () => { store.keyboard.find = on; });
    cx.timer.every(90, cx => this.watch(cx));
  }

  /** What didn't work, in words; the rest of it is for the tooltip. */
  get failed() { return this.bad?.text ?? null; }
  set failed(e) { this.bad = e === null ? null : wrong(e); }

  // What is on screen

  page(cx, id, agent, cwd) {
    let p = this.pages.get(id);
    if (p) return p;
    // The conversation, and how it's shown here.
    p = Object.assign(new Conversation(), { id, agent, cwd, limit: ITEMS, shown: TURNS, tail: 0, seats: new Map(), gone: [], ticks: 0, open: new Open(), set: new Map(), stick: true, scroll: ScrollHandle.new() });
    p.composer = new Composer(cx, {
      rows: id === "new" ? 2 : 1, placeholder: id === "new" ? T("Describe the task. @ for files, / for commands") : T("Message"),
      engine: this.engine, agent: () => upNext(p.state) ?? p.agent, focused: on => { store.keyboard.chat = on; if (on) known().typing = null; this.light(on); },
      send: (cx, swift) => this.send(cx, p, swift), long: (cx, text) => this.long(cx, p, text), changed: cx => this.keep(cx, p),
      past: () => p.items.filter(i => i.kind === "user" && i.text && !letter(i.text)).map(i => i.text).reverse(),
      paste: cx => this.paste(cx, p), escape: cx => this.escape(cx, p),
      // As the agent will read it: from the folder it works in.
      cwd: () => p.cwd,
    });
    const d = store.draftOf(id);
    if (d) p.composer.put(d);
    this.pages.set(id, p);
    return p;
  }
  get now() { return this.pages.get(this.at) ?? null; }
  /** The edge of the field tells who has the keyboard. A press or a menu takes it for a moment and gives it back: that isn't shown. */
  light(on) {
    const n = this.lights = (this.lights ?? 0) + 1;
    if (on) { this.lit = true; return; }
    const dim = cx => { if (this.lights !== n) return; if (this.menus.now || store.covered()) { cx.timer.after(250, dim); return; } this.lit = false; cx.notify(); };
    this.cx.timer.after(250, dim);
  }

  /** Follows what the person opened. Runs outside of drawing: it makes fields and scrolls. */
  async turn(cx, o) {
    this.failed = null;
    const mine = () => this.want === o.at, soon = cx.sleep(PATIENCE), keys = cx.sleep(40);
    if (o.new) {
      const { project } = store.draft();
      this.page(cx, "new", store.lastAgent(), project);
      if (project && !this.folders.checkouts(project)) await Promise.race([soon, this.folders.trees(project)]);
      if (!mine()) return;
      this.await(null); this.land("new");
      cx.notify();
    } else {
      // The page on screen stays until the next one can be drawn whole. What takes longer than an eye forgives is waited for on an empty page: its name is on the bar.
      let id = null, whole = false;
      soon.then(() => { if (mine() && !whole && this.at !== id) { this.land(id); cx.notify(); } });
      try {
        // One the engine doesn't have any more is made again from what it was.
        id = this.chats.heard && !this.chats.list.some(c => c.id === o.chat) ? null : o.chat ?? null;
        if (!id && !o.session && !o.fork) { whole = true; return store.openNew(); }
        if (!id) {
          const known = o.session && this.chats.list.find(c => c.session === o.session);
          const r = known ? { chat: known.id } : await this.engine.call("chat.new", { agent: o.agent, cwd: o.cwd, session: o.session, fork: o.fork, before: o.before, of: o.of, leg: o.leg, title: o.title, updated: 0, open: o.order });
          if (!mine()) return;
          id = r.chat;
          // What was written in it goes over to it.
          const said = o.chat && o.chat !== id ? store.draftOf(o.chat) : null;
          if (said) { store.keepDraft(id, said); store.keepDraft(o.chat, null); }
          store.knowChat({ chat: id });
        }
        const p = this.page(cx, id, o.agent, o.cwd);
        p.from = null; p.limit = ITEMS;
        this.await(this.at === id ? null : id);
        this.home(p); this.forget(p);
        const branch = this.branch(p);
        await this.engine.call("chat.open", { chat: id, limit: p.limit, show: true });
        if (this.next === id) await Promise.race([soon, Promise.all([p.branch ? null : branch, this.drawn(cx, p)])]);
      } catch (e) {
        if (mine()) this.failed = e;
      }
      if (!mine()) return;
      whole = true;
      if (this.at !== id) this.land(id);
      cx.notify();
    }
    // The press that opened it gives the keyboard to what's under it; take it once that's over.
    await keys;
    if (mine() && store.chatShown()) this.now?.composer.focus();
    cx.notify();
  }
  /** The page that comes after the one on screen: followed and drawn already, not seen yet. */
  await(id) {
    if (this.next && this.next !== id) this.unfollow(this.next);
    this.next = id;
    this.ofKids();
  }
  /** Everything on a page has its size, its visuals and pictures, and it stands at its end. */
  async drawn(cx, p) {
    this.settle(p); cx.notify();
    const made = s => s.near === "-" || s.h !== undefined && !s.waits && ![...s.visuals.values()].some(v => v.hold.waits?.());
    while (this.next === p.id && !(p.whole && p.foot !== undefined && [...p.seats.values()].every(made) && p.scroll.content_size().height && under(p.scroll) <= 1)) {
      if (under(p.scroll) > 1) { p.scroll.scroll_to_item(END); cx.notify(); }
      await cx.sleep(4);
    }
  }
  /** Shows a page from now on, null: an empty one. One that has its words is there at once, those of a slow one fade in. */
  land(id) {
    this.leave();
    this.at = id;
    if (this.next === id) this.next = null;
    const p = this.now;
    this.landed = true;
    if (p) { p.slow = !p.ready; if (id !== "new") { this.home(p); this.settle(p); this.prepare(p); } }
  }
  /** The panel beside the thread opens at once: what it shows first is read before, once the thread stands. */
  prepare(p) {
    this.cx.timer.after(AHEAD, async () => {
      if (p !== this.now || window()?.visible === false) return;
      try {
        const { top } = await this.folders.find(p.cwd), root = top ? store.treeOf(top) : p.cwd;
        await Promise.all([top && ahead(this.engine, root), aheadTree(this.engine, root)]);
      } catch { /* The panel reads it itself and says what is wrong. */ }
    });
  }
  branch(p) { return this.engine.call("git.trees", { root: p.cwd }).then(r => { p.branch = r.branch; }, () => {}); }
  forget(p) {
    this.pages.delete(p.id); this.pages.set(p.id, p);
    for (const [id, old] of this.pages) {
      if (this.pages.size <= PAGES) return;
      if (id === "new" || old === p || old.busy || old.edit) continue;
      old.composer.release(); old.scroll.release(); this.pages.delete(id);
      for (const s of [...old.gone, ...old.seats.values()]) drop(s);
    }
  }
  unfollow(id) { this.engine.call("unsub", { topic: `chat:${id}` }).catch(() => {}); }
  /** A chat off screen isn't followed: the list tells when it finishes or asks. */
  leave() {
    if (this.at && this.at !== "new") this.unfollow(this.at);
    this.menus.now = this.big = this.found = null;
  }

  hear(topic, d) {
    // Lists of all threads come whenever any agent anywhere does something. On screen here is only whether this one is open elsewhere, and the names of projects.
    if (topic === "sessions") { const was = this.elsewhere(); this.sessions = d; this.folders.learn(d); return this.at === "new" || this.elsewhere() !== was; }
    else if (topic === "catalog") { this.catalog = d ?? {}; this.learned?.clear(); }
    else if (topic === "chats") {
      const { shown } = this.chats.hear(d);
      // The first thing a new link says: what was followed before has to be asked for again.
      const back = this.link !== this.engine.ws;
      if (back) {
        this.link = this.engine.ws; relinked();
        if (unlinked(this.failed)) this.failed = null;
        // One the engine has forgotten is made again from what it was.
        if (this.at && this.at !== "new" && !this.chats.list.some(c => c.id === this.at)) this.want = null;
        else if (this.now && this.at !== "new") this.engine.call("chat.open", { chat: this.at, limit: this.now.limit }).catch(e => { this.failed = e; });
      }
      return this.ofKids() || back || this.at === "new" && shown;
    } else if (topic.startsWith("chat:")) {
      const p = this.pages.get(topic.slice(5));
      // One we left before it was opened: the request to follow it came last.
      if (!p || p !== this.now && p.id !== this.next) { this.unfollow(topic.slice(5)); return false; }
      // The agent shows something: beside its own conversation only, and the keyboard stays where it is.
      if (d.show) { if (p === this.now && store.chatShown()) this.present(p, d.show); return false; }
      const { first, done } = p.hear(d);
      p.agent = p.state?.agent ?? p.agent;
      // The way there folds itself when the answer is ready.
      if (done && !p.open.has(done)) p.seats.get(done)?.motion.flip(done);
      if (d.state) p.ticks++;
      if (p.stick) p.scroll.scroll_to_item(END);
      else if (d.snapshot && p.mark?.wait) { p.mark.wait = false; this.lift(this.cx, p); }
      const moved = this.settle(p);
      if (d.snapshot) { p.landed?.(); p.landed = null; }
      return Boolean(!d.item || first || moved);
    }
  }
  present(p, { path, line }) {
    const writes = store.keyboard.chat;
    store.openFile(null, path, { quiet: true, ...(line ? { a: line } : {}) });
    // A terminal that leaves the panel takes the keyboard from everybody.
    if (writes) for (const ms of [40, 250]) this.cx.timer.after(ms, () => { if (this.now === p && store.chatShown() && !store.inChat()) p.composer.focus(); });
  }
  /** Brings what the children of the threads here ask in line with the list; true when it's something else than before. */
  ofKids() {
    let moved = false;
    for (const p of [this.now, this.next && this.pages.get(this.next)]) {
      if (!p || p.id === "new") continue;
      const l = this.chats.asksUnder(p.id), key = x => `${x.chat.id} ${x.ask.id} ${x.chat.title}`;
      moved ||= l.map(key).join() !== p.others.map(key).join();
      p.others = l;
    }
    return moved;
  }
  elsewhere() { const of = this.now?.state?.session; return of ? this.sessions.find(s => s.session === of)?.live?.app : undefined; }

  // The turns on screen, each a view of its own: a word that comes redraws one of them

  /** What has to be drawn now: what `plan` says, and for each turn `look`: all else it shows, as one text. */
  plan(p) {
    const o = plan(p.turns, { shown: p.shown, tail: p.tail, older: p.older, mark: p.mark, range: p.range, height: key => p.seats.get(key)?.h });
    const all = `${this.wide} ${zoom()} ${fontKey()} ${p.state?.status} ${p.state?.session} ${p.state?.legs?.length} ${p.open.rev} ${p.mark?.hit ?? ""} ${Boolean(this.found)} ${pictures()}`;
    for (const w of [...o.older, ...o.body]) w.look = `${all} ${w.last} ${w.next?.id} ${w.next?.turn} ${w.x.live} ${w.x.after} ${w.x.live || w.x.back ? p.ticks : 0} ${w.side}`;
    return o;
  }
  /** Which stretch of the conversation is drawn; true when it moved. */
  watched(p) {
    // A scroll tells sizes as they are written here; `on_size_change` tells them zoomed.
    const s = p.scroll, vh = s.viewport_size().height, total = s.content_size().height, was = p.range;
    if (!vh || !total) return false;
    p.range = aim(was, { off: p.stick ? Math.max(0, total - vh) : s.offset().y, vh, total });
    return p.range !== was;
  }
  /** Brings the views in line with it; true when some came or went. Makes views, so never during a drawing. */
  settle(p) {
    for (const s of p.gone.splice(0)) drop(s);
    this.watched(p);
    const { older, body } = this.plan(p), on = new Set(), all = [...older, ...body], none = all.filter(w => !p.seats.has(w.key));
    // A page nobody sees yet is made over several frames, and the one on screen goes on moving.
    const now = this.next === p.id ? portion(none) : new Set(none);
    p.whole = now.size === none.length;
    let moved = false;
    for (const w of all) {
      on.add(w.key);
      const s = p.seats.get(w.key);
      if (!s && !now.has(w)) moved = true;
      else if (!s) { const seat = { chat: this, p, ...w }; seat.view = this.cx.new(Turn, { seat }); p.seats.set(w.key, seat); moved = true; }
      else if (!same(s, w)) { Object.assign(s, w); s.view.set_props({ seat: s }); }
    }
    // Still in the last drawing: let go of after the next one.
    for (const [key, s] of p.seats) if (!on.has(key)) { p.seats.delete(key); p.gone.push(s); moved = true; }
    return moved;
  }
  /** Draws the chat itself. What is asked for during a press in a view inside a view may redraw only that view: then the chat's own clock does it. */
  again() { this.cx.notify(); this.stale = true; }
  show(pic) { this.big = pic; this.again(); }
  /** Puts the turns over the mark without a move of what is under it. A scroll told from here comes a frame late, so:
   *  0 – they are laid out unseen, to be measured; 1 – they are in their place, and everything is drawn as much higher as they are tall;
   *  2 – the scroll is told, and Herdr itself takes the shift away on the frame that comes with it. */
  lift(cx, p) {
    const mine = p.lift = { step: 0 }, to = (cx, step) => { if (p.lift === mine) { mine.step = step; if (step === 2) p.scroll.scroll_to_item(MARK); cx.notify(); } };
    cx.spawn(async cx => {
      await cx.sleep(60); to(cx, 1);
      await cx.sleep(50); to(cx, 2);
      await cx.sleep(120); if (p.lift === mine) { p.lift = null; cx.notify(); }
    });
  }
  still(p) { p.stick = false; p.wheel = Date.now() + 450; this.again(); }
  /** How much of the conversation is cut above because its place got lower. */
  cut(p) { return p.foot === undefined ? 0 : Math.max(0, Math.round(p.scroll.viewport_size().height - (this.height ?? 0) + p.foot)); }
  /** Back to the end, and to a few turns. */
  home(p) { p.stick = true; p.lid = 0; p.shown = TURNS; p.tail = 0; p.mark = null; p.scroll.scroll_to_item(END); }
  /** Stays at the end while new text comes, until the person scrolls up. */
  watch(cx) {
    if (this.stale) { this.stale = false; cx.notify(); }
    const p = this.now;
    if (!p || window()?.visible === false || !store.chatShown()) return;
    // The clocks of what is going on, once a second.
    if (Date.now() - (this.tick ?? 0) > 1000 && (p.working || p.state?.jobs?.length)) { this.tick = Date.now(); p.ticks++; this.settle(p); if (p.state.jobs?.length) cx.notify(); }
    if (this.menus.now === "jobs" && !p.state?.jobs?.some(j => j.back)) { this.menus.close(); cx.notify(); }
    if (p.peek && this.menus.now === "jobs" && Date.now() - p.peek.at > 1500) this.read(cx, p);
    const s = p.scroll, left = under(s), size = `${s.content_size().height} ${s.viewport_size().height}`;
    if (this.watched(p) && this.settle(p)) cx.notify();
    if (Date.now() - (p.wheel ?? 0) <= 100) return;
    // Grown (or the room for it shrank) under a view that follows it: go after it.
    if (p.stick && left > 1 && p.size !== size) { p.size = size; s.scroll_to_item(END); cx.notify(); }
    // At the very top what was cut above comes down.
    else if (!p.stick && s.offset().y <= 1 && Math.abs(this.cut(p) - (p.lid ?? 0)) > 1) { p.lid = this.cut(p); cx.notify(); }
    // The end of what is drawn: more turns, or the end itself.
    else if (!p.stick && left < 40) { if (p.tail) p.tail = Math.max(0, p.tail - TURNS); else p.stick = true; this.settle(p); cx.notify(); }
  }

  // Doing things

  async guard(cx, run) {
    this.failed = null;
    try { await run(); } catch (e) { this.failed = e; }
    cx.notify(); this.again();
  }
  paste(cx, p) { cx.spawn(cx => this.guard(cx, async () => { p.composer.attach(await this.engine.call("clipboard")); })); }
  attach(cx, p) { cx.spawn(cx => this.guard(cx, async () => { p.composer.attach(await pickFiles({ prompt: T("Attach"), multiple: true })); p.composer.focus(); })); }
  escape(cx, p) {
    if (this.big) this.big = null;
    else if (this.found) this.unfind(p);
    else if (p.edit) this.unedit(cx, p);
    else if (["working", "blocked"].includes(p.state?.status)) this.stop(cx, p);
  }
  stop(cx, p) { cx.spawn(cx => this.guard(cx, () => this.engine.call("chat.stop", { chat: p.id }))); }

  /** What is begun here outlives the app. */
  keep(cx, p) {
    const n = p.kept = (p.kept ?? 0) + 1, save = () => { if (p.kept === n && !p.busy) store.keepDraft(p.id, p.edit ? null : p.composer.held); };
    if (cx) cx.timer.after(400, save); else save();
  }
  flush() { for (const p of this.pages.values()) if (!p.edit && !p.busy) store.keepDraft(p.id, p.composer.held); }
  long(cx, p, text) { cx.spawn(cx => this.guard(cx, async () => { p.composer.attach(await this.engine.call("text", { text })); })); }

  // Work of the agent apart from its answer

  read(cx, p) {
    const k = p.peek;
    k.at = Date.now();
    this.engine.call("chat.job", { chat: p.id, of: k.id, do: "read" }).then(r => { k.text = r.text; }, () => { if (p.peek === k) p.peek = null; });
  }
  acts(p) {
    const call = (cx, op, args) => cx.spawn(cx => this.guard(cx, () => this.engine.call(op, { chat: p.id, ...args })));
    return {
      flip: id => p.open.flip(id),
      peek: (cx, j) => { if (p.peek?.id === j.id) p.peek = null; else { p.peek = { id: j.id, at: 0 }; this.read(cx, p); } },
      show: (cx, j) => { this.menus.close(); p.open.add(j.item); this.jump(cx, p, j.item, 0); },
      stop: (cx, j) => call(cx, "chat.job", { of: j.id, do: "stop" }),
      now: (cx, q) => { p.stick = true; call(cx, "chat.queue", { of: q.id, do: "now" }); },
      drop: (cx, q) => call(cx, "chat.queue", { of: q.id, do: "drop" }),
      edit: (cx, q) => cx.spawn(cx => this.guard(cx, async () => {
        const r = await this.engine.call("chat.queue", { chat: p.id, of: q.id, do: "drop" });
        p.composer.put({ text: r.text }); p.composer.attach(r.files); p.composer.focus();
      })),
    };
  }

  // Search in the conversation, in what isn't loaded here as well

  look(cx) { if (this.now?.id === "new" || !this.now) return;
    this.found ??= { hits: [], n: 0 }; this.query.focus(); this.search(cx); }
  unfind(p) { this.found = null; if (p.mark) p.mark = { ...p.mark, hit: null }; this.query.set_value(""); p.composer.focus(); }
  search(cx) {
    const p = this.now, f = this.found, q = this.query.value().trim(), turn = this.turnOf = (this.turnOf ?? 0) + 1;
    if (!p || !f) return;
    cx.spawn(async cx => {
      await cx.sleep(140);
      if (this.turnOf !== turn) return;
      const hits = q ? await this.engine.call("chat.find", { chat: p.id, q }).catch(() => []) : [];
      if (this.found !== f || this.turnOf !== turn) return;
      f.hits = hits; f.q = q; f.n = hits.length - 1;
      if (hits.length) await this.jump(cx, p, hits[f.n].id, hits[f.n].from_end);
      cx.notify();
    });
  }
  /** Backwards from the newest one, around at the ends. */
  step_find(cx, d) {
    const f = this.found, p = this.now;
    if (!f?.hits.length) return;
    f.n = (f.n + d + f.hits.length) % f.hits.length;
    this.jump(cx, p, f.hits[f.n].id, f.hits[f.n].from_end);
  }
  /** Brings one item to the top of the view, loading and unfolding what hides it. */
  jump(cx, p, id, back) {
    return new Promise(done => cx.spawn(async cx => {
      p.stick = false; p.wheel = Date.now() + 800;
      if (!p.index.has(id) && back > p.items.length) {
        p.limit = back + 40;
        const landed = new Promise(r => { p.landed = r; });
        await this.engine.call("chat.open", { chat: p.id, limit: p.limit }).catch(() => {});
        await Promise.race([landed, cx.sleep(1500)]);
      }
      const list = p.turns, at = list.findIndex(x => x.user?.id === id || x.rest.some(i => i.id === id));
      if (at < 0) return done();
      const x = list[at];
      Object.assign(p, around(list.length, Math.max(0, at - 1), TURNS));
      if (x.steps.some(i => i.id === id)) p.open.add(x.id);
      const g = [...parts(x.steps), ...parts(x.answer)].find(y => y.group?.some(i => i.id === id)), i = p.items[p.index.get(id)];
      if (g) { p.open.add(g.id); if (i.kind === "think" || !i.tool?.title.toLowerCase().includes((this.found?.q ?? "").toLowerCase())) p.open.add(id); }
      if (i.kind === "user") p.open.add(`m-${id}`);
      // A scroll goes only as far as it takes to show a point. So first one a screen below the place, then one a little above it: from either side the place ends up near the top.
      const over = this.found ? 100 : 60, to = y => { p.mark = markAt(x, { y, hit: id }); if (this.settle(p)) cx.notify(); p.scroll.scroll_to_item(MARK); cx.notify(); };
      to(p.scroll.viewport_size().height - over);
      await cx.sleep(120);
      to(-over - this.cut(p));
      await cx.sleep(20);
      if (this.settle(p)) cx.notify();
      done();
    }));
  }

  /** The checkout a page is in; outside git, and until it's known, its folder. */
  top(p) { return this.folders.at(p.cwd)?.top ?? p.cwd; }
  /** The same, with the panel turned to it: it may be showing another checkout. */
  beside(p) { const top = this.top(p); store.setTree(top, top); return top; }
  /** Comments left in the files of this chat go with the message. */
  notes(p, root) { return p.notes(store.notes(), [this.top(p), p.cwd, root]); }

  /** Words in the field answer the question of the thread's own agent. */
  replies(p) { return Boolean(p.state?.asks?.length) && !p.waits[0].of && !p.composer.files.length && !p.edit && !p.state.to; }
  /** After the turn that is going; `swift`: into it, and from an empty field the first that waits goes. `root`: sent from beside the code: all comments of that folder. `now`: the comments with the lines they are about by now. */
  send(cx, p, swift, root, now) {
    if (p.busy) return;
    if (!now && this.notes(p, root).length) {
      p.busy = true;
      cx.spawn(async cx => {
        const old = this.notes(p, root), now = await Promise.race([asOfNow(this.engine, old), cx.sleep(1000).then(() => old)]);
        p.busy = false;
        this.send(cx, p, swift, root, now); cx.notify();
      });
      return;
    }
    const ask = p.state?.asks?.[0], edit = p.edit, beside = root !== undefined;
    // Comments sent from beside the code answer no question, and what is half written here stays: it may be the answer.
    const apart = beside && (ask || edit), list = now ?? [], kept = p.composer.held, { text, title } = outgoing(apart ? "" : p.composer.text, list), files = apart ? [] : kept.files.map(f => f.path);
    if (!text && !files.length) {
      const first = p.state?.queue?.[0];
      // One for another agent would stop the work of this one: that takes its own button.
      if (swift && first && !edit && !beside && !p.state.to) this.acts(p).now(cx, first);
      return;
    }
    // Its question stands behind a child's: these words wait for it, they don't answer what the person hasn't seen.
    if (ask && p.waits[0].of) swift = false;
    // Words instead of a button: an answer to a question, or why not. An earlier message said anew is neither, nor are words for the agent that goes on.
    else if (!beside && this.replies(p)) {
      p.composer.clear(); this.keep(null, p);
      if (ask.kind === "question") this.reply(cx, p, [...p.asked.on, text], list, kept);
      else this.answer(cx, p, { ask }, { choice: "deny", message: text }, list, kept);
      return;
    }
    p.busy = true;
    this.failed = null;
    // The field is free at once: a new worktree takes its time, and what is written meanwhile is another message.
    // Without one the words stay until they stand in the conversation: a moment with neither would be a blink.
    let stays = p.id === "new" && store.draft().tree !== "new";
    const free = () => { if (stays) { stays = false; p.composer.less(kept); } };
    if (!apart) { if (edit) this.unedit(null, p); else if (!stays) p.composer.clear(); }
    cx.spawn(async cx => {
      // `q`: the chat it goes to. Words that didn't get through come back into its field.
      let q = p.id === "new" ? null : p;
      try {
        if (!q) q = await this.begin(cx, p, text, title, free);
        const shown = this.now === q;
        if (shown) this.home(q);
        this.settle(q);
        cx.notify();
        if (p !== q && shown) await this.engine.call("chat.open", { chat: q.id, limit: ITEMS });
        await this.engine.call("chat.send", { chat: q.id, text, files, ...(edit && !apart ? { instead: edit.id } : swift ? {} : { later: true }) });
        if (list.length) store.markSent(list);
        if (shown && this.now === q) q.composer.focus();
      } catch (e) {
        this.failed = e;
        const back = q ?? p;
        if (apart || stays) ; else if (edit) { const was = back.composer.held; back.composer.set(kept.text); back.composer.files = kept.files; back.edit = { ...edit, was }; } else back.composer.put(kept);
      }
      if (p.id === "new") q?.say(null);
      p.busy = false;
      // Until now a message on its way was still a draft, in case the app went.
      for (const x of new Set([p, q ?? p])) this.keep(null, x);
      if (q && this.now === q) this.settle(q);
      cx.notify();
    });
    cx.notify();
  }
  /** Makes a chat for its first message and shows it, with the message in it already. A person who has gone elsewhere meanwhile stays there. */
  async begin(cx, p, text, title, free) {
    let d = store.draft();
    const agent = store.lastAgent(), set = this.chosen(p);
    if (!d.project) throw new Error(T("Choose a project##ask"));
    // The checkout chosen last time may be gone by now: then it's the project's own, as the row under the field says.
    if (d.tree && d.tree !== "new") d = there(d, await this.folders.trees(d.project));
    const r = await this.engine.call("chat.new", { agent, ...startOf(d), title, ...set }), q = this.page(cx, r.chat, agent, r.cwd);
    if (d.tree === "new") this.folders.forget(d.project);
    // The next one doesn't start in a new worktree by itself, nor in one that is gone.
    if (store.draft().project === d.project && (d.tree === "new" || !d.tree)) store.setDraft({ tree: null, from: null });
    q.ready = true; q.say(text); free();
    // The field has just let go of these words: they are there at once.
    q.fresh.clear();
    // Known already, as a rule: the row under the field has it from the first moment.
    const git = d.tree !== "new" && this.folders.checkouts(d.project);
    if (git) q.branch = where(d, git).branch;
    store.setFold(r.project, true);
    if (this.at !== "new" || !store.chatShown()) return q;
    // What was written while it was made goes on in it.
    if (p.composer.full) { q.composer.put(p.composer.held); p.composer.clear(); }
    // The field goes down from the middle to its place under the conversation.
    q.from = { at: Date.now(), rise: this.fresh.rise(this.height) };
    store.openChat({ chat: r.chat, agent, cwd: r.cwd, project: r.project, title });
    this.want = store.opened().at; this.await(null); this.at = r.chat;
    this.branch(q);
    return q;
  }
  /** `of`: the child that asks, if it isn't this thread; `list`: comments said with it; `kept`: what was in the field, to put back if it doesn't get there. */
  answer(cx, p, { ask, of }, a, list = [], kept = null) {
    cx.spawn(cx => this.guard(cx, async () => {
      try { await this.engine.call("chat.answer", { chat: of?.id ?? p.id, ask: ask.id, ...a }); }
      catch (e) { if (kept) p.composer.put(kept); throw e; }
      if (list.length) store.markSent(list);
    }));
  }
  /** Goes to the next question, or sends the answers once all are there. */
  reply(cx, p, words, list = [], kept = null) {
    const x = p.waits[0], notes = [...p.asked.notes, ...list], answers = p.reply(words, list);
    if (answers) this.answer(cx, p, x, { choice: "allow", answers }, notes, kept);
    cx.notify();
  }

  /** What this chat runs with: chosen here, else the agent's own settings. */
  chosen(p) {
    const s = p.id === "new" ? store.taste(p.agent) : p.state?.to ? { mode: p.state.mode, ...p.state.to } : p.state ?? {};
    return { model: s.model ?? undefined, effort: s.effort ?? undefined, speed: s.speed ?? undefined, mode: s.mode ?? undefined };
  }
  choose(cx, p, set) {
    if (set.model) this.offer(cx, p.id === "new" ? p.agent : upNext(p.state) ?? p.agent, set.model);
    if (p.id === "new") { store.setTaste(p.agent, set); this.warm(cx, p); }
    else {
      const agent = upNext(p.state) ?? p.agent, { mode, ...own } = set;
      if (p.state) p.state = p.state.to ? { ...p.state, ...(mode ? { mode } : {}), to: { ...p.state.to, ...own } } : { ...p.state, ...set };
      // A new chat of this agent starts the way the last one was set.
      store.setTaste(agent, set);
      cx.spawn(cx => this.guard(cx, () => this.engine.call("chat.set", { chat: p.id, ...set, ...(Object.keys(own).length ? { agent } : {}) })));
    }
    cx.notify();
  }
  /** Another agent goes on with the chat from the next message on, as it was last set; the one of now: it stays. */
  hire(p, agent) {
    const had = p.state?.legs?.findLast(l => l.agent === agent && !l.theirs), { model = null, effort = null, speed = null } = had ?? store.taste(agent), to = agent === p.agent ? null : { agent, model, effort, speed };
    if (p.state) p.state = { ...p.state, to };
    return this.engine.call("chat.set", { chat: p.id, agent, ...(to ? { model, effort, speed } : {}) });
  }
  /** What an agent offers it tells when it's started: that waits for the person to choose it. With a model: how hard that one thinks. */
  offer(cx, agent, model) {
    const a = agentOf(agent), known = model && a.models?.find(m => m.id === model), key = `${agent}:${model ?? ""}`, asked = this.offered ??= new Map();
    if (!a.acp || !a.installed || checking() || model && (!known || known.efforts) || asked.get(key) === "" || Date.now() - (asked.get(`at:${key}`) ?? 0) < 3000) return;
    asked.set(key, ""); asked.set(`at:${key}`, Date.now());
    cx.spawn(async cx => { try { await this.engine.call("catalog.look", { agent, ...(model ? { model } : {}) }); asked.set(key, null); } catch (e) { asked.set(key, wrong(e).text); asked.set(`why:${key}`, e.code); } cx.notify(); });
  }
  /** Something may have been installed since. */
  recount(cx) { cx.spawn(async cx => { try { this.hear("catalog", await this.engine.call("catalog")); keep(known().topics, "catalog", this.catalog); cx.notify(); } catch {} }); }
  /** An agent with a program for each chat takes a moment to start: it does while the message is being written. */
  warm(cx, p) {
    const d = store.draft();
    if (p.id !== "new" || p.agent === "codex" || !agentOf(p.agent).installed || d.tree === "new" || !d.project || !p.composer.full) return;
    const a = { agent: p.agent, cwd: folderOf(d), ...this.chosen(p) }, key = JSON.stringify(a);
    if (this.warmed?.key === key && Date.now() - this.warmed.at < 240_000) return;
    this.warmed = { key, at: Date.now() };
    cx.spawn(async cx => { await cx.sleep(400); if (this.warmed.key === key) this.engine.call("chat.prepare", a).catch(() => {}); });
  }

  /** `path` as the agent wrote it: from the folder it works in, or from the root of its checkout. Wherever the file lies, it opens on the right. */
  open(p, path, line) {
    const top = this.beside(p), all = path.startsWith("~/") ? [home() + path.slice(1)] : [...new Set([resolve(p.cwd, path), resolve(top, path)])], [first, ...or] = all.map(f => within(top, f));
    store.openFile(top, first, { or, ...(line ? { a: line } : {}) });
  }
  go(p, url) {
    const to = leads(url);
    if (to?.path) this.open(p, to.path, to.line); else if (to) store.openLink(url);
  }

  // Drawing

  render(t, cx) {
    this.motion.begin(cx, this.landed || this.next); this.landed = false;
    // A side of the window came, went or took another width by itself: the conversation glides to its new middle. Pulled by hand, it follows the hand.
    const { left, right } = store.sides(), was = this.sides;
    this.sides = { left, right };
    if (was && (!was.left !== !left || !was.right !== !right || was.right !== right && Date.now() - store.cameAt("fit") < 400)) this.motion.shift((right - was.right - left + was.left) / 2);
    const o = store.opened();
    if (o.back && o.back !== this.back) { this.back = o.back; if (o.at === this.want) cx.timer.after(40, () => { if (store.chatShown()) this.now?.composer.focus(); }); }
    if (o.at !== this.want && this.engine.ws && !checking()) {
      this.want = o.at;
      // A drawing can't make a field or a scroll, and a spawned task starts at once: wait till it's over.
      cx.spawn(async cx => { await cx.sleep(1); await this.guard(cx, () => this.turn(cx, o)); });
    }
    const p = this.now, say = this.said();
    if (p && p.id === "new") { p.agent = store.lastAgent(); p.cwd = folderOf(store.draft()); this.warm(cx, p); if (agentOf(p.agent).acp && !agentOf(p.agent).models) this.offer(cx, p.agent); }
    // "Send" beside the code is about all of them, also those taken off here before.
    if (say && p) cx.spawn(async cx => { await cx.sleep(1); p.quiet(null); this.send(cx, p, false, say.root ?? null); });
    const w = this.words(() => Boolean(p));
    if (w) cx.spawn(async cx => { await cx.sleep(1); if (w.first) { p.composer.set(w.text + p.composer.held.text); p.composer.focus(); this.again(); } else this.say(p, w.text); cx.notify(); });
    const root = measured(v_flex().id("kit-chat").size_full().min_h(0).relative().bg(t.background).text_color(t.foreground).text_size(13).track_focus(this.focus)
      // A press on the text leaves the keyboard here: what is typed next still belongs in the field.
      .key_context("KitChat").on_action("kit_find", (_e, cx) => { this.look(cx); cx.notify(); })
      .on_key_down((e, cx) => {
        if (!p || !this.focus.is_focused() || e.modifiers.platform || e.modifiers.control) return;
        if (e.key === "escape") this.escape(cx, p);
        else if (this.big && ["left", "right"].includes(e.key)) this.leaf(e.key === "left" ? -1 : 1);
        else if (e.key_char) { p.composer.focus(); p.composer.ta.replace(e.key_char); }
        else return;
        cx.stop_propagation(); cx.notify();
      }), (s, cx) => { const w = Math.floor(s.w), h = Math.floor(s.h); if (w !== this.width || h !== this.height) { this.width = w; this.height = h; cx.notify(); } })
      .on_drop((e, cx) => { if (p) { p.composer.attach(e.paths); p.composer.focus(); cx.notify(); } });
    // The page that comes next is made ready where nobody sees it.
    const next = this.next && this.pages.get(this.next);
    if (next?.ready) root.child(this.feed(t, next)).child(v_flex().id("kit-behind").absolute().left(0).right(0).bottom(0).opacity(0).child(this.dock(t, next)));
    if (!p) return root.child(h_flex().size_full().items_center().justify_center().text_color(t.dim).child(this.failed ?? this.engine.error ?? (this.engine.ws ? "" : T("Connecting…"))));
    return p.id === "new" ? root.child(this.motion.box("fresh", this.fresh.render(t, this.wide, { write: this.write(t, p), right: this.pickMode(t, p), said: this.failed ? this.trouble(t) : p.busy && store.draft().tree === "new" ? div().text_size(12.5).text_color(t.dim).child(T("Creating a worktree…")) : null }), x => this.motion.shifted(x.flex_1().min_h(0).w_full()))) : root.child(this.feed(t, p)).child(this.dock(t, p)).children(this.motion.presence("large", Boolean(this.big), () => this.large(t), { rise: 0, how: FADE, place: x => x.absolute().inset_0() }));
  }
  /** One picture over the whole chat. */
  large(t) {
    const b = this.wasBig = this.big ?? this.wasBig, k = Math.min(((this.width ?? 800) - 64) / b.w, ((this.height ?? 600) - 110) / b.h, b.grow ? 1.8 : 1), size = { ...b, w: b.w * k, h: b.h * k };
    return v_flex().id("kit-large").size_full().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_scroll_wheel((_e, cx) => cx.stop_propagation()).bg(`${t.background}f2`).on_click((_e, cx) => { this.big = null; cx.notify(); })
      .child(h_flex().h(48).px(14).gap(6).flex_none().items_center().justify_end().children(b.list?.length > 1 ? [div().px(6).text_color(t.dim).child(T`${b.n + 1} of ${b.list.length}`)] : []).children(b.path ? [action(t, "kit-large-open", T("Open the file"), false, () => { this.big = null; if (this.now) this.open(this.now, b.path); })] : []).child(iconButton(t, "kit-large-close", "x", T("Close Esc"), (_e, cx) => { this.big = null; cx.notify(); }, 16)))
      .child(h_flex().flex_1().min_h(0).relative().items_center().justify_center().pb(48).child(shot(t, "kit-large-pic", size, size.w, size.h))
        .children(b.list?.length > 1 ? [this.turner(t, "left", b.n > 0, -1), this.turner(t, "right", b.n < b.list.length - 1, 1)].filter(Boolean) : []));
  }
  turner(t, side, can, d) {
    if (!can) return null;
    const b = h_flex().id(`kit-large-${side}`).size(36).items_center().justify_center().rounded(18).border_1().border_color(t.border).bg(t.popover).text_color(t.muted).cursor_pointer().hover(s => s.text_color(t.foreground)).accessibility_label(d < 0 ? T("Previous") : T("Next"))
      .on_click((_e, cx) => { cx.stop_propagation(); this.leaf(d); cx.notify(); }).child(icon(`chevron-${side}`, 16));
    return (d < 0 ? h_flex().left(16) : h_flex().right(16)).absolute().top(0).bottom(48).items_center().child(b);
  }
  /** Puts words into the field, after what is there: the person sends them. */
  say(p, text) {
    p.composer.set([p.composer.text, text].filter(Boolean).join("\n\n")); p.composer.focus(); this.again();
  }
  /** What pictures and diagrams in a text need. */
  media(p) { return p.media ??= { engine: this.engine, cwd: p.cwd, show: b => this.show(b), link: s => linked(this.engine, [...new Set([p.cwd, this.top(p)])], s) }; }
  finder(t) {
    const f = this.found, key = (el, name, run) => el.on_action(name, (_e, cx) => { run(cx); cx.notify(); });
    let field = div().flex_1().min_w(0).key_context("KitFind").child(Input.new(this.query).w_full().h(28).text_size(13).text_color(t.foreground));
    field = key(field, "kit_find_next", cx => this.step_find(cx, -1)); field = key(field, "kit_find_back", cx => this.step_find(cx, 1)); field = key(field, "kit_find_close", () => this.unfind(this.now));
    return h_flex().id("kit-finder").w(Math.min(330, this.wide)).h(38).pl(11).pr(6).gap(3).items_center().rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_lg()
      .child(icon("search", 13).text_color(t.dim)).child(field).child(div().flex_none().px(4).text_size(12).text_color(t.dim).child(f.q ? f.hits.length ? T`${f.hits.length - f.n} of ${f.hits.length}` : T("None found") : ""))
      .child(iconButton(t, "kit-find-up", "arrow-up", T("Earlier ↵"), (_e, cx) => { this.step_find(cx, -1); cx.notify(); }, 14)).child(iconButton(t, "kit-find-down", "arrow-down", T("Later ⇧↵"), (_e, cx) => { this.step_find(cx, 1); cx.notify(); }, 14))
      .child(iconButton(t, "kit-find-close", "x", T("Close Esc"), (_e, cx) => { this.unfind(this.now); cx.notify(); }, 13));
  }
  // Resolve the visible page at the click. Its session and available actions can change without a redraw.
  threadMenu(cx, p, target) {
    if (p !== this.now || this.big) return;
    const menu = feedMenu(this.threads(), p.id, target);
    if (!menu) return;
    cx.stop_propagation();
    store.openMenu(menu, 260);
  }
  threads() { return store.threads(this.sessions, this.folders, this.chats.list); }
  get wide() { return Math.min(WIDTH, (this.width ?? 800) - 40); }
  column(el) { return h_flex().w_full().flex_none().justify_center().child(this.motion.shifted(el.w(this.wide))); }

  trouble(t, bad = { said: this.failed, why: this.bad.why }) { return div().id("kit-trouble").min_w(0).truncate().text_size(12.5).text_color(t.blocked).tooltip(bad.why).child(bad.said); }

  /** What the agent may do without asking. */
  pickMode(t, p) {
    const agent = p.id === "new" ? p.agent : upNext(p.state) ?? p.agent, set = this.chosen(p).mode, modes = modesOf(agent), mode = modes.find(m => m.id === (set ?? this.catalog[agent]?.now?.mode)), name = mode?.name ?? (set && set !== "plan" ? T("Choose the access") : T("As configured"));
    return this.menus.menu(t, "mode", [icon("shield", 13), ...(this.wide < 400 ? [] : [name])], { about: mode ? T`Access: ${name}` : set && set !== "plan" ? T`${nameOf(agent)} has no such access` : T("Access: as configured in the agent"), width: 300, anchor: p.id === "new" ? "top_right" : "bottom_right", items: () => modes.map(m => this.menus.item(t, `kit-mode-${m.id}`, m === mode, m.name, m.about, cx => this.choose(cx, p, { mode: m.id }))) });
  }

  // The field, with everything the message goes with

  write(t, p) {
    const c = p.composer, s = p.state, working = p.working, agent = upNext(s) ?? p.agent, next = p.id === "new" ? null : handover(s, p.items), now = this.catalog[agent]?.now ?? {}, set = this.chosen(p), stop = working && !c.full, later = working && c.full && !p.edit && !next && !this.replies(p);
    const list = this.notes(p), ready = c.full || list.length > 0;
    const button = h_flex().id("kit-go").size(30).ml(5).flex_none().items_center().justify_center().rounded(15).cursor_pointer()
      .bg(stop || ready ? t.solid : t.hover).text_color(stop || ready ? t.solid_foreground : t.dim).hover(s => s.opacity(0.85)).active(s => s.opacity(0.65))
      .tooltip(stop ? T("Stop Esc") : next?.waits ? T`Send, ${next.how} ↵` : later ? T("Send when it finishes ↵") : T("Send ↵")).accessibility_label(stop ? T("Stop") : T("Send"))
      .on_click((_e, cx) => { cx.stop_propagation(); if (stop) this.stop(cx, p); else this.send(cx, p); cx.notify(); })
      .child(p.busy ? spinner(14) : icon(stop ? "stop" : later ? "clock" : "arrow-up", stop ? 13 : 16));
    const swift = later ? [iconButton(t, "kit-swift", "arrow-up", tip(T("Send now"), "now"), (_e, cx) => { this.send(cx, p, true); cx.notify(); }, 15).size(28).rounded(8)] : [];
    return c.render(t, {
      note: p.edit && h_flex().w_full().h(34).pl(15).pr(9).gap(8).items_center().border_b(1).border_color(t.border).text_size(12.5).text_color(t.muted).child(icon("square-pen", 13)).child(div().flex_1().min_w(0).truncate().child(T("You are editing a message. The conversation after it starts anew, files stay as they are")))
        .child(iconButton(t, "kit-edit-off", "x", T("Don't edit Esc"), (_e, cx) => { this.unedit(cx, p); cx.notify(); }, 12)) || next && h_flex().id("kit-next").w_full().h(34).pl(15).pr(9).gap(8).items_center().border_b(1).border_color(t.border).text_size(12.5).text_color(t.muted).child(programIcon(t, { agent }, 13))
        .child(div().flex_none().text_color(t.foreground).child(T`${next.name} answers next`)).child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(next.how))
        .child(iconButton(t, "kit-next-off", "x", T`Keep ${nameOf(next.back)}`, (_e, cx) => { cx.spawn(cx => this.guard(cx, () => this.hire(p, next.back))); cx.notify(); }, 12)),
      width: this.wide, focused: this.lit, button, motion: this.motion,
      chips: list.length ? [chip(t, "kit-notes-chip", { name: T`Comments on the code: ${list.length}`, glyph: "comment" }, { drop: () => p.quiet(list) })] : [],
      left: [
        iconButton(t, "kit-attach", "plus", T("Attach files"), (_e, cx) => this.attach(cx, p), 16).size(28).rounded(8),
      ],
      right: [...(p.id === "new" || next ? [] : [this.ring(t, p, s)]), this.pickModel(t, p, set, now), ...swift],
    });
  }
  /** How full the agent's memory is. */
  ring(t, p, s) {
    const [used, room] = s?.ctx ?? [];
    if (!used || !room) return div();
    const share = Math.min(1, used / room), k = n => n >= 1e6 ? T`${String(Math.round(n / 1e5) / 10).replace(".", point())}M##tokens` : T`${Math.round(n / 1000)}K##tokens`;
    const bar = div().w(26).h(4).rounded(2).bg(t.selected).child(div().id("kit-ctx-fill").h(4).rounded(2).w(Math.max(3, Math.round(26 * share))).transition("width", GLIDE).bg(share > 0.85 ? t.blocked : t.muted)), say = T`Context: ${k(used)} of ${k(room)}, ${Math.round(share * 100)}%`;
    return this.menus.menu(t, "ctx", [bar], { about: say, width: 270, anchor: "bottom_right", items: () => [div().px(9).pt(6).pb(8).flex_none().text_size(12.5).text_color(t.dim).child(say),
      this.menus.item(t, "kit-compact", false, T("Compact the context"), T("The agent keeps a short summary of the conversation"), cx => cx.spawn(cx => this.guard(cx, () => this.engine.call("chat.compact", { chat: p.id }))))] });
  }
  pickModel(t, p, set, now) {
    const agent = p.id === "new" ? p.agent : upNext(p.state) ?? p.agent, models = (this.catalog[agent]?.models ?? []).filter(m => m.id !== "default"), id = set.model ?? (agent === p.agent ? p.state?.actual_model : null) ?? now.model;
    const none = !here().length, name = none ? T("Install an agent") : modelName(id, models) ?? T("Model"), known = models.find(m => m.id === id) ?? models.find(m => modelName(m.id, models) === name), effort = set.effort ?? now.effort, speeds = speedsOf(known), speed = speeds.find(s => s.id === (set.speed ?? now.speed)) ?? speeds[0], fast = speed && speed !== speeds[0];
    const label = [...(none ? [] : [programIcon(t, { agent }, 13)]), div().min_w(0).truncate().text_color(t.foreground).child(name), ...(effort && this.wide >= 330 ? [div().flex_none().text_color(t.dim).child(EFFORTS[effort] ?? effort)] : []), ...(fast ? [icon("bolt", 12).text_color(t.accent)] : []), down(t)];
    const chips = (title, key, all, on) => [div().px(9).pt(3).pb(5).flex_none().text_size(12).text_color(t.dim).child(title),
      h_flex().px(5).pb(4).gap(3).flex_none().flex_wrap().children(all.map(x => h_flex().id(`kit-${key}-${x.id}`).h(26).px(9).items_center().rounded(7).cursor_pointer().text_size(12.5).text_color(x.id === on ? t.foreground : t.muted).when(x.id === on, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { this.choose(cx, p, { [key]: x.id }); this.menus.close(); }).child(x.name)))];
    return this.menus.menu(t, "model", label, { about: fast ? T`Agent and model, speed: ${speed.name}` : T("Agent and model"), width: 290, anchor: "bottom_right", opened: cx => { this.every = this.more = false; this.models.set_value(""); this.recount(cx); this.offer(cx, agent); if (known) this.offer(cx, agent, known.id); }, items: () => {
      if (this.more || !here().length) return this.others(t);
      const q = this.every ? this.models.value().trim().toLowerCase() : "", fit = models.filter(m => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)), few = this.every ? fit.slice(0, 80) : models.filter((m, i) => i < 5 || m === known), efforts = known?.efforts ?? [], said = this.offered?.get(`${agent}:`);
      return [
        this.team(t, p, agent),
        ...(this.every && models.length > 12 ? [sift(t, this.models), line(t)] : []),
        ...few.map(m => this.menus.item(t, `kit-model-${m.id}`, m === known, modelName(m.id, models), null, cx => this.choose(cx, p, suits(m, { effort: set.effort, speed: set.speed ?? now.speed })))),
        ...(this.every && fit.length > few.length ? [div().px(9).py(6).flex_none().text_size(12).text_color(t.dim).child(T`And ${fit.length - few.length} more, narrow the search`)] : []),
        ...(!this.every && few.length < models.length ? [h_flex().id("kit-models-all").h(29).px(9).flex_none().items_center().rounded(8).cursor_pointer().text_size(12.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { this.every = true; cx.notify(); }).child(T`${models.length - few.length} more`)] : []),
        ...(!models.length || said ? [v_flex().p(9).gap(8).flex_none().items_start().text_color(t.dim).child(div().line_height("18px").child(said || (said === null ? T("The agent chooses the model itself") : T("Asking for the list of models…"))))
          .children(this.offered?.get(`why:${agent}:`) === "login" ? [action(t, "kit-agent-login", T("Log in"), false, () => { this.menus.close(); store.start(p.state?.project ?? store.draft().project ?? null, loginOf(agent), p.cwd ?? home()); })] : [])] : []),
        ...(efforts.length ? [line(t), ...chips(T("Effort"), "effort", efforts.map(e => ({ id: e, name: EFFORTS[e] ?? e })), effort)] : []),
        ...(speeds.length ? [line(t), ...chips(T("Speed"), "speed", speeds, speed.id),
          div().px(9).pb(6).flex_none().text_size(12).line_height("16px").text_color(t.dim).child(agent === "claude" ? T("Fast is paid from usage credits, beyond the plan") : T("A faster answer uses up the limits sooner"))] : []),
      ];
    } });
  }
  /** The agents to choose from. Two stand side by side, more take as many rows as they need. */
  team(t, p, agent) {
    const all = here(), two = all.length === 2, at = all.findIndex(a => a.id === agent);
    const pick = a => (_e, cx) => { this.every = false; if (p.id === "new") store.setAgent(a.id); else if (a.id !== agent) cx.spawn(cx => this.guard(cx, () => this.hire(p, a.id))); this.offer(cx, a.id); cx.notify(); };
    return h_flex().relative().flex_none().p(2).mb(5).gap(two ? 0 : 2).rounded(9).bg(t.hover).when(!two, el => el.flex_wrap())
      .children(two && at >= 0 ? [pill(t, "kit-agent", 2 + at * 122, 122, 28, 2, 7)] : [])
      .children(all.map(a => h_flex().id(`kit-agent-${a.id}`).h(28).gap(7).items_center().justify_center().rounded(7).cursor_pointer().when(two, el => el.w(122)).when(!two, el => el.px(9).when(a.id === agent, el => el.bg(t.popover)).hover(s => s.text_color(t.foreground)))
        .text_color(a.id === agent ? t.foreground : t.dim).on_click(pick(a)).child(programIcon(t, { agent: a.id }, 13)).child(a.name)))
      .children(absent().length ? [h_flex().id("kit-agent-more").size(28).flex_none().items_center().justify_center().rounded(7).cursor_pointer().text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip(T("More agents")).accessibility_label(T("More agents")).on_click((_e, cx) => { this.more = true; cx.notify(); }).child(icon("plus", 14))] : []);
  }
  /** Those that aren't here yet. The person's own terminal runs what their makers tell to run. */
  others(t) {
    return [
      !here().length ? div().px(9).pt(6).pb(5).flex_none().line_height("18px").text_color(t.dim).child(T("There are no agents yet. Choose one to install: a terminal will open")) : h_flex().id("kit-agent-back").h(30).px(7).gap(7).flex_none().items_center().rounded(8).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { this.more = false; cx.notify(); }).child(icon("chevron-left", 13)).child(T("Install in a terminal")),
      line(t),
      ...absent().map(a => this.menus.item(t, `kit-install-${a.id}`, false, a.name, null, () => store.start(null, a.install ? inShell(a.install) : null, home()), programIcon(t, { agent: a.id }, 14)).tooltip(a.install ?? a.name)),
    ];
  }

  // A conversation

  feed(t, p) {
    const { from, more, older: before, body: rest, half, cut } = this.plan(p), all = p.turns, seen = p.seats, wants = [...before, ...rest];
    // Something a turn shows has changed with a press here: its view learns it right after this drawing.
    if (!this.late && wants.some(w => !seen.has(w.key) || !same(seen.get(w.key), w))) { this.late = true; this.cx.spawn(async cx => { await cx.sleep(1); this.late = false; if ((this.now === p || this.next === p.id) && this.settle(p)) cx.notify(); }); }
    const part = l => l.flatMap(w => seen.has(w.key) ? [seen.get(w.key).view] : []), column = kids => this.motion.shifted(v_flex().w(this.wide).flex_none().gap(PAD.gap).children(kids.filter(Boolean)));
    // How much higher all is drawn: what is coming over the mark, less what the button took there.
    const lift = p.lift, up = lift?.step ? before.reduce((y, w) => y + (seen.get(w.key)?.h ?? 0) + PAD.gap, (more ? HEAD : PAD.top) - HEAD) : 0;
    const older = column([
      (more || lift && !lift.step) && h_flex().justify_center().child(action(t, "kit-older", T("Show earlier"), false, cx => {
        const first = all[from], ask = from < TURNS && p.older > 0;
        // What was at the top stays there, the earlier turns go above it.
        if (first) p.mark = markAt(first, { y: p.scroll.viewport_size().height + p.scroll.offset().y - HEAD - (p.lid ?? 0), wait: ask });
        p.stick = false; p.wheel = Date.now() + 400; p.shown += TURNS;
        if (first) this.lift(cx, p);
        this.settle(p);
        if (ask) { p.limit = Math.max(p.limit, p.items.length) + ITEMS; cx.spawn(cx => this.guard(cx, () => this.engine.call("chat.open", { chat: p.id, limit: p.limit }))); }
      }).h(PAD.more)),
      ...(lift && !lift.step ? [div().absolute().top(0).left(0).opacity(0).child(column(part(before)))] : part(before)),
    ]).pt(PAD.top).when(more || lift || cut > 0 || half, el => el.pb(half ? PAD.cut : PAD.gap));
    const body = column([...part(rest), !all.length && p.ready && div().py(40).text_center().text_color(t.dim).child(T("Write the first message"))]).pb(18);
    const row = (part, el) => measured(h_flex().id(`kit-${part}-${p.id}`).w_full().flex_none().items_start().justify_center().child(up ? el.relative().top(lift.step === 1 ? -up : 0).transition("top", { duration: 1, easing: "linear" }) : el), ({ h }) => { p.tall[part] = h; });
    // The end stays right over the field while that grows and shrinks, by the layout alone: a scroll told from here comes a frame late.
    // So the conversation never gets lower than it was at its end: what doesn't fit any more is cut above.
    // A scroll says of a short one that it's as high as its place: its parts are measured instead.
    const tall = p.tall ??= { older: 0, body: 0 };
    if (p.stick) p.held = Math.max(p.held ?? 0, Math.min(tall.older + tall.body + (p.lid ?? 0) + 1, p.scroll.viewport_size().height));
    const view = v_flex().size_full().relative().overflow_hidden().justify_end()
      .child(v_flex().id(`kit-feed-${p.id}`).w_full().flex_1().min_h(p.held ?? 0).overflow_y_scroll().track_scroll(p.scroll)
        .on_mouse_down("right", (_e, cx) => this.threadMenu(cx, p))
        .on_scroll_wheel((e, cx) => { p.wheel = Date.now(); if (e.delta.y > 0 && p.stick && p.scroll.content_size().height > p.scroll.viewport_size().height + 1) { p.stick = false; cx.notify(); } if (this.watched(p) && this.settle(p)) cx.notify(); })
        .child(div().w_full().flex_none().h(p.lid ?? 0).transition("height", MOVE)).child(row("older", older)).child(div().h(0).flex_none().relative().top(p.mark?.y ?? 0)).child(row("body", body)).child(div().h(1).flex_none()))
      .child(Scrollbar.vertical(`kit-feed-${p.id}`).absolute().inset_0())
      .children(this.found && p === this.now ? [this.motion.enter("finder", this.finder(t), { rise: -6, top: 8, how: FADE, place: x => x.absolute().right(16) })] : [])
      .children(p !== this.now ? [] : this.motion.presence("end", !p.stick && under(p.scroll) > 40, () => h_flex().w_full().justify_center().child(h_flex().id("kit-end").size(30).items_center().justify_center().rounded(15).border_1().border_color(t.border).bg(t.popover).shadow_lg().text_color(t.muted).cursor_pointer().hover(s => s.text_color(t.foreground))
        .tooltip(T("To the last message")).accessibility_label(T("To the last message")).on_click((_e, cx) => { this.home(p); this.settle(p); cx.notify(); }).child(icon("arrow-down", 15))), { rise: 0, how: FADE, place: x => x.absolute().left(0).right(0).bottom(8) }));
    // Out of sight it lies under the page before it, as large as that one: the same way from the root, so all it has made stays with it.
    const place = p === this.now ? x => x.flex_1().min_h(0).w_full() : x => x.absolute().top(0).left(0).right(0).bottom(p.foot ?? 0).opacity(0);
    return p.slow && p.ready ? this.motion.enter(`feed-${p.id}`, view, { rise: 0, how: FADE, place }) : this.motion.box(`feed-${p.id}`, view, place);
  }
  /** The next or the previous picture of the same row. */
  leaf(d) {
    const b = this.big, n = (b?.n ?? 0) + d, path = b?.list?.[n], pic = path && shown(this.engine, path, b.at);
    if (pic) this.big = { ...pic, path, list: b.list, n, at: b.at };
  }

  /** What was in the field before comes back to it. */
  unedit(cx, p, was = p.edit.was) { p.edit = null; p.composer.clear(); p.composer.set(was.text); p.composer.files = was.files; this.keep(cx, p); }
  /** An earlier message goes back into the field. The conversation changes only when it's sent. */
  rewrite(cx, p, u) {
    p.edit = { id: u.id, was: p.edit ? p.edit.was : p.composer.held };
    p.composer.set(u.text); p.composer.files = [...(u.files ?? [])];
    p.composer.focus(); cx.notify(); this.again();
  }

  // Under the conversation: questions of the agent, the field, where it all happens

  dock(t, p) {
    const waits = p.waits, x = waits[0], row = this.sessions.find(s => s.session && s.session === p.state?.session), away = row?.live && !p.state?.live && p.state?.status === "idle" ? row.live.app : null;
    return measured(this.column(v_flex().flex_none().pb(4).gap(8).children([
      this.motion.slot(`ask-${p.id}`, x && { ...x, asked: p.asked && { ...p.asked }, more: waits.length - 1 }, x => this.card(t, p, `${x.of?.id} ${x.ask.id} ${x.asked?.n}`, [x.of && this.whose(t, x), ...(x.asked ? this.question(t, p, x) : this.permission(t, p, x))]), 8),
      this.motion.slot(`failed-${p.id}`, this.failed && { said: this.failed, why: this.bad.why }, x => h_flex().px(8).child(this.trouble(t, x)), 8),
      this.motion.slot(`away-${p.id}`, away, away => h_flex().w_full().px(14).py(9).gap(10).items_center().rounded(12).border_1().border_color(t.border).child(div().flex_1().min_w(0).text_color(t.muted).child(T`The conversation is open in ${appName(away)}. Close it there to continue here`))
        .child(action(t, "kit-away", T("Continue in a copy"), false, () => store.openCopy({ chat: p.id, session: p.state.session, agent: p.agent, cwd: p.cwd, project: p.state.project, title: p.state.title }))), 8),
      going(t, p, this.acts(p), this.motion, this.menus, this.wide),
      tray(t, p, this.acts(p), this.motion),
      p.from && Date.now() - p.from.at < 1000 ? this.motion.enter("write", this.write(t, p), { rise: p.from.rise, fade: false, how: GLIDE }) : this.motion.box("write", this.write(t, p)),
      h_flex().h(28).mt(-4).pl(9).gap(12).items_center().text_size(12).text_color(t.dim)
        .child(h_flex().min_w(0).gap(6).items_center().child(icon("folder", 12)).child(div().min_w(0).truncate().child(base(p.cwd))))
        .children(p.branch ? [h_flex().min_w(0).gap(6).items_center().child(icon("git-branch", 12)).child(div().min_w(0).truncate().child(p.branch))] : [])
        .child(div().flex_1()).child(this.pickMode(t, p)),
    ].filter(Boolean))).id(`kit-dock-${p.id}`), ({ h }, cx) => { if (p.foot === h) return; p.foot = h; if (this.next === p.id) cx.notify(); });
  }
  /** The card stays while one question follows another: only what is in it changes. */
  card(t, p, stamp, children) { return v_flex().id("kit-ask").w_full().rounded(16).border_1().border_color(t.input).bg(t.raised).child(this.motion.fit(`ask-${p.id}`, stamp, v_flex().w_full().px(14).py(12).gap(10).children(children.filter(Boolean)))); }
  /** A child asks: whose question it is. Its own words are said in it: the field here is for this thread. */
  whose(t, { of }) {
    return h_flex().id("kit-ask-of").self_start().max_w_full().mb(-4).gap(5).items_center().text_size(12).text_color(t.dim).cursor_pointer().hover(s => s.text_color(t.foreground)).on_click(() => store.goTo(of)).tooltip(T("Open the child thread"))
      .child(div().flex_none().child(T("A child thread asks:"))).child(div().min_w(0).truncate().text_color(t.muted).child(only(of.title) || T("New thread"))).child(icon("chevron-right", 12));
  }
  /** What to do when no button fits. */
  instead(t, p, of, text) {
    return of ? h_flex().flex_1().min_w(0).child(div().id("kit-ask-words").min_w(0).truncate().text_size(12).text_color(t.dim).cursor_pointer().hover(s => s.text_color(t.foreground)).on_click(() => store.goTo(of)).child(T("Answer in words in its thread")))
      : div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(p.state.to ? "" : only(text));
  }
  permission(t, p, x) {
    const { ask, of, more } = x, go = url => this.go(of ? { ...p, id: of.id, cwd: of.cwd } : p, url);
    return [
      h_flex().gap(8).items_center().child(mark(t, "blocked")).child(div().flex_1().min_w(0).truncate().font_medium().text_size(13.5).child(only(ask.title))).children(more ? [div().flex_none().text_size(12).text_color(t.dim).child(T`and ${more} more`)] : []),
      (ask.detail || ask.diff?.length) && v_flex().id(`kit-ask-body-${ask.id}`).w_full().max_h(Math.max(140, (window()?.height ?? 900) / zoom() * 0.32)).overflow_y_scroll().children([
        ask.detail && ask.detail !== ask.title && (ask.markdown ? prose(t, `kit-plan-${ask.id}`, ask.detail, go, this.wide - 28) : output(t, ask.detail).text_color(t.foreground)),
        ask.diff?.length > 0 && changes(t, ask.diff, 200),
      ].filter(Boolean)),
      ask.about && div().w_full().text_size(12).line_height("17px").text_color(t.dim).child(ask.about),
      h_flex().gap(7).items_center().children(ask.choices.map((c, i) => action(t, `kit-choice-${c.id}`, c.label, i === 0, cx => { if (!p.early) this.answer(cx, p, x, { choice: c.id }); }).h(30).px(13).rounded(8).text_size(13)))
        .child(this.instead(t, p, of, T("Or write what to do instead"))),
    ];
  }
  question(t, p, { ask, of, more, asked: { n, question: q, on } }) {
    const count = [ask.questions.length > 1 && T`${n + 1} of ${ask.questions.length}`, more > 0 && T`and ${more} more`].filter(Boolean).join(" · ");
    return [
      h_flex().gap(8).items_start().child(h_flex().h(20).flex_none().items_center().child(mark(t, "blocked"))).child(div().flex_1().min_w(0).font_medium().text_size(13.5).line_height("20px").child(q.text)).children(count ? [div().flex_none().text_size(12).text_color(t.dim).child(count)] : []),
      v_flex().id(`kit-options-${ask.id}-${n}`).w_full().gap(3).max_h(Math.max(160, (window()?.height ?? 900) / zoom() * 0.36)).overflow_y_scroll().children((q.options ?? []).map((o, i) => h_flex().id(`kit-option-${n}-${i}`).w_full().flex_none().px(10).py(8).ml(-4).gap(10).items_start().rounded(9).cursor_pointer().when(on.has(o.label), el => el.bg(t.selected)).hover(st => st.bg(t.hover))
        .on_click((_e, cx) => {
          if (p.early) return;
          if (!q.multi) { this.reply(cx, p, [o.label]); return; }
          if (!on.delete(o.label)) on.add(o.label);
          cx.notify();
        })
        .child(h_flex().size(18).mt(1).flex_none().items_center().justify_center().rounded(q.multi ? 5 : 9).border_1().border_color(on.has(o.label) ? t.accent : t.input).text_size(11).text_color(t.dim).when(on.has(o.label), el => el.bg(t.accent).text_color(t.accent_foreground)).child(on.has(o.label) ? icon("check", 11) : String(i + 1)))
        .child(v_flex().flex_1().min_w(0).child(div().line_height("20px").child(o.label)).children(o.description ? [div().text_size(12.5).line_height("18px").text_color(t.dim).child(o.description)] : [])))),
      h_flex().gap(7).items_center().children([
        q.multi && action(t, "kit-reply", n + 1 < ask.questions.length ? T("Next##question") : T("Reply"), on.size > 0, cx => { if (on.size) this.reply(cx, p, [...on]); }).h(30).px(13).rounded(8).text_size(13),
        this.instead(t, p, of, T("Or write your own answer below")),
      ].filter(Boolean)),
    ];
  }

  /** `herdr-app check` has no engine: one of each, so it tests the drawing too. */
  sample(cx) {
    this.at = "s"; this.want = store.opened().at; this.width = 900;
    this.catalog = { claude: { models: [{ id: "opus", name: "Opus 5.6", efforts: ["low", "high"], speeds: [{ id: "fast", name: "Fast" }] }], now: { model: "opus", mode: "full" } } };
    const p = this.page(cx, "s", "claude", "/a"), tool = (id, x) => ({ id, kind: "tool", tool: { icon: "terminal", title: id, st: "ok", ...x }, ts: 2000 });
    p.ready = true; p.branch = "main"; p.stick = false; p.older = 3;
    p.items = [{ id: "u", kind: "user", text: "Hello\nworld", files: [{ path: "/a/x.rs", name: "x.rs" }], ts: 1000 }, { id: "th", kind: "think", text: "Thinking" }, tool("ls", { detail: "ls -la", out: "a" }),
      tool("edit", { icon: "edit", path: "/a/b.js", diff: [{ k: "+", s: "1" }] }), { id: "a", kind: "text", text: "# Done\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\n1\n```", ts: 9000, end: 9000 },
      { id: "u2", kind: "user", text: "more", ts: 10_000 }, { id: "n", kind: "note", text: T("Context compacted") }, { id: "e", kind: "error", text: T("Error") }, tool("now", { st: "run", now: "x" })];
    for (const id of ["u", "th", "ls", "edit"]) p.open.add(id);
    p.state = { status: "blocked", session: "s", ctx: [10, 100], asks: [{ id: "q", kind: "question", questions: [{ id: "0", text: "How?", multi: true, options: [{ label: "So", description: "here" }] }] }] };
    p.items.push({ id: "ag", kind: "tool", ts: 1, tool: { icon: "agent", title: "check", st: "run", steps: 2, now: "x", detail: "Check it", kids: [{ id: "k", icon: "terminal", title: "ls", st: "ok" }, { id: "k2", icon: "say", title: "Looking", st: "ok" }] } }, { id: "er", kind: "error", why: "limit", until: Date.now() + 9e6, text: "The limit is used up", ts: 1 });
    p.open.add("ag").add("plan"); p.peek = { id: "j", at: Date.now(), text: "a\nb" }; p.edit = { id: "u" };
    Object.assign(p.state, { doing: { k: "retry", n: 1, max: 10, until: Date.now() + 5000, why: "The server is overloaded" }, plan: [{ id: "1", text: "One", st: "done" }, { id: "2", text: "Two", st: "now" }], jobs: [{ id: "j", item: "x", kind: "shell", title: "npm run dev", back: true, since: Date.now() }, { id: "j2", item: "ag", kind: "agent", title: "check", now: "ls", back: true, since: Date.now() }], queue: [{ id: "w", text: "Later", files: [] }] });
    this.menus.now = "model"; this.found = { hits: [{ id: "u" }], n: 0, q: "w" };
    this.settle(p);
    this.big = { name: "x.png", w: 100, h: 50, path: "/a/x.png" };
    // The page made ready behind it asks for leave: the other kind of card.
    const b = this.page(cx, "b", "claude", "/b");
    b.ready = true;
    b.state = { status: "blocked", session: "b", asks: [{ id: "l", kind: "tool", title: "ls", detail: "ls -la", choices: [{ id: "allow", label: "Allow" }, { id: "deny", label: "Deny" }] }] };
    this.next = "b"; this.settle(b);
  }
}
