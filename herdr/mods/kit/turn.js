// One turn of a conversation: the person's message and everything the agent did and said after it.
// A view of its own, so a word that comes redraws this turn and not the whole conversation.
import { div, View } from "gpui-kit";
import { h_flex, v_flex, Scrollbar } from "gpui-base";
import { theme } from "herdr";
import { action } from "./comments.js";
import { chip } from "./composer.js";
import { atHit, bubbleWidth, failurePlace, FEW, laid, PAD, recordHeight } from "./feed.js";
import { T, Tn } from "./lang.js";
import { base, only } from "./model.js";
import { FADE, Motion } from "./motion.js";
import { codeFont, fontKey } from "./font.js";
import { prose } from "./prose.js";
import { Selections } from "./selection.js";
import { measured, zoom } from "./size.js";
import * as store from "./store.js";
import { loginOf, nameOf, other } from "./agents.js";
import { agentsOf, isAgent, letter, parts, runInfo, stepTitle, took } from "./talk.js";
import { thumbnail } from "./file-tools.js";
import { blank, coming, copyButton, icon, iconButton, line, programIcon, shown, spinner, tone } from "./ui.js";
import { Visual } from "./visual.js";
import { agentRow, letterRow, status, trouble } from "./work.js";

const GLYPH = { terminal: "terminal", file: "file-text", edit: "square-pen", search: "search", globe: "globe", agent: "agent", tool: "tool", list: "list", image: "image" };
const clock = at => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

/** What a command said; of a long one its beginning and end. */
export function output(t, text, max = 60) {
  const l = text.split("\n"), f = codeFont();
  return div().w_full().min_w(0).font_family(f.family).text_size(12).line_height("18px").text_color(t.muted).child(l.length > max ? [...l.slice(0, max / 2), T`… ${l.length - max} more …`, ...l.slice(-max / 2)].join("\n") : text);
}
/** Changed lines, as an agent's edit tells them. */
export function changes(t, rows, max = 60) {
  const f = codeFont();
  return v_flex().w_full().font_family(f.family).text_size(12).line_height("18px").children([
    ...rows.slice(0, max).map(r => r.k === "h" ? div().w_full().pt(4).text_color(t.dim).child(r.s) : h_flex().w_full().items_start().px(5).when(r.k === "+", el => el.bg(`${t.ansi2}1c`)).when(r.k === "-", el => el.bg(`${t.ansi1}1c`))
      .child(div().w(14).flex_none().text_color(r.k === "+" ? t.ansi2 : r.k === "-" ? t.ansi1 : t.dim).child(r.k === "-" ? "−" : r.k)).child(div().flex_1().min_w(0).child(r.s || " "))),
    rows.length > max && div().pt(4).text_color(t.dim).child(T`${rows.length - max} more lines`),
  ].filter(Boolean));
}

/** Lets go of a turn and of what it drew. */
export function drop(seat) {
  seat.over = true;
  for (const v of seat.visuals?.values() ?? []) { v.hold.free?.(); v.view.release(); }
  seat.view.release();
}

/** Its place in the feed, kept by the chat: { chat, p } and what `plan` said of it. It changes there, then `set_props` draws it anew.
 *  No `update` here: for a view that has one Herdr first walks everything it can reach, and from here that is every chat there is. */
export class Turn extends View {
  init({ seat }) { this.seat = seat; this.chat = seat.chat; seat.visuals = new Map(); this.drawing = new Set(); this.motion = seat.motion = new Motion(); this.tall = new Map(); }
  render(cx) {
    const seat = this.seat, { p, x, last, next, side } = seat, meter = this.chat.engine.meter, room = `${this.chat.wide} ${zoom()} ${fontKey()}`;
    if (this.room !== room) { this.room = room; this.tall.clear(); }
    // Pages are drawn out of sight before they are shown: nothing comes in there. `waits`: something in it is still being made.
    this.motion.begin(cx, this.chat.at !== p.id); seat.waits = false;
    const draw = () => measured(div().w_full().child(this.exchange(theme(), p, x, last, next, side) ?? div().h(0)), ({ h }) => {
      if (seat.over || seat.h === h) return;
      seat.h = h; recordHeight(p, seat, h);
    });
    return meter?.watching ? meter.time("turn", draw) : draw();
  }

