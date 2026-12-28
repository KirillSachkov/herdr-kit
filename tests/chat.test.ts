import { expect, test } from "bun:test";
import { parts, runInfo } from "../herdr/mods/kit/talk.js";
import { Chats } from "../herdr/mods/kit/chats.js";
import { alike, asOfNow, Conversation, outgoing } from "../herdr/mods/kit/conversation.js";
import { aim, around, atHit, batch, blocks, bubbleWidth, edges, failurePlace, inspected, laid, markAt, nearby, opening, PAD, plan, portion, readingAt, recordHeight, restoreTarget, resume, sections, span, viewport } from "../herdr/mods/kit/feed.js";
const user = (id: string, ts = 1000) => ({ id, kind: "user", text: id, ts }), text = (id: string, more = {}) => ({ id, kind: "text", text: id, ts: 5000, ...more });
const tool = (id: string, more = {}) => ({ id, kind: "tool", tool: { icon: "terminal", title: id, st: "ok", ...more }, ts: 3000 });

// What is drawn, and where it stands

test("a wrapped message fills its allowance again when the conversation widens", () => {
  const words = "Check the product page and the delivery options. ".repeat(10);
  const narrow = bubbleWidth(313, words), wide = bubbleWidth(736, words);
  expect(narrow.min).toBe(narrow.max);
  expect(wide.min).toBe(wide.max);
  expect(wide.min).toBeGreaterThan(narrow.max * 2);
  expect(wide.inside + 2 * wide.pad).toBe(wide.max);
  expect(bubbleWidth(736, "Title\n" + words)).toEqual(wide);
  expect(bubbleWidth(313, words)).toEqual(narrow);
});

test("short messages stay compact and the controls still fit in a narrow chat", () => {
  const short = bubbleWidth(736, "OK");
  expect(short.min).toBeLessThan(50);
  expect(bubbleWidth(736, "OK\n".repeat(12))).toEqual(short);
  const small = bubbleWidth(220, "word ".repeat(50));
  expect(small.max + 55).toBeLessThanOrEqual(220);
  expect(bubbleWidth(0, "OK").inside).toBe(0);
});

test("a long answer and an open group both read straight through in bounded views", () => {
  const c = new Conversation(), group = Array.from({ length: 545 }, (_, i) => tool("step" + i)), answer = Array.from({ length: 565 }, (_, i) => text("a" + i));
  c.hear({ snapshot: { items: [user("u"), ...group, ...answer], older: 0, state: state("idle") } });
  const x = c.turns[0], split = sections(x, new Set(["u", "g-step0"]));
  expect(split.flatMap(b => b.rest)).toEqual([...group, ...answer]);
  expect(split.every(b => b.rest.length <= 12)).toBe(true);
  expect(new Set(split.map(b => b.id)).size).toBe(split.length);
  expect(split.filter(b => b.first || b.final || b.user)).toHaveLength(2);
  expect(split.filter(b => b.rule)).toHaveLength(1);
  expect(split.flatMap(b => b.steps).filter(y => y.header)).toHaveLength(1);
  expect(sections(x, new Set()).flatMap(b => b.rest)).toEqual(answer);
  expect(batch(split, split.length, -1)).toBeLessThan(5);
  expect(batch(split, 0, 1)).toBeLessThan(5);
  expect(batch(split, 0, -1)).toBe(0);
  const found = atHit(split[1].steps, "step19");
  expect(found[1].group[0].id).toBe("step19");
  expect(found.flatMap(y => y.group)).toEqual(group.slice(12, 24));
  expect(found.some(y => y.header)).toBe(false);
  expect(atHit(split[0].steps, "step9").filter(y => y.header)).toHaveLength(1);
});

test("a large Markdown section keeps its own view as the surrounding text crosses the viewport", () => {
  const c = new Conversation(), rich = text("rich", { text: "A row in the table\n".repeat(200) });
  const list = [...Array.from({ length: 10 }, (_, n) => text("a" + n)), rich, ...Array.from({ length: 11 }, (_, n) => text("b" + n))];
  c.hear({ snapshot: { items: [user("u"), ...list], older: 0, state: state("idle") } });
  const parts = sections(c.turns[0], new Set());
  expect(parts.map(b => b.rest.length)).toEqual([10, 1, 11]);
  expect(parts.flatMap(b => b.rest)).toEqual(list);
  const visible = (a: number) => plan(parts, { shown: 3, range: { a, b: a + 3000 }, height: () => 4000 }).body.find(w => w.x === parts[1])?.near ?? "-";
  expect(visible(1500)).toBe("");
  expect(visible(6700)).toBe("");
  expect(visible(8400)).toBe("-");
  const tables = Array.from({ length: 20 }, (_, n) => text("table" + n, { text: rich.text }));
  c.hear({ snapshot: { items: [user("u"), ...tables], older: 0, state: state("idle") } });
  const views = sections(c.turns[0], new Set());
  expect(batch(views, 0, 1)).toBeLessThan(4);
  expect(batch(views, views.length, -1)).toBeLessThan(4);
  // An answer in progress must not split under the reader mid-sentence.
  const many = Array.from({ length: 19 }, (_, n) => text("p" + n));
  c.hear({ snapshot: { items: [user("u"), ...many, text("end")], older: 0, state: state("working") } });
  const before = sections(c.turns[0], new Set()).map(b => b.id);
  c.hear({ item: text("end", { text: rich.text }) });
  expect(sections(c.turns[0], new Set()).map(b => b.id)).toEqual(before);
});

