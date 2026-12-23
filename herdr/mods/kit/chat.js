// The chat in the middle: a new one, or a conversation with Claude or Codex.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Popover, ScrollHandle, Scrollbar } from "gpui-base";
import { checking, exec, nextCommand, pickFiles, pickFolder, settings, window } from "herdr";
import { format } from "./code.js";
import { action } from "./comments.js";
import { bindKeys, chip, Composer } from "./composer.js";
import { Engine } from "./engine.js";
import { appName, base, buildProjects } from "./model.js";
import { codeFont } from "./panel.js";
import { FACE, prose } from "./prose.js";
import * as store from "./store.js";
import { aim, around, EFFORTS, modelName, MODES, nearby, parts, place, span, turns } from "./talk.js";
import { FADE, GLIDE, Motion, pill } from "./motion.js";
import { changes, drop, output, Turn } from "./turn.js";
import { icon, iconButton, pictures, programIcon, shot, shown, spinner } from "./ui.js";
import { tray } from "./work.js";

const WIDTH = 736;
/** Turns drawn at once; earlier ones come by a button. */
const TURNS = 10, ITEMS = 200;
// The parts of the feed: earlier turns, a mark, the rest, its end. HEAD: the room «Показать раньше» takes.
const MARK = 1, END = 3, HEAD = 84;
// Heights around the field of a new chat: how far it has to go when the first message is sent.
const FRESH = { title: 58, row: 34, said: 20, under: 70 }, FOOT = 34;
const NAMES = { claude: "Claude", codex: "Codex" };
/** Conversations kept ready to be shown at once; the engine has the others. */
const PAGES = 8;
const zoom = () => settings().zoom || 1;

/** Whether a view shows this already. The things in a turn are replaced when they change, so it's enough to compare which they are. */
const same = (s, w) => s.look === w.look && s.near === w.near && s.x.user === w.x.user && s.x.rest.length === w.x.rest.length && s.x.rest.every((i, n) => i === w.x.rest[n]);

export class Chat {
  constructor(cx) {
    this.sessions = []; this.chats = []; this.catalog = {};
    /** Good at any time, unlike the one a press brings. */
    this.cx = cx;
    /** Everything known about a chat on this screen, by the engine's id; "new" is the one being written. */
    this.pages = new Map();
    this.skills = new Map();
    this.motion = new Motion();
    this.checkouts = new Map();
    this.engine = new Engine(cx, ["chats", "catalog", "sessions"], (topic, d) => this.hear(topic, d));
    this.projects = new store.Projects(this.engine);
    this.focus = store.keyboard.feed = cx.focus_handle();
    this.seen = store.toSay()?.at ?? 0;
    if (checking()) { this.sample(cx); return; }
    bindKeys(cx);
    this.filter = InputState.new({ placeholder: "Найти проект" });
    this.filter.on("change", (_e, cx) => cx.notify());
    this.branch = InputState.new({ placeholder: "Найти ветку" });
    this.branch.on("change", (_e, cx) => cx.notify());
    this.query = InputState.new({ placeholder: "Найти в чате" });
    this.query.on("change", (_e, cx) => this.search(cx));
    cx.timer.every(90, cx => this.watch(cx));
    cx.spawn(async cx => {
      for (;;) if (await nextCommand() === "close" && store.inChat()) { if (this.at && this.at !== "new") store.openNew(); cx.notify(); }
    });
  }

  // What is on screen

  page(cx, id, agent, cwd) {
    let p = this.pages.get(id);
    if (p) return p;
    p = { id, agent, cwd, items: [], index: new Map(), state: null, limit: ITEMS, shown: TURNS, tail: 0, seats: new Map(), gone: [], ticks: 0, open: new Set(), set: new Map(), fresh: new Map(), stick: true, scroll: ScrollHandle.new(), picked: {} };
    p.composer = new Composer(cx, {
      rows: id === "new" ? 2 : 1, placeholder: id === "new" ? "Напиши задачу. @ – файлы, / – команды" : "Сообщение",
      engine: this.engine, agent: () => p.agent, focused: on => { store.keyboard.chat = on; },
      send: (cx, later) => this.send(cx, p, later), long: (cx, text) => this.long(cx, p, text), changed: cx => this.keep(cx, p),
      past: () => p.items.filter(i => i.kind === "user" && i.text).map(i => i.text).reverse(),
      paste: cx => this.paste(cx, p), escape: cx => this.escape(cx, p),
      find: async q => { const root = await this.root(p); return this.engine.call("find", { root, q }); },
      commands: async () => {
        const key = `${p.agent} ${p.cwd}`;
        if (!this.skills.has(key)) this.skills.set(key, this.engine.call("commands", { agent: p.agent, cwd: p.cwd }).catch(e => { this.skills.delete(key); throw e; }));
        return this.skills.get(key);
      },
    });
    const d = store.draftOf(id);
    if (d) { p.composer.set(d.text); p.composer.files = [...d.files]; }
    this.pages.set(id, p);
    return p;
  }
  async root(p) { return (await this.engine.call("root", { dir: p.cwd })).top ?? p.cwd; }
  get now() { return this.pages.get(this.at) ?? null; }

  /** Follows what the person opened. Runs outside of drawing: it makes fields and scrolls. */
  async turn(cx, o) {
    this.failed = null;
    if (o.new) {
      this.leave();
      this.at = "new";
      this.page(cx, "new", store.lastAgent(), store.draft().project);
    } else {
      let id = o.chat;
      if (!id) {
        const known = o.session && this.chats.find(c => c.session === o.session);
        // The page of a chat not known yet: its name is on the bar, the rest comes in a moment.
        if (!known) { this.leave(); this.at = null; cx.notify(); }
        const r = known ? { chat: known.id } : await this.engine.call("chat.new", { agent: o.agent, cwd: o.cwd, session: o.session, fork: o.fork, before: o.before, title: o.title, updated: o.fork ? undefined : 0 });
        if (this.want !== o.at) return;
        id = r.chat;
        store.knowChat({ chat: id });
      }
      if (this.at !== id) this.leave();
      this.at = id;
      const p = this.page(cx, id, o.agent, o.cwd);
      p.from = null;
      this.home(p); p.limit = ITEMS;
      this.forget(p);
      await this.engine.call("chat.open", { chat: id, limit: p.limit });
      this.engine.call("git.trees", { root: p.cwd }).then(r => { p.branch = r.branch; }, () => {});
    }
    // The press that opened it gives the keyboard to what's under it; take it once that's over.
    await cx.sleep(40);
    if (this.want === o.at && store.chatShown()) this.now?.composer.focus();
    cx.notify();
  }
  forget(p) {
    this.pages.delete(p.id); this.pages.set(p.id, p);
    for (const [id, old] of this.pages) {
      if (this.pages.size <= PAGES) return;
      if (id === "new" || old === p || old.busy || old.edit) continue;
      old.composer.release(); old.scroll.release(); this.pages.delete(id);
      for (const s of [...old.gone, ...old.seats.values()]) drop(s);
    }
  }
  /** A chat off screen isn't followed: the list tells when it finishes or asks. */
  leave() {
    if (this.at && this.at !== "new") this.engine.call("unsub", { topic: `chat:${this.at}` }).catch(() => {});
    this.pop = this.big = this.found = null;
  }

