import { expect, test } from "bun:test";
import { commandOptions } from "../herdr/mods/kit/agents.js";
import { command, runOnPick, suggestions } from "../herdr/mods/kit/commands.js";
import { wanted } from "../herdr/mods/kit/talk.js";

const codex = commandOptions("codex"), claude = commandOptions("claude");
const current = { models: [{ id: "small", efforts: ["low"] }], known: { efforts: ["high"] }, effort: "high", speed: "fast" };
const tokens = (rows: any[]) => rows.map(x => x.sign + x.name);

test("slash commands stay available without a project list, skills keep their own prefix and exact names win", () => {
  const skills = [{ name: "compact" }, ...Array.from({ length: 60 }, (_, i) => ({ name: "tool-" + i }))];
  expect(tokens(suggestions(codex, [], "comp", true))).toEqual(["/compact"]);
  expect(tokens(suggestions(codex, skills, "compact", true))).toEqual(["/compact", "$compact"]);
  expect(tokens(suggestions(codex, skills, "", true))).toContain("$tool-59");
  expect(tokens(suggestions(codex, [{ name: "co" }], "co", true))[0]).toBe("$co");
  expect(wanted("$comp", 5, "codex")?.first).toBe(false);
  expect(tokens(suggestions(codex, skills, "comp", false))).toEqual(["$compact"]);
  expect(command("$compact", codex, current)).toBeNull();
});

test("the agent adds commands once and only skills appear inside prose or comments", () => {
  const reported = [{ name: "compact", first: true }, { name: "init", first: true }, { name: "review" }];
  expect(tokens(suggestions(claude, reported, "compact", true))).toEqual(["/compact"]);
  expect(tokens(suggestions(claude, reported, "", false))).toEqual(["/review"]);
  const limited = { ...claude, compact: false, modes: ["edits"] };
  expect(tokens(suggestions(limited, reported, "", true)).filter(x => ["/compact", "/default", "/plan", "/init"].includes(x))).toEqual(["/init"]);
  expect(command("/compact", limited, current)?.error).toBeTruthy();
  expect(command("/review src", claude, current)).toBeNull();
  expect(command("/usr/local/bin", codex, current)).toBeNull();
});

test("Enter and clicking can run commands, Tab and partial clear only complete", () => {
  const [compact, clear] = suggestions(codex, [], "", true);
  expect([runOnPick(compact, "com", false, true), runOnPick(compact, "com", true, true), runOnPick(compact, "com", false, false)]).toEqual([true, false, false]);
  expect([runOnPick(clear, "cl", false, true), runOnPick(clear, "clear", false, true)]).toEqual([false, true]);
  expect(command("/new", codex, current)).toEqual({ action: "clear" });
  expect(command("/clear extra", codex, current)?.error).toBeTruthy();
  expect(command("/compact keep dates", codex, current)?.error).toBeTruthy();
  expect(command("/compact keep dates", claude, current)).toEqual({ action: "compact", instructions: "keep dates" });
  expect(command("/btw what changed?", claude, current)).toEqual({ action: "side", question: "what changed?" });
});

test("typed model and effort choices obey the same limits as the menu", () => {
  expect(command("/model", codex, current)).toEqual({ action: "model" });
  expect(command("/model small", codex, current)?.set).toEqual({ model: "small", effort: null, speed: "default" });
  expect(command("/model missing", codex, current)?.error).toBeTruthy();
  expect(command("/effort high", codex, current)?.set).toEqual({ effort: "high" });
  expect(command("/effort ultra", codex, current)?.error).toBeTruthy();
});
