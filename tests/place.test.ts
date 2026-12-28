import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { build, keyOf, names, noteHeight } from "../herdr/mods/kit/diff.js";
import { Folders } from "../herdr/mods/kit/folders.js";
import { inTurn, mail, talk } from "../herdr/mods/kit/mail.js";
import { target } from "../herdr/mods/kit/markdown.js";
import { blockOf, left, next, openingDelay, pick, room, runs, sides, SLOTS, terminalTarget } from "../herdr/mods/kit/slots.js";
import { chatsBySpace, sidebarSpaces, inScope, reference, toggleRoot, spaceDraft, visibleRoots, resolveSpace, draftKey, folderOf, startOf, there, where } from "../herdr/mods/kit/where.js";

// The link

test("a burst of questions goes in order, a few at a time, and one refused doesn't stop the rest", async () => {
  const sent: string[] = []; let busy = 0, most = 0;
  // Like Herdr's socket: with too many on their way a write is refused.
  const send = inTurn(async (x: string) => { if (busy >= 2) throw new Error("queue is full"); most = Math.max(most, ++busy); sent.push(x); await Bun.sleep(1); busy--; if (x === "bad") throw new Error("bad"); }, 2);
  const l = await Promise.allSettled(["a", "bad", "b", "c", "d"].map(send));
  expect([sent, most, l.map(x => x.status)]).toEqual([["a", "bad", "b", "c", "d"], 2, ["fulfilled", "rejected", "fulfilled", "fulfilled", "fulfilled"]]);
});

test("the list of projects follows the engine, and no press is lost on the way", async () => {
  let queue: any[] = [], shown: any = null, engine = { added: [] as string[], hidden: [] as string[], fresh: true }, down = false; const said: string[] = [];
  const t = talk({ untold: () => queue, told: () => { queue = queue.slice(1); }, had: () => ["/a"], set: (d: any) => { shown = d.added.join(); } });
  const call = async (op: string, { path, paths }: any) => { await Bun.sleep(1); if (down) throw new Error("gone"); said.push(path ?? op); engine = { added: [...engine.added, ...(paths ?? [path])], hidden: [], fresh: false }; t.hear(engine, call); };
  await t.hear(engine, call); await Bun.sleep(5);
  expect(shown).toBe("/a");
  // An agent changes it several times in a row.
  for (const added of [["/a", "/b"], ["/a", "/b", "/c"]]) { engine = { ...engine, added }; t.hear(engine, call); await Bun.sleep(1); }
  expect(shown).toBe("/a,/b,/c");
  // Two presses at once, and one while there is no engine.
  queue = [{ path: "/d", on: true }, { path: "/e", on: true }]; t.tell(call); await t.tell(call); await Bun.sleep(5);
  expect([shown, said]).toEqual(["/a,/b,/c,/d,/e", ["projects.adopt", "/d", "/e"]]);
  down = true; queue = [{ path: "/f", on: true }]; await t.tell(call).catch(() => {});
  expect(queue.length).toBe(1);
  down = false; await t.hear(engine, call); await Bun.sleep(5);
  expect([shown, queue.length]).toEqual(["/a,/b,/c,/d,/e,/f", 0]);
});

// Folders

