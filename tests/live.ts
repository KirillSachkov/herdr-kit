// Real agents, real daemon, a throwaway repo. Costs a few small model calls: bun tests/live.ts
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync as x } from "node:child_process";
const bin = join(import.meta.dir, "../target/release/herdr-kitd");
const state = mkdtempSync(join(tmpdir(), "kit-state-")), repo = mkdtempSync(join(tmpdir(), "kit-repo-"));
const env = { ...process.env, HERDR_KIT_STATE: state };
x("git", ["init", "-q", "-b", "main"], { cwd: repo });
writeFileSync(join(repo, "a.txt"), "one\n");
const t0 = performance.now();
const a = JSON.parse(x(bin, ["ensure"], { env }).toString());
console.log("daemon up", Math.round(performance.now() - t0), "ms");
class Link {
  n = 0; wait = new Map<number, any>(); on: ((e: any) => void)[] = []; ws!: WebSocket;
  static async open() {
    const l = new Link();
    // Bun sends no Origin header.
    l.ws = new WebSocket(`ws://127.0.0.1:${a.port}`);
    await new Promise((r, j) => { l.ws.onopen = r; l.ws.onerror = j; });
    l.ws.send(JSON.stringify({ token: a.token }));
    l.ws.onmessage = (m) => { l.ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) v.ev ? l.on.forEach((f) => f(v)) : (l.wait.get(v.id)?.(v), l.wait.delete(v.id)); };
    return l;
  }
  async call(op: string, args = {}) {
    const id = ++this.n;
    const v: any = await new Promise((r) => { this.wait.set(id, r); this.ws.send(JSON.stringify({ id, op, ...args })); });
    if (!v.ok) throw new Error(`${op}: ${v.error}`);
    return v.data;
  }
}
const time = async (name: string, f: () => Promise<any>) => { const t = performance.now(); const r = await f(); console.log(`${name}: ${(performance.now() - t).toFixed(1)} ms`); return r; };
async function agent(agent: string, opts: any) {
  const l = await Link.open();
  const items = new Map<string, any>(); let st: any = {}, patches = 0;
  const waiters: [(s: any) => boolean, (v: any) => void][] = [];
  l.on.push((e) => {
    const d = e.data;
    if (d.snapshot) { items.clear(); d.snapshot.items.forEach((i: any) => items.set(i.id, i)); st = d.snapshot.state; }
    if (d.item) { items.set(d.item.id, d.item); patches++; }
    if (d.state) st = d.state;
    for (const w of [...waiters]) if (w[0](st)) { waiters.splice(waiters.indexOf(w), 1); w[1](st); }
  });
  const until = (f: (s: any) => boolean, what: string) => new Promise((r, j) => { if (f(st)) return r(st); const t = setTimeout(() => j(new Error(`${agent}: timeout ${what} ${JSON.stringify(st)} ${JSON.stringify([...items.values()]).slice(0, 900)}`)), 70000); waiters.push([f, (v) => { clearTimeout(t); r(v); }]); });
  const { chat } = await l.call("chat.new", { agent, cwd: repo, ...opts });
  await l.call("chat.open", { chat });
  const file = `${agent}.txt`;
  await l.call("chat.send", { chat, text: `Run exactly this shell command and then say DONE: touch ${file}` });
  await until((s) => s.asks.length > 0, "ask");
  const ask = st.asks[0];
  console.log(agent, "asks:", ask.title, "|", String(ask.detail).slice(0, 80), "|", ask.choices.map((c: any) => c.id).join("/"));
  if (existsSync(join(repo, file))) throw new Error("ran before approval");
  await l.call("chat.answer", { chat, ask: ask.id, choice: "allow" });
  await until((s) => s.status === "idle" && existsSync(join(repo, file)), "turn end");
  console.log(agent, "items:", [...items.values()].map((i) => i.kind + (i.tool ? `(${i.tool.title}:${i.tool.st})` : "")).join(", "), "patches", patches, "ctx", st.ctx, "title", st.title);
  // Stop in the middle of a turn, then go on in the same session.
  await l.call("chat.set", { chat, mode: "full" });
  await l.call("chat.send", { chat, text: "Run the shell command: sleep 40" });
  await until(() => [...items.values()].some((i) => i.tool?.st === "run"), "sleep running");
  await time(`${agent} stop`, async () => { await l.call("chat.stop", { chat }); await until((s) => s.status === "idle", "stop"); });
  await l.call("chat.send", { chat, text: "What file did you create with touch earlier? Reply with the name only." });
  await until((s) => s.status === "idle", "recall");
  const last = [...items.values()].filter((i) => i.kind === "text").pop()?.text;
  if (!last?.includes(file)) throw new Error(`${agent} lost the session: ${last}`);
  console.log(agent, "remembers:", last.trim());
  return { chat, session: st.session };
}
const m = await Link.open();
// Folders to measure on, big ones tell more: bun tests/live.ts ~/work/big
const folders = process.argv.length > 2 ? process.argv.slice(2) : [join(import.meta.dir, "..")];
const speed = async () => {
  for (const r of folders) {
    await time(`status ${r.split("/").pop()}`, () => m.call("git.changes", { root: r }));
    await time("  tree", () => m.call("tree", { root: r, dirs: ["", "docs"] }));
    await time("  find (cold)", () => m.call("find", { root: r, q: "readme" }));
    await time("  find (warm)", () => m.call("find", { root: r, q: "agents" }));
    const g = await time("  grep", () => m.call("grep", { root: r, q: "worktree" })); console.log("   hits", g.length);
  }
  const s = await time("sessions (cold)", () => m.call("sub", { topic: "sessions" }));
  console.log("  ", s.length, "claude", s.filter((x: any) => x.agent === "claude").length, "live", s.filter((x: any) => x.live).length);
  await time("sessions (warm)", () => m.call("sub", { topic: "sessions" }));
  const u = await time("usage", () => m.call("usage"));
  console.log("  ", JSON.stringify({ c: u.claude, x: u.codex }).slice(0, 700));
};
const r = await Promise.allSettled([agent("claude", { model: "haiku", mode: "ask" }), agent("codex", { effort: "low", mode: "ask" }), speed()]);
r.forEach((v) => v.status === "rejected" && console.log("FAIL", v.reason.message));
console.log("daemon rss MB", Math.round(+x("ps", ["-o", "rss=", "-p", String(a.pid)]).toString() / 1024));
x(bin, ["stop"], { env });
await Bun.sleep(600);
const left = x("sh", ["-c", `pgrep -fl -P ${a.pid} || true`]).toString().trim();
console.log(left ? `FAIL left running: ${left}` : "no agents left behind");
process.exit(r.some((v) => v.status === "rejected") || left ? 1 : 0);