test("paging is automatic near either edge and follow resumes only at the live end", () => {
  const page = { off: 400, vh: 900, total: 7000, stick: false, tail: 0, older: 60, from: 7 };
  expect(edges(page)).toEqual({ request: true, before: true, after: false, follow: false });
  expect(edges({ ...page, from: 0 }).before).toBe(false);
  expect(edges({ ...page, older: 0 }).request).toBe(false);
  expect(edges({ ...page, from: 26 }).request).toBe(true);
  expect(edges({ ...page, from: 32 }).request).toBe(false);
  expect(edges({ ...page, off: 3400 }).before).toBe(false);
  expect(edges({ ...page, stick: true }).before).toBe(false);
  expect(edges({ ...page, off: 0, stick: true, total: 900 }).request).toBe(true);
  expect(edges({ ...page, off: 6090 }).follow).toBe(false);
  expect(edges({ ...page, off: 6098 }).follow).toBe(true);
  expect(edges({ ...page, off: 6100, tail: 500 })).toEqual({ request: false, before: false, after: true, follow: false });
});
test("opening fills the screen behind the previous chat before revealing the last reply", () => {
  const p = Object.assign(new Conversation(), { shown: 10, tail: 0, stick: true, open: new Set(), heights: new Map() });
  const steps = Array.from({ length: 545 }, (_, i) => tool("step" + i));
  const earlier = Array.from({ length: 10 }, (_, i) => [user("u" + i), text("a" + i)]).flat();
  const items = [...earlier, user("question"), ...steps, text("answer")];
  p.hear({ snapshot: { items: items.slice(-200), older: items.length - 200, state: state("idle"), paged: true } });
  const next = (changes = {}) => opening({ measured: true, stick: p.stick, from: viewport(p).from, older: p.older, vh: 800, total: 800, off: 0, ...changes });
  expect(next({ measured: false })).toBe("wait");
  expect(next({ stick: false })).toBe("show");
  expect(next({ retry: true })).toBe("show");
  for (const n of [199, 399]) {
    expect(p.turns[0].steps).toHaveLength(n);
    expect(next()).toBe("read");
    expect(next({ loading: true })).toBe("wait");
    const older = Math.max(0, p.older - 200);
    expect(p.prepend({ before: p.items[0].id, items: items.slice(older, p.older), older })).toBe(true);
  }
  expect(p.turns.at(-1)?.steps).toHaveLength(545);
  expect(next()).toBe("more");
  expect(next({ total: 1500 })).toBe("end");
  expect(next({ total: 1500, off: 700 })).toBe("show");
  expect(next({ stick: false, total: 1500, off: 120 })).toBe("show");
  expect(opening({ measured: true, stick: true, vh: 800, total: 800, off: 0, older: 0, from: 0 })).toBe("show");
});
test("live updates keep the earlier rows that filled a short batch of collapsed commands", () => {
  const p = Object.assign(new Conversation(), { shown: 1, tail: 0, stick: true, open: new Set(), heights: new Map() });
  const steps = Array.from({ length: 35 }, (_, i) => tool("step" + i));
  const checks = Array.from({ length: 6 }, (_, i) => [text("check" + i), tool("run" + i)]).flat();
  const items = [user("earlier"), text("previous"), user("review"), ...steps, ...checks];
  p.hear({ snapshot: { items, older: 0, state: state("working") } });
  const list = blocks(p);
  expect(batch(list, list.length, -1)).toBe(1);
  // The last batch alone was shorter than the window. Opening filled it.
  const from = viewport(p).from;
  p.shown += batch(list, from, -1);
  const before = viewport(p).body.map(w => w.key);
  expect(before).toContain("review");
  for (let i = 0; i < 10; i++) {
    p.hear({ item: tool("run5", { title: "Progress " + i }) });
    expect(viewport(p).body.map(w => w.key)).toEqual(before);
  }
  for (let i = 0; i < 12; i++) p.hear({ item: text("next" + i) });
  const after = viewport(p).body.map(w => w.key);
  expect(after.slice(0, before.length)).toEqual(before);
  expect(after.length).toBeGreaterThan(before.length);
});

test("reconnecting after a long gap limits the first layout to the newest batch", () => {
  const p = Object.assign(new Conversation(), { shown: 1, tail: 0, stick: true, open: new Set(), heights: new Map() });
  const items = [user("review"), text("first")];
  p.hear({ snapshot: { items, older: 0, state: state("working") } });
  expect(viewport(p).from).toBe(0);
  const added = Array.from({ length: 420 }, (_, i) => text("result" + i));
  p.hear({ snapshot: { items: [...items, ...added], older: 0, state: state("working") } });
  const list = blocks(p);
  expect(viewport(p).body).toHaveLength(batch(list, list.length, -1));
});

