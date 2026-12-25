import { beforeEach, expect, test } from "bun:test";
import { absent, here, inShell, loginOf, modesOf, nameOf, other, ready, resumeOf, startOf } from "../herdr/mods/kit/agents.js";
import { known } from "../herdr/mods/kit/known.js";
const row = (name: string, n: number, more = {}) => ({ name, n, installed: true, acp: true, modes: [{ id: "ask" }, { id: "full" }], run: [name.toLowerCase()], again: null, ...more });
beforeEach(() => known().topics.set("catalog", {
  claude: { name: "Claude", installed: true, n: 0 }, codex: { name: "Codex", installed: false, n: 1 },
  opencode: row("OpenCode", 2, { again: ["opencode", "--session", "{}"], login: ["opencode", "auth", "login"] }), kimi: row("Kimi", 3, { installed: false }),
  copilot: row("Copilot", 7, { again: ["copilot", "--resume={}"] }), dsh: row("DeepSeek", 4, { modes: [{ id: "edits", name: "В папке проекта", about: "Без вопросов" }, { id: "full" }] }),
}));

test("the ones that are here stand in the order of the engine, the rest can be installed", () => {
  expect(here().map((a: any) => a.id)).toEqual(["claude", "opencode", "dsh", "copilot"]);
  expect(absent().map((a: any) => a.id)).toEqual(["codex", "kimi"]);
  expect([other("claude"), other("opencode")]).toEqual(["opencode", "claude"]);
});
test("a new thread begins with an agent that is here", () => {
  expect([ready("claude"), ready("codex"), ready("copilot")]).toEqual(["claude", "claude", "copilot"]);
  known().topics.set("catalog", { claude: { name: "Claude", installed: false, n: 0 }, codex: { name: "Codex", installed: false, n: 1 }, kimi: row("Kimi", 3) });
  expect(ready("claude")).toBe("kimi");
  known().topics.set("catalog", { claude: { name: "Claude", installed: false, n: 0 }, codex: { name: "Codex", installed: false, n: 1 } });
  expect([ready("claude"), here().length]).toEqual(["claude", 0]);
});
test("before the engine has said a word there are the first two", () => {
  known().topics.delete("catalog");
  expect(here().map((a: any) => a.name)).toEqual(["Claude", "Codex"]);
  expect([nameOf("opencode"), nameOf(undefined)]).toEqual(["opencode", ""]);
});
test("an agent has its own modes, in our words where it has none", () => {
  expect(modesOf("claude").map((m: any) => m.id)).toEqual(["ask", "edits", "plan", "full"]);
  expect(modesOf("opencode").map((m: any) => m.name)).toEqual(["Спрашивать", "Полный доступ"]);
  expect(modesOf("dsh")[0]).toEqual({ id: "edits", name: "В папке проекта", about: "Без вопросов" });
});
test("a terminal gets the words of the agent, and none where it can't go on", () => {
  expect(resumeOf("opencode", "ses_1")).toEqual(["opencode", "--session", "ses_1"]);
  expect(resumeOf("copilot", "x")).toEqual(["copilot", "--resume=x"]);
  expect(resumeOf("dsh", "x")).toBeNull();
  expect(startOf("codex")[0]).toBe("codex");
  expect(loginOf("opencode")).toEqual(inShell("opencode auth login"));
});