const engine = (known: any) => { const asked: string[] = []; return { ws: {} as any, asked, call: async (_op: string, { dir }: any) => { asked.push(dir); if (!known[dir]) throw new Error("The engine is restarting"); return known[dir]; } }; };
const REPO = { "/r": { top: "/r", project: "/r" }, "/r/web": { top: "/r", project: "/r" }, "/trees/x": { top: "/trees/x", project: "/r" }, "/notes": { top: null, project: "/notes" } };
test("a folder is asked about once, by whoever comes first", async () => {
  const e = engine(REPO), f = new Folders(e);
  expect(f.at("/r/web")).toBeNull();
  const [a, b] = await Promise.all([f.find("/r/web"), f.find("/r/web")]);
  expect([a.top, b.project, f.at("/r/web")!.top, e.asked]).toEqual(["/r", "/r", "/r", ["/r/web"]]);
});
test("a list draws a folder nobody knows yet as itself, an act waits for the answer", async () => {
  const f = new Folders(engine(REPO));
  expect(f.project("/trees/x")).toBe("/trees/x");
  expect((await f.find("/trees/x")).project).toBe("/r");
  expect(f.project("/trees/x")).toBe("/r");
  expect(f.project(null)).toBeNull();
});
test("sessions tell the projects, not the checkouts", async () => {
  const e = engine(REPO), f = new Folders(e);
  f.learn([{ cwd: "/trees/x", project: "/r" }]);
  expect([f.project("/trees/x"), f.project("/r"), e.asked.length, f.at("/trees/x")]).toEqual(["/r", "/r", 0, null]);
  expect((await f.find("/trees/x")).top).toBe("/trees/x");
});
test("a folder outside git is its own project, and a failed question is asked again", async () => {
  const e = engine(REPO), f = new Folders(e);
  expect(await f.find("/notes")).toEqual({ top: null, project: "/notes" });
  await expect(f.find("/gone")).rejects.toThrow("engine");
  await expect(f.find("/gone")).rejects.toThrow("engine");
  expect(e.asked).toEqual(["/notes", "/gone", "/gone"]);
  // Drawn without a link nothing is asked.
  e.ws = null; f.at("/other"); expect(e.asked.length).toBe(3);
});

// Requests between copies of the mod

const box = (fresh?: number) => { let v: any = null, now = 1000; const m = mail(() => v, x => { v = x; }, fresh, () => now); return { ...m, pass: (ms: number) => { now += ms; } }; };
test("a request is taken once by each reader, while it's fresh", () => {
  const b = box(), one = b.reader(), two = b.reader();
  b.post({ path: "a" });
  expect([one()?.path, one(), two()?.path]).toEqual(["a", null, "a"]);
  b.post({ path: "b" }); b.post({ path: "c" });
  expect([one()?.path, one()]).toEqual(["c", null]);
  b.post({ path: "d" }); b.pass(6000);
  expect(one()).toBeNull();
});
test("a request for another folder waits until that one is on screen", () => {
  const b = box(), take = b.reader();
  b.post({ root: "/a" });
  expect(take(r => r.root === "/b")).toBeNull();
  expect(take(r => r.root === "/a")?.root).toBe("/a");
});
test("who comes later may ignore what was said before", () => {
  const b = box(3000);
  b.post({ x: 1 });
  expect([b.reader(false)(), b.reader()()?.x]).toEqual([null, 1]);
});

// The list of a diff