  /** The view of one visual; null while it's being made. What the person set there stays with the page. */
  visual(p, key, source, width) {
    const seat = this.seat, all = seat.visuals, type = fontKey(), have = all.get(key), kept = p.set.get(key) ?? p.set.set(key, {}).get(key), props = { key, source, width, kept, host: seat.host ??= { get engine() { return seat.chat.engine; }, go: url => this.chat.go(p, url), say: text => this.chat.say(p, text), still: () => this.chat.still(p) } };
    if (have?.source === source && have.width === width && have.type === type) return have.view;
    if (!this.drawing.has(key)) {
      this.drawing.add(key);
      this.motion.cx.spawn(async cx => {
        // Until the first wait it's still the drawing.
        await cx.sleep(1);
        this.drawing.delete(key);
        if (seat.over) return;
        if (have) { Object.assign(have, { source, width, type }); have.view.set_props({ ...props, hold: have.hold }); }
        else { const hold = {}; all.set(key, { source, width, type, hold, view: cx.new(Visual, { ...props, hold }) }); }
        cx.notify();
      });
    }
    seat.waits ||= !have;
    return have?.view ?? null;
  }

  /** What was pressed stays where it is: the view stops following the end. */
  unfold(p, id, group = false) {
    this.chat.still(p, this.seat.key);
    p.open.flip(id);
    p.inspected?.delete(id);
    if (group && p.mark?.hit && !p.open.has(id)) p.mark = { ...p.mark, hit: null };
    if (!group) this.motion.flip(id);
  }
  /** What came while the person looks on fades in; what was there before just is. */
  born(p, id, el) { return Date.now() - (p.fresh.get(id) ?? 0) < 900 ? this.motion.enter(`${p.id}-${id}`, el) : this.motion.box(`${p.id}-${id}`, el); }
  /** `next`: the message after this turn. `side`: only what's before the place a search found, or from it on. */
  exchange(t, p, block, last, next, side) {
    const x = block.root ?? block, open = p.open.has(x.id), words = x.live || block.final === false ? "" : x.answer.filter(i => i.kind === "text").map(i => i.text).join("\n\n");
    const flip = (_e, cx) => { this.unfold(p, x.id); cx.notify(); }, hit = p.mark?.hit, agent = agentsOf(p.state)[x.leg] ?? p.agent, over = Boolean(next) && (next.leg ?? 0) !== x.leg, at = over ? null : agent === "codex" ? next?.turn : next?.id;
    // A copy ends with this answer; the last one needs no end.
    const copy = p.state?.session && (last || over || at && !next.mid) ? () => store.openCopy({ chat: p.id, leg: x.leg, session: p.state.session, before: last ? undefined : at ?? undefined, agent, cwd: p.cwd, project: p.state.project, title: p.state.title }) : null;
    const lit = (y, id) => Boolean(id) && (y.group ? y.group.some(i => i.id === id) : y.item.id === id);
    const piece = (y, live) => ({ key: y.id, lit: lit(y, hit), make: () => { const el = this.born(p, `p-${(y.group?.[0] ?? y.item).id}`, this.part(t, p, y, live)); return !y.group && lit(y, this.chat.found?.hit) ? el.w(this.chat.wide + 16).p(8).m(-8).rounded(12).bg(t.hover) : el; } });
    let all = this.body(t, p, x, last, { open, words, flip, copy, piece, block }).filter(Boolean);
    if (side) {
      const cut = all.findIndex(r => r.lit);
      if (side === "before" && cut < 0) return null;
      all = side === "before" ? all.slice(0, cut) : all.slice(Math.max(0, cut));
    }
    // Out of sight a long turn is made over several frames, and the page on screen goes on moving.
    const { rows, short } = laid(all, this.seat.near, this.tall, this.chat.at === p.id ? Infinity : FEW);
    if (short) { this.seat.waits = true; this.motion.cx.spawn(async cx => { await cx.sleep(1); if (!this.seat.over) cx.notify(); }); }
    return this.pieces(rows);
  }
  /** The turn piece by piece, from top to bottom, as `laid` takes it. Each is made only if it's near the screen: { key, make }. */
  body(t, p, x, last, { open, words, flip, copy, piece, block }) {
    const row = (key, make) => ({ key, make }), first = block.first !== false, final = block.final !== false;
    const stepsHere = block.root ? block.steps : null, answer = atHit(block.root ? block.answer : parts(x.answer), p.mark?.hit);

    // "Worked for 2s" comes over the steps when they're done: they make way for it.
    // A reply being read keeps its pieces in the same views, including
    // selected text. Put the fold control below it until manually folded.
    const held = open && p.inspected?.has(x.id);
    const head = `head-${x.id}`, done = (held ? final : first) && x.steps.length > 0;
    if (done && !held && this.done === false && !this.motion.calm) this.motion.flip(head);
    this.done = done;
    const work = () => {
      if (!(stepsHere ?? x.steps).length) return [];
      const flat = held || stepsHere || p.mark?.hit;
      if (!open && (flat || !this.motion.folds.has(x.id))) return [];
      const rows = atHit(stepsHere ?? parts(x.steps), p.mark?.hit).map(y => piece(y));
      if (!held && block.rule !== false) rows.push(row("rule", () => line(t).mx(0)));
      return flat ? rows : [{ inner: rows, box: make => this.motion.fold(x.id, open, make, PAD.piece) }];
    };
    const steps = done && row("steps", () => {
      const info = runInfo(x.steps), label = info.label;
      return h_flex().w_full().items_center().gap(6)
        .child(h_flex().id(`kit-steps-${x.id}`).h(26).ml(-6).px(6).min_w(0).gap(6).items_center().rounded(7).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(flip)
          .tooltip(label).child(div().min_w(0).truncate().child(x.ms ? T`Worked for ${took(x.ms)}` : label)).child(icon(open ? "chevron-down" : "chevron-right", 12)))
        .children(this.failures(t, p, x.id, info));
    });
    return [
      first && x.after !== null && x.user && agentsOf(p.state)[x.after] !== agentsOf(p.state)[x.leg] && row("swap", () => this.born(p, `swap-${x.user.id}`, this.swap(t, p, x))),
      first && x.user && row(`m-${x.user.id}`, () => this.born(p, x.user.id, this.mine(t, p, x.user))),
      held ? null : this.motion.folds.has(head) ? { inner: [steps], box: make => this.motion.fold(head, true, make, PAD.piece) } : steps,
      // Cut in two at a place a search found, it stays in pieces.
      ...work(),
      first && !open && x.pics.length > 0 && row("pics", () => this.pics(t, p, x.id, x.pics, 420, x.at)),
      ...answer.map((y, i) => piece(y, x.live && final && i === answer.length - 1)),
      held && steps,
      final && x.live && ["working", "blocked"].includes(p.state?.status) && row("status", () => status(t, p, x)),
      final && x.files.length > 0 && row("files", () => this.edited(t, p, x)),
      !x.live && words && row("tools", () => h_flex().ml(-5).mt(-4).gap(1).items_center().when(!last, el => el.opacity(0.55))
        .child(copyButton(t, `kit-copy-${x.id}`, T("Copy the answer"), words))
        .children(copy ? [iconButton(t, `kit-fork-${x.id}`, "git-branch", last ? T("Continue in a copy") : T("Continue from here in a copy"), copy, 13)] : [])
        .children(x.at ? [div().pl(5).text_size(12).text_color(t.dim).child(clock(x.at))] : [])),
    ];
  }
  /** From here on another agent answers. */
  swap(t, p, x) {
    const all = agentsOf(p.state), who = a => h_flex().flex_none().gap(6).items_center().child(programIcon(t, { agent: a }, 12)).child(nameOf(a)), edge = () => div().flex_1().h(1).bg(t.border);
    return h_flex().id(`kit-swap-${x.user.id}`).w_full().pb(8).gap(10).items_center().text_size(12).text_color(t.dim).child(edge()).child(who(all[x.after])).child(icon("chevron-right", 11)).child(who(all[x.leg])).child(edge());
  }
  /** Far from the screen a piece is an empty box as tall as it was: Herdr lays out everything there is on every frame. */
  pieces(rows) {
    return v_flex().w_full().gap(PAD.piece).children(rows.map(({ key, make, inner, box, skip }) => {
      if (inner) return box(() => this.pieces(inner));
      const el = v_flex().id(`u-${key}`).w_full().flex_none();
      return skip === null ? measured(el.children([make()].filter(Boolean)), ({ h }) => { this.tall.set(key, h); }) : el.h(skip);
    }));
  }
  /** Pictures of one step or message: one is shown whole, several stand side by side and open as a row. `at`: when they were made, the same file may hold another one later. */
  pics(t, p, id, list, max, at = "") {
    const h = list.length > 1 ? Math.min(max, 190) : max, seat = this.seat;
    const width = Math.max(1, list.length > 1 ? this.chat.wide * 0.6 : this.chat.wide - 21);
    const all = list.flatMap((path, n) => {
      const pic = shown(this.chat.engine, path, at), key = `pic-${p.id}-${id}-${n}`;
      if (!pic && coming(path, at)) seat.waits = true;
      if (!pic) return coming(path, at) ? [blank(t, `${key}-wait`, Math.min(width, h * 1.5, 300), Math.min(h, 200))] : [];
      return [this.motion.enter(key, thumbnail(t, `kit-${key}`, pic, width, h, () => this.chat.show({ ...pic, path, list, n, at }), { path, root: this.chat.beside(p) }), { rise: 0, place: x => x.flex_none() })];
    });
    return all.length ? h_flex().w_full().flex_wrap().gap(8).children(all) : null;
  }
  /** The person's words, on the right; a long message shows its beginning. */
  mine(t, p, u) {
    const l = letter(u.text);
    if (l) {
      // A task is what the thread is about; an answer the agent tells in its own words.
      const key = `l-${u.id}`, open = p.open.has(key) !== (l.next === undefined && ["task", "start", "handoff"].includes(l.kind)), to = this.chat.chats.list.find(c => c.id === l.id);
      return letterRow(t, p, u, l, { open, menu: this.messageMenu(p, u, l.text), width: this.chat.wide, motion: this.motion, go: url => this.chat.go(p, url), flip: () => this.unfold(p, key), visit: to ? () => store.goTo(to, this.chat.threads()) : null });
    }
    const key = `m-${u.id}`, long = u.text.length > 900 || u.text.split("\n").length > 14, open = p.open.has(key);
    const shown = long && !open ? `${u.text.split("\n").slice(0, 12).join("\n").slice(0, 800).trimEnd()}…` : u.text;
    // One new line is a new line here, not a space.
    const text = shown.split(/(```[\s\S]*?(?:```|$))/).map((s, i) => i % 2 ? s : s.replace(/(\S)\n(?=\S)/g, "$1  \n")).join("");
    const bubble = bubbleWidth(this.chat.wide, shown);
    const pics = (u.files ?? []).filter(f => f.image && f.path), rest = (u.files ?? []).filter(f => !f.image || !f.path);
    const over = this.over === u.id, idle = p.state && p.id !== "new" && u.id !== "draft", can = idle && !u.mid && ((agentsOf(p.state)[u.leg ?? 0] ?? p.agent) !== "codex" || u.turn);
    const tools = h_flex().flex_none().id(`kit-tools-${u.id}`).gap(1).pb(5).opacity(over ? 1 : 0).transition("opacity", FADE).children([
      u.text && copyButton(t, `kit-copy-mine-${u.id}`, T("Copy"), u.text),
      can && iconButton(t, `kit-edit-${u.id}`, "square-pen", T("Edit and start from here"), (_e, cx) => this.chat.rewrite(cx, p, u), 13),
    ].filter(Boolean));
    return v_flex().id(`kit-user-${u.id}`).w_full().items_end().gap(7).on_hover((on, cx) => { if (on) this.over = u.id; else if (this.over === u.id) this.over = null; else return; cx.notify(); })
      .children(pics.length ? [this.pics(t, p, u.id, pics.map(f => f.path), pics.length > 1 ? 140 : 220)].filter(Boolean).map(el => el.justify_end()) : [])
      .when(rest.length > 0, el => el.child(h_flex().w_full().flex_wrap().justify_end().gap(8).children(rest.map((f, i) => chip(t, `kit-sent-${u.id}-${i}`, f, { engine: this.chat.engine, open: f.path && (() => this.chat.open(p, f.path)), menu: f.path && this.chat.fileMenu(p, f.path) })))))
      .when(Boolean(u.text), el => el.child(h_flex().w_full().justify_end().items_end().gap(6).child(tools).child(v_flex().min_w(bubble.min).max_w(bubble.max).when(this.chat.found?.hit === u.id, el => el.border_1().border_color(t.accent)).px(bubble.pad).py(9).gap(4).rounded(16).bg(t.raised).child(prose(t, `kit-mine-${u.id}`, text, url => this.chat.go(p, url), bubble.inside, this.chat.media(p), { menu: this.messageMenu(p, u) }))
        .when(long, el => el.child(div().id(`kit-more-${u.id}`).text_size(12.5).text_color(t.dim).cursor_pointer().hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.unfold(p, key); cx.notify(); }).child(open ? T("Collapse") : T("Show in full")))))))
      .children([this.motion.slot(`unread-${u.id}`, u.unread, () => h_flex().w_full().justify_end().child(h_flex().id(`kit-unread-${u.id}`).h(18).pr(4).gap(6).items_center().text_size(12).text_color(t.dim).tooltip(T("It's sent. The agent looks at new messages between its steps, a long command holds it up")).child(icon("clock", 12)).child(T("The agent hasn't read it yet"))))].filter(Boolean));
  }
  messageMenu(p, item, message = item.text) {
    const selections = p.selections ??= new Selections();
    return {
      selections, pause: () => { if (p.stick) this.chat.still(p); }, item: item.id, color: `${theme().accent}40`,
      open: (cx, code) => this.chat.threadMenu(cx, p, {
        message, code, through: item.id, selection: selections.message(item.id),
      }),
    };
  }
  /** `live`: the last piece of a turn that goes on; `last`: the words being written. */
  part(t, p, y, live, last = live && y.item?.kind === "text") {
    if (y.group) return this.group(t, p, y, live);
    const i = y.item;
    if (isAgent(i)) return agentRow(t, p, i, { open: p.open.has(i.id), width: this.chat.wide, motion: this.motion, glyphs: GLYPH, go: url => this.chat.go(p, url), flip: id => this.unfold(p, id), stop: (cx, j) => this.chat.acts(p).stop(cx, j) });
    if (i.kind === "text") return prose(t, `kit-say-${i.id}`, i.text, url => this.chat.go(p, url), this.chat.wide, Object.assign(this.media ??= { ...this.chat.media(p), visual: (...a) => this.visual(p, ...a), say: text => this.chat.say(p, text) }, { at: i.end ?? i.ts }), { motion: this.motion, live: last, menu: this.messageMenu(p, i) });
    if (i.kind === "error") return this.fault(t, p, i);
    if (i.kind === "tool") return v_flex().w_full().children(this.step(t, p, i));
    return h_flex().w_full().gap(10).items_center().text_size(12).text_color(t.dim).child(div().flex_1().h(1).bg(t.border)).child(div().min_w(0).max_w(Math.max(120, this.chat.wide - 60)).line_height("17px").text_center().child(i.text)).child(div().flex_1().h(1).bg(t.border));
  }
  fault(t, p, i) {
    const x = p.turns.at(-1), last = p.items.at(-1) === i, fresh = Boolean(x?.user) && !x.user.mid && x.rest.every(r => r.kind === "error");
    const words = fresh ? { text: x.user.text, files: (x.user.files ?? []).map(f => f.path), instead: x.user.id } : { text: T("Go on from where you stopped"), files: [] };
    const next = other(p.agent), go = (cx, before) => { p.stick = true; cx.spawn(cx => this.chat.guard(cx, async () => { await before?.(); await this.chat.engine.call("chat.send", { chat: p.id, workspace: p.state?.workspace ?? p.workspace, ...words }); })); };
    return trouble(t, p, i, last, { fresh, again: cx => go(cx),
      handoff: () => {
        const row = this.chat.threads().find(r => r.kind === "past" && r.chat === p.id && r.active);
        if (row && !row.elsewhere) store.openHandoff({ ...row, limit: true });
      },
      swap: next && { name: nameOf(next), run: cx => go(cx, () => this.chat.hire(p, next)) },
      terminal: () => store.start(p.state.project ?? p.cwd, loginOf(p.agent), p.cwd) });
  }
  failures(t, p, key, { target, retried, failed }, first = false) {
    if (!target) return [];
    const label = Tn(failed, "{} failure", "{} failures");
    return [h_flex().id(`kit-failure-${key}`).h(24).px(6).gap(4).rounded(6).items_center().flex_none()
      .text_size(12).text_color(retried ? t.muted : tone(t, "failed")).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip(T("Open failed step") + " · " + target.tool.title)
      .on_click((_e, cx) => {
        p.open.add(target.id);
        if (first) {
          // The failed step is right under the row being pressed. Keep its turn mounted.
          this.chat.still(p, this.seat.key);
          p.place = failurePlace(p.place, p.scroll.viewport_size().height);
          p.open.add(key);
        } else this.chat.jump(this.chat.cx, p, target.id);
        cx.notify();
      })
      .child(icon(retried ? "check" : "is-failed", 12)).child(retried ? T("Retry passed") : label).child(icon("chevron-right", 11))];
  }
  /** One steady line throughout the run. Expanded chunks share a single header. */
  group(t, p, y, live) {
    const g = y.group, header = y.expanded ? y.header : g, open = p.open.has(y.id);
    const step = i => {
      const rows = this.step(t, p, i, !y.expanded && g.length === 1 ? y.id : null);
      return this.chat.found?.hit === i.id ? [v_flex().w_full().gap(1).rounded(6).bg(t.hover).children(rows)] : rows;
    };
    if (!header || header.length === 1) return v_flex().w_full().gap(1).children(g.flatMap(step));
    const state = runInfo(header), current = state.running ?? (live ? header.at(-1) : null);
    const label = state.label, count = Tn(header.length, "{} step", "{} steps");
    const title = current ? stepTitle(current) : label;
    const toggle = h_flex().id(`kit-${y.id}`).h(26).ml(-6).px(6).flex_1().min_w(0).gap(7).items_center().rounded(7)
      .cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(current?.tool?.title || label).on_click((_e, cx) => { this.unfold(p, y.id, true); cx.notify(); })
      .child(icon(open ? "chevron-down" : "chevron-right", 12))
      .children(state.running ? [spinner(12).text_color(tone(t, "working"))] : [])
      .child(div().min_w(0).truncate().child(only(title)))
      .children(current ? [div().flex_none().text_size(12).text_color(t.dim).child(count)] : []);
    return v_flex().w_full().gap(1).children([
      h_flex().w_full().items_center().child(toggle).children(open ? [] : this.failures(t, p, y.id, state, header[0] === state.target)),
      ...(open || y.expanded ? g.flatMap(step) : []),
    ]);
  }
  quiet(t, id, glyph, label, more, run, busy) {
    return h_flex().id(id).w_full().h(26).ml(-6).px(6).gap(8).flex_none().items_center().rounded(7).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(run)
      .child(busy ? spinner(13).text_color(tone(t, "working")) : icon(glyph, 13).text_color(t.dim)).child(div().min_w(0).truncate().child(only(label))).children(more ?? []);
  }
  step(t, p, i, single) {
    const open = p.open.has(i.id), flip = (_e, cx) => {
      this.unfold(p, i.id);
      if (single) { if (open) p.open.delete(single); else p.open.add(single); }
      cx.notify();
    };
    if (i.kind === "think") return [this.quiet(t, `kit-step-${i.id}`, "think", T("Thinking"), null, flip), this.motion.fold(i.id, open, () => div().pl(21).pb(6).text_color(t.muted).child(prose(t, `kit-think-${i.id}`, i.text, url => this.chat.go(p, url), this.chat.wide - 21).text_size(13).line_height("20px").text_color(t.muted)))].filter(Boolean);
    const x = i.tool, bad = x.st === "error", sum = k => (x.files ?? []).reduce((n, f) => n + f[k], 0), add = sum("add"), del = sum("del");
    // Reading has nothing to unfold: the file itself is more use.
    const read = x.icon === "file" && x.path && !bad, label = stepTitle(i);
    return [this.born(p, i.id, this.quiet(t, `kit-step-${i.id}`, GLYPH[x.icon] ?? "tool", label, [
      label !== x.title && div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(only(x.title)),
      add > 0 && div().flex_none().text_size(12).text_color(t.ansi2).child(`+${add}`), del > 0 && div().flex_none().text_size(12).text_color(t.ansi1).child(`−${del}`),
      x.now && x.st === "run" && div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(only(x.now)),
      x.back && div().flex_none().text_size(12).text_color(t.dim).child(T("in the background")),
      bad && div().flex_none().text_size(12).text_color(t.blocked).child(T("failed")), x.st === "stopped" && div().flex_none().text_size(12).text_color(t.dim).child(T("stopped")),
    ].filter(Boolean), read && !x.pics ? () => this.chat.open(p, x.path) : flip, x.st === "run" && !x.back).when(Boolean(x.path), el => el.on_mouse_up("right", this.chat.fileMenu(p, x.path)))), x.pics?.length > 0 && div().pl(21).pt(3).pb(7).children([this.pics(t, p, i.id, x.pics, x.icon === "image" || open ? 420 : 96, i.end ?? i.ts)].filter(Boolean)), !(read && x.pics) && this.motion.fold(i.id, open, () => this.detail(t, p, i))].filter(Boolean);
  }
  detail(t, p, i) {
    const x = i.tool, rows = (x.diff ?? []).filter(r => r.k !== "h" || r.s);
    const command = x.icon === "terminal" && (x.detail || x.title);
    const pane = (key, el) => {
      const id = `kit-log-${key}-${i.id}`, max = Math.min(240, Math.max(100, (p.scroll.viewport_size().height || 720) / 3));
      // Consume the event outside the inner scroll. A handler on the scroll
      // itself can intercept the event before native scrolling gets it.
      return div().w_full().relative().on_scroll_wheel((e, cx) => {
        if (e.bounds?.height / zoom() >= max - 1) cx.stop_propagation();
      }).child(v_flex().id(id).w_full().max_h(max).overflow_y_scroll().child(el.flex_none().pr(10)))
        .child(Scrollbar.vertical(id).absolute().inset_0());
    };
    const heading = (key, title, label, value) => h_flex().w_full().items_center().justify_between().text_color(t.dim).text_size(12)
      .child(title).child(copyButton(t, `kit-copy-${key}-${i.id}`, label, value));
    return div().w_full().pl(21).pt(2).pb(8).child(v_flex().w_full().p(11).gap(9).rounded(10).border_1().border_color(t.border).children([
      command && heading("cmd", T("Command"), T("Copy command"), command),
      command && pane("cmd", output(t, command, Infinity).text_color(t.foreground)),
      !command && x.detail && x.detail !== x.title && (x.md ? prose(t, `kit-read-${i.id}`, x.detail, url => this.chat.go(p, url), this.chat.wide - 45) : output(t, x.detail).text_color(t.foreground)),
      rows.length > 0 && changes(t, rows),
      x.out && heading("out", T("Output"), T("Copy output"), x.out),
      x.out && pane("out", output(t, x.out, Infinity)),
      x.path && h_flex().child(action(t, `kit-open-${i.id}`, T("Open the file"), false, () => this.chat.open(p, x.path))),
      !x.detail && !rows.length && !x.out && !x.path && div().text_color(t.dim).child(x.st === "run" ? T("Still running") : T("No output")),
    ].filter(Boolean)));
  }
  /** What the turn changed; a press shows the difference on the right. */
  edited(t, p, x) {
    const key = `f-${x.id}`, all = p.open.has(key), shown = all ? x.files : x.files.slice(0, 4);
    return h_flex().w_full().flex_wrap().gap(6).children([...shown.map(f => h_flex().id(`kit-edited-${x.id}-${f.path}`).h(27).max_w(280).px(9).gap(7).items_center().rounded(8).border_1().border_color(t.border).cursor_pointer().text_size(12.5).hover(s => s.bg(t.hover)).tooltip(f.path).on_mouse_up("right", this.chat.fileMenu(p, f.path))
      .on_click(() => { const top = this.chat.beside(p); if (f.path.startsWith(`${top}/`)) store.openChange(top, f.path.slice(top.length + 1)); else this.chat.open(p, f.path); })
      .child(icon("file-text", 12).text_color(t.dim)).child(div().min_w(0).truncate().child(base(f.path)))
      .children([f.add > 0 && div().flex_none().text_color(t.ansi2).child(`+${f.add}`), f.del > 0 && div().flex_none().text_color(t.ansi1).child(`−${f.del}`)].filter(Boolean))),
      x.files.length > shown.length && h_flex().id(`kit-edited-more-${x.id}`).h(27).px(9).items_center().rounded(8).cursor_pointer().text_size(12.5).text_color(t.dim).hover(s => s.bg(t.hover)).on_click((_e, cx) => { p.open.add(key); cx.notify(); }).child(T`${x.files.length - shown.length} more`)].filter(Boolean));
  }
}
