import { expect, test } from "bun:test";
import { Chats } from "../herdr/mods/kit/chats.js";
import { alike, asOfNow, Conversation, outgoing } from "../herdr/mods/kit/conversation.js";
import { aim, around, bubbleWidth, laid, markAt, nearby, PAD, plan, portion, since, span } from "../herdr/mods/kit/feed.js";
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

test("a long turn is drawn from near its end, and stands still while it's read", () => {
  expect(since(10, undefined, { follow: true })).toBe(0);
  expect(since(500, undefined, { follow: true })).toBe(460);
  // Grows by leaps, not with every step, and only for one who watches the end.
  expect(since(530, 460, { follow: true })).toBe(460);
  expect(since(541, 460, { follow: true })).toBe(501);
  expect(since(900, 460, { follow: false })).toBe(460);
  // What a search found is always there.
  expect(since(500, undefined, { follow: false, hit: 12 })).toBe(12);
  expect(since(5, 460, { follow: false })).toBe(0);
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
test("the feed: the last turns, each with the stretch of it that is near", () => {
  const all = talk(30), range = { a: 0, b: 1000 }, p = plan(all, { shown: 3, range, height: () => 600 });
  expect([p.from, p.more, keys(p.older), keys(p.body)]).toEqual([27, true, [], ["t27", "t28", "t29"]]);
  // The paddings count: 26 over it, 28 of the button and 30 after it.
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
