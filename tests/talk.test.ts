import { expect, test } from "bun:test";
import { activity, stepTitle, isPage, resolve, fullOf, agentsOf, behind, going, handover, upNext, leads, letter, opening, ago, changed, flags, speedsOf, suits, stuck, unlinked, wrong, modelName, parts, pasted, pick, place, summary, took, turns, wanted } from "../herdr/mods/kit/talk.js";
const user = (id: string, ts = 1000) => ({ id, kind: "user", text: id, ts }), text = (id: string, more = {}) => ({ id, kind: "text", text: id, ts: 5000, ...more });
const tool = (id: string, icon = "terminal", more = {}) => ({ id, kind: "tool", tool: { icon, title: id, st: "ok", ...more }, ts: 3000 });

test("a finished turn folds the way and keeps the answer", () => {
  const [t] = turns([user("u"), text("смотрю"), tool("a"), { id: "th", kind: "think", text: "x" }, text("готово", { end: 14_000 })]);
  expect(t.steps.map((i: any) => i.id)).toEqual(["смотрю", "a", "th"]);
  expect(t.answer.map((i: any) => i.id)).toEqual(["готово"]);
  expect(took(t.ms)).toBe("13s");
});
test("a running turn and one without an answer hide nothing", () => {
  const items = [user("u"), text("смотрю"), tool("a")];
  expect(turns(items, true)[0].answer.length).toBe(2);
  expect(turns([...items, { id: "n", kind: "note", text: "Остановлено" }])[0].answer.length).toBe(3);
  expect(turns([text("хвост"), user("u")]).map((t: any) => t.id)).toEqual(["start", "u"]);
});
test("an answer stays in sight when the agent goes on by itself after it", () => {
  const items = [user("u"), tool("a"), text("the answer", { over: true }), { id: "n", kind: "note", text: "note" }], more = [...items, tool("b", {}), text("one more thing")];
  const [t, on] = turns(more);
  expect([t.steps.length, t.answer.map((i: any) => i.id), on.user, on.steps.length, on.answer.map((i: any) => i.text)]).toEqual([1, ["the answer", "n"], null, 1, ["one more thing"]]);
  // From the first moment, and under the same name later.
  const now = turns(items, true);
  expect([now.length, now[0].live, now[1].live, now[1].rest.length, now[1].id === on.id]).toEqual([2, false, true, 0, true]);
  expect(turns(items).length).toBe(1);
  expect(turns([...items, user("v"), text("x")]).map((t: any) => t.id)).toEqual(["u", "v"]);
});
test("neighbouring actions are one group", () => {
  const p = parts([tool("a"), tool("b", "file"), text("t"), tool("c", "edit")]);
  expect(p.map((x: any) => x.group?.length ?? x.item.id)).toEqual([2, "t", 1]);
  expect(summary([tool("a"), tool("b"), tool("c", "file"), tool("d", "search")])).toBe("2 commands, 1 file read, 1 search");
  expect(summary([{ id: "x", kind: "think", text: "" }])).toBe("Thinking");
  expect(parts([tool("a"), tool("p", "list", { md: true }), tool("b")]).map((x: any) => x.group?.length ?? x.item.id)).toEqual([1, "p", 1]);
  expect(summary([text("t"), tool("a", "image")])).toBe("1 action");
});
test("sub-agents stand apart, the task list stays out, made pictures are kept", () => {
  const items = [user("u"), tool("a"), tool("x", "agent", { title: "check", sub: true }), tool("t", "list", { quiet: true }), tool("b"), tool("i", "image", { pics: ["/a.png"] }), text("готово")];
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
test("clocks", () => { expect([ago(-5), ago(9_900), ago(65_000), ago(900_000), ago(3_700_000)]).toEqual(["0s", "9s", "1m 5s", "15m", "1h 1m"]); });
test("edits add up by file, refused ones don't count", () => {
  const files = [{ path: "/r/a", add: 2, del: 1 }];
  expect(changed([tool("a", "edit", { files }), tool("b", "edit", { files: [...files, { path: "/r/c", add: 1, del: 0 }] }), tool("c", "edit", { files, st: "error" })])).toEqual([{ path: "/r/a", add: 4, del: 2 }, { path: "/r/c", add: 1, del: 0 }]);
});
test("what is being typed", () => {
  expect(wanted("/rev", 4, "claude")).toEqual({ kind: "command", q: "rev", start: 0, end: 4, first: true });
  expect(wanted("сделай /rev", 11, "claude")).toEqual({ kind: "command", q: "rev", start: 7, end: 11, first: false });
  expect(wanted("скилл /a, да? /", 15, "claude")).toMatchObject({ q: "", start: 14 });
  expect(["one\n/", "(/", "«/", "и/", "1/", "http:/"].map(s => Boolean(wanted(s, s.length, "claude")))).toEqual([true, true, true, false, false, false]);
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
  expect(took(125_000)).toBe("2m 5s");
});
test("words stand under a turn only when something keeps it from going on", () => {
  const now = 1000, retry = (more = {}) => ({ status: "working", doing: { k: "retry", until: 4000, why: "Overloaded", ...more } });
  expect([stuck({ status: "working" }, now), stuck({ status: "blocked" }, now), stuck({ status: "working", doing: { k: "compact" } }, now), stuck(null, now)]).toEqual([null, null, null, null]);
  expect(stuck(retry({ n: 2, max: 10 }), now)?.text).toBe("Overloaded. Attempt 2 of 10 in 3s");
  expect(stuck(retry({ until: null }), now)).toEqual({ text: "No connection. Trying again", why: "Overloaded" });
});
test("what goes on in the background is told in one line", () => {
  const shell = { kind: "shell" }, agent = { kind: "agent" };
  expect([[shell, shell], [agent, agent], [agent, shell, shell]].map(behind)).toEqual(["2 commands in the background", "2 subagents", "1 subagent · 2 commands"]);
});
test("a list names what goes on in the background, if it's one", () => {
  const one = { kind: "shell", title: "Start the server", back: true };
  expect([undefined, [{ ...one, back: false }], [one], [one, one]].map(going)).toEqual([null, null, "Start the server", "2 commands in the background"]);
});
test("work left in the background is known: its clock runs after the turn", () => {
  const back = tool("d", "agent", { title: "x", sub: true, st: "run", back: true });
  expect(turns([user("u"), back, text("готово"), user("v"), text("ок")]).map((t: any) => t.back)).toEqual([true, false]);
});
test("an agent in a terminal is started the way it was chosen for the chat", () => {
  expect(flags("claude", { model: "opus", effort: "high", mode: "plan" })).toEqual(["--model", "opus", "--effort", "high", "--permission-mode", "plan"]);
  expect(flags("codex", { model: "gpt-x", effort: "low", mode: "plan" })).toEqual(["-m", "gpt-x", "-c", 'model_reasoning_effort="low"', "-a", "on-request", "-s", "read-only"]);
  expect([flags("claude", {}), flags("codex")]).toEqual([[], []]);
  expect([flags("claude", { speed: "fast" }), flags("claude", { speed: "default" }), flags("codex", { speed: "priority" })]).toEqual([["--settings", '{"fastMode":true}'], [], ["-c", 'service_tier="priority"']]);
});
test("a model without the chosen speed goes at the usual one, and it stays so", () => {
  const sol = { id: "sol", efforts: ["low", "high"], speeds: [{ id: "priority", name: "Fast" }] }, small = { id: "small", efforts: ["low"], speeds: [] };
  expect(speedsOf(sol).map((s: any) => s.id)).toEqual(["default", "priority"]);
  expect([speedsOf(small), speedsOf({ id: "old" }), speedsOf(undefined)]).toEqual([[], [], []]);
  expect(suits(small, { effort: "high", speed: "priority" })).toEqual({ model: "small", effort: null, speed: "default" });
  expect(suits(sol, { effort: "high", speed: "priority" })).toEqual({ model: "sol" });
  expect(suits(sol, { speed: "ultrafast" })).toEqual({ model: "sol", speed: "default" });
  expect(suits(small, { speed: "default" })).toEqual({ model: "small" });
});
test("what others say in their own words is only the detail of an error", () => {
  expect(wrong(Object.assign(new Error("The folder /a is gone"), { said: true })).text).toBe("The folder /a is gone");
  const e = wrong(new Error("ZBus Error: x"), "Couldn't save the file");
  expect([/ZBus/.test(e.text), e.text.startsWith("Couldn't save the file"), e.why]).toEqual([false, true, "ZBus Error: x"]);
  expect(["The engine is restarting", "The engine isn't ready yet", "The engine is broken", null].map(unlinked)).toEqual([true, true, false, false]);
});
test("a message of another thread is told from the person's own words", () => {
  const text = `<thread kind="report" id="a1" agent="codex" title="Проверка входа" project="blog" end="ok">\n## Итог\n\nВсё **хорошо**\n<note>The answer.</note>\n</thread>`, l = letter(text);
  expect([l.id, l.agent, l.title, l.text, l.says, opening(l.text)]).toEqual(["a1", "codex", "Проверка входа", "## Итог\n\nВсё **хорошо**", "Reply from", "Итог"]);
  expect([letter(text.replace('"ok"', '"error"')).says, letter("просто <thread kind="), letter(`Смотри: ${text}`), letter(undefined)]).toEqual(["Broke off", null, null, null]);
});

test("a page is an HTML file, whatever its name looks like", () => {
  expect(["/w/shop/out/report.html", "a.HTM", "b.xhtml"].map(isPage)).toEqual([true, true, true]);
  expect(["/w/shop/report.html.ts", "html", "a.md", "/w/site.html/app.js"].map(isPage)).toEqual([false, false, false, false]);
});
test("every link leads into the window, but for what belongs to another program", () => {
  const page = (url: string) => ({ page: url });
  expect(leads("https://x.y/a")).toEqual(page("https://x.y/a"));
  expect(leads("localhost:3000/a?b")).toEqual(page("http://localhost:3000/a?b"));
  expect(leads("www.x.com")).toEqual(page("https://www.x.com"));
  for (const url of ["vscode://file/w/shop/a.ts:12:3", "cursor://file//w/shop/a.ts:12", "/w/shop/a.ts:12", "file:///w/shop/a.ts#L12", "idea://open?file=/w/shop/a.ts&line=12"]) expect(leads(url)).toEqual({ path: "/w/shop/a.ts", line: 12 });
  expect([leads("server.ts:3")?.path, leads("mailto:a@b.c"), leads("javascript:alert(1)"), leads("#part")]).toEqual(["server.ts", { out: "mailto:a@b.c" }, null, null]);
});
test("another agent's part begins at its first message", () => {
  const t = turns([user("a"), text("1"), { ...user("b"), leg: 1 }, text("2"), { ...user("c"), leg: 1 }, text("3"), { ...user("d"), leg: 2 }]);
  expect(t.map((x: any) => [x.id, x.leg, x.after])).toEqual([["a", 0, null], ["b", 1, 0], ["c", 1, null], ["d", 2, 1]]);
  expect(turns([text("хвост"), { ...user("b"), leg: 1 }]).map((x: any) => x.after)).toEqual([null, 0]);
});
test("the one chosen to go on is told with what it will know", () => {
  const s = { agent: "claude", status: "idle", jobs: [], legs: [], to: { agent: "codex" } }, said = [user("a")];
  expect([upNext(s), upNext({ agent: "claude" }), agentsOf({ agent: "codex", legs: [{ agent: "claude" }] })]).toEqual(["codex", "claude", ["claude", "codex"]]);
  expect(handover(s, said)).toEqual({ name: "Codex", back: "claude", waits: false, how: "will get a short summary of the conversation" });
  expect(handover({ ...s, legs: [{ agent: "codex", theirs: false }] }, said)!.how).toBe("will learn what happened without it");
  expect(handover({ ...s, legs: [{ agent: "codex", theirs: true }] }, said)!.how).toBe("will get a short summary of the conversation");
  expect([handover({ ...s, status: "working" }, said)!.how, handover({ ...s, jobs: [{}] }, said)!.how]).toEqual(["when Claude finishes", "when the background work of Claude ends"]);
  expect([handover({ ...s, to: null }, said), handover(s, [])]).toEqual([null, null]);
  // It has the chat, and its first message is on the way.
  const on = { agent: "codex", status: "idle", jobs: [], legs: [{ agent: "claude" }], to: null };
  expect(handover(on, said)).toEqual({ name: "Codex", back: "claude", waits: false, how: "will get a short summary of the conversation" });
  expect([handover(on, [...said, { ...user("b"), leg: 1 }]), handover(on, [text("хвост")])]).toEqual([null, null]);
});

test("Windows folders keep their drive or network share", () => {
  expect(resolve("D:\\shop\\src", "..\\pages\\a.ts")).toBe("D:/shop/pages/a.ts");
  expect(resolve("D:/shop", "C:/site/readme.md")).toBe("C:/site/readme.md");
  expect(resolve("C:/", "../../shop")).toBe("C:/shop");
  expect(resolve("\\\\server\\share\\dir", "../../shop")).toBe("//server/share/shop");
  expect(fullOf("D:/shop", "C:/site")).toBe("C:/site");
});

test("one run keeps its identity, current step and earlier failure as the fifth command starts", () => {
  const failed = tool("test", "terminal", { detail: "bun test", st: "error" });
  const group = [tool("read", "file"), failed, tool("edit", "edit"), tool("check")];
  const running = tool("retry", "terminal", { detail: "bun test", st: "run" });
  const next = [...group, running];
  expect(parts(next)[0].id).toBe(parts(group)[0].id);
  expect(activity(next)).toEqual({ failed: 1, target: failed, retried: false, running });
  const ok = tool("pass", "terminal", { detail: "bun test" });
  expect(activity([...group, ok]).retried).toBe(true);
  expect(activity([ok, ...group]).retried).toBe(false);
  expect(activity([...group, tool("different", "terminal", { detail: "bun test shop" })]).retried).toBe(false);
  const missing = tool("missing", "terminal", { st: "error" });
  expect(activity([missing, ...group, ok]).target).toBe(missing);
  expect(activity([missing, ...group, ok]).failed).toBe(2);
  expect(activity([tool("bad", "terminal", { st: "error", detail: "check…" }), tool("ok", "terminal", { detail: "check…" })]).retried).toBe(false);
});

test("command labels preserve descriptions and unfamiliar shell scripts", () => {
  expect(stepTitle(tool("bun test src/shop.ts"))).toBe("Run tests");
  expect(stepTitle(tool("Read shop", "terminal", { detail: "rg shop" }))).toBe("Read shop");
  expect(stepTitle(tool("git diff --stat"))).toBe("Check changes");
  expect(stepTitle(tool("npm test && npm run build"))).toBe("npm test && npm run build");
  expect(stepTitle(tool("git status --short | head"))).toBe("git status --short | head");
});
