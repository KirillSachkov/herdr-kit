import { expect, test } from "bun:test";
import { ago, changed, doing, modelName, parts, pasted, pick, place, summary, took, turns, wanted } from "../herdr/mods/kit/talk.js";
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
test("work left in the background is known: its clock runs after the turn", () => {
  const back = tool("d", "agent", { title: "Субагент: x", st: "run", back: true });
  expect(turns([user("u"), back, text("готово"), user("v"), text("ок")]).map((t: any) => t.back)).toEqual([true, false]);
});