  hear(topic, d) {
    // Lists of all threads come whenever any agent anywhere does something. On screen here is only whether this one is open elsewhere, and the names of projects.
    if (topic === "sessions") { const was = this.elsewhere(); this.sessions = d; this.projects.learn(d); return this.at === "new" || this.elsewhere() !== was; }
    else if (topic === "catalog") this.catalog = d ?? {};
    else if (topic === "chats") {
      this.chats = d;
      // The first thing a new link says: what was followed before has to be asked for again.
      if (this.link !== this.engine.ws) { this.link = this.engine.ws; if (this.at && this.at !== "new") this.engine.call("chat.open", { chat: this.at, limit: this.now.limit }).catch(e => { this.failed = String(e.message ?? e); }); }
      return this.at === "new";
    } else if (topic.startsWith("chat:")) {
      const p = this.pages.get(topic.slice(5));
      // One we left before it was opened: the request to follow it came last.
      if (!p || topic.slice(5) !== this.at) { this.engine.call("unsub", { topic }).catch(() => {}); return false; }
      let first = false;
      if (d.snapshot) {
        p.items = d.snapshot.items; p.older = d.snapshot.older; p.state = d.snapshot.state; p.ready = true;
        p.index = new Map(p.items.map((x, i) => [x.id, i]));
      } else if (d.item) {
        const i = p.index.get(d.item.id);
        first = !p.items.length;
        if (i === undefined) { if (!p.draft || p.items.length) p.fresh.set(d.item.id, Date.now()); p.index.set(d.item.id, p.items.length); p.items.push(d.item); } else p.items[i] = d.item;
      } else if (d.state) {
        // The way there folds itself when the answer is ready.
        const last = p.state?.status === "working" && d.state.status === "idle" && turns(p.items, true).at(-1);
        if (last && !p.open.has(last.id)) p.seats.get(last.id)?.motion.flip(last.id);
        p.state = d.state; p.ticks++;
      }
      p.turns = null;
      if (p.stick) p.scroll.scroll_to_item(END);
      else if (d.snapshot && p.mark?.wait) { p.mark.wait = false; p.scroll.scroll_to_item(MARK); }
      const moved = this.settle(p);
      if (d.snapshot) { p.landed?.(); p.landed = null; }
      return Boolean(!d.item || first || moved);
    }
  }
  elsewhere() { const of = this.now?.state?.session; return of ? this.sessions.find(s => s.session === of)?.live?.app : undefined; }

  // The turns on screen, each a view of its own: a word that comes redraws one of them

  list(p) { return p.draft && !p.items.length ? turns([{ id: "draft", kind: "user", text: p.draft }], true) : p.turns ??= turns(p.items, Boolean(p.state && p.state.status !== "idle")); }
  /** What has to be drawn now: { all, older, body }, the last two of { key, x, last, next, side, look }. `look`: all else a turn shows, as one text. */
  plan(p) {
    const all = this.list(p), { from, to } = span(all.length, p), seen = all.slice(from, to), hit = p.mark?.hit;
    const cut = p.mark ? Math.max(0, seen.findIndex(x => x.id === p.mark.id || x.rest.at(-1)?.id === p.mark.last)) : 0;
    // A place found by a search may be deep in a turn: the turn is cut in two there.
    const half = hit && seen[cut] && hit !== seen[cut].id;
    const make = (x, n, side) => {
      const last = from + n === all.length - 1, next = all[from + n + 1]?.user;
      return { key: side === "after" ? `${x.id}/after` : x.id, x, last, next, side, look: `${this.wide} ${zoom()} ${p.state?.status} ${p.state?.session} ${last} ${next?.id} ${next?.turn} ${x.live} ${x.live ? p.ticks : 0} ${p.open.size} ${side} ${hit ?? ""} ${Boolean(this.found)} ${pictures()}` };
    };
    const older = seen.slice(0, cut + (half ? 1 : 0)).map((x, i) => make(x, i, half && i === cut ? "before" : null)), body = seen.slice(cut).map((x, i) => make(x, cut + i, half && !i ? "after" : null));
    // Where each of them stands, as far as it's known: the same paddings as in `feed`.
    let y = 26 + (from > 0 || p.older > 0 ? 58 : 0);
    for (const w of [...older, ...body]) { const h = p.seats.get(w.key)?.h; w.near = nearby(p.range, y, h); y += (h ?? 0) + 30; }
    return { all, from, older, body, half, cut };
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
    const { older, body } = this.plan(p), on = new Set();
    let moved = false;
    for (const w of [...older, ...body]) {
      on.add(w.key);
      const s = p.seats.get(w.key);
      if (!s) { const seat = { chat: this, p, ...w }; seat.view = this.cx.new(Turn, { seat }); p.seats.set(w.key, seat); moved = true; }
      else if (!same(s, w)) { Object.assign(s, w); s.view.set_props({ seat: s }); }
    }
    // Still in the last drawing: let go of after the next one.
    for (const [key, s] of p.seats) if (!on.has(key)) { p.seats.delete(key); p.gone.push(s); moved = true; }
    return moved;
  }
  /** Draws the chat itself. What is asked for during a press in a view inside a view may redraw only that view: then the chat's own clock does it. */
  again() { this.cx.notify(); this.stale = true; }
  show(pic) { this.big = pic; this.again(); }
  still(p) { p.stick = false; p.wheel = Date.now() + 450; this.again(); }
  /** Back to the end, and to a few turns. */
  home(p) { p.stick = true; p.shown = TURNS; p.tail = 0; p.mark = null; p.scroll.scroll_to_item(END); }
  /** Stays at the end while new text comes, until the person scrolls up. */
  watch(cx) {
    if (this.stale) { this.stale = false; cx.notify(); }
    const p = this.now;
    if (!p || window()?.visible === false || !store.chatShown()) return;
    // The clocks of what is going on, once a second.
    if (Date.now() - (this.tick ?? 0) > 1000 && (p.state?.status === "working" || p.state?.jobs?.length)) { this.tick = Date.now(); p.ticks++; this.settle(p); if (p.state.jobs?.length) cx.notify(); }
    if (p.peek && Date.now() - p.peek.at > 1500) this.read(cx, p);
    const s = p.scroll, left = s.content_size().height - s.offset().y - s.viewport_size().height, size = `${s.content_size().height} ${s.viewport_size().height}`;
    if (this.watched(p) && this.settle(p)) cx.notify();
    if (Date.now() - (p.wheel ?? 0) <= 100) return;
    // Grown (or the room for it shrank) under a view that follows it: go after it.
    if (p.stick && left > 1 && p.size !== size) { p.size = size; s.scroll_to_item(END); cx.notify(); }
    // The end of what is drawn: more turns, or the end itself.
    else if (!p.stick && left < 40) { if (p.tail) p.tail = Math.max(0, p.tail - TURNS); else p.stick = true; this.settle(p); cx.notify(); }
  }

  // Doing things

  async guard(cx, run) {
    this.failed = null;
    try { await run(); } catch (e) { this.failed = String(e.message ?? e); }
    cx.notify(); this.again();
  }
  paste(cx, p) { cx.spawn(cx => this.guard(cx, async () => { p.composer.attach(await this.engine.call("clipboard")); })); }
  attach(cx, p) { cx.spawn(cx => this.guard(cx, async () => { p.composer.attach(await pickFiles({ prompt: "Прикрепить", multiple: true })); p.composer.focus(); })); }
  escape(cx, p) {
    if (this.big) this.big = null;
    else if (this.found) this.unfind(p);
    else if (p.edit) this.unedit(cx, p);
    else if (["working", "blocked"].includes(p.state?.status)) this.stop(cx, p);
  }
  stop(cx, p) { cx.spawn(cx => this.guard(cx, () => this.engine.call("chat.stop", { chat: p.id }))); }

