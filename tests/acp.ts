// Agents that speak ACP, through the real engine. No model: they are tests/fake-acp.ts under three names, in a home of their own.
// `cargo build --release && bun tests/acp.ts`, about 30 seconds.
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
const bin = process.env.KIT_BIN ?? join(import.meta.dir, "../target/release/herdr-kitd"), root = realpathSync(mkdtempSync(join(import.meta.dir, "../target/kit-acp-"))), home = join(root, "home"), path = join(root, "bin"), state = join(root, "state");
const place = (n: string) => { const d = join(root, n); mkdirSync(d, { recursive: true }); return d; };
for (const d of [path, home, state]) mkdirSync(d, { recursive: true });
// The checks read the engine's English texts, whatever the system speaks.
writeFileSync(join(state, "lang"), "en");
for (const n of ["opencode", "gemini", "dsh"]) { copyFileSync(join(import.meta.dir, "fake-acp.ts"), join(path, n)); chmodSync(join(path, n), 0o755); }
const env = { ...process.env, HOME: home, CODEX_HOME: join(home, ".codex"), HERDR_KIT_STATE: state, PATH: `${path}:${dirname(process.execPath)}:/usr/bin:/bin` };
let bad = 0; const check = (ok: boolean, name: string, more: any = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${more === "" || ok ? "" : `: ${String(more).slice(0, 600)}`}`); };
const until = async (f: () => unknown, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; await Bun.sleep(20)) if (f()) return true; return false; };
const kept = (n: string) => { const d = join(home, ".fake-acp", n); return existsSync(d) ? readdirSync(d).filter(f => f.endsWith(".json")).map(f => JSON.parse(readFileSync(join(d, f), "utf8"))) : []; };
const starts = (n: string) => readFileSync(join(home, ".fake-acp", n, "starts.log"), "utf8").trim().split("\n").map(l => JSON.parse(l));

let daemon: any, ws: WebSocket, chats: any[] = [], catalog: any = {}, n = 0; const wait = new Map<number, any>(), said = new Map<string, any[]>();
const call = async (op: string, o = {}) => { const id = ++n, v = await new Promise<any>(r => { wait.set(id, r); ws.send(JSON.stringify({ id, op, ...o })); }); if (!v.ok) throw new Error(v.error); return v.data; };
const up = async () => {
  daemon = spawn(bin, ["serve"], { env, stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"] });
  let a: any; await until(() => { try { a = JSON.parse(readFileSync(join(state, "daemon.json"), "utf8")); return a.pid === daemon.pid; } catch {} });
  ws = new WebSocket(`ws://127.0.0.1:${a.port}`); await new Promise(r => { ws.onopen = r; }); ws.send(JSON.stringify({ token: a.token }));
  ws.onmessage = m => { ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) {
    if (!v.ev) { wait.get(v.id)?.(v); continue; }
    if (v.ev === "chats" && v.data.one) chats = [...chats.filter(c => c.id !== v.data.one.id), v.data.one];
    if (v.ev === "catalog") catalog = v.data;
    if (v.data?.snapshot) said.set(v.ev.slice(5), v.data.snapshot.items);
  } };
  chats = await call("sub", { topic: "chats" }); catalog = await call("sub", { topic: "catalog" });
};
const down = async () => { Bun.spawnSync([bin, "stop"], { env }); await until(() => daemon.exitCode !== null, 15000); daemon.kill("SIGKILL"); };
const of = (id: string) => chats.find(c => c.id === id), rest = (id: string) => until(() => of(id)?.status === "idle", 15000);
const items = async (id: string) => { said.delete(id); await call("chat.open", { chat: id, limit: 200 }); await until(() => said.has(id)); return said.get(id)!; };
const words = async (id: string) => (await items(id)).filter(i => ["user", "text"].includes(i.kind)).map(i => i.text);
const last = async (id: string) => (await items(id)).at(-1)?.text ?? "";
const send = (id: string, text: string, more = {}) => call("chat.send", { chat: id, text, files: [], ...more });
const tell = async (id: string, text: string, more = {}) => { await rest(id); await send(id, text, more); await until(() => of(id)?.status !== "idle", 3000); await rest(id); };
const fresh = async (agent: string, cwd: string, more = {}) => (await call("chat.new", { agent, cwd, ...more })).chat as string;
try {
  await up();
  check(catalog.opencode?.installed && catalog.gemini?.installed && !catalog.kimi?.installed && catalog.kimi.install.includes("curl") && !catalog.opencode.models, "the window knows who is there before any of them was started");
  check(catalog.opencode.compact && catalog.gemini.compact && !catalog.dsh.compact, "only supported agents offer compaction");
  const cwd = place("shop"), a = await fresh("opencode", cwd, { mode: "ask" });
  await tell(a, "hello");
  check((await last(a)).startsWith('opencode here. Got: "hello", and where I am'), "it answers, and knows where it is", await last(a));
  await tell(a, "once more"); check((await last(a)).endsWith('"once more".'), "it hears of the place once", await last(a));
  check((await words(a))[0] === "hello" && of(a).ctx?.[1] === 200000 && of(a).title === "hello", "its words, its memory and its name for the chat are shown");
  check(starts("opencode")[0].rules?.includes('"ask"'), "it's started with rules that make it ask");
  check(catalog.opencode.models.map((m: any) => m.name).join() === "Large,Small" && catalog.opencode.models[0].efforts.join() === "off,low,high", "its models come with the first session");

  await send(a, "ask"); await until(() => of(a).asks.length); const q = of(a).asks[0];
  check(q.title === "Write note.txt" && q.choices.map((c: any) => c.label).join() === "Allow,Always,Deny" && q.diff.length > 0, "it asks before it writes", JSON.stringify(q));
  const before = starts("opencode").length;
  daemon.kill("SIGKILL"); await until(() => daemon.signalCode !== null);
  await up();
  check(of(a).asks[0]?.id === q.id && starts("opencode").length === before, "the permission survives a listener crash without starting another agent");
  await call("chat.answer", { chat: a, ask: q.id, choice: "deny" }); await rest(a);
  check((await last(a)).includes("reject") && !existsSync(join(cwd, "note.txt")), "a no is a no", await last(a));
  await call("chat.set", { chat: a, mode: "edits" }); await tell(a, "ask");
  check((await last(a)).includes("once") && existsSync(join(cwd, "note.txt")), "with edits allowed it isn't asked", await last(a));
  await send(a, "question"); await until(() => of(a).asks.length); const f = of(a).asks[0];
  await call("chat.answer", { chat: a, ask: f.id, answers: { q0: ["Blue"] } }); await rest(a);
  check(f.questions[0].text === "Which color should I use?" && (await last(a)).includes('{"action":"accept","content":{"q0":"blue"}}'), "a question of its own goes there and back", await last(a));

  await call("chat.set", { chat: a, model: "shop/small" }); await call("chat.set", { chat: a, mode: "plan" }); await tell(a, "go on");
  const s = () => kept("opencode").find(x => x.id === of(a).session);
  check(s().model === "shop/small" && s().mode === "plan" && of(a).legs?.length !== 1, "another model and mode go on in the same session");
  await call("catalog.look", { agent: "opencode", model: "shop/small" }); check(catalog.opencode.models[1].efforts?.length === 0, "a model that can't think harder is known for that", JSON.stringify(catalog.opencode.models));
  await call("chat.set", { chat: a, mode: "full", model: "shop/large" });

  await send(a, "slow"); await until(() => of(a).status === "working"); await Bun.sleep(300); await send(a, "and one more thing"); await Bun.sleep(200);
  check((await items(a)).at(-1) && !of(a).queue.length, "words on the way go into the turn"); await call("chat.stop", { chat: a }); await rest(a);
  check((await last(a)) === "Stopped" && of(a).queue.length === 0, "it stops when told", await last(a));
  await send(a, "ask deaf"); await Bun.sleep(600); const t0 = Date.now(); await call("chat.stop", { chat: a }); await rest(a);
  check(Date.now() - t0 < 12000 && (await last(a)) === "Stopped", "a deaf one is ended", `${Date.now() - t0}`);
  await tell(a, "are you there?"); check((await last(a)).includes('"are you there?"') && of(a).legs.length === 0, "and goes on in the same session", await last(a));

  const all = await words(a), user = (await items(a)).filter(i => i.kind === "user")[1];
  await tell(a, "recall", { instead: user.id });
  check((await words(a)).slice(0, 2).join() === all.slice(0, 2).join() && (await words(a)).length === 4 && (await last(a)).includes("goes on in a new session") && (await last(a)).includes("hello") && !(await last(a)).includes("ask"), "back to an earlier message: it knows what was before it and nothing after", await last(a));
  const copy = await fresh("opencode", cwd, { fork: of(a).session, of: a, title: "Copy" }); await tell(copy, "hello from the copy");
  check((await words(copy)).includes("recall") && of(copy).session !== of(a).session && (await last(copy)).includes('"hello from the copy"'), "a copy has all of it and goes its own way", (await words(copy)).join(" | "));

  await tell(a, "limit"); check((await items(a)).at(-1).why === "limit" && (await items(a)).at(-1).until > Date.now(), "a used-up limit is told with its end", JSON.stringify((await items(a)).at(-1)));
  await tell(a, "login"); check((await items(a)).at(-1).why === "login" && (await last(a)).includes("opencode auth login"), "a lost login says what to do", await last(a));
  await tell(a, "crash"); check((await last(a)).includes("the bus burned down"), "one that falls says why", await last(a));
  await tell(a, "again"); check((await last(a)).includes('"again"'), "and comes back with the next message", await last(a));

  const g = await fresh("gemini", cwd, { mode: "edits", model: "shop/small" }); await tell(g, "one"); await tell(g, "plan");
  check(kept("gemini").find(x => x.id === of(g).session)?.mode === "autoEdit" && kept("gemini").find(x => x.id === of(g).session)?.model === "shop/small" && of(g).plan.length === 3, "one with the older lists has its mode, its model and its tasks");
  await send(g, "slow"); await until(() => of(g).status === "working"); await send(g, "wait"); check(of(g).queue.length === 1 || await until(() => of(g).queue.length === 1), "what can't join a turn waits for its end"); await call("chat.stop", { chat: g }); await rest(g); await call("chat.queue", { chat: g, of: of(g).queue[0]?.id, do: "drop" }).catch(() => {});
  const d = await fresh("dsh", cwd, { mode: "plan" }); await tell(d, "one"); check(starts("dsh").at(-1).sandbox === "read-only", "one with a sandbox starts in it");
  await call("chat.set", { chat: d, mode: "edits" }); await tell(d, "two"); check(starts("dsh").at(-1).sandbox === "workspace-write" && (await words(d)).length === 4 && of(d).legs.length === 0, "another sandbox is another start in the same session", (await words(d)).join(" | "));
  const strict = await fresh("dsh", cwd, { mode: "ask" }), n0 = starts("dsh").length; const no = await send(strict, "ask").then(() => until(() => of(strict).queue.length, 4000), e => e.message);
  check(starts("dsh").length === n0 && !(await words(strict)).some(w => w.includes("dsh here")), "one that can't ask doesn't start where it has to", String(no)); await call("chat.close", { chat: strict });
  await call("chat.compact", { chat: d }).then(() => check(false, "it says that it can't be made shorter"), e => check(e.message.includes("can't compact"), "it says that it can't be made shorter", e.message));

  await call("chat.set", { chat: d, agent: "opencode" }); await tell(d, "recall"); check(of(d).agent === "opencode" && (await last(d)).includes("(dsh)") && (await last(d)).includes("two"), "another agent goes on in the same chat", await last(d));
  await call("chat.set", { chat: d, agent: "dsh" }); const first = of(d).legs[0].session; await tell(d, "you again"); check(of(d).session === first, "and the first one comes back to its own session");

  // A terminal goes on with it.
  await call("chat.release", { chat: g }).then(() => check(false, "gemini"), e => check(e.message.includes("can't open a conversation"), "one that can't be gone on with in a terminal says so", e.message));
  const { session: os } = await call("chat.release", { chat: copy }), oat = join(home, ".fake-acp/opencode", `${os}.json`), ov = JSON.parse(readFileSync(oat, "utf8"));
  ov.said.push({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "from the terminal" } }, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "the reply there" } }); writeFileSync(oat, JSON.stringify(ov));
  check((await words(copy)).slice(-2).join() === "from the terminal,the reply there", "what a terminal added is there", (await words(copy)).join(" | "));
  await tell(copy, "I am back"); check((await words(copy)).slice(-4, -1).join() === "from the terminal,the reply there,I am back", "and stays", (await words(copy)).join(" | "));

  // Sessions of a terminal, found by the search.
  writeFileSync(join(home, ".fake-acp/opencode/ses_theirs.json"), JSON.stringify({ id: "ses_theirs", cwd, title: "Old talk", at: "2026-01-01T00:00:00.000Z", model: "shop/large", effort: "low", mode: "build", said: [{ sessionUpdate: "user_message_chunk", content: { type: "text", text: "long ago" } }, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "it was" } }] }));
  const [hit] = await call("sessions.find", { q: "old talk" }); check(hit?.session === "ses_theirs" && hit.agent === "opencode", "a session of a terminal is found", JSON.stringify(hit));
  const theirs = await fresh("opencode", cwd, { session: "ses_theirs", title: "Old talk" }); check((await words(theirs)).join() === "long ago,it was", "read", (await words(theirs)).join()); await tell(theirs, "continue"); check((await words(theirs)).length === 4 && of(theirs).session === "ses_theirs", "and gone on with");
  check((await call("sessions.find", { q: "hello" })).some((x: any) => x.session === of(a).session), "a chat of ours is found, too");
  check((await call("commands", { agent: "opencode", cwd })).map((c: any) => c.name).join() === "init", "its commands are listed, without the one that opens every door");

  const never = await fresh("opencode", place("blog")); await until(() => kept("opencode").some(x => x.cwd.endsWith("blog"))); await call("chat.close", { chat: never });
  const was = await words(a), wasD = await words(d); await down();
  check(!kept("opencode").some(x => x.cwd.endsWith("blog")) && !kept("opencode").some(x => x.cwd.includes("acp/empty")), "an empty session leaves nothing behind", kept("opencode").map(x => x.cwd).join());
  await up(); check((await words(a)).join() === was.join() && (await words(d)).join() === wasD.join(), "after a restart all is as it was", `${(await words(d)).join(" | ")} <> ${wasD.join(" | ")}`);
  check(!of(never), "and a chat nobody spoke in is gone"); await tell(a, "after"); check((await last(a)).includes('"after"'), "and it goes on", await last(a));
} finally { await down(); if (process.env.KEEP) console.log(root); else rmSync(root, { recursive: true, force: true }); }
console.log(bad ? `${bad} failed` : "all good"); process.exit(bad ? 1 : 0);
