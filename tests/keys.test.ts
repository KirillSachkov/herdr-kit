// The table of keys: what it may take on each system, and how a key is called.
import { expect, mock, test } from "bun:test";
import { readFileSync } from "fs";
import bindings from "../herdr/mods/kit/bindings.js";

mock.module("gpui-kit", () => ({ div: () => null }));
mock.module("herdr", () => ({ keys: () => [], window: () => ({ platform: "macos", active: true }), shared: () => undefined, setShared: () => {}, panes: () => [], agents: () => [], terminals: () => [], spaces: () => [], layout: () => null, props: () => ({}), run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, notify: () => {}, pickFolder: () => {}, checking: () => false, settings: () => ({}), fonts: () => [], exec: async () => ({ code: 0, stdout: "", stderr: "" }), home: () => "/h" }));
const keys = await import("../herdr/mods/kit/keys.js");
const all = (os: "mac" | "other") => Object.entries(bindings[os]).flatMap(([section, l]) => Object.entries(l).map(([k, action]) => ({ section, keys: k, action })));

test("a key is called as on the keyboard of the system", () => {
  expect(["cmd-shift-t", "cmd-alt-down", "ctrl-shift-tab", "cmd-1", "f2", "cmd-shift-backspace", "secondary-enter", "cmd--"].map(k => keys.label(k, true))).toEqual(["⇧⌘T", "⌥⌘↓", "⌃⇧Tab", "⌘1", "F2", "⇧⌘⌫", "⌘↵", "⌘-"]);
  expect(["ctrl-shift-t", "alt-down", "ctrl-pagedown", "secondary-enter", "ctrl-shift-backspace", "ctrl-?"].map(k => keys.label(k, false))).toEqual(["Ctrl+Shift+T", "Alt+↓", "Ctrl+PgDn", "Ctrl+↵", "Ctrl+Shift+Backspace", "Ctrl+?"]);
});
test("both tables do the same, and the window knows every command in them", () => {
  const of = (os: "mac" | "other") => [...new Set(all(os).map(k => k.action))].filter(a => !["kit.above", "kit.below"].includes(a)).sort(), code = readFileSync(`${import.meta.dir}/../herdr/mods/kit/frame.js`, "utf8");
  expect(of("mac")).toEqual(of("other"));
  for (const a of new Set([...all("mac"), ...all("other")].map(k => k.action))) if (a.startsWith("kit.") && !/^kit\.go-\d$/.test(a)) expect([a, new RegExp(`[ "{]${a.slice(4)}"?(?::|,)`).test(code)]).toEqual([a, true]);
});
test("beside a terminal its programs keep their keys", () => {
  for (const { section, keys: k } of all("other")) {
    expect(k).not.toContain("cmd-");
    // AltGr is Ctrl+Alt on Windows.
    expect(k).not.toMatch(/ctrl-(shift-)?alt/);
    if (section === "layout:kit") expect(k).not.toMatch(/^(ctrl|alt)-[a-z]$/);
  }
  for (const { keys: k, action } of all("mac")) if (action !== "terminal") expect(k).toMatch(/^(cmd-|ctrl-(shift-)?tab$|f2$)/);
});
test("the person's own keys are the ones that are told of, in the order of the table", () => {
  const mine = [...all("mac").filter(k => k.keys !== "cmd-n"), { section: "layout:kit", keys: "cmd-shift-n", action: "kit.new" }, { section: "global", keys: "cmd-t", action: "tab.new" }];
  const by = keys.byAction(mine, true);
  expect([by["kit.new"], by["kit.down"][0], by["kit.terminal"], by["kit.go-3"]]).toEqual([["cmd-shift-n"], "ctrl-tab", ["cmd-t"], ["cmd-3"]]);
});
test("keys that a text field keeps for itself are bound at the field too", () => {
  const of = (list: any[], onMac: boolean) => keys.taken(list, onMac).map((k: any) => `${k.keystroke} ${k.name}`);
  expect(of(all("mac"), true)).toEqual(["cmd-alt-down below", "cmd-alt-up above"]);
  expect(of(all("other"), false)).toEqual([]);
  // However the person writes it; one that was turned off stays so.
  expect(of([{ section: "layout:kit", keys: "alt-cmd-up", action: "kit.new" }, { section: "global", keys: "cmd-alt-down", action: "pane.go:down" }, { section: "layout:kit", keys: "cmd-.", action: null }], true)).toEqual(["alt-cmd-up new"]);
});
