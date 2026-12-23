import { expect, test } from "bun:test";
import { ago, buildProjects, buildThreads, limitsOf, matches, folderRows, near, sessionOf, unfolded, kept, neat, sections, hueOf, lastAway, lively, LOOK, LOOKS, lookId } from "../herdr/mods/kit/model.js";
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const now = new Date(2026, 11, 23, 15, 0).getTime(), min = 60_000;
const claude = { key: "claude", name: "Claude Code", agent: true }, zsh = { key: "shell", name: "zsh", shell: true };
const session = (n: number, more = {}) => ({ agent: "claude", session: id(n), title: `t${n}`, project: "/w/app", cwd: "/w/app", updated: now - n * min, ...more });
const space = (tabs: any[], more = {}) => ({ id: "s1", name: "app", folder: "/w/app", machine: null, active: true, tabs, ...more });
const tab = (n: number, more = {}) => ({ id: `tab${n}`, name: String(n), named: false, active: n === 1, settled: false, ...more });
const pane = (n: number, program: any, more = {}) => ({ pane: `p${n}`, terminal: `t${n}`, tab: `tab${n}`, title: "", cwd: "/w/app", program, ...more });
const build = (o: any) => buildThreads({ sessions: [], agents: [], terminals: [], panes: [], spaces: [], pins: [], projectOf: (f: string) => f, ...o });

test("an open session is one row, not a terminal and a past thread", () => {
  const rows = build({
    sessions: [session(1), session(2, { live: { pid: 20, app: "cli", busy: true } }), session(3)],
    terminals: [{ address: "t1", argv: ["claude", "--resume", id(1)] }, { address: "t2", argv: ["zsh"], pid: 9, foreground: { pid: 20, argv: ["claude"] } }],
    panes: [pane(1, claude), pane(2, claude)], spaces: [space([tab(1), tab(2)])],
    agents: [{ pane: "p2", status: "blocked", since: now, title: "x" }],
  });
  expect(rows.map((r: any) => [r.key, r.kind, r.status])).toEqual([[`claude:${id(2)}`, "agent", "blocked"], [`claude:${id(1)}`, "agent", "idle"], [`claude:${id(3)}`, "past", "idle"]]);
});
test("a copy is not taken for the thread it came from", () => {
  expect(sessionOf({ argv: ["claude", "--resume", id(1), "--fork-session"] }, [session(1)], new Set())).toBeNull();
});
test("a new Codex thread is found by folder and start time, once", () => {
  const old = session(1, { agent: "codex", created: 1000 }), fresh = session(2, { agent: "codex", created: 9000 });
  const t = { argv: ["codex", "--no-daemon"], cwd: "/w/app", created_ms: 8000 };
  expect(sessionOf(t, [old, fresh], new Set())).toBe(fresh);
  expect(sessionOf(t, [old, fresh], new Set([id(2)]))).toBeNull();
});
test("a plain terminal keeps a row, a shell beside an agent doesn't", () => {
  const rows = build({ panes: [pane(1, claude), { ...pane(3, zsh), tab: "tab1" }, pane(2, zsh)], spaces: [space([tab(1), tab(2)])] });
  expect(rows.map((r: any) => [r.kind, r.title])).toEqual([["agent", "Новый тред"], ["shell", "Терминал"]]);
});
test("Codex asking to trust a folder is waiting, and its tab's own name is no title", () => {
  const [r] = build({ panes: [pane(1, { key: "codex", name: "Codex", agent: true })], spaces: [space([tab(1, { named: true, name: "Codex" })])],
    terminals: [{ address: "t1", argv: ["codex"], records: { "startup/trust": { state: "blocked" } } }] });
  expect([r.status, r.title]).toEqual(["blocked", "Новый тред"]);
});
test("pins lead in their order, and an old pinned thread doesn't vanish", () => {
  const rows = build({ sessions: [session(1), session(2)], pins: [session(9), session(2)] });
  expect(rows.map((r: any) => [r.title, r.pinned])).toEqual([["t9", true], ["t2", true], ["t1", false]]);
});
test("a thread running in Orca says so", () => {
  const [r] = build({ sessions: [session(1, { live: { pid: 5, app: "orca", busy: true } })] });
  expect([r.status, r.elsewhere, r.kind]).toEqual(["working", "orca", "past"]);
});
test("projects: pinned first, then recent, with the most urgent mark leading", () => {
  const threads = build({ sessions: [session(1, { live: { pid: 1, app: "cli", busy: true } }), session(2, { project: "/w/old", updated: now - 30 * 86_400_000 }), session(3, { project: "/w/lib" })] });
  const l = buildProjects({ threads, pins: ["/w/pin", "/w/lib"], now });
  expect(l.map((p: any) => [p.name, p.pinned, p.marks])).toEqual([["pin", true, []], ["lib", true, []], ["app", false, ["working"]]]);
});
test("projects with one name say where they are", () => {
  const l = buildProjects({ threads: [], pins: ["/a/x/home", "/a/y/home", "/a/app"], now });
  expect(l.map((p: any) => p.hint)).toEqual(["x", "y", null]);
});
test("ages read like speech", () => {
  expect([now - 1000, now - 5 * min, now - 3 * 60 * min, now - 16 * 60 * min, now - 3 * 86_400_000, new Date(2026, 10, 12).getTime()].map((a) => ago(a, now)))
    .toEqual(["сейчас", "5 мин", "3 ч", "вчера", "3 дн", "12 ноя"]);
});
test("search takes words in any order", () => {
  expect([matches({ title: "Починить вход", project: "/w/app" }, "app вход"), matches({ title: "Починить вход", project: "/w/app" }, "выход")]).toEqual([true, false]);
});
test("limits show what's left of the tightest plan window; no data is not zero", () => {
  const w = (name: string, percent: number) => ({ name, percent });
  expect(limitsOf({ windows: [w("5 ч", 21), w("Неделя", 24), w("Fable", 99)] }).left).toBe(76);
  expect([limitsOf({ windows: [w("Неделя", 104)] }).left, limitsOf(null).left]).toEqual([0, null]);
});
test("a busy project unfolds itself until the person folds it", () => {
  const p = { path: "/a", open: true, marks: [] };
  expect([unfolded(p, {}), unfolded(p, { "/a": false }), unfolded({ ...p, open: false }, {})]).toEqual([true, false, false]);
});
test("a long list draws what is on screen and a bit around", () => {
  const h = [10, 10, 30, 10, 10, 10];
  expect([near(h, 0, 20, 0), near(h, 25, 10, 0), near(h, 50, 10, 10), near([], 0, 10, 10)]).toEqual([[0, 2], [2, 3], [2, 5], [0, 0]]);
});

