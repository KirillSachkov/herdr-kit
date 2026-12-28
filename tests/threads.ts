// Agents that begin, answer and close threads with the real `kit`, over the real engine. No model: agents are tests/fake-claude.ts
// and tests/fake-codex.ts,
// in a home of their own. `cargo build --release && bun tests/threads.ts`, about 15 seconds.
import { mkdtempSync, mkdirSync, copyFileSync, chmodSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync as x, spawn } from "node:child_process";
const bin = join(import.meta.dir, "../target/release/herdr-kitd"), root = realpathSync(mkdtempSync(join(tmpdir(), "kit-threads-"))), home = join(root, "home"), path = join(root, "bin"), cwd = join(root, "shop"), other = join(root, "blog"), state = join(root, "state");
for (const d of [path, cwd, other, state, join(home, ".claude/projects")]) mkdirSync(d, { recursive: true });
// The checks read the engine's English texts, whatever the system speaks.
writeFileSync(join(state, "lang"), "en");
copyFileSync(join(import.meta.dir, "visuals.ts"), join(path, "visuals.ts")); copyFileSync(join(import.meta.dir, "fake-claude.ts"), join(path, "claude")); chmodSync(join(path, "claude"), 0o755);
copyFileSync(join(import.meta.dir, "fake-codex.ts"), join(path, "codex")); chmodSync(join(path, "codex"), 0o755);
for (const a of [["init", "-q", "-b", "main"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"]]) x("git", a, { cwd });
// A test launched in a Kit chat has a real caller. Only the stand-ins belong to this isolated engine.
const env = { ...process.env, CODEX_THREAD_ID: "", HERDR_KIT_CHAT: "", HOME: home, CODEX_HOME: join(home, ".codex"), HERDR_KIT_STATE: state, HERDR_KIT_WORKTREES: join(root, "trees"), PATH: `${path}:${dirname(process.execPath)}:/usr/bin:/bin` };
let bad = 0; const check = (ok: boolean, name: string, more: any = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${more === "" ? "" : `: ${String(more).slice(0, 300)}`}`); };
const until = async (f: () => unknown, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; await Bun.sleep(20)) if (f()) return true; return false; };

const daemon = spawn(bin, ["serve"], { env, stdio: ["ignore", "ignore", "inherit"] });
let chats: any[] = [], n = 0; const wait = new Map<number, any>(), said = new Map<string, any[]>();
try {
  let a: any; await until(() => { try { return a = JSON.parse(readFileSync(join(state, "daemon.json"), "utf8")); } catch {} });
  const ws = new WebSocket(`ws://127.0.0.1:${a.port}`); await new Promise(r => { ws.onopen = r; }); ws.send(JSON.stringify({ token: a.token }));
  ws.onmessage = m => { ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) {
    if (!v.ev) { wait.get(v.id)?.(v); continue; }
    if (v.ev === "chats" && v.data.one) chats = [...chats.filter(c => c.id !== v.data.one.id), v.data.one];
    if (v.data.snapshot) said.set(v.ev.slice(5), v.data.snapshot.items);
  } };
  const call = async (op: string, o = {}) => { const id = ++n, v = await new Promise<any>(r => { wait.set(id, r); ws.send(JSON.stringify({ id, op, ...o })); }); if (!v.ok) throw new Error(v.error); return v.data; };
  const of = (id: string) => chats.find(c => c.id === id), rest = (id: string) => until(() => of(id)?.status === "idle");
  const items = async (id: string) => { said.delete(id); await call("chat.open", { chat: id, limit: 200 }); await until(() => said.has(id)); return said.get(id)!; };
  /** Through one whole turn: the list hears of it a moment later. */
  const turn = async (id: string) => { await until(() => of(id)?.status === "working", 3000); await rest(id); };
  const tell = async (id: string, text: string) => { await rest(id); await call("chat.send", { chat: id, text, files: [] }); await turn(id); };
  /** What the last command of an agent printed. */
  const out = async (id: string) => (await items(id)).filter(i => i.tool?.icon === "terminal").at(-1)?.tool.out ?? "";
  await call("sub", { topic: "chats" });
  const boss = (await call("chat.new", { agent: "claude", cwd, title: "Lead", mode: "edits" })).chat, mine = (await call("chat.new", { agent: "claude", cwd: other, title: "Mine" })).chat;
  await tell(mine, "hello");
  check(await until(() => of(mine)?.ctx?.[1] === 400000), "Claude reports its automatic window separately from model capacity");

  await tell(boss, "$ kit new --report --title 'Login check' 'Check the login'");
  const child = chats.find(c => c.parent === boss);
  check(child?.title === "Login check" && child.from === boss && child.mode === "edits", "an agent starts a child with its own rights", await out(boss));
  check(await until(() => of(boss).status === "idle" && !of(child.id).owes && of(child.id).status === "idle"), "the child ends");
  await turn(boss);
  const heard = (await items(boss)).filter(i => i.kind === "user").at(-1).text;
  check(heard.startsWith(`<thread kind="report" id="${child.id}"`) && heard.includes('Got: "Check the login"'), "and its answer wakes the parent by itself", heard);

  await tell(boss, `$ kit send ${child.id} Recheck`); await turn(boss);
  check((await items(boss)).filter(i => i.kind === "user").at(-1).text.includes("Recheck"), "more words to it are answered the same way");

  await tell(boss, `$ kit send ${child.id} fail`); await turn(boss);
  const broke = (await items(boss)).filter(i => i.kind === "user").at(-1).text;
  check(broke.includes('end="error"') && of(child.id).owes, "a child that broke off tells of it and still owes the answer", broke);
  await tell(child.id, "carry on"); await turn(boss);
  check((await items(boss)).filter(i => i.kind === "user").at(-1).text.includes("carry on") && !of(child.id).owes, "helped on by the person, it answers the parent");
  await tell(boss, `$ kit read ${child.id} --answer`); check((await out(boss)).includes("carry on"), "the last answer is read alone", await out(boss));

  await tell(boss, `$ kit close ${mine}`);
  check((await out(boss)).includes("--confirmed") && of(mine).open > 0, "a thread of the person needs their yes", await out(boss));
  await tell(boss, `$ kit read ${mine} --turns 1`); check((await out(boss)).includes("hello"), "but may be read");
  await tell(boss, "$ kit threads"); const list = await out(boss);
  check(list.trim().split("\n").length === 3 && /this thread/.test(list) && /child of/.test(list), "the list has all that is open", list);
  await tell(boss, `$ kit project add ${other}`); await tell(boss, "$ kit projects");
  const listed = await out(boss), told = () => call("sub", { topic: "projects" });
  check(listed.includes(`blog  ${other}`) && listed.includes(`shop  ${cwd}`), "an agent sees the projects and adds one", listed);
  await tell(boss, "$ kit project remove shop"); await tell(boss, "$ kit projects");
  check(!(await out(boss)).includes("shop") && `${(await told()).added} ${(await told()).hidden}` === `${other} ${cwd}`, "and takes one out, though it works there", JSON.stringify(await told()));
  await call("projects.set", { path: cwd, on: true }); await tell(boss, "$ kit new --project nowhere x"); check((await out(boss)).includes("No project is called nowhere"), "an unknown project is told", await out(boss));
  await tell(boss, "$ kit new --worktree --title 'New login' 'Do it'");
  const apart = chats.find(c => c.title === "New login"); check(apart && !apart.parent && apart.cwd.startsWith(join(root, "trees")), "an independent thread in a worktree of its own", apart?.cwd);
  await tell(boss, `$ kit new --project ${other} 'Write a post'`); check(chats.some(c => c.from === boss && c.title === "Write a post" && c.cwd === other), "one in another project");

  await rest(boss); await call("chat.handoff", { chat: boss, agent: "claude" }); await until(() => chats.some(c => c.handoff)); const heir = chats.find(c => c.handoff);
  await rest(heir.id); const first = (await items(heir.id))[0].text;
  check(heir.title === "Lead" && first.includes("Get the login fixed") && first.includes(`kit read ${boss}`), "the button hands the work over with a brief", first);
  check(await until(() => of(child.id).parent === heir.id) && of(boss).open > 0, "with the children, and the old thread stays");
  await tell(mine, "fail"); const { chat: next } = await call("chat.handoff", { chat: mine, agent: "claude" });
  check((await items(next))[0].text.includes("hello"), "one that broke off is handed over by the engine");

  await rest(heir.id); await call("chat.close", { chat: heir.id }); await until(() => !of(child.id).open);
  check(!of(heir.id).open && !of(child.id).open, "a closed thread takes its finished child with it");
  await call("chat.open", { chat: heir.id, limit: 1, show: true }); check(await until(() => of(child.id).open && of(heir.id).open), "and both come back");

  const { chat: both } = await call("chat.new", { agent: "claude", cwd: other, title: "Two of us", mode: "edits" }), last = async () => (await items(both)).at(-1)?.text ?? "";
  await tell(both, "here we start"); const key = of(both).root ?? `claude:${of(both).session}`;
  await call("chat.set", { chat: both, agent: "codex", model: "gpt-5.6-mini", effort: "high" });
  await until(() => of(both).to); check(of(both).to?.agent === "codex" && of(both).agent === "claude", "another agent is chosen and waits for the next message");
  await tell(both, "recall");
  check(of(both).agent === "codex" && !of(both).to && of(both).mode === "edits" && (await last()).includes('Got: "here we start"'), "it goes on in the same chat and knows what was said", await last());
  check(of(both).root === key && of(both).title === "Two of us" && !(await items(both)).some(i => i.kind === "user" && i.text.includes("<earlier")), "one thread by the same name, without a trace of the retelling", of(both).root);
  await call("chat.set", { chat: both, agent: "claude" }); await tell(both, "you again");
  check(!of(both).model, "returning keeps the agent's default model");
  check(of(both).agent === "claude" && of(both).session === key.slice(7) && (await items(both)).filter(i => i.kind === "user").map(i => i.leg ?? 0).join() === "0,1,2", "the first one comes back to its own session", of(both).session);
  await tell(both, "limit"); await call("chat.set", { chat: both, agent: "codex" }); await tell(both, "carry on for it");
  check((await last()).includes("Codex here"), "after a limit the other one goes on", await last());
  await call("chat.send", { chat: both, text: "slow", files: [] }); await until(() => of(both).status === "working");
  await call("chat.set", { chat: both, agent: "claude" }); await call("chat.send", { chat: both, text: "your turn now", files: [] }); await Bun.sleep(400);
  check(of(both).agent === "codex" && of(both).status === "working", "a busy agent ends its work first");
  check(await until(() => of(both).agent === "claude" && of(both).status === "idle", 15000) && (await last()).includes("your turn now"), "and then the waiting message goes to the other one", await last());

  const { chat: quick } = await call("chat.new", { agent: "claude", cwd: other, title: "In a hurry", model: "fable", speed: "fast" }), end = async () => (await items(quick)).map(i => i.text ?? "").join("\n");
  await tell(quick, "speed"); check((await end()).includes("Fast mode: true") && (await end()).includes("usage credits"), "fast mode is on from the start, and a refusal is told", await end());
  await call("chat.set", { chat: quick, speed: "default" }); await tell(quick, "speed"); check((await end()).includes("Fast mode: false"), "it goes off in the middle", await end());
  await call("chat.set", { chat: quick, agent: "codex", model: "gpt-5.6", speed: "ultrafast" }); await tell(quick, "speed"); check((await end()).includes("Speed: ultrafast"), "Codex gets a speed of its own", await end());
  await call("chat.set", { chat: quick, speed: "default" }); await tell(quick, "speed"); check((await end()).includes("Speed: default"), "and goes back to the usual one", await end());

  const direct = (kind: string, text: string, extra = {}) => call("chat.transfer", { chat: quick, agent: "claude", kind, text, ...extra });
  const session = of(quick).session;
  const bySession = Bun.spawnSync([join(state, "agent/bin/kit"), "read", session], { env });
  check(bySession.exitCode === 0 && bySession.stdout.toString().startsWith(quick), "a copied session ID addresses the Kit thread");
  const task = await direct("report", "Inspect the footer");
  check(task.parent === quick && task.agent === "claude" && await until(() => of(task.id)?.owes === false), "a task from the window returns its answer");
  await turn(quick);
  check((await items(quick)).some(i => i.text?.includes(`kind="report" id="${task.id}"`)), "the answer reached the source");
  const separate = await direct("start", "Inspect the layout");
  check(!separate.parent && !separate.owes && separate.from === quick && !separate.handoff, "independent work has a link but no debt");
  const before = (await items(quick)).length;
  const prompt = await direct("handoff", "Review the header", { preview: true, full: true });
  const fresh = await direct("handoff", "Review the header", { full: true });
  check(fresh.session && fresh.session !== session && fresh.cwd === other && fresh.handoff && fresh.from === quick && fresh.agent === "claude", "direct handoff starts a fresh session in place");
  const sent = (await items(fresh.id))[0].text;
  check(sent.includes(prompt.text.trim()) && sent.includes(`kit read ${quick} --all`) && sent.includes("Review the header"), "the chosen brief arrived");
  check(await until(() => of(task.id)?.parent === fresh.id) && (await items(quick)).length === before && of(quick).open, "the successor gets children and no message is sent to the source");

  const { chat } = await call("chat.new", { agent: "codex", cwd, mode: "edits" });
  await call("chat.send", { chat, text: "hello" });
  await call("chat.clear", { chat }).then(() => check(false, "clear waited"), e => check(e.message.includes("pending work"), "clear refuses to interrupt a turn"));
  await call("chat.compact", { chat });
  check(await until(() => of(chat)?.ctx?.[0] === 3000 && of(chat)?.status === "idle"), "Codex compacts after the answer");
  const compacted = await items(chat), old = of(chat).session;
  check(compacted.at(-1)?.kind === "note" && compacted.filter(i => i.kind === "user").length === 1, "compaction is a native call, never a prompt");
  await call("chat.clear", { chat });
  check((await items(chat)).map(i => i.id).join() === "cleared", "the thread starts over");
  await tell(chat, "again");
  check(of(chat).session !== old && of(chat).mode === "edits" && (await items(chat)).filter(i => i.kind === "user").length === 1, "new session in the same thread, same permissions");
  const past = await call("chat.new", { agent: "codex", cwd, session: old });
  check(past.chat !== chat && (await items(past.chat))[0].text === "hello", "the old session still opens");

  const limits = async () => (await call("usage")).codex;
  check((await limits()).resets?.count === 2 && (await limits()).windows[0].percent === 72, "Codex tells how many resets there are", JSON.stringify(await limits()));
  writeFileSync(join(home, ".codex/deaf"), "");
  await call("usage.reset").then(() => check(false, "a lost answer is told"), () => check(true, "a lost answer is told"));
  check(await call("usage.reset") === "alreadyRedeemed" && (await limits()).resets.count === 1 && (await limits()).windows[0].percent === 0, "the next try doesn't use up a second reset", JSON.stringify(await limits()));
  rmSync(join(home, ".codex/deaf"));
  check(await call("usage.reset") === "nothingToReset" && (await limits()).resets.count === 1, "a full limit keeps the reset");

  const alone = Bun.spawnSync([join(state, "agent/bin/kit"), "threads"], { env }).stdout.toString(); check(alone.includes("Lead"), "a person may call it too");
  const lost = Bun.spawnSync([join(state, "agent/bin/kit"), "new", "x"], { env: { ...env, HERDR_KIT_CHAT: "gone" } }); check(lost.exitCode === 1 && lost.stderr.toString().includes("no thread in Herdr"), "a stranger may not");
} finally {
  daemon.kill("SIGTERM"); await until(() => daemon.exitCode !== null); daemon.kill("SIGKILL");
  rmSync(root, { recursive: true, force: true });
}
console.log(bad ? `${bad} failed` : "all good"); process.exit(bad ? 1 : 0);
