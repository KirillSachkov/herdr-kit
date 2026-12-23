import { expect, test } from "bun:test";
import { ago, aim, around, changed, doing, modelName, nearby, parts, pasted, pick, place, since, span, summary, took, turns, wanted } from "../herdr/mods/kit/talk.js";
const user = (id: string, ts = 1000) => ({ id, kind: "user", text: id, ts }), text = (id: string, more = {}) => ({ id, kind: "text", text: id, ts: 5000, ...more });
const tool = (id: string, icon = "terminal", more = {}) => ({ id, kind: "tool", tool: { icon, title: id, st: "ok", ...more }, ts: 3000 });

test("a finished turn folds the way and keeps the answer", () => {
  const [t] = turns([user("u"), text("смотрю"), tool("a"), { id: "th", kind: "think", text: "x" }, text("готово", { end: 14_000 })]);
  expect(t.steps.map((i: any) => i.id)).toEqual(["смотрю", "a", "th"]);
  expect(t.answer.map((i: any) => i.id)).toEqual(["готово"]);
  expect(took(t.ms)).toBe("13 с");
});
test("a running turn and one without an answer hide nothing", () => {
  const items = [user("u"), text("смотрю"), tool("a")];
  expect(turns(items, true)[0].answer.length).toBe(2);
  expect(turns([...items, { id: "n", kind: "note", text: "Остановлено" }])[0].answer.length).toBe(3);
  expect(turns([text("хвост"), user("u")]).map((t: any) => t.id)).toEqual(["start", "u"]);
});
test("neighbouring actions are one group", () => {
  const p = parts([tool("a"), tool("b", "file"), text("t"), tool("c", "edit")]);
  expect(p.map((x: any) => x.group?.length ?? x.item.id)).toEqual([2, "t", 1]);
  expect(summary([tool("a"), tool("b"), tool("c", "file"), tool("d", "search")])).toBe("2 команды, 1 файл прочитан, 1 поиск");
  expect(summary([{ id: "x", kind: "think", text: "" }])).toBe("Размышление");
  expect(summary([text("t"), tool("a", "image")])).toBe("1 действие");
});
test("sub-agents stand apart, the task list stays out, made pictures are kept", () => {
  const items = [user("u"), tool("a"), tool("x", "agent", { title: "Субагент: проверка" }), tool("t", "list", { quiet: true }), tool("b"), tool("i", "image", { pics: ["/a.png"] }), text("готово")];
  const [t] = turns(items);
  expect(parts(t.steps).map((x: any) => x.group?.map((i: any) => i.id).join() ?? x.item.id)).toEqual(["a", "x", "b,i"]);
  expect(t.pics).toEqual(["/a.png"]);
});
test("a long paste is told from typing", () => {
  expect(pasted("ab", "axxxb", 3)).toEqual([1, 4]);
  expect(pasted("", "xxx", 3)).toEqual([0, 3]);
  expect(pasted("aa", "aaaaa", 3)).toEqual([2, 5]);
  expect(pasted("a", "ab", 3)).toBeNull();
});
test("clocks", () => { expect([ago(-5), ago(9_900), ago(65_000), ago(900_000), ago(3_700_000)]).toEqual(["0 с", "9 с", "1 мин 5 с", "15 мин", "1 ч 1 мин"]); });
test("edits add up by file, refused ones don't count", () => {
  const diff = [{ k: "+" }, { k: "+" }, { k: "-" }, { k: " " }];
  expect(changed([tool("a", "edit", { path: "/r/a", diff }), tool("b", "edit", { path: "/r/a", diff }), tool("c", "edit", { path: "/r/b", diff, st: "error" })])).toEqual([{ path: "/r/a", add: 4, del: 2 }]);
});
test("what is being typed", () => {
  expect(wanted("/rev", 4, "claude")).toEqual({ kind: "command", q: "rev", start: 0, end: 4 });
  expect(wanted("сделай /rev", 11, "claude")).toBeNull();
  expect(wanted("сделай $rev", 11, "codex")).toMatchObject({ kind: "command", start: 7 });
  expect(wanted("/usr/bin", 8, "claude")).toBeNull();
  expect(wanted("глянь @src/ap и", 13, "claude")).toMatchObject({ kind: "file", q: "src/ap", start: 6, end: 13 });
  expect(wanted("a@b.com", 7, "claude")).toBeNull();
  expect(pick([{ name: "code-review" }, { name: "review" }, { name: "preview" }, { name: "x" }], "rev").map((x: any) => x.name)).toEqual(["review", "code-review", "preview"]);
});
test("names and places", () => {
  expect(modelName("claude-opus-5-6[1m]")).toBe("Opus 5.6");
  expect(modelName("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
  expect(modelName("claude-opus-5")).toBe("Opus 5");
  expect(modelName("opus", [{ id: "opus", name: "Opus 5.6" }])).toBe("Opus 5.6");
  expect(modelName("gpt-6.2-sol", [{ id: "gpt-6.2-sol", name: "GPT-6.2-Sol" }])).toBe("6.2-Sol");
  expect(place("/a/b.js:12")).toEqual({ path: "/a/b.js", line: 12 });
  expect(place("b%20c.js#L3-L9")).toEqual({ path: "b c.js", line: 3 });
  expect(took(125_000)).toBe("2 мин 5 с");
});
test("a turn says what the agent is at", () => {
  const at = (rest: any[], state: any = {}) => { const d = doing({ status: "working", ...state }, { rest }, 1000); return [d.text, Boolean(d.still)]; };
  expect(at([])).toEqual(["Думает", false]);
  expect(at([text("т")])).toEqual(["Пишет", false]);
  expect(at([text("т", { end: 9 })])).toEqual(["Думает", false]);
  expect(at([tool("a", "edit", { st: "run" })])).toEqual(["Правит", false]);
  expect(at([tool("a", "terminal", { st: "run", back: true })])).toEqual(["Думает", false]);
  expect(at([1, 2].map(n => tool(`${n}`, "agent", { st: "run", title: "Субагент: x" })))).toEqual(["Работают 2 субагента", false]);
  expect(at([tool("a", "edit", { st: "run" })], { status: "blocked" })).toEqual(["Ждёт твоего ответа", true]);
  expect(at([], { doing: { k: "compact" } })).toEqual(["Сжимает контекст", false]);
  expect(at([], { doing: { k: "retry", n: 2, max: 10, until: 4000, why: "Сервер перегружен" } })).toEqual(["Сервер перегружен. Попытка 2 из 10 через 3 с", true]);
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
