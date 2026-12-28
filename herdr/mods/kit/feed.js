// The feed of a conversation: which turns and pieces of them are drawn, and where they stand. No drawing here, tests/chat.test.ts runs it.

import { parts } from "./talk.js";

/** The room between things. A place in the feed is counted from these, so whoever draws takes them from here.
 *  `more`: the loading indicator; `cut`: between two halves of a turn; `piece`: between the pieces of one. */
export const PAD = { top: 26, more: 28, gap: 30, cut: 12, piece: 12 };
/** Room before the first turn while there is more to read. */
export const HEAD = PAD.top + PAD.more + PAD.gap;

/** Markdown can report its last wrapped width even after the column grows. Give the
 *  bubble a floor from the longest line, independent of the previews above it. Six
 *  pixels per character is a conservative estimate at 14px. Short replies size to fit. */
export function bubbleWidth(room, text) {
  const pad = 14, tools = 24 * 2 + 1 + 6;
  const max = Math.max(0, Math.min(Math.round(room * 0.82), room - tools));
  const inside = Math.max(0, max - 2 * pad);
  let longest = 0;
  for (const line of text.split("\n")) {
    longest = Math.max(longest, line.trim().length);
    if (longest * 6 >= inside) break;
  }
  return { pad, inside, max, min: Math.min(max, 2 * pad + longest * 6) };
}

/** Bound the cost of a view even when a single reply consists of thousands
 *  of pieces or the reader opens a group with hundreds of tool calls. */
const PIECES = 12;
const rich = item => item?.text?.length > 2048;
export const FEW = 20;
export const TURNS = 10;
/** Fetch the next page while there are still two or three batches to draw. */
export const PREFETCH = TURNS * 3;
export const PAGE = 200;

/** A command found inside an open group gets its own scroll target, even
 *  if the previous command has several screens of output. */
export function atHit(rows, hit) {
  if (!hit) return rows;
  return rows.flatMap(y => {
    const n = y.group?.findIndex(i => i.id === hit);
    if (!(n > 0)) return [y];
    return [
      { ...y, group: y.group.slice(0, n), expanded: true, header: y.expanded ? y.header : y.group.length > 4 ? y.group : null },
      { ...y, group: y.group.slice(n), expanded: true, id: `hit-${hit}`, header: null },
    ];
  });
}

/** Most turns stay whole. A longer one shares its header, copy/fork actions
 *  and fold state across small, independently measured pieces. */
export function sections(x, open, starts) {
  // Keep the first piece of a partial page on a boundary. Otherwise the
  // whole reply is re-sliced when a page of a different length arrives.
  if (x.id === "start" && x.rest.length) starts?.add(x.rest[0]);
  const joined = starts && x.rest.some((item, n) => (n || x.user) && starts.has(item));
  if (!joined && x.rest.length <= PIECES) return [x];
  const endOf = (list, i) => {
    let end = i + 1;
    while (end < list.length && end - i < PIECES && !starts?.has(list[end])) end++;
    return end;
  };
  const steps = open.has(x.id) ? parts(x.steps) : [], answer = parts(x.answer);
  const rows = [];
  for (const [list, step] of [[steps, true], [answer, false]]) {
    for (const y of list) {
      if (y.group?.length > PIECES && open.has(y.id)) {
        const g = y.group;
        for (let i = 0; i < g.length;) {
          const end = endOf(g, i);
          rows.push({ step, id: i ? `part-${g[i].id}` : y.id, group: g.slice(i, end), expanded: true, header: i ? null : g });
          i = end;
        }
      } else rows.push({ ...y, step });
    }
  }
  if (!joined && rows.length <= PIECES && !rows.some(y => y.expanded)) return [x];
  // Rich Markdown can be taller than a screen on its own. Crossing the
  // edge of a nearby paragraph should not build its tables and code again.
  const alone = y => y.expanded || rich(y.item) && (!x.live || y !== rows.at(-1));
  const head = y => y.item ?? y.group[0], blocks = [];
  // Even a single answer may have been on screen before its question
  // arrived. Let lift measure that question above the existing answer.
  const append = (chunk, end) => {
    const first = !blocks.length, y = chunk[0];
    const key = y?.expanded ? `part-${y.group[0].id}` : y?.id;
    const id = first && x.id !== "start" ? x.id : `block-${key}`;
    blocks.push({
      id, user: first ? x.user : null, rest: chunk.flatMap(y => y.group ?? [y.item]),
      root: x, first, final: end === rows.length, live: x.live, back: x.back,
      steps: chunk.filter(y => y.step), answer: chunk.filter(y => !y.step), rule: y?.step && !rows[end]?.step,
    });
  };
  if (x.user && rows.length && starts?.has(head(rows[0]))) append([], 0);
  for (let i = 0; i < rows.length;) {
    let end = i + 1;
    if (!alone(rows[i])) while (end < rows.length && !alone(rows[end]) && end - i < PIECES &&
      !starts?.has(head(rows[end]))) end++;
    append(rows.slice(i, end), end);
    i = end;
  }
  return blocks;
}