test("of a long conversation a few turns are drawn: the last ones, or those around a place", () => {
  expect(span(100, { shown: 10, tail: 0 })).toEqual({ from: 90, to: 100 });
  expect(around(100, 5, 10)).toEqual({ shown: 95, tail: 85 });
  expect(span(100, around(100, 5, 10))).toEqual({ from: 5, to: 15 });
  expect(around(100, 95, 10)).toEqual({ shown: 10, tail: 0 });
  expect(span(3, { shown: 10, tail: 5 })).toEqual({ from: 0, to: 3 });
});
test("only what is near the screen is drawn, and the edge moves by leaps", () => {
  // off: where the screen begins, vh: its height, total: the whole conversation
  const r = aim(null, { off: 5000, vh: 1000, total: 20000 });
  expect(r).toEqual({ a: 3400, b: 7600 });
  expect(aim(r, { off: 5500, vh: 1000, total: 20000 })).toBe(r);
  expect(aim(r, { off: 6100, vh: 1000, total: 20000 })).toEqual({ a: 4500, b: 8700 });
  // At an end of the conversation there is nothing further to draw.
  const end = aim(null, { off: 19000, vh: 1000, total: 20000 });
  expect(aim(end, { off: 19000, vh: 1000, total: 20000 })).toBe(end);
  expect(aim(end, { off: 19500, vh: 1000, total: 20500 })).toBe(end);
  // The part of a turn that starts at `top` and is `h` tall; "" is all of it, "-" none.
  expect(nearby(r, 0, 1000)).toBe("-");
  expect(nearby(r, 3500, 1000)).toBe("");
  expect(nearby(r, 3000, 10000)).toBe("400 4600");
  expect(nearby(r, 3000, undefined)).toBe("");
  // The words being written come after the height known so far.
  expect(nearby(r, 3000, 2000)).toBe("400 Infinity");
});
const tall = (o: any) => new Map(Object.entries(o)) as any, blank = (l: any[]): any[] => l.map(r => r.inner ? blank(r.inner) : r.skip === null ? r.key : `(${r.key})`);
const rowsOf = (...a: Parameters<typeof laid>) => laid(...a).rows;
test("pieces of a turn stand from top to bottom, the unfolded ones in their place", () => {
  const rows = [{ key: "me" }, { key: "worked" }, { inner: [{ key: "s1" }, { key: "s2" }, { key: "s3" }] }, { key: "answer" }], h = tall({ me: 40, worked: 26, s1: 1000, s2: 1000, s3: 1000, answer: 50 });
  // The top of the turn is on screen: its message is drawn, however long the way under it.
  expect(blank(rowsOf(rows, "0 1500", h))).toEqual(["me", "worked", ["s1", "s2", "(s3)"], "(answer)"]);
  expect(blank(rowsOf(rows, "2600 Infinity", h))).toEqual(["(me)", "(worked)", ["(s1)", "(s2)", "s3"], "answer"]);
  expect(rowsOf(rows, "2600 Infinity", h)[0].skip).toBe(40);
  // All of it is near; nothing is; one not measured yet has to be drawn.
  expect(blank(rowsOf(rows, "", h))).toEqual(["me", "worked", ["s1", "s2", "s3"], "answer"]);
  expect(blank(rowsOf(rows, "-", h))).toEqual(["(me)", "(worked)", ["(s1)", "(s2)", "(s3)"], "(answer)"]);
  expect(blank(rowsOf(rows, "-", tall({ me: 40 })))).toEqual(["(me)", "worked", ["s1", "s2", "s3"], "answer"]);
  // Out of sight only a few new ones are made at once, the last first; the next drawing goes on from what is measured.
  const half = laid(rows, "", tall({ me: 40 }), 2);
  expect([blank(half.rows), half.short]).toEqual([["me", "(worked)", ["(s1)", "(s2)", "s3"], "answer"], true]);
  expect(laid(rows, "", h, 0).short).toBe(false);
});
const talk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, user: user(`t${i}`), rest: [text(`a${i}`), text(`b${i}`)] }));
const keys = (l: any[]) => l.map(w => w.key);
test("a thousand measured turns outside the window need only two spacers and keep every gap", () => {
  const turns = talk(1200), heights = new Map(turns.map(t => [t.id, 100]));
  const p = { reading: { turns, older: 0 }, shown: 1200, tail: 0, range: { a: 75000, b: 77000 }, heights, open: new Set() };
  const page = viewport(p);
  expect(viewport(p)).toBe(page);
  expect(page.body.length).toBeLessThan(20);
  expect(page.body.filter(w => w.skip !== null)).toHaveLength(2);
  expect(page.body.reduce((n, w) => n + (w.skip ?? heights.get(w.key)!) + w.gap, 0)).toBe(1200 * (100 + PAD.gap));
  expect(page.body[0].prompt).toBe("t575");
  expect(page.body[1].key).toBe("t576");
  expect(page.body[1].top).toBe(PAD.top + 576 * (100 + PAD.gap));
  p.range = { a: 0, b: 800 };
  expect(viewport(p).body[0].skip).toBeNull();
});
test("the feed: the last turns, each with the stretch of it that is near", () => {
  const all = talk(30), range = { a: 0, b: 1000 }, p = plan(all, { shown: 3, range, height: () => 600 });
  expect([p.from, p.more, keys(p.older), keys(p.body)]).toEqual([27, true, [], ["t27", "t28", "t29"]]);
  // The paddings count: 26 over it, 28 for loading and 30 after it.
  expect(PAD.top + PAD.more + PAD.gap).toBe(84);
  expect(p.body.map((w: any) => w.near)).toEqual(["", `0 ${1000 - 84 - 630}`, "-"]);
  expect(p.body.map((w: any) => [w.last, w.next?.id])).toEqual([[false, "t28"], [false, "t29"], [true, undefined]]);
  expect(plan(talk(2), { shown: 3, height: () => 600 }).more).toBe(false);
  expect(plan(talk(2), { shown: 3, older: 5, height: () => 600 }).more).toBe(true);
});
test("earlier turns come over a mark, a place found by a search cuts its turn there", () => {
  const all = talk(30), before = plan(all, { shown: 13, mark: markAt(all[27], { y: 100 }), height: () => 10 });
  expect([keys(before.older).length, before.body[0].key]).toEqual([10, "t27"]);
  const found = plan(all, { shown: 3, mark: markAt(all[28], { y: 0, hit: "b28" }), height: () => 10 });
  expect([keys(found.older), keys(found.body), found.half]).toEqual([["t27", "t28"], ["t28/after", "t29"], true]);
  expect([found.older[1].side, found.body[0].side]).toEqual(["before", "after"]);
  // Its own message is at the top of the turn already.
  expect(keys(plan(all, { shown: 3, mark: markAt(all[28], { y: 0, hit: "t28" }), height: () => 10 }).body)).toEqual(["t28", "t29"]);
  // More of its beginning came: the turn has another name, but the same end.
  const mark = markAt({ id: "start", rest: [text("z")] }, { y: 0 });
  expect(plan([{ id: "u", rest: [text("y"), text("z")] }, ...talk(1)], { shown: 9, mark, height: () => 1 }).body[0].key).toBe("u");
});

