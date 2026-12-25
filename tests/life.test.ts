// The life of a thread through the real store and the real list, over a make-believe Herdr: opened, copied, closed, found again.
import { beforeEach, expect, mock, test } from "bun:test";

let values: Record<string, any>, panes: any[], tabs: any[], agents: any[], terminals: any[], centre: string, ran: any[];
const nothing = () => {};
mock.module("herdr", () => ({ keys: () => [],
  shared: (k: string) => values[k], setShared: (k: string, v: any) => { values[k] = v; },
  panes: () => panes, agents: () => agents, terminals: () => terminals, spaces: () => tabs.length ? [{ id: "s1", name: "app", folder: "/w/app", machine: null, active: true, tabs }] : [],
  layout: () => ({ id: "root", children: [{ id: "center", active: centre }] }), props: () => ({}),
  run: (command: string, args: any = {}) => { ran.push([command, args]); if (command === "layout.select" && args.stack === "center") centre = args.child; if (command === "tab.close" || command === "pane.close") { panes = []; tabs = []; agents = []; terminals = []; } },
  openOverlay: nothing, closeOverlay: nothing, notify: nothing, pickFolder: nothing, checking: () => false, window: () => ({ active: true }), settings: () => ({}), fonts: () => [],
  // One make-believe Herdr serves all files of a run: these two are for engine.test.ts.
  exec: async () => ({ code: 0, stdout: '{"port":1,"token":"t"}', stderr: "" }), home: () => "/h",
}));
const store = await import("../herdr/mods/kit/store.js"), { lastClosed, sections, UNREAD } = await import("../herdr/mods/kit/model.js");

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`, folders = { project: (f: string) => f };
let sessions: any[], chats: any[], here: any;
/** Keeps which threads are open, like the real one. */
const engine = { calls: [] as any[], async call(op: string, a: any) {
  this.calls.push([op, a]);
  if (op !== "chat.close") return {};
  let c = chats.find(c => a.chat ? c.id === a.chat : c.session === a.session);
  if (c?.status === "working") throw new Error("Тред ещё работает");
  if (!c) chats.push(c = { ...a, id: `x${a.session}`, status: "idle", updated: 0, end: "", project: a.cwd });
  Object.assign(c, { open: 0, closed: Date.now() });
} };
/** A press on a row or on something found: the chat view opens it, the engine puts it among the open ones. */
const press = (r: any) => { store.openThread(r); const c = chats.find(c => c.id === r.chat || c.session && c.session === r.session); if (c && r.kind === "past") c.open ||= Date.now(); else if (r.kind === "past" && r.session) chats.push(chat(Number(r.session[7]), { updated: 0, end: "", open: Date.now() })); };
const session = (n: number, more = {}) => ({ agent: "claude", session: id(n), title: `t${n}`, project: "/w/app", cwd: "/w/app", created: 1, updated: Date.now() - 60_000, ...more });
const chat = (n: number, more = {}) => ({ id: `c${n}`, agent: "claude", session: id(n), title: `t${n}`, status: "idle", fork: false, live: false, updated: Date.now(), end: "ok", line: "", open: n, closed: 0, parent: null, project: "/w/app", cwd: "/w/app", ...more });
const all = (every = false) => store.threads(sessions, folders, chats, every);
/** What the bar does each time it's drawn. */
const look = () => { const r = all().find((r: any) => r.active); store.sawThread(r, Boolean(r) && r.key !== here); here = r?.key; };
/** The list as it's drawn: { part: titles }. */
const list = () => { look(); return Object.fromEntries(sections(all(), Date.now(), {}).map((s: any) => [s.id, s.rows.map((r: any) => r.title)])); };
const row = (title: string) => all().find((r: any) => r.title === title);
const terminal = (n: number, status: string) => { panes = [{ pane: "p1", terminal: "t1", tab: "tab1", title: "", cwd: "/w/app", program: { key: "claude", name: "Claude Code", agent: true }, focused: true }]; tabs = [{ id: "tab1", name: "1", named: false, active: true, settled: false }]; agents = [{ pane: "p1", status, since: Date.now(), title: "x" }]; terminals = [{ address: "t1", argv: ["claude", "--resume", id(n)], created_ms: Date.now() }]; };
beforeEach(() => { values = { "kit.visits": { since: 0, at: {} } }; panes = []; tabs = []; agents = []; terminals = []; centre = "chat"; ran = []; sessions = []; chats = []; here = undefined; engine.calls = []; });

const found = (title: string) => all(true).find((r: any) => r.title === title);

test("a copy that was opened and closed without a word leaves nothing behind", async () => {
  sessions = [session(1)]; chats = [chat(1)];
  store.openCopy(row("t1"));
  chats.push(chat(2, { session: null, title: "t1", fork: true, updated: 0 }));
  store.knowChat({ chat: "c2" });
  const copy = all().find((r: any) => r.blank);
  expect([copy.active, copy.chat]).toEqual([true, "c2"]);
  store.keepDraft("c2", { text: "начал", files: [] });
  await store.putAway(copy, engine);
  // Its agent gets its session a moment later: still the same closed copy.
  chats[1].session = id(2);
  expect([list(), values["kit.drafts"], store.opened().new, engine.calls]).toEqual([{ all: ["t1"] }, {}, true, [["chat.close", { chat: "c2" }]]]);
});
test("a copy left open and empty goes when another thread is opened, one with a draft stays", () => {
  sessions = [session(1)]; chats = [chat(1), chat(2, { session: null, title: "copy", fork: true, updated: 0 })];
  store.openChat({ chat: "c2", agent: "claude", project: "/w/app" });
  expect(list().all).toEqual(["copy", "t1"]);
  press(row("t1"));
  expect(row("copy")).toBeUndefined();
  store.keepDraft("c2", { text: "x", files: [] });
  expect(list().all).toContain("copy");
});
test("a thread keeps its place whatever goes on in it, for as long as it's open", () => {
  const month = 30 * 86_400_000;
  sessions = [session(1), session(2), session(3)]; chats = [chat(1, { open: 1, updated: Date.now() - 2 * month }), chat(2, { open: 2, updated: Date.now() - month }), chat(3, { open: 3 })];
  const order = { all: ["t3", "t2", "t1"] };
  expect(list()).toEqual(order);
  for (const change of [{ status: "working" }, { status: "blocked" }, { status: "idle", updated: Date.now(), end: "error" }]) { Object.assign(chats[0], change); expect(list()).toEqual(order); }
  press(row("t1"));
  expect(list()).toEqual(order);
});
test("closed it is nowhere but in the search, and comes back on top", async () => {
  sessions = [session(1), session(2)]; chats = [chat(1), chat(2)];
  await store.putAway(row("t1"), engine);
  // Another program writes in it, and works there: closed is closed.
  Object.assign(sessions[0], { updated: Date.now() + 90_000, live: { pid: 1, app: "orca", busy: true } });
  expect([list(), lastClosed(chats).title, found("t1").title]).toEqual([{ all: ["t2"] }, "t1", "t1"]);
  store.goTo(lastClosed(chats)); press(found("t1"));
  expect(list()).toEqual({ all: ["t1", "t2"] });
});
test("closing the thread on screen brings its neighbour: the next one down, else the one above, else a new thread", async () => {
  sessions = [session(1), session(2), session(3)]; chats = [chat(1), chat(2), chat(3)];
  store.setRest(() => all(), () => chats);
  const shown = () => store.opened().new ? "new" : store.opened().title;
  press(row("t2")); store.setOrder(all());
  // Another one closes without a move.
  await store.putAway(row("t3"), engine);
  expect(shown()).toBe("t2");
  await store.putAway(row("t2"), engine);
  expect(shown()).toBe("t1");
  await store.putAway(row("t1"), engine);
  expect(shown()).toBe("new");
});
test("the order is the drawn one, without those that have gone since; a list that draws nothing gives its place to all threads", () => {
  sessions = [session(1), session(2), session(3)]; chats = [chat(1), chat(2), chat(3, { parent: "c1" })];
  store.setRest(() => all(), () => chats);
  store.setOrder([row("t1"), row("t2"), row("t1")]);
  expect([store.order().map((r: any) => r.title), store.placeOf(row("t2")), store.placeOf(row("t3"))]).toEqual([["t1", "t2"], 2, null]);
  chats[0].open = 0; chats[0].closed = 1;
  expect(store.order().map((r: any) => r.title)).toEqual(["t2"]);
  chats[0].open = 1; store.setOrder([]);
  expect(store.order().map((r: any) => r.title)).toEqual(["t2", "t1", "t3"]);
});
test("sessions of other programs are found and not listed, and one that is opened joins the list at once", () => {
  sessions = [session(1), session(2, { live: { pid: 1, app: "orca", busy: true } })]; chats = [chat(1)];
  expect(list()).toEqual({ all: ["t1"] });
  // Before the engine has told of it, too.
  store.openThread(found("t2"));
  expect([list().all, row("t2").active]).toEqual([["t2", "t1"], true]);
  press(found("t2"));
  expect(list().all).toEqual(["t2", "t1"]);
});
test("one the engine doesn't close stays, with its pin", async () => {
  sessions = [session(1)]; chats = [chat(1)];
  store.togglePinnedThread(row("t1"));
  chats[0].status = "working";
  expect(await store.putAway(row("t1"), engine).catch((e: any) => e.message)).toBe("Тред ещё работает");
  expect([list(), store.opened().new]).toEqual([{ pinned: ["t1"] }, true]);
});
test("a second press soon after the first one stops the agent and closes its thread", async () => {
  sessions = [session(1), session(2)]; chats = [chat(1, { status: "working" }), chat(2)];
  expect([store.insisted(row("t1"), 1000), store.insisted(row("t2"), 1100), store.insisted(row("t1"), 1200), store.insisted(row("t1"), 9000), store.insisted(row("t1"), 9500), store.insisted(row("t1"), 9600)]).toEqual([false, false, false, false, true, false]);
  const said: string[] = [];
  // It lets go a moment after it was told to.
  await store.stopAndPutAway(row("t1"), { call: (op: string, o: any) => { said.push(op); return engine.call(op, o); } } as any, async () => { chats[0].status = "idle"; });
  expect([said, list().all]).toEqual([["chat.stop", "chat.close", "chat.close"], ["t2"]]);
});
test("what finishes under the person's eyes asks for nothing; what breaks elsewhere waits", () => {
  sessions = [session(1), session(2)]; chats = [chat(1, { status: "working" }), chat(2, { status: "working" })];
  press(row("t1")); list();
  Object.assign(chats[0], { status: "idle", updated: Date.now() - 1 }); Object.assign(chats[1], { status: "idle", end: "error", updated: Date.now() });
  list();
  expect([row("t1").status, row("t2").status]).toEqual(["idle", "failed"]);
});
test("marked unread it stays so on screen, and until it's opened anew or goes on", () => {
  sessions = [session(1), session(2)]; chats = [chat(1, { updated: Date.now() - 1 }), chat(2, { updated: Date.now() - 1 })];
  press(row("t1")); list();
  store.markUnread(row("t1")); list();
  expect(row("t1").status).toBe("done");
  press(row("t2")); list(); press(row("t1")); list();
  expect(row("t1").status).toBe("idle");
  store.markUnread(row("t1")); chats[0].status = "working"; list(); chats[0].status = "idle";
  expect(Object.values(values["kit.visits"].at)).not.toContain(UNREAD);
});
test("a closed terminal takes its thread out of the list, and it can be brought back though it never was a chat", async () => {
  sessions = [session(1)]; terminal(1, "idle"); centre = "main";
  expect([list(), row("t1").kind]).toEqual([{ all: ["t1"] }, "agent"]);
  await store.putAway(row("t1"), engine);
  expect([ran.find(x => x[0] === "tab.close"), engine.calls.at(-1)[1].session]).toEqual([["tab.close", { id: "tab1", confirmed: true }], id(1)]);
  centre = "chat";
  expect([list(), lastClosed(chats).session]).toEqual([{}, id(1)]);
  // Started again in a terminal it's there again.
  terminal(1, "idle"); centre = "main";
  expect(list()).toEqual({ all: ["t1"] });
});
const shell = (cwd = "/w/app/src") => { panes = [{ pane: "p1", terminal: "t1", tab: "tab1", title: "", cwd, branch: "main", program: { key: "shell", name: "zsh", shell: true }, focused: true }]; tabs = [{ id: "tab1", name: "1", named: false, active: true, settled: false }]; terminals = [{ address: "t1", argv: ["zsh"], created_ms: Date.now() }]; };
test("a terminal opens where the window is: the folder of the chat, of the terminal, of the new thread", () => {
  expect(store.here()).toEqual({ project: null, folder: "/h", tree: null });
  store.openChat({ chat: "c1", cwd: "/t/fix", project: "/w/app" });
  expect(store.here()).toEqual({ project: "/w/app", folder: "/t/fix", tree: null });
  shell(); store.showTerminals();
  expect(store.here()).toEqual({ project: null, folder: "/w/app/src", tree: null });
  store.openNew({ project: "/w/app", tree: "new", from: "dev" });
  expect(store.here()).toEqual({ project: "/w/app", folder: "/w/app", tree: { from: "dev" } });
  store.startHere();
  // Its worktree is made for that terminal: the next thread doesn't get one more.
  expect([values["kit.do"].row, store.draft().tree]).toEqual([{ project: "/w/app", argv: null, folder: "/w/app", tree: { from: "dev" } }, null]);
});
test("a closed terminal gives its place back to the chat it was opened from", () => {
  chats = [chat(1)];
  press(row("t1")); store.showTerminals(); shell();
  expect([list().all, centre]).toEqual([["Terminal", "t1"], "main"]);
  expect([store.backToChat(chats), centre, store.opened().chat]).toEqual([true, "chat", "c1"]);
  // From one terminal to another: the neighbour takes the place, as in Herdr.
  store.showTerminals(); store.openThread(row("Terminal"));
  expect([store.backToChat(chats), centre]).toEqual([false, "main"]);
  // The chat was closed meanwhile.
  press(row("t1")); store.showTerminals(); chats[0].open = 0;
  expect([store.backToChat(chats), centre]).toEqual([false, "main"]);
});
test("a chat keeps its place when it goes on in a terminal", () => {
  sessions = [session(1), session(2)]; chats = [chat(1), chat(2)]; terminal(1, "working");
  expect([list().all, row("t1").kind]).toEqual([["t2", "t1"], "agent"]);
});
test("a pinned thread that is closed is not pinned any more", async () => {
  sessions = [session(1)]; chats = [chat(1)];
  store.togglePinnedThread(row("t1")); await store.putAway(row("t1"), engine);
  expect([list(), values["kit.pins.threads"]]).toEqual([{}, []]);
});
test("a look kept before threads had places gets one list and keeps the rest", () => {
  values["kit.look"] = { list: "threads", row: "card", icon: "letters", group: "status", high: 0.85 };
  expect(store.look()).toMatchObject({ row: "card", icon: "letters", group: "none", high: 0.85 });
  store.setLook({ group: "status" });
  expect(store.look()).toMatchObject({ row: "card", group: "status" });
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
