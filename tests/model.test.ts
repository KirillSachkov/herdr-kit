import { releaseForTerminal } from "../herdr/mods/kit/where.js";
import { expect, test } from "bun:test";
import { feedMenu, transfers, captionMode, ago, heir, step, badges, busy, buildProjects, checkouts, buildThreads, limitsOf, nextReset, weekOf, matches, folderRows, guestsOf, near, sessionOf, unfolded, neat, only, whereOf, base, sections, turned, usedOf, hueOf, lively, LOOK, LOOKS, lookId, loudest, nextUp, saying, tally, UNREAD } from "../herdr/mods/kit/model.js";
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const now = new Date(2026, 11, 23, 15, 0).getTime(), min = 60_000;
const claude = { key: "claude", name: "Claude Code", agent: true }, zsh = { key: "shell", name: "zsh", shell: true };
const session = (n: number, more = {}) => ({ agent: "claude", session: id(n), title: `t${n}`, project: "/w/app", cwd: "/w/app", updated: now - n * min, ...more });
const space = (tabs: any[], more = {}) => ({ id: "s1", name: "app", folder: "/w/app", machine: null, active: true, tabs, ...more });
const tab = (n: number, more = {}) => ({ id: `tab${n}`, name: String(n), named: false, active: n === 1, settled: false, ...more });
const pane = (n: number, program: any, more = {}) => ({ pane: `p${n}`, terminal: `t${n}`, tab: `tab${n}`, title: "", cwd: "/w/app", program, ...more });
const build = (o: any) => buildThreads({ sessions: [], agents: [], terminals: [], panes: [], spaces: [], pins: [], projectOf: (f: string) => f, ...o });

test("the feed menu uses the active chat and offers the text under the pointer first", () => {
  const thread = { kind: "past", active: true, chat: "shop", session: id(1), status: "idle" };
  const rows = [{ ...thread, kind: "agent" }, { ...thread, chat: "site", active: false }, thread];
  expect(feedMenu(rows, "site")).toBeNull();
  expect(feedMenu(rows, "new")).toBeNull();
  expect(feedMenu(rows, "shop")).toEqual({ thread, copies: [] });
  const menu = feedMenu(rows, "shop", { selection: "one", message: "one two", code: "x()" });
  expect(menu?.copies).toEqual([["Copy selection", "one"], ["Copy code", "x()"], ["Copy message", "one two"]]);
  expect(menu?.thread).toBe(thread);
  thread.status = "working";
  expect(transfers(feedMenu(rows, "shop")?.thread)).toEqual(["report", "start"]);
});