test("changed files make a tree with folders first and single folders joined", () => {
  const files = ["README.md", "src/a/b/x.ts", "src/a/b/y.ts", "docs/z.md", "src/m.ts"].map(path => ({ path }));
  const show = (rows: any[]) => rows.map(r => `${" ".repeat(r.depth)}${r.name}${r.dir ? "/" : ""}`);
  expect(show(folderRows(files))).toEqual(["docs/", " z.md", "src/", " a/b/", "  x.ts", "  y.ts", " m.ts", "README.md"]);
  expect(show(folderRows(files, new Set(["src"])))).toEqual(["docs/", " z.md", "src/", "README.md"]);
});

test("the list is cut by what it wants from the person", () => {
  const now = 1e12, H = 3_600_000, r = (id: string, more = {}) => ({ id, key: id, kind: "past", status: "idle", at: now - H, ...more });
  const all = [r("pin", { pinned: true, status: "working" }), r("ask", { status: "blocked" }), r("ready", { status: "done" }), r("busy", { status: "working" }), r("new"), r("old", { at: now - 30 * H }), r("shell", { kind: "shell", key: null, at: now - 90 * H }), r("here", { at: now - 90 * H, active: true })];
  const ids = (closed = {}) => Object.fromEntries(sections(all, closed, now).map((s: any) => [s.id, s.rows.map((x: any) => x.id)]));
  expect(ids()).toEqual({ pinned: ["pin"], waits: ["ask", "ready"], works: ["busy"], recent: ["new", "shell", "here"], archive: ["old"] });
  // Put away: gone at once, back when something new comes or it works again.
  expect(ids({ new: now, ready: now, busy: now }).archive.sort()).toEqual(["new", "old", "ready"]);
  expect(ids({ new: now - 2 * H }).recent).toContain("new");
  expect(ids({ busy: now }).works).toEqual(["busy"]);
  expect(kept(all, { new: now }).some((x: any) => x.id === "new")).toBe(false);
});
test("the list is cut by time or not at all, and the archive waits as long as asked", () => {
  const now = new Date(2026, 11, 23, 15).getTime(), H = 3_600_000, r = (id: string, h: number, more = {}) => ({ id, key: id, kind: "past", status: "idle", at: now - h * H, ...more });
  const all = [r("ask", 50, { status: "blocked" }), r("noon", 3), r("eve", 20), r("mon", 60), r("old", 300)];
  const ids = (how: any, closed = {}) => Object.fromEntries(sections(all, closed, now, how).map((s: any) => [s.id, s.rows.map((x: any) => x.id)]));
  expect(ids({ group: "time", keep: 0 })).toEqual({ today: ["noon"], yesterday: ["eve"], week: ["ask", "mon"], older: ["old"] });
  expect(ids({ group: "none", keep: 7 })).toEqual({ all: ["noon", "eve", "ask", "mon"], archive: ["old"] });
  expect(ids({ group: "none", keep: 0 }, { eve: now }).archive).toEqual(["eve"]);
  expect(ids({ keep: 0, held: "noon" }).waits.sort()).toEqual(["ask", "noon"]);
  // The one put away last comes back first.
  expect(lastAway(all, { eve: now - 5, mon: now, noon: now - 9 * H })?.id).toBe("mon");
  expect(lastAway(all, {})).toBe(null);
});
test("every starting look is known by its choices", () => {
  expect(LOOKS.map(({ id, name, ...x }) => lookId({ ...LOOK, scale: 1.2, keep: 7, ...x }))).toEqual(LOOKS.map(x => x.id));
  expect([lookId(LOOK), lookId({ ...LOOK, icon: "none" })]).toEqual(["herdr", null]);
});
test("the lower part has only what goes on", () => {
  const r = (id: string, more = {}) => ({ id, key: id, kind: "past", status: "idle", at: 1e12, ...more });
  const all = [r("old"), r("busy", { status: "working" }), r("ask", { status: "blocked" }), r("term", { kind: "agent" }), r("pin", { pinned: true }), r("here", { active: true }), r("seen"), r("gone", { pinned: true })];
  expect(lively(all, { gone: 1e12 }, "seen").map((x: any) => x.id)).toEqual(["busy", "ask", "term", "pin", "here", "seen"]);
});
test("a project has its own colour and a title no noise", () => {
  expect(hueOf("/x/shop")).toBe(hueOf("/y/shop"));
  expect(["[Image #1] Какой-то", "https://t.me/data/1", "[Image #2]"].map(neat)).toEqual(["Какой-то", "t.me/data/1", "Картинка"]);
});