// What happens in it

test("the turns of a new page are made a few in a frame, from the end", () => {
  const w = (n: number) => ({ x: { answer: Array(n).fill(0) } }), long = w(100), mid = w(5), low = w(5), end = w(2);
  expect([...portion([mid, low, end], 12)]).toEqual([end, low]);
  expect([...portion([mid, long], 12)]).toEqual([long]);
  expect([...portion([])]).toEqual([]);
});

const state = (status: string, more = {}) => ({ status, asks: [], ...more });
test("Home skips hidden work and has no target in an empty conversation", () => {
  const c = new Conversation();
  c.hear({ snapshot: { items: [], older: 0, state: state("idle") } });
  expect(c.firstVisible).toBeUndefined();
  c.hear({ item: tool("quiet", { quiet: true }) });
  expect(c.firstVisible).toBeUndefined();
  c.hear({ item: text("first") });
  expect(c.firstVisible).toBe("first");
  c.hear({ snapshot: { items: [user("u"), text("first")], older: 0, state: state("idle") } });
  expect(c.firstVisible).toBe("u");
});
test("successive snapshots on an older host can each start halfway through different turns", () => {
  const items = Array.from({ length: 330 }, (_, i) => [user("u" + i), text("a" + i)]).flat();
  const p = Object.assign(new Conversation(), { shown: 230, tail: 200, open: new Set(), stick: false, heights: new Map() });
  const snapshot = (n: number) => p.hear({ snapshot: { items: items.slice(n), older: n, state: state("idle") } });
  snapshot(201);
  const first = blocks(p)[0];
  expect(first.id).toBe("start");
  snapshot(1);
  const view = viewport(p);
  expect(view.body[0].key).toBe("block-a100");
  expect(view.body[0].x.root.user.id).toBe("u100");
  expect(view.body.at(-1).key).toBe("u129");
  const place = plan(blocks(p), { shown: 330, mark: markAt(first, { y: 0 }), height: () => 10 });
  expect(place.older.at(-1).key).toBe("u100");
  expect(place.body[0].key).toBe("block-a100");
  expect(p.paged).toBe(false);
  p.hear({ snapshot: { items: items.slice(201), older: 201, state: state("idle"), paged: true } });
  expect(p.paged).toBe(true);
});
test("a delayed question and earlier paragraphs are measured above an answer already in view", () => {
  for (const before of [[user("u")], [user("u"), text("a"), text("b")]]) {
    const p = Object.assign(new Conversation(), { shown: 2, tail: 0, open: new Set(), stick: false, heights: new Map() });
    p.hear({ snapshot: { items: [text("c"), text("d"), user("last"), text("end")], older: before.length, paged: true, state: state("idle") } });
    const first = viewport(p).body[0].x;
    expect(first.id).toBe("start");
    expect(p.prepend({ before: "c", items: before, older: 0 })).toBe(true);
    const top = viewport(p).body[0].x;
    expect(top.rest).toEqual(first.rest);
    expect(top.user).toBeNull();
    expect(top.first).toBe(false);
    expect(top.final).toBe(true);
    const all = blocks(p);
    expect(all[0].user.id).toBe("u");
    expect(all[0].rest).toEqual(before.slice(1));
    expect(all[0].final).toBe(false);
    expect(p.shown).toBe(2);
  }
});
test("the first page may start in an expanded group and end far below it", () => {
  const group = Array.from({ length: 545 }, (_, i) => tool("step" + i));
  const p = Object.assign(new Conversation(), { shown: 5, tail: 0, open: new Set(["start", "g-step345"]), stick: false });
  p.hear({ snapshot: { items: [...group.slice(345), text("result"), user("last"), text("live")], older: 346, state: state("working") } });
  const partial = blocks(p);
  expect(partial.length).toBeGreaterThan(15);
  p.prepend({ before: "step345", items: [user("u"), ...group.slice(0, 345)], older: 0 });
  const all = blocks(p);
  expect([...p.open]).toEqual(["u", "g-step0"]);
  expect(all.flatMap(b => b.rest).filter(i => i.kind === "tool")).toEqual(group);
  expect(all.slice(-partial.length).map(b => b.id)).toEqual(partial.map(b => b.id));
  p.hear({ item: text("live", { text: "more" }) });
  expect(blocks(p)[3]).toBe(all[3]);
});
test("the first search in a long answer survives a page of a different length arriving above it", () => {
  const rows = Array.from({ length: 565 }, (_, i) => text("a" + (i + 1)));
  const p = Object.assign(new Conversation(), { shown: 5, tail: 0, open: new Set(), stick: false, heights: new Map() });
  p.hear({ snapshot: { items: rows.slice(166), older: 167, state: state("idle") } });
  const list = blocks(p), at = list.findIndex(b => b.rest.some(i => i.id === "a217"));
  const jump = Object.assign(p, around(list.length, at - 1, 10), { mark: markAt(list[at], { y: 80, hit: "a217" }) });
  const before = viewport(jump);
  p.prepend({ before: "a167", items: [user("u"), ...rows.slice(0, 166)], older: 0 });
  const after = viewport(jump);
  expect(keys(after.body)).toEqual(keys(before.body));
  expect(keys(after.older)).toEqual(keys(before.older));
  expect(after.body[0].x.rest).toEqual(before.body[0].x.rest);
});
test("a conversation follows what the engine tells", () => {
  const c = new Conversation();
  expect([c.working, c.turns.length]).toEqual([false, 0]);
  c.hear({ snapshot: { items: [user("u"), tool("a")], older: 7, state: state("working") } });
  expect([c.ready, c.older, c.working, c.turns.length, c.turns[0].live]).toEqual([true, 7, true, 1, true]);
  expect(c.hear({ item: text("t") })).toEqual({ first: false, done: null });
  expect(c.fresh.has("t")).toBe(true);
  c.hear({ item: { ...text("t"), text: "ещё" } });
  expect([c.items.length, c.items[2].text, c.turns[0].rest.length]).toEqual([3, "ещё", 2]);
  // The end of a turn is told once: its way folds then.
  expect(c.hear({ state: state("idle") })).toEqual({ first: false, done: "u" });
  expect([c.hear({ state: state("idle") }).done, c.turns[0].live]).toEqual([null, false]);
});
test("a page can arrive during an answer or be replayed after reconnecting", () => {
  const c = new Conversation(), snap = { items: [user("u"), text("t")], older: 1, state: state("working") };
  c.hear({ snapshot: snap });
  const page = { before: "u", items: [user("first"), text("a")], older: 3 };
  c.hear({ item: text("live") });
  expect(c.prepend(page)).toBe(true);
  expect(c.items.map(i => i.id)).toEqual(["first", "a", "u", "t", "live"]);
  expect(c.index.get("live")).toBe(4);
  expect(c.prepend(page)).toBe(false);
  expect(c.prepend({ ...page, before:"first", items: [] })).toBe(false);
  expect(c.prepend({ ...page, before:"first", items: [user("u")] })).toBe(false);
  expect(c.prepend({ ...page, before:"first", items: [user("x"), user("x")] })).toBe(false);
  c.hear({ snapshot: { ...snap, items: [text("t"), text("live")] } });
  expect(c.items.map(i => i.id)).toEqual(["first", "a", "u", "t", "live"]);
  expect(c.older).toBe(3);
  expect(c.working).toBe(true);
  expect(c.prepend({ before: "first", items: [], older: 0 })).toBe(true);
  expect(c.older).toBe(0);
  c.hear({ snapshot: { ...snap, items: [user("new")] } });
  expect(c.items.map(i => i.id)).toEqual(["new"]);
});