/** A page of several small replies or a few blocks of a large one. */
export function batch(all, edge, direction) {
  let n = 0, cost = 0;
  while (n < TURNS) {
    const x = all[direction < 0 ? edge - n - 1 : edge + n];
    if (!x) break;
    const size = x.root ? x.rest.length : Math.min(PIECES, x.answer.length);
    // One large block of Markdown costs about as much as several small
    // paragraphs. Limit how many tables or code blocks enter one layout.
    cost += 1 + (x.root && size === 1 && rich(x.rest[0]) ? 8 : size);
    if (n && cost > FEW + PIECES) break;
    n++;
  }
  return n;
}

/** Keep the same rhythm at a view boundary as inside a reply or tool group. */
export function gap(x, next) {
  if (x.final !== false) return PAD.gap;
  const y = next?.steps?.[0] ?? next?.answer?.[0];
  return y?.expanded && !y.header ? 1 : PAD.piece;
}

/** A page can begin in the middle of a group. When the beginning arrives,
 *  its actual first step takes over the fold state of the temporary one. */
function inherit(open, before, turns) {
  const first = before?.id === "start" && before.rest[0];
  if (!first || turns[0]?.rest[0] === first || !open.has("start") && !open.has(`g-${first.id}`)) return;
  const x = turns.find(t => t.rest.includes(first));
  if (!x) return;
  if (open.delete("start")) open.add(x.id);
  if (open.delete(`g-${first.id}`)) {
    const group = parts(x.rest).find(y => y.group?.includes(first));
    if (group) open.add(group.id);
  }
}

/** Reuse the projection while the scroll moves. When work starts below
 *  a reader, keep both edges of their window at the same messages. */
export function blocks(p) {
  const turns = p.reading.turns, old = p.blocks;
  if (old?.turns === turns && old.rev === p.open.rev) return old.list;
  inherit(p.open, old?.turns[0], turns);
  const list = [], starts = old?.starts ?? (turns[0]?.id === "start" ? new WeakSet() : null);
  const cache = old && old.rev === p.open.rev ? old.cache : new WeakMap();
  for (const x of turns) {
    if (!starts && x.rest.length <= PIECES) list.push(x);
    else {
      if (!cache.has(x)) cache.set(x, sections(x, p.open, starts));
      for (const part of cache.get(x)) list.push(part);
    }
  }
  p.blocks = { turns, list, rev: p.open.rev, cache, starts };
  if (!old || !list.length) return list;
  const { from, to } = span(old.list.length, p), first = old.list[from];
  const locate = (w, n) => {
    if (!w) return -1;
    // "start" names any incomplete turn at the top of a page. An
    // earlier page can start halfway through a different turn.
    if (w.id === "start" && w.rest.length) return list.findIndex(x => x.rest.some(i => i.id === w.rest[0].id));
    return list[n]?.id === w.id ? n : list.findIndex(x => x.id === w.id);
  };
  const start = locate(first, from);
  if (p.stick) {
    // A batch limits new work. Dropping rows already used to fill the
    // window would make them disappear until the next scroll check.
    // A snapshot on reconnect can add many unseen blocks in one go.
    const n = batch(list, list.length, -1), keep = start < 0 ? 0 : list.length - start;
    p.shown = keep > p.shown + n ? n : Math.max(n, keep);
    p.tail = 0;
  } else if (start >= 0) {
    p.shown = list.length - start;
    const end = locate(old.list[to - 1], to - 1);
    // Expanding a long turn at the top should not draw all of it at once.
    const cap = Math.max(TURNS, to - from);
    p.tail = Math.max(0, p.shown - Math.min(cap, end < start || !p.tail ? cap : end - start + 1));
  } else {
    p.shown = Math.max(1, Math.min(p.shown, list.length));
    p.tail = Math.min(p.tail, p.shown - 1);
  }
  return list;
}

