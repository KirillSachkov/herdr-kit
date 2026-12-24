import { expect, test } from "bun:test";
import { ago, badges, buildProjects, checkouts, buildThreads, limitsOf, matches, folderRows, near, sessionOf, unfolded, kept, neat, sections, hueOf, lastAway, lively, LOOK, LOOKS, lookId, nextUp, ownOnly, saying, tally } from "../herdr/mods/kit/model.js";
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
test("the person's own list of projects keeps its order and leaves the rest out", () => {
  const threads = build({ sessions: [session(1, { project: "/w/stray", live: { pid: 1, app: "cli", busy: true } }), session(2, { project: "/w/quiet" }), session(3, { project: "/w/b" })] });
  const names = (o: any) => buildProjects({ threads, pins: ["/w/home"], extra: ["/w/home", "/w/z", "/w/b"], now, mine: true, ...o }).map((p: any) => p.name);
  expect([names({}), names({ strays: true })]).toEqual([["home", "z", "b"], ["home", "z", "b", "stray"]]);
  // Nothing in it yet: the recent ones.
  expect(names({ pins: [], extra: [] }).sort()).toEqual(["b", "quiet", "stray"]);
});
test("letters and colours tell projects apart", () => {
  const own = ["/w/home", "/w/app-products", "/w/simple-posts", "/w/blue-stage", "/w/vector-kit", "/w/app-notes-bot", "/w/style-list"], b = badges(own, [...own, "/w/app-platform", "/w/app-studio"]);
  expect([...b.values()].map((x: any) => x.text)).toEqual(["HO", "PR", "SP", "BS", "VK", "AN", "SL", "PL", "AS"]);
  expect(new Set(own.map(p => b.get(p).hue)).size).toBe(own.length);
  expect([...badges([], ["/a/home", "/b/home"]).values()].map((x: any) => x.text)).toEqual(["HO", "HO"]);
});
test("a project shows its main checkout and the worktrees with something going on", () => {
  const r = (id: string, cwd: string, more = {}) => ({ id, cwd, kind: "past", status: "idle", ...more });
  const rows = [r("busy", "/t/fix/src", { status: "working" }), r("old", "/t/gone", { branch: "gone" }), r("term", "/w/app", { kind: "agent" }), r("quiet", "/w/app", { branch: "dev" })];
  const show = (l: any[]) => l.map(c => [c.path, c.main, c.branch, c.rows.map((x: any) => x.id)]);
  expect(show(checkouts("/w/app", rows, (d: string) => d === "/t/fix/src" ? "/t/fix" : null, { trees: [{ path: "/w/app", branch: "main" }, { path: "/t/fix", branch: "fix" }] }))).toEqual([["/w/app", true, "main", ["term"]], ["/t/fix", false, "fix", ["busy"]]]);
  expect(show(checkouts("/w/app", [rows[3]], () => null, null))).toEqual([["/w/app", true, "dev", []]]);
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
  expect(ids()).toEqual({ pinned: ["pin"], waits: ["ask"], check: ["ready"], works: ["busy"], recent: ["new", "shell", "here"], archive: ["old"] });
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
  expect(ids({ keep: 0, held: "noon" })).toMatchObject({ waits: ["ask"], check: ["noon"] });
  // The one put away last comes back first.
  expect(lastAway(all, { eve: now - 5, mon: now, noon: now - 9 * H })?.id).toBe("mon");
  expect(lastAway(all, {})).toBe(null);
});
test("every starting look is known by its choices", () => {
  expect(LOOKS.map(({ id, name, about, ...x }) => lookId({ ...LOOK, scale: 1.2, keep: 7, ...x }))).toEqual(LOOKS.map(x => x.id));
  expect([lookId(LOOK), lookId({ ...LOOK, icon: "none" })]).toEqual(["focus", null]);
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

const chat = (n: number, more = {}) => ({ id: `c${n}`, agent: "claude", session: id(n), title: `t${n}`, status: "idle", seen: true, live: false, updated: now - n * min, end: "ok", line: "", project: "/w/app", cwd: "/w/app", ...more });
test("a finished thread waits for the person's word, whatever was opened", () => {
  const sessions = [1, 2, 3, 4, 5, 6].map(n => session(n)), at = (more = {}) => ({ since: now - 60 * min, at: {}, ...more });
  const chats = [chat(1, { seen: false, line: "Готов отчёт" }), chat(2), chat(3, { end: "stopped" }), chat(4, { end: "error", line: "Лимит" }), chat(5, { updated: 0 })];
  const show = (o: any) => Object.fromEntries(build({ sessions, chats, ...o }).map((r: any) => [r.title, [r.status, r.fresh]]));
  expect(show({ review: at() })).toEqual({ t1: ["done", true], t2: ["done", false], t3: ["idle", false], t4: ["failed", false], t5: ["idle", false], t6: ["idle", false] });
  // Checked; finished before anybody kept count; the same answered again.
  expect(show({ review: at({ at: { [`claude:${id(1)}`]: now, [`claude:${id(2)}`]: now - 5 * min } }) })).toMatchObject({ t1: ["idle", true], t2: ["done", false] });
  expect(show({ review: at({ since: now }) }).t2[0]).toBe("idle");
  // Without a review one that was opened is done with.
  expect(show({})).toMatchObject({ t1: ["done", true], t2: ["idle", false], t4: ["idle", false] });
});
test("an agent in a terminal is to be checked once it has worked", () => {
  const o = (since: number, at = {}) => ({ sessions: [session(1)], terminals: [{ address: "t1", argv: ["claude", "--resume", id(1)], created_ms: now - 20 * min }], panes: [pane(1, claude)], spaces: [space([tab(1)])],
    agents: [{ pane: "p1", status: "idle", since, title: "x" }], review: { since: now - 60 * min, at } });
  const st = (x: any) => build(x)[0].status;
  expect([st(o(now)), st(o(now, { [`claude:${id(1)}`]: now })), st({ ...o(now - 20 * min), sessions: [session(30)].map(s => ({ ...s, session: id(1) })) })]).toEqual(["done", "idle", "idle"]);
});
test("other programs' threads can be left out", () => {
  const rows = build({ sessions: [session(1), session(2), session(3), session(4), session(5, { live: { pid: 1, app: "orca", busy: true } })], chats: [chat(1), chat(2, { updated: 0 })], mine: { [`claude:${id(3)}`]: 1 }, pins: [session(4)] });
  expect(ownOnly(rows).map((r: any) => r.title).sort()).toEqual(["t1", "t3", "t4"]);
});
test("a row says what goes on, a folded project how many of each", () => {
  const rows = build({ sessions: [session(1), session(2)], chats: [chat(1, { status: "working", live: true, line: "Чтение a.rs" }), chat(2, { status: "blocked", live: true })] });
  expect(rows.map(saying)).toEqual(["Ждёт ответа", "Чтение a.rs"]);
  expect(saying({ status: "idle", line: "x" })).toBe(null);
  expect(tally(["working", "done", "blocked", "done"])).toEqual([["blocked", 1], ["done", 2], ["working", 1]]);
});
test("the next one that wants the person", () => {
  const r = (key: string, status: string, more = {}) => ({ id: key, key, status, at: 5, fresh: false, active: false, ...more });
  const next = (...l: any[]) => nextUp(l, { gone: 1e12 })?.id ?? null;
  expect(next(r("w", "working"), r("seen", "done"), r("new", "done", { fresh: true }), r("ask", "blocked"))).toBe("ask");
  expect(next(r("a", "done", { active: true }), r("b", "done"), r("new", "done", { fresh: true }))).toBe("new");
  // Pressed again and again it comes to each of them.
  const seen: any[] = []; let on = "a";
  for (let i = 0; i < 4; i++) { on = next(...["a", "b", "c"].map(k => r(k, "blocked", { active: k === on })), r("d", "done")); seen.push(on); }
  expect(seen).toEqual(["b", "c", "a", "b"]);
  expect([next(r("a", "done", { active: true }), r("b", "done")), next(r("a", "done"), r("b", "done", { active: true })), next(r("a", "done", { active: true })), next(r("gone", "blocked"))]).toEqual(["b", "a", null, null]);
});