test("a distant hit reads in both directions and joins the live tail by id", () => {
  const c = new Conversation(), snap = { items: [user("u7"), text("a7")], older: 12, state: state("working") };
  c.hear({ snapshot: snap });
  const pair = (n: number) => [user("u" + n), text("a" + n)];
  expect(c.browse({ items: pair(3), older: 4, newer: 8 })).toBe(true);
  expect(c.reading.turns[0].live).toBe(false);
  expect(c.reading.prepend({ before: "u3", items: pair(2), older: 2 })).toBe(true);
  expect(c.reading.items.map(x => x.id)).toEqual(["u2", "a2", "u3", "a3"]);
  expect(c.browse({ items: pair(4), after: "obsolete", older: 6, newer: 6 })).toBe(false);
  expect(c.browse({ items: pair(4), after: "a3", older: 6, newer: 6 })).toBe(true);
  c.hear({ item: text("a7", { text: "live" }) });
  c.hear({ item: text("later") });
  expect(c.browse({ items: [...pair(5), ...pair(6), ...pair(7)], newer: 0, after: "a4", older: 8 })).toBe(true);
  expect(c.reading).toBe(c);
  expect(c.turns.map(t => t.id)).toEqual(["u2", "u3", "u4", "u5", "u6", "u7"]);
  expect(c.older).toBe(2);
  expect(c.turns.at(-1)?.answer.map(t => t.text)).toEqual(["live", "later"]);
});

test("streaming changes the live turn without rebuilding everything the reader scrolled past", () => {
  const c = new Conversation(), items = Array.from({ length: 2000 }, (_, i) => [user("u" + i), text("a" + i)]).flat();
  c.hear({ snapshot: { state: state("working"), items, older: 0 } });
  const p = Object.assign(c, { shown: 100, tail: 0, open: new Set(), stick: false }), before = blocks(p);
  c.hear({ item: text("a1999", { text: "new" }) });
  expect(blocks(p)[1998]).toBe(before[1998]);
  expect(c.turns.at(-1)?.answer.at(-1)?.text).toBe("new");
  c.hear({ item: user("u2000") });
  expect(span(blocks(p).length, p)).toEqual({ from: 1900, to: 2000 });
  c.hear({ item: text("a5", { text: "updated" }) });
  expect(c.turns[5].answer[0].text).toBe("updated");
  expect(c.turns.at(-1)?.live).toBe(true);
});

