// The life of a thread through the real store and the real list, over a make-believe Herdr: opened, copied, closed, found again.
import { beforeEach, expect, mock, test } from "bun:test";

let values: Record<string, any>, panes: any[], tabs: any[], agents: any[], terminals: any[], centre: string, ran: any[];
const nothing = () => {};
mock.module("herdr", () => ({
  shared: (k: string) => values[k], setShared: (k: string, v: any) => { values[k] = v; },
  panes: () => panes, agents: () => agents, terminals: () => terminals, spaces: () => tabs.length ? [{ id: "s1", name: "app", folder: "/w/app", machine: null, active: true, tabs }] : [],
  layout: () => ({ id: "root", children: [{ id: "center", active: centre }] }), props: () => ({}),
  run: (command: string, args: any = {}) => { ran.push([command, args]); if (command === "layout.select" && args.stack === "center") centre = args.child; if (command === "tab.close" || command === "pane.close") { panes = []; tabs = []; agents = []; terminals = []; } },
  openOverlay: nothing, closeOverlay: nothing, notify: nothing, pickFolder: nothing, checking: () => false, window: () => ({ active: true }), settings: () => ({}), fonts: () => [],
}));
const store = await import("../herdr/mods/kit/store.js"), { kept, lastAway, ownOnly, sections, UNREAD } = await import("../herdr/mods/kit/model.js");

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`, folders = { project: (f: string) => f };
let sessions: any[], chats: any[], here: any;
const engine = { calls: [] as any[], call(op: string, a: any) { this.calls.push([op, a]); return Promise.resolve({}); } };
const session = (n: number, more = {}) => ({ agent: "claude", session: id(n), title: `t${n}`, project: "/w/app", cwd: "/w/app", created: 1, updated: Date.now() - 60_000, ...more });
const chat = (n: number, more = {}) => ({ id: `c${n}`, agent: "claude", session: id(n), title: `t${n}`, status: "idle", fork: false, live: false, updated: Date.now(), end: "ok", line: "", project: "/w/app", cwd: "/w/app", ...more });
const all = () => ownOnly(store.threads(sessions, folders, chats));
/** What the bar does each time it's drawn. */
const look = () => { const r = all().find((r: any) => r.active); store.sawThread(r, Boolean(r) && r.key !== here); here = r?.key; };
/** The list as it's drawn: { part: titles }. */
const list = () => { look(); return Object.fromEntries(sections(all(), store.closed(), Date.now(), {}).map((s: any) => [s.id, s.rows.map((r: any) => r.title)])); };
const row = (title: string) => all().find((r: any) => r.title === title);
const terminal = (n: number, status: string) => { panes = [{ pane: "p1", terminal: "t1", tab: "tab1", title: "", cwd: "/w/app", program: { key: "claude", name: "Claude Code", agent: true }, focused: true }]; tabs = [{ id: "tab1", name: "1", named: false, active: true, settled: false }]; agents = [{ pane: "p1", status, since: Date.now(), title: "x" }]; terminals = [{ address: "t1", argv: ["claude", "--resume", id(n)], created_ms: Date.now() }]; };
beforeEach(() => { values = { "kit.visits": { since: 0, at: {} } }; panes = []; tabs = []; agents = []; terminals = []; centre = "chat"; ran = []; sessions = []; chats = []; here = undefined; engine.calls = []; });

test("a copy that was opened and closed without a word leaves nothing behind", () => {
  sessions = [session(1)]; chats = [chat(1)];
  store.openCopy(row("t1"));
  chats.push(chat(2, { session: null, title: "t1", fork: true, updated: 0 }));
  store.knowChat({ chat: "c2" });
  const copy = all().find((r: any) => r.blank);
  expect([copy.active, copy.chat]).toEqual([true, "c2"]);
  store.keepDraft("c2", { text: "начал", files: [] });
  store.putAway(copy, engine);
  // Its agent gets its session a moment later: still the same closed copy.
  chats[1].session = id(2);
  expect([list(), values["kit.drafts"], store.opened().new, engine.calls]).toEqual([{ check: ["t1"] }, {}, true, [["chat.release", { chat: "c2" }]]]);
});
test("a copy left open and empty goes when another thread is opened, one with a draft stays", () => {
  sessions = [session(1)]; chats = [chat(1), chat(2, { session: null, title: "copy", fork: true, updated: 0 })];
  store.openChat({ chat: "c2", agent: "claude", project: "/w/app" });
  expect(list().recent).toEqual(["copy"]);
  store.openThread(row("t1"));
  expect(row("copy")).toBeUndefined();
  store.keepDraft("c2", { text: "x", files: [] });
  expect(list().recent).toContain("copy");
});
test("an answer: at work, finished, seen; closed for good; found and opened again", () => {
  sessions = [session(1), session(2)]; chats = [chat(1, { status: "working", live: true })];
  expect(list()).toEqual({ works: ["t1"] });
  Object.assign(chats[0], { status: "idle", updated: Date.now() - 1 });
  expect(list()).toEqual({ check: ["t1"] });
  store.openThread(row("t1"));
  expect([list(), list()]).toEqual([{ recent: ["t1"] }, { recent: ["t1"] }]);
  store.putAway(row("t1"), engine);
  // Another program writes in it, it works there and finishes: closed is closed.
  Object.assign(sessions[0], { updated: Date.now() + 90_000, live: { pid: 1, app: "orca", busy: true } });
  expect([list(), lastAway(all(), store.closed())?.title]).toEqual([{}, "t1"]);
  sessions[0].live = null;
  store.openThread(row("t1"));
  expect([list(), store.closed()]).toEqual([{ recent: ["t1"] }, {}]);
});
test("what finishes under the person's eyes asks for nothing; what breaks elsewhere waits", () => {
  sessions = [session(1), session(2)]; chats = [chat(1, { status: "working" }), chat(2, { status: "working" })];
  store.openThread(row("t1")); list();
  Object.assign(chats[0], { status: "idle", updated: Date.now() - 1 }); Object.assign(chats[1], { status: "idle", end: "error", updated: Date.now() });
  expect(list()).toEqual({ waits: ["t2"], recent: ["t1"] });
});
test("marked unread it stays so on screen, and until it's opened anew or goes on", () => {
  sessions = [session(1), session(2)]; chats = [chat(1, { updated: Date.now() - 1 }), chat(2, { updated: Date.now() - 1 })];
  store.openThread(row("t1")); list();
  store.markUnread(row("t1"));
  expect(list().check).toContain("t1");
  store.openThread(row("t2")); list(); store.openThread(row("t1"));
  expect(list().check).toBeUndefined();
  store.markUnread(row("t1")); chats[0].status = "working"; list(); chats[0].status = "idle";
  expect(Object.values(values["kit.visits"].at)).not.toContain(UNREAD);
});
test("a closed terminal takes its thread out of the list, and starting it again brings it back", () => {
  sessions = [session(1)]; terminal(1, "idle"); centre = "main";
  store.remember(all());
  expect([list(), row("t1").kind]).toEqual([{ recent: ["t1"] }, "agent"]);
  store.putAway(row("t1"), engine);
  expect([list(), row("t1").kind, ran.at(-1)]).toEqual([{}, "past", ["tab.close", { id: "tab1", confirmed: true }]]);
  values["kit.closed"][`claude:${id(1)}`] -= 1000;
  terminal(1, "idle"); store.remember(all());
  panes = []; tabs = []; agents = []; terminals = []; centre = "chat";
  expect(list()).toEqual({ recent: ["t1"] });
});
test("a thread of another program can be taken out while it works there", () => {
  sessions = [session(1, { live: { pid: 1, app: "orca", busy: true } })];
  const r = store.threads(sessions, folders, chats)[0];
  store.putAway(r, engine);
  expect([kept(store.threads(sessions, folders, chats), store.closed()), engine.calls]).toEqual([[], []]);
});
test("a pinned thread that is closed is not pinned any more", () => {
  sessions = [session(1)]; chats = [chat(1)];
  store.togglePinnedThread(row("t1")); store.putAway(row("t1"), engine);
  expect([list(), values["kit.pins.threads"]]).toEqual([{}, []]);
});
test("⌘W in a terminal closes its thread like the cross does", () => {
  sessions = [session(1)]; terminal(1, "idle"); centre = "main"; store.remember(all());
  store.shut(row("t1"));
  panes = []; tabs = []; agents = []; terminals = []; centre = "chat";
  expect([list(), lastAway(all(), store.closed())?.title]).toEqual([{}, "t1"]);
});
test("what isn't saved is kept by file, until it's saved or dropped", () => {
  store.keepEdit("/w/app/a.js", { root: "/w/app", path: "a.js", text: "x", version: "1" });
  store.keepHalf("/w/app", "a.js", { root: "/w/app", path: "a.js", a: 1, b: 1, text: "начал" });
  expect([store.editOf("/w/app/a.js").text, store.edits().length, store.halfOf("/w/app", "a.js").text]).toEqual(["x", 1, "начал"]);
  store.keepEdit("/w/app/a.js", null); store.keepHalf("/w/app", "a.js", null);
  expect([store.edits(), store.halfOf("/w/app", "a.js")]).toEqual([[], null]);
});
test("a dialog takes ⌘W for itself, the panel under it doesn't hear of it", () => {
  store.came("o1");
  expect(store.covered()).toBe(true);
  store.went("another"); expect(store.covered()).toBe(true);
  // Closed by this very press: the others are still to hear it.
  store.went("o1"); expect(store.covered()).toBe(true);
});