const row = (k: string, o: number, n: number, s: string) => ({ k, o, n, s }), file = (path: string, more = {}) => ({ path, m: "M", add: 1, del: 1, v: "1", ...more });
const DIFF = () => ({ rows: [{ k: "h", o: 1, n: 1, s: "" }, row(" ", 1, 1, "a"), { k: "-", o: 2, s: "old" }, { k: "+", n: 2, s: "new" }, row(" ", 3, 3, "c")] });
const say = (id: string, a: number, quote: string, more = {}) => ({ id, root: "/r", path: "x.js", a, b: a, quote, text: id, ...more });
const show = (o: any) => build({ sections: [{ id: "work", files: [file("x.js")] }], diffs: new Map([["work:x.js", DIFF()]]), notes: [], folds: new Map(), all: false, active: null, draft: null, cols: 80, line: 20, room: 600, ...o });
const kinds = (l: any[]) => l.map(x => x.k === "row" ? x.r.k + x.r.s : x.k === "note" ? `note:${x.n.id}${x.label ? "?" : ""}` : x.k);
test("a comment stands under its line, on a removed one too, and one outside the diff at its end", () => {
  const notes = [say("now", 2, "new"), say("was", 2, "old", { old: true }), say("far", 90, "far away")];
  expect(kinds(show({ notes }))).toEqual(["pad", " a", "-old", "note:was", "+new", "note:now", " c", "note:far?"]);
  // Comments of other files stay with them.
  expect(kinds(show({ notes: [say("x", 2, "new", { path: "y.js" })] }))).not.toContain("note:x");
});
test("a file in both parts shows its comment once", () => {
  const sections = [{ id: "work", files: [file("x.js")] }, { id: "branch", files: [file("x.js")] }], diffs = new Map([["work:x.js", DIFF()], ["branch:x.js", DIFF()]]), folds = new Map([["work:x.js", false], ["branch:x.js", false]]);
  const at = (notes: any[]) => kinds(show({ sections, diffs, folds, all: true, notes })).filter(k => k.startsWith("note") || k === "sect");
  expect(at([say("n", 2, "new")])).toEqual(["sect", "note:n", "sect"]);
  expect(at([say("far", 90, "far")])).toEqual(["sect", "sect", "note:far?"]);
});
test("a comment being changed is a field in place of its card, a new one stands under its line", () => {
  const n = say("n", 2, "new"), draft = (target: any) => ({ at: "work:x.js", target, height: 38 });
  expect(kinds(show({ notes: [n], draft: draft(n) }))).toEqual(["pad", " a", "-old", "+new", "draft", " c"]);
  expect(kinds(show({ draft: draft({ a: 1, b: 1 }) }))).toEqual(["pad", " a", "draft", "-old", "+new", " c"]);
  expect(kinds(show({ draft: draft({ a: 2, b: 2, old: true }) }))).toEqual(["pad", " a", "-old", "draft", "+new", " c"]);
  expect(kinds(show({ draft: { ...draft({ a: 1, b: 1 }), at: "branch:x.js" } }))).not.toContain("draft");
});
test("a diff that isn't there says why, a folded file is only its name", () => {
  expect(show({ diffs: new Map() })[1]).toMatchObject({ k: "say", text: "Loading…" });
  expect(show({ diffs: new Map(), error: "нет связи" })[1].text).toBe("нет связи");
  expect(show({ diffs: new Map([["work:x.js", { rows: [], binary: true }]]) })[1].text).toBe("This isn't text");
  expect(kinds(show({ all: true, folds: new Map([["work:x.js", true]]) }))).toEqual(["file"]);
  // Long lines are taller, and a card has room for its words.
  expect(show({ cols: 2, diffs: new Map([["work:x.js", { rows: [row(" ", 1, 1, "abcdef")] }]]) })[1].h).toBeGreaterThan(20);
  expect(noteHeight(say("n", 1, "x", { text: "а\nб" }), {}, 500)).toBe(noteHeight(say("n", 1, "x"), {}, 500) + 20);
});
test("the names go by parts, or as a tree", () => {
  const s = [{ id: "work", title: "Not committed", files: [file("src/a.js"), file("b.js")] }, { id: "branch", title: "В коммитах", files: [file("src/a.js")] }];
  expect(names(s, false).map((x: any) => x.name ?? x.title)).toEqual(["Not committed", "a.js", "b.js", "В коммитах", "a.js"]);
  expect(names(s, true, new Set(["work:src"])).map((x: any) => x.name ?? x.title)).toEqual(["Not committed", "src", "b.js", "В коммитах", "src", "a.js"]);
  expect(keyOf("work", { path: "a" })).toBe("work:a");
});

// Where a new chat works