test("what didn't change while a thread was off screen stays the same thing", () => {
  const c = new Conversation(), say = (words: string) => c.hear({ snapshot: { items: [user("u"), tool("a", { diff: [{ k: "+", s: "x" }] }), text("t", { text: words })], older: 0, state: state("idle") } });
  say("one"); const [u, a, t] = c.items;
  say("two");
  expect([c.items[0] === u, c.items[1] === a, c.items[2] === t, c.items[2].text]).toEqual([true, true, false, "two"]);
  expect([alike({ a: [1, 2] }, { a: [1, 2] }), alike({ a: 1 }, { a: 1, b: 2 }), alike([], {}), alike({ a: null }, { a: {} })]).toEqual([true, false, false, false]);
});
test("a message on its way to a new chat stands there until the chat has its own", () => {
  const c = new Conversation();
  c.say("привет");
  expect(c.turns.map((t: any) => [t.id, t.live])).toEqual([["draft", true]]);
  expect(c.hear({ item: user("u") })).toEqual({ first: true, done: null });
  // The same words: they don't come in a second time.
  expect([c.turns[0].id, c.fresh.has("u")]).toEqual(["u", false]);
});
const ask = (id: string, n = 2) => ({ id, kind: "question", questions: Array.from({ length: n }, (_, i) => ({ id: `${id}${i}`, text: `${i}?`, options: [] })) });
test("answers belong to their question: the next one starts from its beginning", () => {
  const c = new Conversation();
  c.hear({ state: state("blocked", { asks: [ask("a")] }) });
  expect(c.reply(["yes"])).toBeNull();
  expect(c.asked.n).toBe(1);
  // Stopped halfway, and asked something else.
  c.hear({ state: state("idle") }); expect(c.asked).toBeNull();
  c.hear({ state: state("blocked", { asks: [ask("b")] }) });
  expect([c.asked.n, c.asked.question.id]).toEqual([0, "b0"]);
  c.reply(["раз"]);
  expect(c.reply(["два", "три"])).toEqual({ b0: ["раз"], b1: ["два", "три"] });
  // It didn't get there: the same question can be answered again.
  expect(c.asked.n).toBe(0);
});
test("the question on screen stays till it's answered, a child's or the thread's own", () => {
  const c = new Conversation(), kid = { id: "kid", title: "Проверка" };
  c.hear({ state: state("working") });
  // The same id: each agent counts its own.
  c.others = [{ chat: kid, ask: ask("a") }];
  expect([c.waits[0].of, c.asked.n]).toEqual([kid, 0]);
  c.reply(["yes"]);
  // What stands there isn't taken away under the person's hand.
  c.hear({ state: state("blocked", { asks: [ask("a")] }) });
  expect([c.waits.map((x: any) => x.of?.id), c.asked.n]).toEqual([["kid", undefined], 1]);
  expect(c.reply(["два"])).toEqual({ a0: ["yes"], a1: ["два"] });
  c.others = [];
  // Its own is there now, from its beginning; a press in the same moment was for the other one.
  expect([c.waits[0].of, c.asked.n, c.early]).toEqual([null, 0, true]);
  c.hear({ state: state("working") });
  expect([c.asked, c.early]).toEqual([null, false]);
});
test("only open children ask through their parent, the first one first", () => {
  const l = new Chats(), one = (id: string, more = {}) => ({ id, parent: "p", open: 1, updated: 1, asks: [{ id: `${id}-1` }], ...more });
  l.hear([one("late", { open: 9, updated: 9 }), one("early", { open: 3 }), one("closed", { open: 0 }), one("other", { parent: "q" }), one("quiet", { asks: [] })]);
  expect(l.asksUnder("p").map((x: any) => [x.chat.id, x.ask.id])).toEqual([["late", "late-1"], ["early", "early-1"]].reverse());
});
const note = (id: string, more = {}) => ({ id, root: "/r", path: "a.js", a: 1, b: 1, quote: "x", text: `слово ${id}`, ...more });
test("comments go with a message once, and only those the person didn't take off", () => {
  const c = new Conversation(), all = [note("1"), note("2"), note("3", { root: "/other" }), note("4", { sent: 1 })];
  const ids = () => c.notes(all, ["/r"]).map((n: any) => n.id);
  expect(ids()).toEqual(["1", "2"]);
  c.quiet(c.notes(all, ["/r"]));
  expect(ids()).toEqual([]);
  // One written later is another matter, and "Send" asks for all of them.
  all.push(note("5"));
  expect(ids()).toEqual(["5"]);
  const more = [...all, { id: "later", root: "/r", text: "ещё" }] as any;
  c.quiet(c.notes(more, ["/r"]));
  // The ones taken off before don't come back with it.
  expect(c.notes(more, ["/r"])).toEqual([]);
  c.quiet(null);
  expect(ids()).toEqual(["1", "2", "5"]);
  // Said with an answer to the first question, they aren't said again with the second.
  c.hear({ state: state("blocked", { asks: [ask("a")] }) });
  c.reply(["x"], c.notes(all, ["/r"]));
  expect([ids(), c.asked.notes.length]).toEqual([[], 3]);
  c.hear({ state: state("idle") });
  expect(ids()).toEqual(["1", "2", "5"]);
});
test("a message is the words and the comments after them", () => {
  expect(outgoing("", [])).toEqual({ text: "", title: "Files" });
  expect(outgoing("Почини\nвход", []).title).toBe("Почини");
  const m = outgoing("", [note("1")]);
  expect(m.title).toBe("Comments on the code");
  expect(m.text).toStartWith("Comments on the code:\n\na.js:1");
  expect(outgoing("Почини", [note("1")]).text).toStartWith("Почини\n\nComments on the code:");
});