/** How far to read ahead, independent of the platform's wheel units.
 *  An upward gesture takes the reader out of follow mode even near the end. */
export function edges({ off, vh, total, stick, tail, older, from }) {
  const below = total - off - vh, short = total <= vh + 1, near = off <= Math.max(600, vh * 1.6);
  const read = near && (!stick || short);
  return {
    request: Boolean(read && older && from <= PREFETCH),
    before: Boolean(read && from > 0),
    after: Boolean(tail && below <= vh * 1.6),
    follow: !tail && below <= 4,
  };
}

/** Before revealing a thread, fill a short viewport from the local turns
 *  first. Hundreds of collapsed steps can fit on a single line. A reader
 *  away from the end keeps their own position, even on a short page. */
export function opening(page) {
  const { stick, off, vh, total } = page;
  if (!page.measured || !vh || !total || page.loading) return "wait";
  if (!stick) return "show";
  if (total - off - vh > 1) return "end";
  const edge = edges(page);
  if (edge.before) return "more";
  if (edge.request && !page.retry) return "read";
  return "show";
}

/** Which of `n` turns are drawn. Both numbers count from the end. */
export function span(n, { shown, tail = 0 }) { return { from: Math.max(0, n - shown), to: tail < n ? n - tail : n }; }
/** The same numbers for a place far back: some turns from it on, not everything up to the end. */
export const around = (n, at, some) => ({ shown: Math.max(some, n - at), tail: Math.max(0, n - at - some) });

/** Which of the turns that have no view yet get one now, the last first: as many as fit in one frame, at least one. The rest wait for the next.
 *  Until it's measured a turn is drawn whole, and ten long ones at once hold the window for a sixth of a second. */
export function portion(list, room = FEW) {
  const out = new Set();
  for (const w of [...list].reverse()) {
    room -= 1 + Math.min(FEW, w.x.answer.length);
    if (out.size && room < 0) break;
    out.add(w);
  }
  return out;
}

/** The stretch of a conversation worth drawing: the screen and one and a half more on both sides. `was` holds until the screen comes near its edge. */
export function aim(was, { off, vh, total }) {
  if (was && (was.a <= 0 || off - was.a >= vh * 0.6) && (was.b >= total || was.b - off - vh >= vh * 0.6)) return was;
  return { a: Math.round(off - vh * 1.6), b: Math.round(off + vh * 2.6) };
}
/** What of a turn lies in it: "" all, "-" nothing, else "from to" counted from its top. A turn whose end is in it has no "to": it may have grown since it was measured. */
export function nearby(r, top, h) {
  if (!r || h === undefined || top >= r.a && top + h <= r.b) return "";
  return top + h < r.a || top > r.b ? "-" : `${Math.max(0, r.a - top)} ${top + h <= r.b ? "Infinity" : r.b - top}`;
}

/** A place the feed is held by: over it the earlier turns, under it `turn` and the rest. Known by the turn's last item too, since more of its beginning may come and rename it.
 *  `hit`: the item a search found there; `y`: how far from the place to scroll to. */
export const markAt = (turn, { y, hit = null }) => ({ id: turn.id, last: turn.rest.at(-1)?.id, hit, y });