const CO = { branch: "main", branches: ["main", "old"], trees: [{ path: "/r", branch: "main" }, { path: "/trees/x", branch: "x" }] };
test("a new chat works in the project, in a worktree, or in a new one", () => {
  expect(folderOf({ project: "/r", tree: null })).toBe("/r");
  expect(folderOf({ project: "/r", tree: "/trees/x" })).toBe("/trees/x");
  // A new one isn't there yet: until then it's the project.
  expect(folderOf({ project: "/r", tree: "new" })).toBe("/r");
  expect(startOf({ project: "/r", tree: "new", from: "old" })).toEqual({ cwd: "/r", tree: "new", from: "old" });
  expect(startOf({ project: "/r", tree: "/trees/x" })).toEqual({ cwd: "/trees/x" });
});
test("a branch with a folder of its own is worked on there, one without in a new worktree", () => {
  const at = where({ project: "/r", tree: null }, CO);
  expect([at.fresh, at.linked, at.branch, at.names]).toEqual([false, false, "main", ["main", "x", "old"]]);
  expect(at.pick("x")).toEqual({ tree: "/trees/x", from: null });
  expect(at.pick("main")).toEqual({ tree: null, from: null });
  expect(at.pick("old")).toEqual({ tree: "new", from: "old" });
  expect(at.anew()).toEqual({ tree: "new", from: "main" });
  const x = where({ project: "/r", tree: "/trees/x" }, CO);
  expect([x.linked, x.branch, x.here.path, x.stay()]).toEqual([true, "x", "/trees/x", { tree: "/trees/x", from: null }]);
});
test("a new worktree keeps the branch it goes from", () => {
  const at = where({ project: "/r", tree: "new", from: "x" }, CO);
  expect([at.fresh, at.branch, at.pick("main")]).toEqual([true, "x", { tree: "new", from: "main" }]);
  expect(at.stay()).toEqual({ tree: "/trees/x", from: null });
  // A checkout that is gone, and a repository nobody has told of yet.
  expect(where({ project: "/r", tree: "/gone" }, CO).here.path).toBe("/r");
  expect(where({ project: "/r", tree: null }, {}).names).toEqual([]);
});

// Links of a page

test("a link on a page leads to a file anywhere on the disk, to a program or nowhere", () => {
  const go = (url: string) => target("/r", "docs", url);
  expect(go("a.md")).toEqual({ path: "docs/a.md" });
  expect(go("../src/x.js#L12")).toEqual({ path: "src/x.js", line: 12 });
  // On a site "/" is the project, on this disk it is the disk.
  expect(go("/README.md#part")).toEqual({ path: "README.md", or: ["/README.md"] });
  expect(go("../../x/a.pdf")).toEqual({ path: "/x/a.pdf" });
  expect(target("/r", "/else/docs", "b.md")).toEqual({ path: "/else/docs/b.md" });
  expect(go("file:///r/src/x%20y.js:3")).toEqual({ path: "src/x y.js", line: 3 });
  expect(go("file:///etc/hosts")).toEqual({ path: "/etc/hosts" });
  expect(go("https://x.y/z")).toEqual({ open: "https://x.y/z" });
  expect(go("mailto:a@b.c")).toEqual({ open: "mailto:a@b.c" });
  // A sign that isn't one, and a place on the same page.
  expect(go("100%.md")).toEqual({ path: "docs/100%.md" });
  expect(go("#part")).toBeNull();
});
test("a chat doesn't start in a worktree that is gone", () => {
  const d = { project: "/r", tree: "/t/x", from: null }, trees = [{ path: "/r" }, { path: "/t/x" }];
  expect([startOf(there(d, trees)).cwd, startOf(there(d, trees.slice(0, 1))).cwd, there({ ...d, tree: "new" }, [])]).toEqual(["/t/x", "/r", { ...d, tree: "new" }]);
});
test("a changed picture is shown, one of an old commit or a removed one isn't", () => {
  const f = { path: "a.png", m: "M" }, of = (id: string, f: any) => build({ sections: [{ id, files: [f] }], diffs: new Map([[keyOf(id, f), { rows: [], binary: true }]]), folds: new Map(), notes: [], all: false, active: null, cols: 80, line: 20, room: 428, pic: () => ({ w: 800, h: 400 }) } as any).at(-1) as any;
  expect([of("work", f).k, of("work", f).h, of("branch", f).k]).toEqual(["pic", 224, "pic"]);
  expect([of("abc123", f).text, of("work", { ...f, m: "D" }).text, of("work", { path: "a.bin", m: "M" }).text]).toEqual(["This isn't text", "This isn't text", "This isn't text"]);
});