  /** What is begun here outlives the app. */
  keep(cx, p) {
    const n = p.kept = (p.kept ?? 0) + 1, save = () => { if (p.kept === n) store.keepDraft(p.id, p.edit ? null : { text: p.composer.ta.value(), files: p.composer.files }); };
    if (cx) cx.timer.after(400, save); else save();
  }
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
      flip: id => { if (!p.open.delete(id)) p.open.add(id); },
      peek: (cx, j) => { if (p.peek?.id === j.id) p.peek = null; else { p.peek = { id: j.id, at: 0 }; this.read(cx, p); } },
      show: (cx, j) => { p.open.add(j.item); this.jump(cx, p, j.item, 0); },
      stop: (cx, j) => call(cx, "chat.job", { of: j.id, do: "stop" }),
      now: (cx, q) => { p.stick = true; call(cx, "chat.queue", { of: q.id, do: "now" }); },
      drop: (cx, q) => call(cx, "chat.queue", { of: q.id, do: "drop" }),
      edit: (cx, q) => cx.spawn(cx => this.guard(cx, async () => {
        const r = await this.engine.call("chat.queue", { chat: p.id, of: q.id, do: "drop" });
        p.composer.set([r.text, p.composer.text].filter(Boolean).join("\n\n")); p.composer.attach(r.files); p.composer.focus();
      })),
    };
  }

  // Search in the conversation, in what isn't loaded here as well

  look(cx) { if (this.now?.id === "new" || !this.now) return; this.found ??= { hits: [], n: 0 }; this.query.focus(); this.search(cx); }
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
      const list = turns(p.items, p.state?.status !== "idle"), at = list.findIndex(x => x.user?.id === id || x.rest.some(i => i.id === id));
      if (at < 0) return done();
      const x = list[at];
      p.turns = list; Object.assign(p, around(list.length, Math.max(0, at - 1), TURNS));
      if (x.steps.some(i => i.id === id)) p.open.add(x.id);
      const g = [...parts(x.steps), ...parts(x.answer)].find(y => y.group?.some(i => i.id === id)), i = p.items[p.index.get(id)];
      if (g) { p.open.add(g.id); if (i.kind === "think" || !i.tool?.title.toLowerCase().includes((this.found?.q ?? "").toLowerCase())) p.open.add(id); }
      if (i.kind === "user") p.open.add(`m-${id}`);
      // A scroll goes only as far as it takes to show a point. So first one a screen below the place, then one a little above it: from either side the place ends up near the top.
      const over = this.found ? 100 : 60, to = y => { p.mark = { id: x.id, last: x.rest.at(-1)?.id, hit: id, y }; if (this.settle(p)) cx.notify(); p.scroll.scroll_to_item(MARK); cx.notify(); };
      to(p.scroll.viewport_size().height - over);
      await cx.sleep(60);
      to(-over);
      await cx.sleep(20);
      if (this.settle(p)) cx.notify();
      done();
    }));
  }

  /** Comments left in the files of this chat go with the message. */
  notes(p) {
    if (p.quiet) return [];
    const top = p.cwd && this.projects.top?.get(p.cwd);
    return store.notes().filter(n => !n.sent && (n.root === top || n.root === p.cwd));
  }
  message(p) {
    const list = this.notes(p);
    return { list, text: [p.composer.text, list.length ? `Комментарии к коду:\n\n${format(list, list[0].root)}` : ""].filter(Boolean).join("\n\n") };
  }

  /** `later`: after the turn that is going, not into it. */
  send(cx, p, later) {
    if (p.busy) return;
    const { text, list } = this.message(p), files = p.composer.files.map(f => f.path), ask = p.state?.asks?.[0];
    if (!text && !files.length) return;
    // Words instead of a button: an answer to a question, or why not.
    if (ask && !files.length) {
      p.composer.clear();
      if (ask.kind === "question") this.reply(cx, p, ask, text);
      else this.answer(cx, p, ask, { choice: "deny", message: text });
      return;
    }
    p.busy = true;
    cx.spawn(async cx => {
      try {
        let id = p.id;
        if (id === "new") {
          const d = store.draft(), agent = store.lastAgent(), project = d.project;
          if (!project) throw new Error("Выбери проект");
          const title = (p.composer.text || (list.length ? "Комментарии к коду" : "Файлы")).split("\n")[0].slice(0, 60);
          const r = await this.engine.call("chat.new", { agent, cwd: d.tree && d.tree !== "new" ? d.tree : project, tree: d.tree === "new" ? "new" : undefined, from: d.tree === "new" ? d.from ?? undefined : undefined, title, ...this.chosen(p) });
          id = r.chat;
          const q = this.page(cx, id, agent, r.cwd);
          q.ready = true; q.draft = text; q.fresh.set("draft", Date.now());
          // The field goes down from the middle to its place under the conversation.
          q.from = { at: Date.now(), rise: this.rise() };
          store.setFold(r.project, true);
          store.openChat({ chat: id, agent, cwd: r.cwd, project: r.project, title });
          this.want = store.opened().at; this.at = id;
          await this.engine.call("chat.open", { chat: id, limit: ITEMS });
          this.engine.call("git.trees", { root: r.cwd }).then(b => { q.branch = b.branch; }, () => {});
          if (d.tree === "new") { store.setDraft({ tree: null, from: null }); this.checkouts.delete(project); }
        }
        const q = this.pages.get(id);
        this.home(q);
        const kept = { text: p.composer.ta.value(), files: p.composer.files };
        p.composer.clear();
        this.settle(q);
        cx.notify();
        const edit = p.edit;
        if (edit) this.unedit(null, p); else this.keep(null, p);
        try { await this.engine.call("chat.send", { chat: id, text, files, ...(edit ? { instead: edit.id } : later ? { later: true } : {}) }); }
        catch (e) { q.composer.set(kept.text); q.composer.files = kept.files; q.edit = edit; throw e; }
        finally { q.draft = null; }
        if (list.length) store.markSent(list);
        q.composer.focus();
      } catch (e) { this.failed = String(e.message ?? e); }
      p.busy = false;
      cx.notify();
    });
    cx.notify();
  }
  answer(cx, p, ask, a) { cx.spawn(cx => this.guard(cx, () => this.engine.call("chat.answer", { chat: p.id, ask: ask.id, ...a }))); p.picked = {}; }
  /** Goes to the next question, or sends the answers once all are there. */
  reply(cx, p, ask, words) {
    const s = p.picked, q = ask.questions[s.n ?? 0];
    s.answers = { ...s.answers, [q.id]: [...(s.on ?? []), ...(words ? [words] : [])] };
    s.on = null; s.n = (s.n ?? 0) + 1;
    if (s.n >= ask.questions.length) this.answer(cx, p, ask, { choice: "allow", answers: s.answers });
    cx.notify();
  }

  /** What this chat runs with: chosen here, else the agent's own settings. */
  chosen(p) {
    const s = p.id === "new" ? store.taste(p.agent) : p.state ?? {};
    return { model: s.model ?? undefined, effort: s.effort ?? undefined, mode: s.mode ?? undefined };
  }
  choose(cx, p, set) {
    if (p.id === "new") { store.setTaste(p.agent, set); this.warm(cx, p); }
    else {
      if (p.state) p.state = { ...p.state, ...set };
      // A new chat of this agent starts the way the last one was set.
      store.setTaste(p.agent, set);
      cx.spawn(cx => this.guard(cx, () => this.engine.call("chat.set", { chat: p.id, ...set })));
    }
    cx.notify();
  }
  /** Claude Code takes a moment to start: it does while the message is being written. */
  warm(cx, p) {
    const d = store.draft();
    if (p.id !== "new" || p.agent !== "claude" || d.tree === "new" || !d.project || !p.composer.full) return;
    const a = { agent: "claude", cwd: d.tree ?? d.project, ...this.chosen(p) }, key = JSON.stringify(a);
    if (this.warmed?.key === key && Date.now() - this.warmed.at < 240_000) return;
    this.warmed = { key, at: Date.now() };
    cx.spawn(async cx => { await cx.sleep(400); if (this.warmed.key === key) this.engine.call("chat.prepare", a).catch(() => {}); });
  }

  open(p, path, line) {
    const top = this.projects.top?.get(p.cwd) ?? p.cwd, full = path.startsWith("/") ? path : `${top}/${path}`;
    if (full.startsWith(`${top}/`)) store.openFile(top, full.slice(top.length + 1), line ? { a: line } : {});
    else exec("open", [full]).catch(() => {});
  }
  go(p, url) {
    if (/^(https?|mailto):/i.test(url)) return exec("open", [url]).catch(() => {});
    const { path, line } = place(url);
    if (path) this.open(p, path, line);
  }

  // Drawing

  render(t, cx) {
    this.motion.begin(cx);
    const o = store.opened();
    if (o.at !== this.want && this.engine.ws && !checking()) {
      this.want = o.at;
      // A drawing can't make a field or a scroll, and a spawned task starts at once: wait till it's over.
      cx.spawn(async cx => { await cx.sleep(1); await this.guard(cx, () => this.turn(cx, o)); });
    }
    const p = this.now, say = store.toSay();
    if (p && p.id === "new") { p.agent = store.lastAgent(); p.cwd = this.draftCwd(); this.warm(cx, p); }
    if (say && say.at > this.seen) {
      this.seen = say.at;
      if (p && Date.now() - say.at < 5000) cx.spawn(async cx => { await cx.sleep(1); this.send(cx, p); });
    }
    if (p?.cwd) this.top(p.cwd);
    const root = v_flex().id("kit-chat").size_full().min_h(0).relative().bg(t.background).text_color(t.foreground).text_size(13).track_focus(this.focus)
      // A press on the text leaves the keyboard here: what is typed next still belongs in the field.
      .key_context("KitChat").on_action("kit_find", (_e, cx) => { this.look(cx); cx.notify(); })
      .on_key_down((e, cx) => {
        if (!p || !this.focus.is_focused() || e.modifiers.platform || e.modifiers.control) return;
        if (e.key === "escape") this.escape(cx, p);
        else if (this.big && ["left", "right"].includes(e.key)) this.leaf(e.key === "left" ? -1 : 1);
        else if (e.key_char) { p.composer.focus(); p.composer.ta.replace(e.key_char); }
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .on_size_change((s, cx) => { const w = Math.floor(s.width / zoom()), h = Math.floor(s.height / zoom()); if (w !== this.width || h !== this.height) { this.width = w; this.height = h; cx.notify(); } })
      .on_drop((e, cx) => { if (p) { p.composer.attach(e.paths); p.composer.focus(); cx.notify(); } });
    if (!p) return root.child(h_flex().size_full().items_center().justify_center().text_color(t.dim).child(this.failed ?? this.engine.error ?? (this.engine.ws ? "" : "Подключаюсь…")));
    return p.id === "new" ? root.child(this.fresh(t, p)) : root.child(this.feed(t, p)).child(this.dock(t, p)).children(this.motion.presence("large", Boolean(this.big), () => this.large(t), { rise: 0, how: FADE, place: x => x.absolute().inset_0() }));
  }
  /** One picture over the whole chat. */
  large(t) {
    const b = this.wasBig = this.big ?? this.wasBig, k = Math.min(((this.width ?? 800) - 64) / b.w, ((this.height ?? 600) - 110) / b.h, b.grow ? 1.8 : 1), size = { ...b, w: b.w * k, h: b.h * k };
    return v_flex().id("kit-large").size_full().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_scroll_wheel((_e, cx) => cx.stop_propagation()).bg(`${t.background}f2`).on_click((_e, cx) => { this.big = null; cx.notify(); })
      .child(h_flex().h(48).px(14).gap(6).flex_none().items_center().justify_end().children(b.list?.length > 1 ? [div().px(6).text_color(t.dim).child(`${b.n + 1} из ${b.list.length}`)] : []).children(b.path ? [action(t, "kit-large-open", "Открыть файл", false, () => { exec("open", [b.path]).catch(() => {}); })] : []).child(iconButton(t, "kit-large-close", "x", "Закрыть Esc", (_e, cx) => { this.big = null; cx.notify(); }, 16)))
      .child(h_flex().flex_1().min_h(0).relative().items_center().justify_center().pb(48).child(this.motion.enter(`large-${b.path ?? b.name}`, shot(t, "kit-large-pic", size, size.w, size.h), { rise: 0, how: FADE, place: x => x.flex_none() }))
        .children(b.list?.length > 1 ? [this.turner(t, "left", b.n > 0, -1), this.turner(t, "right", b.n < b.list.length - 1, 1)].filter(Boolean) : []));
  }
  turner(t, side, can, d) {
    if (!can) return null;
    const b = h_flex().id(`kit-large-${side}`).size(36).items_center().justify_center().rounded(18).border_1().border_color(t.border).bg(t.popover).text_color(t.muted).cursor_pointer().hover(s => s.text_color(t.foreground)).accessibility_label(d < 0 ? "Предыдущая" : "Следующая")
      .on_click((_e, cx) => { cx.stop_propagation(); this.leaf(d); cx.notify(); }).child(icon(`chevron-${side}`, 16));
    return (d < 0 ? h_flex().left(16) : h_flex().right(16)).absolute().top(0).bottom(48).items_center().child(b);
  }
  /** Puts words into the field, after what is there: the person sends them. */
  say(p, text) {
    p.composer.set([p.composer.text, text].filter(Boolean).join("\n\n")); p.composer.focus(); this.again();
  }
  /** What pictures and diagrams in a text need. */
  media(p) { return p.media ??= { engine: this.engine, cwd: p.cwd, show: b => this.show(b) }; }
  finder(t) {
    const f = this.found, key = (el, name, run) => el.on_action(name, (_e, cx) => { run(cx); cx.notify(); });
    let field = div().flex_1().min_w(0).key_context("KitFind").child(Input.new(this.query).w_full().h(28).text_size(13).text_color(t.foreground));
    field = key(field, "kit_find_next", cx => this.step_find(cx, -1)); field = key(field, "kit_find_back", cx => this.step_find(cx, 1)); field = key(field, "kit_find_close", () => this.unfind(this.now));
    return h_flex().id("kit-finder").w(Math.min(330, this.wide)).h(38).pl(11).pr(6).gap(3).items_center().rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_lg()
      .child(icon("search", 13).text_color(t.dim)).child(field).child(div().flex_none().px(4).text_size(12).text_color(t.dim).child(f.q ? f.hits.length ? `${f.hits.length - f.n} из ${f.hits.length}` : "Нет" : ""))
      .child(iconButton(t, "kit-find-up", "arrow-up", "Раньше ↵", (_e, cx) => { this.step_find(cx, -1); cx.notify(); }, 14)).child(iconButton(t, "kit-find-down", "arrow-down", "Позже ⇧↵", (_e, cx) => { this.step_find(cx, 1); cx.notify(); }, 14))
      .child(iconButton(t, "kit-find-close", "x", "Закрыть Esc", (_e, cx) => { this.unfind(this.now); cx.notify(); }, 13));
  }
  draftCwd() { const d = store.draft(); return d.tree && d.tree !== "new" ? d.tree : d.project; }
  /** The checkout a folder is in, asked once. */
  top(cwd) {
    const m = this.projects.top ??= new Map();
    if (m.has(cwd) || !this.engine.ws) return;
    m.set(cwd, null);
    this.engine.call("root", { dir: cwd }).then(r => m.set(cwd, r.top ?? cwd), () => m.delete(cwd));
  }
  get wide() { return Math.min(WIDTH, (this.width ?? 800) - 40); }
  column(el) { return h_flex().w_full().flex_none().justify_center().child(el.w(this.wide)); }

  // A new chat

  fresh(t, p) {
    const d = store.draft();
    return this.motion.box("fresh", v_flex().size_full().justify_center().items_center().pb(FRESH.under)
      .child(h_flex().w(this.wide).h(FRESH.title).pb(22).justify_center().items_end().font_family(FACE).text_size(27).line_height("36px").gap(8)
        .child(div().flex_none().child(d.project ? "Что делаем в" : "Что делаем?")).children(d.project ? [h_flex().min_w(0).child(div().min_w(0).truncate().font_semibold().child(base(d.project))).child(div().flex_none().child("?"))] : []))
      .child(div().id("kit-fresh-write").w(this.wide).on_size_change(s => { this.tall = s.height / zoom(); }).child(this.write(t, p)))
      .child(h_flex().w(this.wide).h(FRESH.row).pt(6).px(6).gap(2).items_center().text_size(12.5)
        .child(this.pickProject(t, d)).children(d.project ? this.pickTree(t, d) : [])
        .child(div().flex_1()).child(this.pickMode(t, p)))
      .child(h_flex().w(this.wide).h(FRESH.said).px(8).children(this.failed ? [this.trouble(t)] : [])), x => x.flex_1().min_h(0).w_full());
  }
  trouble(t) { return div().id("kit-trouble").min_w(0).truncate().text_size(12.5).text_color(t.blocked).tooltip(this.failed).child(this.failed); }

  /** A quiet button with a menu that opens from it. `items` are drawn only while it's open. */
  menu(t, id, label, { width = 250, anchor = "bottom_left", about, items }) {
    const on = this.pop === id;
    return Popover.new(`kit-pop-${id}`).anchor(anchor).open(on)
      .on_open_change((open, cx) => { this.pop = open ? id : this.pop === id ? null : this.pop; if (!open) this.now?.composer.focus(); cx.notify(); })
      .trigger(h_flex().id(`kit-${id}`).h(28).max_w(260).px(8).gap(6).flex_none().items_center().rounded(8).cursor_pointer().text_size(12.5).text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.hover))
        .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(about).accessibility_label(about).children(label))
      .content(!on ? div() : this.motion.enter(`menu-${id}`, v_flex().id(`kit-menu-${id}`).w(width).max_h(420).p(5).my(6).rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_lg().text_size(13).text_color(t.foreground).overflow_y_scroll().children(items()), { rise: anchor.startsWith("top") ? -5 : 5, how: FADE, place: x => x }));
  }
  /** `lead` stands before the words, `tail` is a quiet word after them. */
  item(t, id, on, label, about, run, lead, tail) {
    return h_flex().id(id).w_full().px(9).py(about ? 6 : 0).when(!about, el => el.h(31)).gap(9).flex_none().items_center().rounded(8).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { this.pop = null; run(cx); this.now?.composer.focus(); cx.notify(); })
      .children(lead ? [lead] : [])
      .child(v_flex().flex_1().min_w(0).child(div().truncate().child(label)).when(Boolean(about), el => el.child(div().text_size(12).line_height("16px").text_color(t.dim).child(about))))
      .children(tail ? [div().flex_none().text_size(12).text_color(t.dim).child(tail)] : [])
      .child(div().w(14).flex_none().children(on ? [icon("check", 13).text_color(t.accent)] : []));
  }
  line(t) { return div().mx(8).my(4).h(1).flex_none().bg(t.border); }
  down(t) { return icon("chevron-down", 11).text_color(t.dim); }

  pickProject(t, d) {
    const label = [icon("folder", 13), div().min_w(0).truncate().child(d.project ? base(d.project) : "Выбрать проект"), this.down(t)];
    return this.menu(t, "project", label, { about: "Проект", width: 270, anchor: "top_left", items: () => {
      const threads = store.threads(this.sessions, this.projects, this.chats), q = this.filter?.value().trim().toLowerCase() ?? "";
      const list = buildProjects({ threads, pins: store.pinnedProjects(), extra: store.addedProjects(), now: Date.now() }).filter(x => x.path.startsWith("/"));
      return [
        ...(list.length > 8 ? [this.sift(t, this.filter), this.line(t)] : []),
        ...list.filter(x => x.name.toLowerCase().includes(q)).slice(0, 40).map(x => this.item(t, `kit-project-${x.path}`, x.path === d.project, x.hint ? `${x.name} · ${x.hint}` : x.name, null, () => this.setProject(x.path))),
        this.line(t),
        this.item(t, "kit-project-add", false, "Добавить папку…", null, cx => cx.spawn(cx => this.guard(cx, async () => {
          const dir = await pickFolder({ prompt: "Добавить" });
          if (!dir) return;
          const { project } = await this.engine.call("root", { dir });
          store.addProject(project ?? dir);
          this.setProject(project ?? dir);
        })), icon("folder-plus", 13).text_color(t.muted)),
      ];
    } });
  }
  setProject(project) { this.filter?.set_value(""); store.setDraft({ project, tree: null }); store.choose(project); }

  /** Two choices: the branch, and whether to work where it is or in a new worktree from it. */
  pickTree(t, d) {
    let c = this.checkouts.get(d.project);
    if (this.engine.ws && (!c || Date.now() - c.at > 15_000)) {
      this.checkouts.set(d.project, c = { ...c, at: Date.now() });
      this.engine.call("git.trees", { root: d.project }).then(r => Object.assign(c, r), () => { c.none = true; });
    }
    if (!c || c.none) return [];
    const { trees = [], branches = [] } = c, fresh = d.tree === "new", home = trees[0], at = b => trees.find(x => x.branch === b);
    const here = fresh ? at(d.from) ?? home : trees.find(x => x.path === d.tree) ?? home, branch = fresh ? d.from ?? home?.branch : here?.branch;
    const go = x => store.setDraft({ tree: x && x !== home ? x.path : null, from: null }), linked = here && here !== home;
    const names = [...new Set([branch, ...trees.map(x => x.branch), ...branches].filter(Boolean))];
    return [
      this.menu(t, "branch", [icon("git-branch", 13), div().min_w(0).truncate().child(fresh ? `от ${branch ?? "текущей"}` : branch ?? "без ветки"), this.down(t)], { about: fresh ? "Ветка, от которой начать" : "Ветка", width: 290, anchor: "top_left", items: () => {
        const q = this.branch?.value().trim().toLowerCase() ?? "";
        const found = names.filter(b => b.toLowerCase().includes(q)).slice(0, 60);
        return [
          ...(names.length > 8 ? [this.sift(t, this.branch), this.line(t)] : []),
          ...found.map(b => this.item(t, `kit-branch-${b}`, b === branch, b, null, () => {
            this.branch?.set_value("");
            // A branch without a folder of its own can only be worked on in a new one: switching this folder would pull it from under others.
            if (fresh || !at(b)) store.setDraft({ tree: "new", from: b }); else go(at(b));
          }, null, at(b) && at(b) !== home ? "worktree" : null)),
          ...(found.length ? [] : [div().p(9).text_color(t.dim).child("Такой ветки нет")]),
        ];
      } }),
      this.menu(t, "place", [icon(fresh || linked ? "worktree" : "folder", 13), div().min_w(0).truncate().child(fresh ? "New worktree" : linked ? "Current worktree" : "Current checkout"), this.down(t)], { about: "Где работать", width: 230, anchor: "top_left", items: () => [
        this.item(t, "kit-place-here", !fresh, linked ? "Current worktree" : "Current checkout", null, () => go(here), icon(linked ? "worktree" : "folder", 14).text_color(t.muted)).tooltip(here?.path ?? d.project),
        this.item(t, "kit-place-new", fresh, "New worktree", null, () => { if (!fresh) store.setDraft({ tree: "new", from: branch ?? null }); }, icon("worktree", 14).text_color(t.muted)).tooltip(`Отдельная папка и своя ветка от ${branch ?? "текущей"}.\nНезакоммиченное останется здесь`),
      ] }),
    ];
  }
  /** A field over a long list. */
  sift(t, state) { return h_flex().h(32).px(9).gap(8).flex_none().items_center().child(icon("search", 13).text_color(t.dim)).child(Input.new(state).flex_1().h(26).text_size(13).text_color(t.foreground)); }
  /** What the agent may do without asking. */
  pickMode(t, p) {
    const now = this.catalog[p.agent]?.now ?? {}, mode = MODES.find(m => m.id === (this.chosen(p).mode ?? now.mode));
    return this.menu(t, "mode", [icon("shield", 13), ...(this.wide < 400 ? [] : [mode?.name ?? "Как настроено"])], { about: `Доступ: ${mode?.name ?? "как настроено"}`, width: 300, anchor: p.id === "new" ? "top_right" : "bottom_right", items: () => MODES.map(m => this.item(t, `kit-mode-${m.id}`, m === mode, m.name, m.about, cx => this.choose(cx, p, { mode: m.id }))) });
  }

  // The field, with everything the message goes with

  write(t, p) {
    const c = p.composer, s = p.state, working = s && s.status !== "idle", now = this.catalog[p.agent]?.now ?? {}, set = this.chosen(p), stop = working && !c.full;
    const list = this.notes(p), ready = c.full || list.length > 0;
    const button = h_flex().id("kit-go").size(30).ml(5).flex_none().items_center().justify_center().rounded(15).cursor_pointer()
      .bg(stop || ready ? t.solid : t.hover).text_color(stop || ready ? t.solid_foreground : t.dim).hover(s => s.opacity(0.85)).active(s => s.opacity(0.65))
      .tooltip(stop ? "Остановить Esc" : working ? "Отправить сейчас ↵" : "Отправить ↵").accessibility_label(stop ? "Остановить" : "Отправить")
      .on_click((_e, cx) => { cx.stop_propagation(); if (stop) this.stop(cx, p); else this.send(cx, p); cx.notify(); })
      .child(p.busy ? spinner(14) : icon(stop ? "stop" : "arrow-up", stop ? 13 : 16));
    const later = working && c.full && !p.edit ? [iconButton(t, "kit-later", "clock", "Отправить, когда закончит ⌘↵", (_e, cx) => { this.send(cx, p, true); cx.notify(); }, 15).size(28).rounded(8)] : [];
    return c.render(t, {
      note: p.edit && h_flex().w_full().h(34).pl(15).pr(9).gap(8).items_center().border_b(1).border_color(t.border).text_size(12.5).text_color(t.muted).child(icon("square-pen", 13)).child(div().flex_1().min_w(0).truncate().child("Правишь сообщение. Разговор после него начнётся заново, файлы останутся как есть"))
        .child(iconButton(t, "kit-edit-off", "x", "Не править Esc", (_e, cx) => { this.unedit(cx, p); cx.notify(); }, 12)),
      width: this.wide, focused: store.keyboard.chat, button, motion: this.motion,
      chips: list.length ? [chip(t, "kit-notes-chip", { name: `Комментарии к коду: ${list.length}`, glyph: "comment" }, { drop: () => { p.quiet = true; } })] : [],
      left: [
        iconButton(t, "kit-attach", "plus", "Прикрепить файлы", (_e, cx) => this.attach(cx, p), 16).size(28).rounded(8),
      ],
      right: [...(p.id === "new" ? [] : [this.ring(t, p, s)]), this.pickModel(t, p, set, now), ...later],
    });
  }
  /** How full the agent's memory is. */
  ring(t, p, s) {
    const [used, room] = s?.ctx ?? [];
    if (!used || !room) return div();
    const share = Math.min(1, used / room), k = n => n >= 1e6 ? `${Math.round(n / 1e5) / 10} млн` : `${Math.round(n / 1000)} тыс.`;
    const bar = div().w(26).h(4).rounded(2).bg(t.selected).child(div().id("kit-ctx-fill").h(4).rounded(2).w(Math.max(3, Math.round(26 * share))).transition("width", GLIDE).bg(share > 0.85 ? t.blocked : t.muted)), say = `Контекст: ${k(used)} из ${k(room)}, ${Math.round(share * 100)}%`;
    return this.menu(t, "ctx", [bar], { about: say, width: 270, anchor: "bottom_right", items: () => [div().px(9).pt(6).pb(8).flex_none().text_size(12.5).text_color(t.dim).child(say),
      this.item(t, "kit-compact", false, "Сжать контекст", "Агент оставит себе краткий пересказ разговора", cx => cx.spawn(cx => this.guard(cx, () => this.engine.call("chat.compact", { chat: p.id }))))] });
  }
  pickModel(t, p, set, now) {
    const models = (this.catalog[p.agent]?.models ?? []).filter(m => m.id !== "default"), id = set.model ?? p.state?.actual_model ?? now.model;
    const name = modelName(id, models) ?? "Модель", known = models.find(m => m.id === id) ?? models.find(m => modelName(m.id, models) === name), effort = set.effort ?? now.effort;
    const label = [programIcon(t, { agent: p.agent }, 13), div().min_w(0).truncate().text_color(t.foreground).child(name), ...(effort && this.wide >= 330 ? [div().flex_none().text_color(t.dim).child(EFFORTS[effort] ?? effort)] : []), this.down(t)];
    return this.menu(t, "model", label, { about: "Модель", width: 290, anchor: "bottom_right", items: () => {
      const few = this.every ? models : models.filter((m, i) => i < 5 || m === known), efforts = known?.efforts ?? [];
      return [
        ...(p.id === "new" ? [h_flex().relative().flex_none().p(2).mb(5).rounded(9).bg(t.hover).child(pill(t, "kit-agent", p.agent === "claude" ? 2 : 139, 137, 28, 2, 7)).children(["claude", "codex"].map(a => h_flex().id(`kit-agent-${a}`).flex_1().h(28).gap(7).items_center().justify_center().rounded(7).cursor_pointer()
          .text_color(a === p.agent ? t.foreground : t.dim).on_click((_e, cx) => { store.setAgent(a); this.every = false; cx.notify(); }).child(programIcon(t, { agent: a }, 13)).child(NAMES[a])))] : []),
        ...few.map(m => this.item(t, `kit-model-${m.id}`, m === known, modelName(m.id, models), null, cx => this.choose(cx, p, { model: m.id, ...(set.effort && m.efforts && !m.efforts.includes(set.effort) ? { effort: null } : {}) }))),
        ...(few.length < models.length ? [h_flex().id("kit-models-all").h(29).px(9).flex_none().items_center().rounded(8).cursor_pointer().text_size(12.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { this.every = true; cx.notify(); }).child(`Ещё ${models.length - few.length}`)] : []),
        ...(!models.length ? [div().p(9).text_color(t.dim).child("Узнаю список моделей…")] : []),
        ...(efforts.length ? [this.line(t), div().px(9).pt(3).pb(5).flex_none().text_size(12).text_color(t.dim).child("Усилие"),
          h_flex().px(5).pb(4).gap(3).flex_none().flex_wrap().children(efforts.map(e => h_flex().id(`kit-effort-${e}`).h(26).px(9).items_center().rounded(7).cursor_pointer().text_size(12.5).text_color(e === effort ? t.foreground : t.muted).when(e === effort, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { this.pop = null; this.choose(cx, p, { effort: e }); p.composer.focus(); }).child(EFFORTS[e] ?? e)))] : []),
      ];
    } });
  }

  // A conversation

  feed(t, p) {
    const { all, from, older: before, body: rest, half, cut } = this.plan(p), more = from > 0 || p.older > 0, seen = p.seats, wants = [...before, ...rest];
    // Something a turn shows has changed with a press here: its view learns it right after this drawing.
    if (!this.late && wants.some(w => !seen.has(w.key) || !same(seen.get(w.key), w))) { this.late = true; this.cx.spawn(async cx => { await cx.sleep(1); this.late = false; if (this.now === p && this.settle(p)) cx.notify(); }); }
    const part = l => l.flatMap(w => seen.has(w.key) ? [seen.get(w.key).view] : []), column = kids => v_flex().w(this.wide).flex_none().gap(30).children(kids.filter(Boolean));
    const older = column([
      more && h_flex().justify_center().child(action(t, "kit-older", "Показать раньше", false, cx => {
        const first = all[from], ask = from < TURNS && p.older > 0;
        // What was at the top stays there, the earlier turns go above it.
        if (first) { p.mark = { id: first.id, last: first.rest.at(-1)?.id, y: p.scroll.viewport_size().height + p.scroll.offset().y - HEAD, wait: ask }; p.scroll.scroll_to_item(MARK); }
        p.stick = false; p.wheel = Date.now() + 200; p.shown += TURNS;
        this.settle(p);
        if (ask) { p.limit = Math.max(p.limit, p.items.length) + ITEMS; cx.spawn(cx => this.guard(cx, () => this.engine.call("chat.open", { chat: p.id, limit: p.limit }))); }
      }).h(28)),
      ...part(before),
    ]).pt(26).when(more || cut > 0 || half, el => el.pb(half ? 12 : 30));
    const body = column([...part(rest), !all.length && p.ready && div().py(40).text_center().text_color(t.dim).child("Напиши первое сообщение")]).pb(18);
    const row = el => h_flex().w_full().flex_none().items_start().justify_center().child(el);
    const view = div().size_full().relative()
      .child(v_flex().id(`kit-feed-${p.id}`).absolute().inset_0().overflow_y_scroll().track_scroll(p.scroll)
        .on_scroll_wheel((e, cx) => { p.wheel = Date.now(); if (e.delta.y > 0 && p.stick && p.scroll.content_size().height > p.scroll.viewport_size().height + 1) { p.stick = false; cx.notify(); } if (this.watched(p) && this.settle(p)) cx.notify(); })
        .child(row(older)).child(div().h(0).flex_none().relative().top(p.mark?.y ?? 0)).child(row(body)).child(div().h(1).flex_none()))
      .child(Scrollbar.vertical(`kit-feed-${p.id}`).absolute().inset_0())
      .children(this.found ? [this.motion.enter("finder", this.finder(t), { rise: -6, top: 8, how: FADE, place: x => x.absolute().right(16) })] : [])
      .children(this.motion.presence("end", !p.stick && p.scroll.content_size().height - p.scroll.offset().y - p.scroll.viewport_size().height > 40, () => h_flex().w_full().justify_center().child(h_flex().id("kit-end").size(30).items_center().justify_center().rounded(15).border_1().border_color(t.border).bg(t.popover).shadow_lg().text_color(t.muted).cursor_pointer().hover(s => s.text_color(t.foreground))
        .tooltip("К последнему сообщению").accessibility_label("К последнему сообщению").on_click((_e, cx) => { this.home(p); this.settle(p); cx.notify(); }).child(icon("arrow-down", 15))), { rise: 0, how: FADE, place: x => x.absolute().left(0).right(0).bottom(8) }));
    const place = x => x.flex_1().min_h(0).w_full();
    return p.ready && !p.from ? this.motion.enter(`feed-${p.id}`, view, { rise: 0, how: FADE, place }) : this.motion.box(`feed-${p.id}`, view, place);
  }
  /** How far over its place in a conversation the field of a new chat stands. */
  rise() {
    const h = this.height ?? 0, tall = this.tall ?? 110, block = FRESH.title + tall + FRESH.row + FRESH.said;
    return Math.min(0, (h - FRESH.under - block) / 2 + FRESH.title + tall - (h - FOOT));
  }

  /** The next or the previous picture of the same row. */
  leaf(d) {
    const b = this.big, n = (b?.n ?? 0) + d, path = b?.list?.[n], pic = path && shown(this.engine, path);
    if (pic) this.big = { ...pic, path, list: b.list, n };
  }

  /** What was in the field before comes back to it. */
  unedit(cx, p, was = p.edit.was) { p.edit = null; p.composer.clear(); p.composer.set(was.text); p.composer.files = was.files; this.keep(cx, p); }
  /** An earlier message goes back into the field. The conversation changes only when it's sent. */
  rewrite(cx, p, u) {
    p.edit = { id: u.id, was: p.edit ? p.edit.was : { text: p.composer.ta.value(), files: p.composer.files } };
    p.composer.set(u.text); p.composer.files = [...(u.files ?? [])];
    p.composer.focus(); cx.notify(); this.again();
  }


  // Under the conversation: questions of the agent, the field, where it all happens

  dock(t, p) {
    const ask = p.state?.asks?.[0], row = this.sessions.find(s => s.session && s.session === p.state?.session), away = row?.live && !p.state?.live && p.state?.status === "idle" ? row.live.app : null;
    return this.column(v_flex().flex_none().pb(4).gap(8).children([
      ask && this.motion.enter(`ask-${ask.id}-${p.picked.n ?? 0}`, ask.kind === "question" ? this.question(t, p, ask) : this.permission(t, p, ask), { rise: 10 }),
      this.failed && h_flex().px(8).child(this.trouble(t)),
      away && h_flex().w_full().px(14).py(9).gap(10).items_center().rounded(12).border_1().border_color(t.border).child(div().flex_1().min_w(0).text_color(t.muted).child(`Разговор открыт в ${appName(away)}. Закрой его там, чтобы продолжить здесь`))
        .child(action(t, "kit-away", "Продолжить в копии", false, () => store.openCopy({ session: p.state.session, agent: p.agent, cwd: p.cwd, project: p.state.project, title: p.state.title }))),
      tray(t, p, this.acts(p), this.motion),
      p.from && Date.now() - p.from.at < 1000 ? this.motion.enter("write", this.write(t, p), { rise: p.from.rise, fade: false, how: GLIDE }) : this.motion.box("write", this.write(t, p)),
      h_flex().h(28).mt(-4).pl(9).gap(12).items_center().text_size(12).text_color(t.dim)
        .child(h_flex().min_w(0).gap(6).items_center().child(icon("folder", 12)).child(div().min_w(0).truncate().child(base(p.cwd))))
        .children(p.branch ? [h_flex().min_w(0).gap(6).items_center().child(icon("git-branch", 12)).child(div().min_w(0).truncate().child(p.branch))] : [])
        .child(div().flex_1()).child(this.pickMode(t, p)),
    ].filter(Boolean)));
  }
  card(t, id, children) { return v_flex().id(id).w_full().px(14).py(12).gap(10).rounded(16).border_1().border_color(t.input).bg(t.raised).children(children.filter(Boolean)); }
  permission(t, p, ask) {
    const more = (p.state.asks.length ?? 1) - 1;
    return this.card(t, `kit-ask-${ask.id}`, [
      h_flex().gap(8).items_center().child(div().size(7).flex_none().rounded(4).bg(t.blocked)).child(div().flex_1().min_w(0).truncate().font_medium().text_size(13.5).child(ask.title)).children(more ? [div().flex_none().text_size(12).text_color(t.dim).child(`и ещё ${more}`)] : []),
      (ask.detail || ask.diff?.length) && v_flex().id(`kit-ask-body-${ask.id}`).w_full().max_h(Math.max(140, (window()?.height ?? 900) / zoom() * 0.32)).overflow_y_scroll().children([
        ask.detail && ask.detail !== ask.title && (ask.markdown ? prose(t, `kit-plan-${ask.id}`, ask.detail, url => this.go(p, url), this.wide - 28) : output(t, ask.detail).text_color(t.foreground)),
        ask.diff?.length > 0 && changes(t, ask.diff, 200),
      ].filter(Boolean)),
      h_flex().gap(7).items_center().children(ask.choices.map((c, i) => action(t, `kit-choice-${c.id}`, c.label, i === 0, cx => this.answer(cx, p, ask, { choice: c.id })).h(30).px(13).rounded(8).text_size(13)))
        .child(div().flex_1().min_w(0).truncate().pl(6).text_size(12).text_color(t.dim).child("Или напиши, что сделать иначе")),
    ]);
  }
  question(t, p, ask) {
    const s = p.picked, n = s.n ?? 0, q = ask.questions[n];
    if (!q) return null;
    const on = s.on ?? new Set();
    return this.card(t, `kit-ask-${ask.id}`, [
      h_flex().gap(8).items_start().child(div().flex_1().min_w(0).font_medium().text_size(13.5).line_height("20px").child(q.text)).children(ask.questions.length > 1 ? [div().flex_none().text_size(12).text_color(t.dim).child(`${n + 1} из ${ask.questions.length}`)] : []),
      v_flex().id(`kit-options-${ask.id}`).w_full().gap(3).max_h(Math.max(160, (window()?.height ?? 900) / zoom() * 0.36)).overflow_y_scroll().children((q.options ?? []).map((o, i) => h_flex().id(`kit-option-${n}-${i}`).w_full().flex_none().px(10).py(8).ml(-4).gap(10).items_start().rounded(9).cursor_pointer().when(on.has(o.label), el => el.bg(t.selected)).hover(st => st.bg(t.hover))
        .on_click((_e, cx) => {
          if (!q.multi) { s.on = new Set([o.label]); this.reply(cx, p, ask); return; }
          s.on = new Set(on); if (!s.on.delete(o.label)) s.on.add(o.label); cx.notify();
        })
        .child(h_flex().size(18).mt(1).flex_none().items_center().justify_center().rounded(q.multi ? 5 : 9).border_1().border_color(on.has(o.label) ? t.accent : t.input).text_size(11).text_color(t.dim).when(on.has(o.label), el => el.bg(t.accent).text_color(t.accent_foreground)).child(on.has(o.label) ? icon("check", 11) : String(i + 1)))
        .child(v_flex().flex_1().min_w(0).child(div().line_height("20px").child(o.label)).children(o.description ? [div().text_size(12.5).line_height("18px").text_color(t.dim).child(o.description)] : [])))),
      h_flex().gap(7).items_center().children([
        q.multi && action(t, "kit-reply", n + 1 < ask.questions.length ? "Дальше" : "Ответить", on.size > 0, cx => { if (on.size) this.reply(cx, p, ask); }).h(30).px(13).rounded(8).text_size(13),
        div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child("Или напиши свой ответ внизу"),
      ].filter(Boolean)),
    ]);
  }

  /** `herdr-app check` has no engine: one of each, so it tests the drawing too. */
  sample(cx) {
    this.at = "s"; this.want = store.opened().at; this.width = 900;
    this.catalog = { claude: { models: [{ id: "opus", name: "Opus 5.6", efforts: ["low", "high"] }], now: { model: "opus", mode: "full" } } };
    const p = this.page(cx, "s", "claude", "/a"), tool = (id, x) => ({ id, kind: "tool", tool: { icon: "terminal", title: id, st: "ok", ...x }, ts: 2000 });
    p.ready = true; p.branch = "main"; p.stick = false; p.older = 3;
    p.items = [{ id: "u", kind: "user", text: "Привет\nмир", files: [{ path: "/a/x.rs", name: "x.rs" }], ts: 1000 }, { id: "th", kind: "think", text: "Думаю" }, tool("ls", { detail: "ls -la", out: "a" }),
      tool("правка", { icon: "edit", path: "/a/b.js", diff: [{ k: "+", s: "1" }] }), { id: "a", kind: "text", text: "# Готово\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\n1\n```", ts: 9000, end: 9000 },
      { id: "u2", kind: "user", text: "ещё", ts: 10_000 }, { id: "n", kind: "note", text: "Контекст сжат" }, { id: "e", kind: "error", text: "Ошибка" }, tool("now", { st: "run", now: "x" })];
    for (const id of ["u", "th", "ls", "правка"]) p.open.add(id);
    p.state = { status: "blocked", session: "s", ctx: [10, 100], asks: [{ id: "q", kind: "question", questions: [{ id: "0", text: "Как?", multi: true, options: [{ label: "Так", description: "вот" }] }] }] };
    p.items.push({ id: "ag", kind: "tool", ts: 1, tool: { icon: "agent", title: "Субагент: проверка", st: "run", steps: 2, now: "x", detail: "Проверь", kids: [{ id: "k", icon: "terminal", title: "ls", st: "ok" }, { id: "k2", icon: "say", title: "Смотрю", st: "ok" }] } }, { id: "er", kind: "error", why: "limit", until: Date.now() + 9e6, text: "Лимит исчерпан", ts: 1 });
    p.open.add("ag").add("plan"); p.peek = { id: "j", at: Date.now(), text: "a\nb" }; p.edit = { id: "u" };
    Object.assign(p.state, { doing: { k: "retry", n: 1, max: 10, until: Date.now() + 5000, why: "Сервер перегружен" }, plan: [{ id: "1", text: "Раз", st: "done" }, { id: "2", text: "Два", st: "now" }], jobs: [{ id: "j", item: "x", kind: "shell", title: "npm run dev", back: true, since: Date.now() }], queue: [{ id: "w", text: "Потом", files: [] }] });
    this.pop = "model"; this.found = { hits: [{ id: "u" }], n: 0, q: "п" };
    this.settle(p);
    this.big = { name: "x.png", w: 100, h: 50, path: "/a/x.png" };
  }
}