/** Coalesce adjacent measured rows outside the viewport. The spacer carries
 *  the gap after its last row and the prompt just above the next real view. */
export function plan(all, { shown, tail, older: unread = 0, mark, range, height, lifting = false }) {
  const { from, to } = span(all.length, { shown, tail }), more = from > 0 || unread > 0;
  let at = from;
  if (mark) {
    const named = mark.id !== "start" || !mark.last;
    while (at < to) {
      const x = all[at];
      if (named && x.id === mark.id || mark.last && x.rest.at(-1)?.id === mark.last) break;
      at++;
    }
    if (at === to) at = from;
  }
  const half = Boolean(mark?.hit && all[at] && mark.hit !== all[at].id);
  let y = more ? HEAD : PAD.top;
  const place = (a, b, above) => {
    const rows = [];
    for (let i = a; i < b; i++) {
      const x = all[i], next = all[i + 1], side = half && i === at ? above ? "before" : "after" : null;
      const key = side === "after" ? `${x.id}/after` : x.id, h = height(key), space = side === "before" ? PAD.cut : gap(x, next);
      const clip = lifting && above ? "" : nearby(range, y, h), user = (x.root ?? x).user;
      // A section that fits in a screen crosses each edge as a whole.
      // Its contents need no fresh layout for every shift of the range.
      const near = clip && clip !== "-" && x.root && (x.rest.length === 1 || h <= (range.b - range.a) / 4) ? "" : clip;
      const last = rows.at(-1);
      if (near === "-" && last?.near === "-") {
        last.skip += last.gap + h; last.gap = space;
        if (user) last.prompt = user.id;
      } else {
        rows.push({ key, x, last: i === all.length - 1, next: next?.user, side, near, top: y, prompt: user?.id, gap: space, skip: near === "-" ? h : null });
      }
      y += (h ?? 0) + space;
    }
    return rows;
  };
  const older = place(from, at + (half ? 1 : 0), true);
  // New views are measured above the previous origin until the native scroll
  // has caught up. Keep the existing views mounted at their original offsets.
  if (lifting) y = HEAD;
  const body = place(at, to, false);
  return { from, more, older, body, half, cut: at - from };
}

/** A mouse move or repaint of the composer should cost the same however far
 *  the reader has scrolled. A new measurement invalidates the plan in Turn. */
export function viewport(p) {
  const list = blocks(p), was = p.viewport, { shown, tail, mark, range, lift } = p, { older } = p.reading;
  if (was && was.list === list && was.shown === shown && was.tail === tail && was.mark === mark && was.range === range &&
      was.lift === lift && was.older === older) return was.plan;
  const next = plan(list, { shown, tail, mark, range, older, lifting: Boolean(lift), height: key => p.heights.get(key) });
  p.viewport = { list, shown, tail, mark, range, lift, older, plan: next };
  return next;
}

/** The pieces of a turn, from top to bottom, each with `skip`: null for one to draw, else the height of the empty box in its place. `rows`: [{ key }], or { inner: rows } for those that unfold in one box.
 *  `near`: what `nearby` said; `tall`: heights by key. Herdr lays out everything there is on every frame, so only what is near the screen is worth making.
 *  `few`: how many that were never measured may be made at once, the last first; with more of them `short` is true, and the next drawing goes on. */
export function laid(rows, near, tall, few = Infinity) {
  const n = !near || near === "-" ? near : near.split(" ").map(Number);
  let y = 0;
  const walk = l => l.map(r => {
    if (r.inner) return { ...r, inner: walk(r.inner) };
    const h = tall.get(r.key), here = !n || h === undefined || n !== "-" && y + h >= n[0] && y <= n[1];
    y += (h ?? 0) + PAD.piece;
    return { ...r, skip: here ? null : h };
  });
  const all = walk(rows);
  let short = false;
  const spare = l => { for (const r of [...l].reverse()) if (r.inner) spare(r.inner); else if (r.skip === null && !tall.has(r.key) && few-- <= 0) { r.skip = 0; short = true; } };
  if (few < Infinity) spare(all);
  return { rows: all, short };
}