// Terminals of the panel

const term = (slot: number, root: string, more: any = {}) => ({ name: `kit-side-${slot}`, address: `t${slot}`, labels: { "kit.side": root }, state: "live", created_ms: slot, cwd: root, foreground: { name: "zsh", cwd: root }, ...more });
const run = { foreground: { name: "node", cwd: "/r" } };
test("a pending side terminal belongs only to the requested workspace folder", () => {
  const w = { id: "shop", revision: 3 }, target = terminalTarget(w, "backend");
  const request = { target, at: 1000 };
  expect(openingDelay(request, target, 1100)).toBe(2900);
  expect(openingDelay(request, terminalTarget(w, "bot"), 1100)).toBe(0);
  expect(openingDelay(request, terminalTarget({ ...w, revision: 4 }, "backend"), 1100)).toBe(0);
  expect(openingDelay(request, terminalTarget({ ...w, id: "site" }, "backend"), 1100)).toBe(0);
  expect(openingDelay(request, terminalTarget({ ...w, excluded: ["bot"] }, "backend"), 1100)).toBe(0);
  expect(openingDelay(request, target, 4000)).toBe(0);
  expect(openingDelay(null, target, 1100)).toBe(0);
  const folder = terminalTarget(null, "/shop");
  expect(openingDelay({ at: 1000, target: folder }, folder, 2000)).toBe(2000);
  expect(openingDelay({ at: 1000, target: folder }, terminalTarget(null, "/site"), 2000)).toBe(0);
});

test("only its own terminals stand in the panel, with what goes on in them", () => {
  const l = sides([term(2, "/r", run), term(1, "/r"), term(3, "/r", { title: "kit:over", foreground: { name: "sleep" } }), term(4, "/r", { state: "finished" }), { name: "api", address: "t9", labels: {} }, { address: "t8" }] as any);
  expect(l.map(x => [x.slot, x.busy, x.over, x.program])).toEqual([[1, false, false, "zsh"], [2, true, false, "node"], [3, false, true, "sleep"]]);
});
test("a folder shows the terminal chosen last, then the newest, never one that has ended", () => {
  const l = sides([term(1, "/r"), term(2, "/r"), term(3, "/r", { title: "kit:over" }), term(4, "/x")] as any);
  expect([pick(l, "/r", "kit-side-1")?.slot, pick(l, "/r", null)?.slot, pick(l, "/r", "kit-side-3")?.slot, pick(l, "/none", null)]).toEqual([1, 2, 2, null]);
  expect([next(l, l[0])?.slot, next(l, l[1])?.slot, next(l, l[2])?.slot, next(l, l[3])]).toEqual([2, 1, 2, null]);
});
test("a new terminal takes a free place, then that of a quiet one nobody looks at; work is never cut off", () => {
  const two = [1, 2];
  expect(room([], two, 0)).toEqual({ slot: 1 });
  expect(room(sides([term(1, "/r")] as any), two, 1)).toEqual({ slot: 2 });
  const l = sides([term(1, "/r"), term(2, "/x")] as any);
  expect(room(l, two, 1)).toMatchObject({ slot: 2, gone: { root: "/x" } });
  expect(room(sides([term(1, "/r"), term(2, "/x", run)] as any), two, 1)).toBeNull();
});
test("with the last thread of a folder go its quiet terminals", () => {
  const l = sides([term(1, "/r"), term(2, "/r", run), term(3, "/r2"), term(4, "/x")] as any), slots = (closed: string[], open: string[], seen = 0) => left(l, closed, open, seen).map(x => x.slot);
  expect([slots(["/r/web"], []), slots(["/r"], ["/r/api"]), slots(["/r"], [], 1), slots(["/r", "/x"], ["/r2"])]).toEqual([[1], [], [], [1, 4]]);
});
test("a terminal is started with the name its block in the layout waits for", () => {
  const l = runs(3, "/r", "/r/web");
  expect([blockOf(3), l[l.indexOf("--name") + 1], SLOTS]).toEqual(["side-3", "kit-side-3", 12]);
});