test("an open session is one row, not a terminal and a past thread", () => {
  const rows = build({
    sessions: [session(1), session(2, { live: { pid: 20, app: "cli", busy: true } }), session(3)],
    terminals: [{ address: "t1", argv: ["claude", "--resume", id(1)] }, { address: "t2", argv: ["zsh"], pid: 9, foreground: { pid: 20, argv: ["claude"] } }],
    panes: [pane(1, claude), pane(2, claude)], spaces: [space([tab(1), tab(2)])],
    agents: [{ pane: "p2", status: "blocked", since: now, title: "x" }], every: true,
  });
  expect(rows.map((r: any) => [r.key, r.kind, r.status])).toEqual([[`claude:${id(2)}`, "agent", "blocked"], [`claude:${id(1)}`, "agent", "idle"], [`claude:${id(3)}`, "past", "idle"]]);
});
test("a copy is not taken for the thread it came from", () => {
  expect(sessionOf({ argv: ["claude", "--resume", id(1), "--fork-session"] }, [session(1)], new Set())).toBeNull();
});
test("a session of any agent is known by its number in the command", () => {
  const s = { agent: "opencode", session: "ses_d56797f34ffe" };
  expect(sessionOf({ argv: ["opencode", "--session", s.session] }, [s], new Set())).toBe(s);
  expect(sessionOf({ argv: ["copilot", `--resume=${s.session}`] }, [s], new Set())).toBe(s);
  expect(sessionOf({ argv: ["opencode"] }, [s], new Set())).toBeNull();
});
test("a new Codex thread is found by folder and start time, once", () => {
  const old = session(1, { agent: "codex", created: 1000 }), fresh = session(2, { agent: "codex", created: 9000 });
  const t = { argv: ["codex", "--no-daemon"], cwd: "/w/app", created_ms: 8000 };
  expect(sessionOf(t, [old, fresh], new Set())).toBe(fresh);
  expect(sessionOf(t, [old, fresh], new Set([id(2)]))).toBeNull();
});
test("a plain terminal keeps a row, a shell beside an agent doesn't", () => {
  const rows = build({ panes: [pane(1, claude), { ...pane(3, zsh), tab: "tab1" }, pane(2, zsh)], spaces: [space([tab(1), tab(2)])] });
  expect(rows.map((r: any) => [r.kind, r.title])).toEqual([["agent", "New thread"], ["shell", "Terminal"]]);
});
test("a terminal says where it has gone and on which branch", () => {
  const at = (cwd: string) => { const [r] = build({ panes: [pane(1, zsh, { cwd, branch: "fix" })], spaces: [space([tab(1)])], projectOf: () => "/w/app" }); return [whereOf(r), r.branch]; };
  expect([at("/w/app"), at("/w/app/src"), at("/w/app/src/a/kit"), at("/t/app-fix")]).toEqual([["app", "fix"], ["app/src", "fix"], ["app/…/kit", "fix"], ["app", "fix"]]);
  // The thread of an agent belongs to its project, wherever in it it works.
  expect(whereOf({ kind: "past", project: "/w/app", cwd: "/w/app/src" })).toBe("app");
  expect(["/Users/ann", "/home/ann/", "/root", "/Users/ann/shop", "/"].map(base)).toEqual(["~", "~", "~", "shop", "/"]);
});
test("Codex asking to trust a folder is waiting, and its tab's own name is no title", () => {
  const [r] = build({ panes: [pane(1, { key: "codex", name: "Codex", agent: true })], spaces: [space([tab(1, { named: true, name: "Codex" })])],
    terminals: [{ address: "t1", argv: ["codex"], records: { "startup/trust": { state: "blocked" } } }] });
  expect([r.status, r.title]).toEqual(["blocked", "New thread"]);
});
test("pins lead in their order, and an old pinned thread doesn't vanish", () => {
  const rows = build({ sessions: [session(1), session(2)], pins: [session(9), session(2)], every: true });
  expect(rows.map((r: any) => [r.title, r.pinned])).toEqual([["t9", true], ["t2", true], ["t1", false]]);
});
test("a thread running in Orca says so", () => {
  const [r] = build({ sessions: [session(1, { live: { pid: 5, app: "orca", busy: true } })], every: true });
  expect([r.status, r.elsewhere, r.kind]).toEqual(["working", "orca", "past"]);
});
test("a quiet thread with work in the background says so, and calls for nobody", () => {
  const chat = (more = {}) => ({ id: "c", agent: "claude", session: id(1), project: "/w/app", cwd: "/w/app", status: "idle", updated: now - min, end: "ok", open: 1, going: "Wait for the tests", ...more });
  const row = (c: any, at = {}) => build({ sessions: [session(1)], chats: [c], visits: { since: 0, at } })[0], seen = { [`claude:${id(1)}`]: now };
  const [fresh, waits, works] = [row(chat()), row(chat(), seen), row(chat({ status: "working" }), seen)];
  expect([fresh, waits, works, row(chat({ going: null }), seen)].map(r => r.status)).toEqual(["done", "waiting", "working", "idle"]);
  expect([saying(waits), nextUp([waits]), busy(waits)]).toEqual(["Wait for the tests", null, false]);
  expect([sections([waits], now, { group: "status" })[0].id, lively([waits]).length, tally([waits.status])]).toEqual(["works", 1, [["waiting", 1]]]);
  // Just read, it stays among the finished ones, where it was pressed.
  expect(sections([waits], now, { group: "status", held: { id: waits.id, status: "done" } })[0].id).toBe("check");
});
test("projects: pinned first, then recent, with the most urgent mark leading", () => {
  const threads = build({ sessions: [session(1, { live: { pid: 1, app: "cli", busy: true } }), session(2, { project: "/w/old", updated: now - 30 * 86_400_000 }), session(3, { project: "/w/lib" })], every: true });
  const l = buildProjects({ threads, pins: ["/w/pin", "/w/lib"], now });
  expect(l.map((p: any) => [p.name, p.pinned, p.marks])).toEqual([["pin", true, []], ["lib", true, []], ["app", false, ["working"]]]);
});
test("the person's own list of projects keeps its order and leaves the rest out", () => {
  const threads = build({ sessions: [session(1, { project: "/w/stray", live: { pid: 1, app: "cli", busy: true } }), session(2, { project: "/w/quiet" }), session(3, { project: "/w/b" })], every: true }).filter((r: any) => r.project !== "/w/quiet");
  const names = (o: any) => buildProjects({ threads, used: [session(2, { project: "/w/quiet" })], pins: ["/w/home"], extra: ["/w/home", "/w/z", "/w/b"], now, mine: true, ...o }).map((p: any) => p.name);
  expect([names({}), names({ strays: true })]).toEqual([["home", "z", "b"], ["home", "z", "b", "stray"]]);
  // Taken out: gone wherever somebody works, but where its threads have no other place it shows while they go on.
  expect([names({ hidden: ["/w/z"] }), names({ mine: false, hidden: ["/w/stray", "/w/quiet"] }), names({ hidden: ["/w/stray"], strays: true }), names({ mine: false, hidden: ["/w/stray", "/w/quiet"], strays: true })]).toEqual([["home", "b"], ["home", "b", "z"], ["home", "z", "b", "stray"], ["home", "b", "z", "stray"]]);
  const one = turned({ added: ["/a"], hidden: ["/b"] }, "/b", true);
  expect([one, turned(one, "/a", false), turned(one, "/a", true)]).toEqual([{ added: ["/a", "/b"], hidden: [] }, { added: ["/b"], hidden: ["/a"] }, one]);
  // Nothing in it yet: the recent ones.
  expect(names({ pins: [], extra: [] }).sort()).toEqual(["b", "quiet", "stray"]);
});
test("letters and colours tell projects apart", () => {
  const own = ["/w/home", "/w/app-products", "/w/simple-posts", "/w/blue-stage", "/w/vector-kit", "/w/app-notes-bot", "/w/style-list"], b = badges(own, [...own, "/w/app-platform", "/w/app-studio"]);
  expect([...b.values()].map((x: any) => x.text)).toEqual(["HO", "PR", "SP", "BS", "VK", "AN", "SL", "PL", "AS"]);
  expect(new Set(own.map(p => b.get(p).hue)).size).toBe(own.length);
  expect([...badges([], ["/a/home", "/b/home"]).values()].map((x: any) => x.text)).toEqual(["HO", "HO"]);
});
test("a project shows its main checkout and the worktrees with open threads", () => {
  const r = (id: string, cwd: string, more = {}) => ({ id, cwd, kind: "past", status: "idle", ...more });
  const rows = [r("busy", "/t/fix/src", { status: "working" }), r("term", "/w/app", { kind: "agent" }), r("quiet", "/w/app", { branch: "dev" })];
  const show = (l: any[]) => l.map(c => [c.path, c.main, c.branch, c.rows.map((x: any) => x.id)]);
  expect(show(checkouts("/w/app", rows, (d: string) => d === "/t/fix/src" ? "/t/fix" : null, { trees: [{ path: "/w/app", branch: "main" }, { path: "/t/fix", branch: "fix" }] }))).toEqual([["/w/app", true, "main", ["term", "quiet"]], ["/t/fix", false, "fix", ["busy"]]]);
  expect(show(checkouts("/w/app", [rows[2]], () => null, null))).toEqual([["/w/app", true, "dev", ["quiet"]]]);
});
test("projects with one name say where they are", () => {
  const l = buildProjects({ threads: [], pins: ["/a/x/home", "/a/y/home", "/a/app"], now });
  expect(l.map((p: any) => p.hint)).toEqual(["x", "y", null]);
});
test("ages read like speech", () => {
  expect([now - 1000, now - 5 * min, now - 3 * 60 * min, now - 16 * 60 * min, now - 3 * 86_400_000, new Date(2026, 10, 12).getTime()].map((a) => ago(a, now)))
    .toEqual(["now", "5m", "3h", "yesterday", "3d", "12 Nov"]);
});
test("search takes words in any order", () => {
  expect([matches({ title: "Починить вход", project: "/w/app" }, "app вход"), matches({ title: "Починить вход", project: "/w/app" }, "выход")]).toEqual([true, false]);
});
test("limits show what's left of the tightest plan window; no data is not zero", () => {
  const w = (name: string, percent: number) => ({ name, percent, plan: name !== "Fable" });
  expect(limitsOf({ windows: [w("5h", 21), w("Week", 24), w("Fable", 99)] }).left).toBe(76);
  expect([limitsOf({ windows: [w("Week", 104)] }).left, limitsOf(null).left]).toEqual([0, null]);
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

test("the list is cut by what it wants from the person, by time or not at all", () => {
  const now = new Date(2026, 11, 23, 15).getTime(), H = 3_600_000, r = (id: string, h: number, more = {}) => ({ id, key: id, kind: "past", status: "idle", at: now - h * H, ...more });
  const all = [r("pin", 1, { pinned: true, status: "working" }), r("busy", 1, { status: "working" }), r("old", 300), r("ask", 50, { status: "blocked" }), r("broke", 1, { status: "failed" }), r("ready", 1, { status: "done" }), r("eve", 20), r("child", 1, { under: "old", status: "blocked" })];
  const ids = (how: any) => Object.fromEntries(sections(all, now, how).map((s: any) => [s.id, s.rows.map((x: any) => x.id)]));
  // In one piece each one stays where it is; a child is under its parent, wherever that one stands.
  expect(ids({})).toEqual({ pinned: ["pin"], all: ["busy", "old", "ask", "broke", "ready", "eve"] });
  expect(ids({ group: "status" })).toEqual({ pinned: ["pin"], waits: ["ask", "broke"], check: ["ready"], works: ["busy"], recent: ["eve", "old"] });
  expect(ids({ group: "time" })).toEqual({ pinned: ["pin"], today: ["busy", "broke", "ready"], yesterday: ["eve"], week: ["ask"], older: ["old"] });
  // Just opened, it has nothing more to say and stays where it was; at work it moves on.
  expect(ids({ group: "status", held: { id: "eve", status: "failed" } }).waits).toEqual(["ask", "broke", "eve"]);
  expect(ids({ group: "status", held: { id: "busy", status: "done" } }).works).toEqual(["busy"]);
});
test("every starting look is known by its choices", () => {
  expect(LOOKS.map(({ id, name, about, ...x }) => lookId({ ...LOOK, scale: 1.2, ...x }))).toEqual(LOOKS.map(x => x.id));
  expect([lookId(LOOK), lookId({ ...LOOK, icon: "none" })]).toEqual(["t3", null]);
});
test("the lower part has only what goes on", () => {
  const r = (id: string, more = {}) => ({ id, key: id, kind: "past", status: "idle", at: 1e12, ...more });
  const all = [r("old"), r("busy", { status: "working" }), r("ask", { status: "blocked" }), r("term", { kind: "agent" }), r("pin", { pinned: true }), r("here", { active: true }), r("seen"), r("family", { kids: [r("kid", { status: "blocked" })] })];
  expect(lively(all, { id: "seen", status: "done" }).map((x: any) => x.id)).toEqual(["busy", "ask", "term", "pin", "here", "seen", "family"]);
});
test("a project has its own colour and a title no noise", () => {
  expect(hueOf("/x/shop")).toBe(hueOf("/y/shop"));
  expect(["[Image #1] Какой-то", "https://t.me/data/1", "[Image #2]"].map(neat)).toEqual(["Какой-то", "t.me/data/1", "Picture"]);
});

const chat = (n: number, more = {}) => ({ id: `c${n}`, agent: "claude", session: id(n), title: `t${n}`, status: "idle", fork: false, live: false, updated: now - n * min, end: "ok", line: "", project: "/w/app", cwd: "/w/app", open: 100 - n, closed: 0, parent: null, ...more });
test("a finished thread is news until the person has been there", () => {
  const sessions = [1, 2, 3, 4, 5, 6].map(n => session(n)), key = (n: number) => `claude:${id(n)}`;
  const chats = [chat(1), chat(2, { end: "stopped" }), chat(3, { end: "error", line: "Лимит" }), chat(4, { updated: 0 }), chat(5, { end: "" })];
  const show = (at = {}, since = now - 60 * min) => Object.fromEntries(build({ sessions, chats, every: true, visits: { since, at } }).map((r: any) => [r.title, r.status]));
  // Closed: nobody waits for it.
  expect(build({ chats: [chat(1, { open: 0 })], every: true, visits: { since: 0, at: {} } })[0].status).toBe("idle");
  // Stopped by hand, only looked at, never ended, or of another program: no news.
  expect(show()).toEqual({ t1: "done", t2: "idle", t3: "failed", t4: "idle", t5: "idle", t6: "idle" });
  expect(show({ [key(1)]: now, [key(3)]: now })).toMatchObject({ t1: "idle", t3: "idle" });
  // Been there before the last answer; everything before the first start; marked unread by hand.
  expect([show({ [key(1)]: now - 5 * min }).t1, show({}, now).t1, show({ [key(6)]: UNREAD }).t6]).toEqual(["done", "idle", "done"]);
});
test("a terminal's state is Herdr's to tell", () => {
  const o = (status: string, at = {}) => ({ sessions: [session(1)], terminals: [{ address: "t1", argv: ["claude", "--resume", id(1)], created_ms: 7 }], panes: [pane(1, claude)], spaces: [space([tab(1)])], chats: [chat(1)], visits: { since: 0, at }, agents: [{ pane: "p1", status, since: now, title: "x" }] });
  expect(["idle", "done", "working", "blocked"].map(s => build(o(s))[0].status)).toEqual(["idle", "done", "working", "blocked"]);
  expect([build(o("idle", { [`claude:${id(1)}`]: UNREAD }))[0].status, build(o("idle"))[0].order]).toEqual(["done", 99]);
});
test("a chat without a session on disk is one thread, and an empty one is there only while it's needed", () => {
  const one = (c: any, more = {}) => build({ chats: [c], ...more }).map((r: any) => [r.id, r.key, r.chat, Boolean(r.blank), r.active]);
  const copy = chat(1, { session: null, fork: true, updated: 0 });
  expect(one(copy)).toEqual([]);
  expect(one(copy, { opened: { chat: "c1" } })).toEqual([["chat:c1", "chat:c1", "c1", true, true]]);
  expect(one(copy, { drafts: ["c1"] })).toEqual([["chat:c1", "chat:c1", "c1", true, false]]);
  // Claude Code names the session before there is one.
  expect(one({ ...copy, session: id(1) }, { opened: { chat: "c1" } })).toEqual([["chat:c1", `claude:${id(1)}`, "c1", true, true]]);
  expect(one({ ...copy, updated: now, status: "working" })).toEqual([["chat:c1", "chat:c1", "c1", false, false]]);
  // An old thread that was only opened is no copy.
  expect([one(chat(1, { updated: 0 }))[0][3], one(chat(1, { updated: 0, open: 0 })), one(chat(1, { open: 0 })), one(chat(1, { open: 0 }), { every: true }).length]).toEqual([false, [], [], 1]);
});
test("children stand under their parent, the first one first, and only their question is news", () => {
  const rows = build({ chats: [chat(1), chat(2, { parent: "c1", open: 5 }), chat(3, { parent: "c1", open: 4, status: "blocked" }), chat(4, { parent: "gone" }), chat(5, { parent: "c1", open: 0 })], visits: { since: 0, at: {} } }), of = (t: string) => rows.find((r: any) => r.title === t);
  expect([of("t1").kids.map((r: any) => r.title), of("t2").under, of("t4").under, of("t5")]).toEqual([["t3", "t2"], of("t1").id, undefined, undefined]);
  // It has answered: its parent knows, and tells the person.
  expect([of("t2").status, of("t1").status, loudest(of("t1")), loudest(of("t4"))]).toEqual(["idle", "done", "blocked", "idle"]);
  expect(nextUp(rows).title).toBe("t3");
  // One that gave its work over has nothing more to say; asked again later it has.
  const old = (updated: number) => build({ chats: [chat(1, { updated }), chat(2, { from: "c1", handoff: true, open: now })], visits: { since: 0, at: {} } }).find((r: any) => r.chat === "c1").status;
  expect([old(now + 5000), old(now + 10 * min)]).toEqual(["idle", "done"]);
  // Pinned it stands on its own.
  expect(build({ chats: [chat(1), chat(2, { parent: "c1" })], pins: [session(2)] }).map((r: any) => [r.title, r.under])).toEqual([["t2", undefined], ["t1", undefined]]);
});
test("a row says what goes on, a folded project how many of each", () => {
  const rows = build({ chats: [chat(1, { status: "working", live: true, line: "Чтение a.rs" }), chat(2, { status: "blocked", live: true })] });
  // That it works or waits the mark tells: words are the agent's own.
  expect(rows.map(saying)).toEqual([null, null]);
  expect([{ status: "blocked", line: "Какой?" }, { status: "done", line: "Готов отчёт" }, { status: "working", line: "x" }, { status: "idle", line: "x" }].map(saying)).toEqual(["Какой?", "Готов отчёт", null, null]);
  expect(tally(["working", "done", "blocked", "done"])).toEqual([["blocked", 1], ["done", 2], ["working", 1]]);
});
test("the next one that wants the person", () => {
  const r = (key: string, status: string, more = {}) => ({ id: key, key, kind: "past", status, at: 5, active: false, ...more });
  const next = (...l: any[]) => nextUp(l)?.id ?? null;
  expect(next(r("w", "working"), r("new", "done"), r("ask", "blocked"), r("broke", "failed"))).toBe("ask");
  // Pressed again and again it comes to each of them.
  const seen: any[] = []; let on = "a";
  for (let i = 0; i < 4; i++) { on = next(...["a", "b", "c"].map(k => r(k, "blocked", { active: k === on })), r("w", "working")); seen.push(on); }
  expect(seen).toEqual(["b", "c", "a", "b"]);
  expect([next(r("a", "idle", { active: true }), r("b", "done")), next(r("a", "done", { active: true }))]).toEqual(["b", null]);
});
test("the name the person gave a thread stays when it goes on in a terminal", () => {
  const at = (named: boolean) => build({ sessions: [session(1)], chats: [{ id: "c1", session: id(1), agent: "claude", title: "Моё имя", named, status: "idle", updated: 1 }], terminals: [{ address: "t1", argv: ["claude", "--resume", id(1)] }], panes: [pane(1, claude)], spaces: [space([tab(1)])] })[0];
  expect([at(true).title, at(false).title, at(true).chat]).toEqual(["Моё имя", "t1", "c1"]);
});
test("an agent of ours in the middle of something is stopped before it goes on elsewhere", () => {
  expect([busy({ status: "working" }), busy({ status: "blocked" }), busy({ status: "done" }), busy({ status: "working", elsewhere: "orca" })]).toEqual([true, true, false, false]);
});
test("a chat that had several agents is one thread by the name of its first session", () => {
  const legs = [{ agent: "claude", session: id(1), theirs: false }], c = chat(1, { agent: "codex", session: id(2), root: `claude:${id(1)}`, legs });
  const [r, ...more] = build({ sessions: [session(1), session(2, { agent: "codex" })], chats: [c], pins: [session(1)], every: true });
  expect([more.length, r.key, r.agent, r.session, r.pinned, r.had]).toEqual([0, `claude:${id(1)}`, "codex", id(2), true, [id(1)]]);
  // A copy's first part is another thread's session, and that one stays in the search.
  expect(build({ sessions: [session(1), session(2, { agent: "codex" })], chats: [{ ...c, root: `codex:${id(2)}`, legs: [{ ...legs[0], theirs: true }] }], every: true }).map((r: any) => r.key).sort()).toEqual([`claude:${id(1)}`, `codex:${id(2)}`]);
});
test("next and previous go around the list, and a closed thread leaves its place to a neighbour", () => {
  const kid = { id: "k" }, l: any[] = [{ id: "a", kids: [kid] }, kid, { id: "b" }, { id: "c" }], to = (id: string | null, by: number) => step(l, id, by)?.id;
  expect([to("a", 1), to("c", 1), to("a", -1), to(null, 1), to(null, -1), step([], "a", 1)]).toEqual(["k", "a", "c", "a", "c", null]);
  expect([heir(l, l[0])?.id, heir(l, l[2])?.id, heir(l, l[3])?.id, heir([l[2]], l[2]), heir(l, { id: "z" })]).toEqual(["b", "c", "b", null, null]);
});
test("a text from outside takes one line", () => {
  expect(["cd shop; python3 - <<'E'\nimport json\nE", "\n one \r\n", "one", null].map(only)).toEqual(["cd shop; python3 - <<'E' …", "one", "one", ""]);
  expect(neat("[Image #1]\nLook\nhere")).toBe("Look …");
});

test("the buttons of the window leave room for the title and never duplicate system controls", () => {
  const w = { platform: "windows", buttons: true, fullscreen: false };
  expect(captionMode(w, 730)).toBe("full");
  expect(captionMode({ ...w, maximized: true }, 1200)).toBe("full");
  expect(captionMode(w, 480)).toBe("compact");
  expect(captionMode({ ...w, buttons: false }, 480)).toBeNull();
  expect(captionMode({ ...w, fullscreen: true }, 1200)).toBeNull();
  expect(captionMode({ ...w, platform: "linux" }, 1200)).toBe("full");
  for (const platform of ["linux", "macos"]) expect(captionMode({ ...w, platform, buttons: false }, 480)).toBeNull();
  expect(captionMode(null, 480)).toBeNull();
});

test("of many sessions a drawing asks only for their projects, with the latest day of each", () => {
  const all = [session(3), session(1, { project: "/w/site" }), session(2)];
  expect(usedOf(all)).toEqual([{ project: "/w/app", updated: now - 2 * min }, { project: "/w/site", updated: now - min }]);
  expect(usedOf(all)).toBe(usedOf(all));
  const names = (used: any) => buildProjects({ threads: [], used, pins: [], now }).map((p: any) => [p.path, p.at]);
  expect(names(usedOf(all))).toEqual(names(all));
});

test("a tab of another mod has its name in the language of the window", () => {
  const tab = (id: string, tab: any, mod = id) => ({ id, content: { mod, props: { tab } } });
  const panel = { children: [{ id: "files", content: { mod: "kit", props: { view: "files" } } }, tab("notes", { title: { en: "Notes", ru: "Zametki" }, icon: "mods/notes/n.svg", width: 380 }), tab("plain", { title: "Plain" }), tab("bare", {}), tab("own", { title: "x" }, "kit"), { id: "side", children: [] }] };
  expect(guestsOf(panel, "ru")).toEqual([{ id: "notes", title: "Zametki", icon: "mods/notes/n.svg", width: 380 }, { id: "plain", title: "Plain", icon: "mods/workspace-chrome/layers.svg", width: 420 }, { id: "bare", title: "bare", icon: "mods/workspace-chrome/layers.svg", width: 420 }]);
  expect([guestsOf(panel, "en")[0].title, guestsOf(null, "en")]).toEqual(["Notes", []]);
});

test("the week starts six local midnights ago and ends tomorrow", () => {
  const days = weekOf(new Date(2026, 0, 3, 10).getTime());
  expect(days.map(d => d.getDate())).toEqual([28, 29, 30, 31, 1, 2, 3, 4]);
  expect(days.every(d => d.getHours() === 0)).toBe(true);
});

test("refresh only exhausted plan windows and respect the engine cooldown", () => {
  const at = Date.now(), w = (percent: number, resets: number | string, plan = true) => ({ percent, resets, plan });
  const claude = { at, windows: [w(100, at), w(100, at + 100, false), w(99, at + 500)] };
  expect(nextReset({ at, claude })).toBe(null);
  claude.windows.push(w(100, new Date(at + 60000).toISOString()));
  expect(nextReset({ at, claude })).toBe(at + 61000);
  expect(nextReset({ at, claude, codex: { windows: [w(100, at + 500)] } })).toBe(at + 15000);
});

test("a handoff needs a quiet source, tasks can start during a turn but never below a child", () => {
  const r = { kind: "past", chat: "kit-1", session: "s1", status: "idle", project: "/shop", had: ["s0"] };
  expect(transfers(r)).toEqual(["handoff", "report", "start"]);
  expect(transfers({ ...r, status: "working" })).toEqual(["report", "start"]);
  expect(transfers({ ...r, parent: "p", pinned: true })).toEqual(["handoff"]);
  expect(transfers({ ...r, kind: "agent" })).toEqual(["handoff"]);
  for (const change of [{ blank: true }, { parent: "p", status: "blocked" }, { elsewhere: "cli" }, { kind: "shell" }, { kind: "agent", session: null }]) expect(transfers({ ...r, ...change })).toEqual([]);
  for (const key of ["kit-1", "s1", "s0"]) expect(matches(r, key)).toBe(true);
  expect(matches(r, "s2")).toBe(false);
});

test("resuming a pinned session always asks the engine, including after clear", async () => {
  const old = session(9, { agent: "codex" });
  const row = build({ pins: [old] }).find((x: any) => x.session === old.session);
  expect(row.chat).toBeUndefined();
  const events: string[] = [];
  const engine = { call: async (op: string, args: any) => {
    events.push(op);
    if (op === "chat.new") {
      expect(args.open).toBe(false);
      expect(args.session).toBe(old.session);
      return { chat: "original" };
    }
    expect(args.chat).toBe("original");
    throw Error("workspace");
  } };
  await expect(releaseForTerminal(engine, row)).rejects.toThrow("workspace");
  expect(events).toEqual(["chat.new", "chat.release"]);
  await expect(releaseForTerminal({ call: async () => { throw Error("retired"); } }, row)).rejects.toThrow("retired");
  const ok = { call: async (op: string) => op === "chat.new" ? { chat: "original" } : { session: "allowed" } };
  expect(await releaseForTerminal(ok, row)).toBe("allowed");
  expect(await releaseForTerminal(ok, { ...row, chat: "original" })).toBe("allowed");
});