// The list of chats

const chat = (id: string, updated: number, more = {}) => ({ id, updated, status: "idle", session: id, title: id, seen: true, live: false, ...more });
const order = (c: any) => c.list.map((x: any) => x.id).join("");
test("single changes come into the list where they belong", () => {
  const c = new Chats();
  expect(c.hear([chat("a", 3), chat("b", 2), chat("c", 1)]).shown).toBe(true);
  expect(c.hear({ one: chat("c", 5) }).shown).toBe(true);
  expect(order(c)).toBe("cab");
  c.hear({ one: chat("d", 4) }); expect(order(c)).toBe("cdab");
  c.hear({ one: chat("b", 2, { status: "working" }) }); expect([order(c), c.list[3].status]).toEqual(["cdab", "working"]);
  // The whole list says who there is.
  c.hear([chat("a", 3)]); expect(order(c)).toBe("a");
});
test("work in the background is news to a list when it begins and when it ends", () => {
  const c = new Chats(), job = { id: "x", kind: "shell", title: "Wait", back: true };
  c.hear([chat("a", 1)]);
  expect([[job], [{ ...job, now: "1 of 2" }], []].map(jobs => c.hear({ one: chat("a", 1, { jobs }) }).shown)).toEqual([true, false, true]);
});
test("what no list shows redraws none", () => {
  const c = new Chats();
  c.hear([chat("a", 3), chat("b", 2)]);
  expect(c.hear({ one: chat("a", 3, { ctx: [1, 2], jobs: [{ id: "x" }] }) })).toEqual({ shown: false, moved: [] });
  expect(c.list[0].ctx).toEqual([1, 2]);
  expect(c.hear([chat("a", 3), chat("b", 2)]).shown).toBe(false);
  expect(c.hear([chat("b", 2), chat("a", 3)]).shown).toBe(true);
  for (const more of [{ fork: true }, { title: "x" }, { live: true }, { status: "blocked" }, { session: "y" }, { named: true }]) expect(c.hear({ one: chat("a", 3, more) }).shown).toBe(true);
});
test("the words of a chat redraw only the list that shows them, an end redraws all", () => {
  const bar = new Chats(), side = new Chats(["line"]);
  for (const c of [bar, side]) c.hear([chat("a", 3, { status: "working", line: "ls" })]);
  const step = { one: chat("a", 3, { status: "working", line: "Читает a.js" }) };
  expect([bar.hear(step).shown, side.hear(step).shown]).toEqual([false, true]);
  expect(bar.list[0].line).toBe("Читает a.js");
  const end = { one: chat("a", 3, { status: "working", line: "Читает a.js", end: "error" }) };
  expect([bar.hear(end).shown, side.hear(end).shown]).toEqual([true, true]);
});
test("a change of status is told with what was before, for the sounds", () => {
  const c = new Chats();
  // What was there at the start is no news.
  expect(c.hear([chat("a", 3, { status: "working" })]).moved).toEqual([]);
  expect(c.hear({ one: chat("a", 4) }).moved.map((m: any) => [m.was, m.now.status])).toEqual([["working", "idle"]]);
  expect(c.hear([chat("a", 4, { status: "blocked" }), chat("b", 1)]).moved.map((m: any) => [m.was, m.now.id])).toEqual([["idle", "a"]]);
});
test("news that comes late changes nothing", () => {
  const c = new Chats();
  c.hear({ one: chat("a", 9, { rev: 5, status: "working" }) });
  expect(c.hear({ one: chat("a", 3, { rev: 4 }) })).toEqual({ shown: false, moved: [] });
  // An answer that was on its way when the change came: it tells who there is, not how that one is.
  c.hear([chat("b", 2, { rev: 3 }), chat("a", 3, { rev: 4 })]);
  expect([order(c), c.list[0].status]).toEqual(["ab", "working"]);
  expect(c.hear({ one: chat("a", 9, { rev: 6 }) }).shown).toBe(true);
  // An engine that doesn't number them is taken at its word.
  expect(c.hear({ one: chat("a", 9, { status: "blocked" }) }).shown).toBe(true);
});
test("comments go out with the lines they are about now, and say so when the code is gone", async () => {
  const engine = { call: async (_op: string, { path }: { path: string }) => { if (path !== "/r/a.js") throw new Error("no"); return { kind: "text", text: "new\nx" }; } };
  const l = await asOfNow(engine, [note("1"), note("2", { quote: "gone" }), note("3", { path: "b.js" }), note("4", { old: true })]);
  expect(l.map((n: any) => [n.a, n.lost])).toEqual([[2, false], [1, true], [1, undefined], [1, undefined]]);
  expect(outgoing("", l.slice(1, 2)).text).toContain("the numbers are old");
});

test("streaming past 100, 1000 and 5000 measured turns only reads nearby heights", () => {
  for (const n of [100, 1000, 5000]) {
    const items = Array.from({ length: n }, (_, i) => [user("u" + i), text("a" + i)]).flat();
    let reads = 0;
    class Heights extends Map<string, number> {
      get(k: string) { reads++; return super.get(k); }
    }
    const heights = new Heights(Array.from({ length: n }, (_, i) => ["u" + i, 270]));
    const p = Object.assign(new Conversation(), { shown: n, tail: 0, stick: true, open: new Set(), heights,
      range: { a: PAD.top + (n - 10) * 300, b: PAD.top + n * 300 } });
    p.hear({ snapshot: { items, older: 0, state: state("working") } });
    const first = viewport(p), before = blocks(p);
    expect(first.body.filter(w => w.skip === null)).toHaveLength(10);
    reads = 0;
    p.hear({ item: text("a" + (n - 1), { text: "More" }) });
    const next = viewport(p);
    expect(reads).toBeLessThan(20);
    expect(blocks(p)).toBe(before);
    expect(next.body.at(-1)?.x.answer[0].text).toBe("More");
    expect(next.body.map(w => w.top)).toEqual(first.body.map(w => w.top));
    recordHeight(p, { index: 1, key: "u1" }, 310);
    expect(viewport(p).body.at(-1)?.top).toBe(first.body.at(-1)!.top + 40);
  }
});