test("one checkout keeps distinct workspace drafts and only sends the reference", () => {
  const ordinary = { project: "/shop", tree: null };
  const a = { ...ordinary, workspace: { id: "a", revision: 1, name: "Shop", count: 3 } };
  const b = { ...a, workspace: { id: "b", revision: 1 } };
  const changed = { ...a, workspace: { id: "a", revision: 2 } };
  expect(new Set([ordinary, a, b, changed].map(draftKey)).size).toBe(4);
  expect(startOf(a)).toEqual({ cwd: "/shop", workspace: { id: "a", revision: 1 } });
  expect(startOf(ordinary)).toEqual({ cwd: "/shop" });
});

test("workspace revisions keep panels, drafts and suggestions separate", () => {
  const resources = [{ id:"main",path:"/shop",access:"write" }, {id:"old",path:"/hidden",access:"disabled"}, {id:"bot",path:"/bot",access:"read"}];
  const first = {id:"space",revision:1,name:"Shop",primary:"main",resources};
  const next = {...first,revision:2,primary:"bot"};
  expect(spaceDraft(first).project).toBe("/shop");
  expect(spaceDraft(first).workspace.count).toBe(2);
  const a = spaceDraft(first), b = {...a,workspace:toggleRoot(first,a.workspace,"bot")};
  expect(startOf(b).workspace?.excluded).toEqual(["bot"]);
  expect(visibleRoots(first,b.workspace).map(r=>r.id)).toEqual(["main"]);
  expect(draftKey(a)).not.toBe(draftKey(b));
  expect(toggleRoot(first,b.workspace,"main")).toEqual(b.workspace);
  expect(visibleRoots(first).map(r=>r.id)).toEqual(["main","bot"]);
  expect(resolveSpace([next],reference(first))).toBeUndefined();
  expect(resolveSpace([{...first,archived:true}],reference(first))).toBeUndefined();
  expect(startOf(spaceDraft(next))).toEqual({workspace:{id:"space",revision:2},cwd:"/bot"});
  expect(draftKey(spaceDraft(first))).not.toBe(draftKey(spaceDraft(next)));
});

test("comments and unsent edits belong to one revision and resource selection", () => {
  const workspace = { id: "shop", revision: 1, excluded: ["docs"] };
  const note = { root: "/backend", workspace };
  expect(inScope(note, workspace)).toBe(true);
  for (const other of [undefined, {...workspace, id:"another"}, {...workspace, revision:2}, {...workspace, excluded:[]}]) {
    expect(inScope(note, other)).toBe(false);
  }
  expect(inScope({ root: "/backend" }, undefined)).toBe(true);
  expect(inScope({ root: "/backend" }, workspace)).toBe(false);
});

test("sidebar groups in one pass, preserving ranks and fresh chat order", () => {
  const spaces = ["a", "b", "c", "d"].map(id => ({ id, archived: id === "a", pinned: id === "b" }));
  expect(sidebarSpaces(spaces).map(w => w.id)).toEqual(["b", "c", "d", "a"]);
  expect(spaces.map(w => w.id)).toEqual(["a", "b", "c", "d"]);
  const chats = ["c", null, "a", "c"].map((id, i) => ({ id: i, workspace: id ? { id } : null }));
  const groups = chatsBySpace(chats);
  expect([...groups.keys()]).toEqual(["c", "a"]);
  expect(groups.get("c")).toEqual([chats[0], chats[3]]);
  chats.splice(0, 1);
  expect(chatsBySpace(chats).get("c")).toEqual([chats[2]]);
});
