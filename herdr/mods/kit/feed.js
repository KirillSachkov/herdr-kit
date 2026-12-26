// The feed of a conversation: which turns and pieces of them are drawn, and where they stand. No drawing here, tests/chat.test.ts runs it.

/** The room between things. A place in the feed is counted from these, so whoever draws takes them from here.
 *  `more`: the button "Show earlier"; `cut`: between two halves of a turn; `piece`: between the pieces of one. */
export const PAD = { top: 26, more: 28, gap: 30, cut: 12, piece: 12 };
/** What "Show earlier" takes over the first turn. */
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

/** Parts of one turn drawn at once: an agent makes a thousand steps in one. */
export const PARTS = 40;
/** Of those never drawn before, how many are made in one frame while nobody sees the page. */
export const FEW = 20;
/** The first of `n` parts to draw. `from`: the one before. It moves by leaps, and only for one who follows the end: nothing slides under a reader. */
export function since(n, from, { follow, hit = -1 }) {
  let f = from ?? Math.max(0, n - PARTS);
  if (follow && n - f > PARTS * 2 || f >= n) f = Math.max(0, n - PARTS);
  return hit >= 0 ? Math.min(f, hit) : f;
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
 *  `hit`: the item a search found there; `y`: how far from the place to scroll to; `wait`: until those earlier turns come. */
export const markAt = (turn, { y, hit = null, wait = false }) => ({ id: turn.id, last: turn.rest.at(-1)?.id, hit, y, wait });

/** What to draw of all turns: { from, more, older, body, half, cut }. `older` stands over the mark, `body` under it, `more` is the button on top.
 *  A turn is { key, x, last, next, side, near }; one that a search cut in two is there twice, `side` says which half. `height(key)`: as it was measured, if it was. */
export function plan(all, { shown, tail, older: unread = 0, mark, range, height }) {
  const { from, to } = span(all.length, { shown, tail }), seen = all.slice(from, to), hit = mark?.hit, more = from > 0 || unread > 0;
  const cut = mark ? Math.max(0, seen.findIndex(x => x.id === mark.id || x.rest.at(-1)?.id === mark.last)) : 0;
  // A place found by a search may be deep in a turn: the turn is cut in two there.
  const half = Boolean(hit && seen[cut] && hit !== seen[cut].id);
  const make = (x, n, side) => ({ key: side === "after" ? `${x.id}/after` : x.id, x, last: from + n === all.length - 1, next: all[from + n + 1]?.user, side });
  const older = seen.slice(0, cut + (half ? 1 : 0)).map((x, i) => make(x, i, half && i === cut ? "before" : null)), body = seen.slice(cut).map((x, i) => make(x, cut + i, half && !i ? "after" : null));
  let y = more ? HEAD : PAD.top;
  for (const w of [...older, ...body]) { const h = height(w.key); w.near = nearby(range, y, h); y += (h ?? 0) + (w.side === "before" ? PAD.cut : PAD.gap); }
  return { from, more, older, body, half, cut };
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