test("indexed and plain plans agree across edits, gaps, unmeasured rows and split hits", () => {
  const turns = talk(512), heights = new Map(turns.map((t, i) => [t.id, (i * 73) % 310]));
  heights.delete("t104");
  const p: any = { reading: { turns, older: 0 }, shown: 512, tail: 0, heights, open: new Set() };
  const geometry = (page: any) => [...page.older, ...page.body].map(({ key, top, gap, skip, near, prompt }: any) => [key, top, gap, skip, near, prompt]);
  for (let k = 0; k < 42; k++) {
    const a = (k * 9973) % 80000;
    p.range = { a, b: a + 1400 };
    p.mark = k % 2 ? markAt(turns[303], { y: 0, hit: "b303" }) : null;
    p.shown = 512 - k;
    p.tail = k;
    const page = viewport(p);
    const plain = plan(turns, { ...p, height: (key: string) => heights.get(key) });
    expect(geometry(page)).toEqual(geometry(plain));
    const i = (k * 47) % 512;
    recordHeight(p, { index: i, key: "t" + i }, 571);
  }
});

test("reading anchors retain the inset, including a clicked header below the first row", () => {
  const turns = talk(5);
  const page = (first: number) => plan(turns, { shown: 5, height: k => k === "t0" ? first : 200 });
  const a = readingAt(page(200), 270);
  expect(a).toEqual({ key: "t1", inset: 14 });
  const b = readingAt(page(200), 270, "t2");
  expect(b).toEqual({ key: "t2", inset: -216 });
  expect(restoreTarget(page(200), b, 270, 500, 1400)).toBeNull();
  expect(restoreTarget(page(300), b, 270, 500, 1400)).toBe(870);
  expect(restoreTarget(page(120), a, 270, 500, 1400)).toBe(190);
  expect(resume({ follow: true }, 0, 40)).toBe(false);
  expect(resume({ follow: false }, 80, 40)).toBe(false);
  expect(resume({ follow: true }, 80, 40)).toBe(true);
  expect(resume({ follow: true }, 80, 100)).toBe(false);
});

test("opening the first failed step reveals its output without paging away from a live turn", () => {
  const place = { key: "t4", inset: -418 };
  const page = plan(talk(5), { shown: 5, height: () => 200 });
  const next = failurePlace(place, 500);
  expect(next).toEqual({ key: "t4", inset: -125 });
  expect(restoreTarget(page, next, 632, 500, 1632)).toBe(26 + 4 * (200 + PAD.gap) - 125 + 500);
  expect(restoreTarget(page, next, 632, 500, 1280)).toBe(1280);
  expect(failurePlace({ key: "t4", inset: 30 }, 500)).toEqual({ key: "t4", inset: 30 });
  expect(failurePlace(null, 500)).toBeNull();
});

test("an over marker before idle keeps the inspected reply, including a split turn", () => {
  const x = { id: "request", live: true, rest: [tool("test")] };
  const page = { seats: new Map([["block", { x: { root: x } }]]), stick: false };
  expect(inspected(page, { item: text("answer", { over: true }) })).toBe("request");
  expect(inspected(page, { state: state("idle") })).toBe("request");
  expect(inspected(page, { item: text("answer") })).toBeUndefined();
  expect(inspected({ ...page, stick: true }, { state: state("idle") })).toBeUndefined();
});

test("streaming text reuses a long run and its failure summary until the run changes", () => {
  const c = new Conversation();
  const steps = Array.from({ length: 5000 }, (_, i) => tool("step" + i, { st: i === 3 ? "error" : "ok" }));
  c.hear({ snapshot: { items: [user("u"), ...steps, text("end")], older: 0, state: state("working") } });
  const first = parts(c.turns[0].answer)[0].group, info = runInfo(first);
  expect(info.failed).toBe(1);
  c.hear({ item: text("end", { text: "new", end: 8000 }) });
  const next = parts(c.turns[0].answer);
  expect(next[0].group).toBe(first);
  expect(runInfo(next[0].group)).toBe(info);
  expect(next[1].item.text).toBe("new");
  expect(c.turns[0].ms).toBe(7000);
  c.hear({ item: tool("step3") });
  expect(runInfo(parts(c.turns[0].answer)[0].group).failed).toBe(0);
  c.hear({ item: text("end", { over: true }) });
  expect(c.turns[0].steps).toHaveLength(5000);
});

test("a denied workspace comment never falls back to its original quotation", async () => {
  const workspace = { id: "shop", revision: 3 };
  const calls: any[] = [];
  const engine = { call: async (_: string, data: any) => { calls.push(data); throw Error("unavailable"); } };
  const note = { id: "x", root: "/backend", path: "/guide.md", quote: "private", workspace };
  expect(await asOfNow(engine, [note])).toEqual([]);
  expect(calls).toEqual([{ path: "/guide.md", workspace }]);
});
