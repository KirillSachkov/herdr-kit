// The engine under load and when agents misbehave. No model: agents are tests/fake-claude.ts and a deaf `codex`,
// in a home of their own. `cargo build --release && bun tests/load.ts`, about a minute.
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, chmodSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync as x, spawn } from "node:child_process";
const bin = join(import.meta.dir, "../target/release/herdr-kitd"), root = mkdtempSync(join(tmpdir(), "kit-load-")), home = join(root, "home"), path = join(root, "bin"), 
  // Not in a scratch folder: threads of those aren't listed.
  cwd = join(import.meta.dir, `../target/load-${process.pid}`);
for (const d of [home, path, cwd, join(root, "state"), join(home, ".codex/sessions"), join(home, ".claude/projects")]) mkdirSync(d, { recursive: true });
// The checks read the engine's English texts, whatever the system speaks.
writeFileSync(join(root, "state/lang"), "en");
copyFileSync(join(import.meta.dir, "visuals.ts"), join(path, "visuals.ts")); copyFileSync(join(import.meta.dir, "fake-claude.ts"), join(path, "claude")); chmodSync(join(path, "claude"), 0o755);
writeFileSync(join(path, "codex"), `#!/bin/sh\necho $$ >> ${root}/codex.pids\nexec sleep 300\n`); chmodSync(join(path, "codex"), 0o755);
const env = { ...process.env, HOME: home, HERDR_KIT_STATE: join(root, "state"), PATH: `${path}:${dirname(process.execPath)}:/usr/bin:/bin` };
const sleep = (ms: number) => Bun.sleep(ms), up = (pid: number) => { try { process.kill(pid, 0); return !x("ps", ["-o", "stat=", "-p", String(pid)]).toString().trim().startsWith("Z"); } catch { return false; } };
let bad = 0; const check = (ok: boolean, name: string, more: any = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${more === "" ? "" : `: ${more}`}`); };
const until = async (ms: number, f: () => boolean) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return Date.now() - t; await sleep(20); } return null; };

// The limit a Mac gives to what it starts.
let daemon: ReturnType<typeof spawn>, gone = false;
const serve = () => { gone = false; daemon = spawn("/bin/sh", ["-c", `ulimit -n 256; exec "${bin}" serve`], { env, stdio: ["ignore", "ignore", "inherit"] }); daemon.on("exit", () => { gone = true; }); };
const info = async () => { for (;;) { try { return JSON.parse(readFileSync(join(root, "state/daemon.json"), "utf8")); } catch { await sleep(30); } } };
// An address left by a crash, whose port and pid are somebody else's now, is not our daemon's.
const other = Bun.serve({ port: 0, fetch: () => new Response("no") }), bystander = spawn("/bin/sleep", ["300"]), stale = join(root, "stale"); mkdirSync(stale);
writeFileSync(join(stale, "daemon.json"), JSON.stringify({ pid: bystander.pid, port: other.port, token: "x" })); writeFileSync(join(stale, "daemon.lock"), "");
const run = (what: string) => { const p = Bun.spawnSync([bin, what], { env: { ...env, HERDR_KIT_STATE: stale } }); return p.stdout.toString(); };
run("stop"); await sleep(200); check(up(bystander.pid!), "stop doesn't end a stranger that got the pid of a crashed daemon");
const own = JSON.parse(run("ensure")); check(own.port !== other.port && own.pid !== bystander.pid, "and ensure starts a daemon of ours"); run("stop");
check(await until(8000, () => !up(own.pid)) !== null, "which stop ends"); bystander.kill(); other.stop(true);

serve(); let a = await info();
class Link {
  n = 0; wait = new Map<number, any>(); items = new Map<string, any>(); st: any = {}; topics: Record<string, any> = {}; ack = true; held = 0; bytes = 0; ws!: WebSocket;
  static async open() {
    const l = new Link(); l.ws = new WebSocket(`ws://127.0.0.1:${a.port}`); await new Promise((r, j) => { l.ws.onopen = r; l.ws.onerror = j; }); l.ws.send(JSON.stringify({ token: a.token }));
    l.ws.onmessage = m => { l.bytes += (m.data as string).length; if (l.ack) l.ws.send('{"ack":1}'); else l.held++; for (const v of JSON.parse(m.data as string)) {
      if (!v.ev) { l.wait.get(v.id)?.(v); l.wait.delete(v.id); continue; }
      const d = v.data; l.topics[v.ev] = d; if (!v.ev.startsWith("chat:")) continue;
      if (d.snapshot) { l.items = new Map(d.snapshot.items.map((i: any) => [i.id, i])); l.st = d.snapshot.state; } if (d.item) l.items.set(d.item.id, d.item); if (d.state) l.st = d.state;
    } };
    return l;
  }
  send(op: string, o = {}) { const id = ++this.n; return new Promise<any>(r => { this.wait.set(id, r); this.ws.send(JSON.stringify({ id, op, ...o })); }); }
  async call(op: string, o = {}) { const v = await this.send(op, o); if (!v.ok) throw new Error(`${op}: ${v.error}`); return v.data; }
  release() { this.ack = true; for (; this.held; this.held--) this.ws.send('{"ack":1}'); }
}
const start = async (l: Link, text: string) => { const { chat } = await l.call("chat.new", { agent: "claude", cwd, title: text, mode: "ask" }); await l.call("chat.open", { chat, limit: 200 }); await l.call("chat.send", { chat, text, files: [] }); return chat as string; };
try {
  const main = await Link.open();
  await main.call("sub", { topic: "chats" }); await main.call("sub", { topic: "sessions" });

  // Twelve agents say all they can to twelve views; one of the views is slow.
  const links = await Promise.all(Array.from({ length: 12 }, () => Link.open())), cpu = () => [a.pid, a.host].reduce((total, pid) => {
    const [m, s] = x("ps", ["-o", "time=", "-p", String(pid)]).toString().trim().split(":").map(Number);
    return total + m * 60 + s;
  }, 0);
  const chats = await Promise.all(links.map((l, i) => start(l, `storm 8 n${i}`))), from = cpu(), t0 = Date.now(), pings: number[] = [];
  links[0].ack = false;
  await sleep(1500); const again = links[0].send("chat.open", { chat: chats[0], limit: 200 });
  while (Date.now() - t0 < 6000) { const t = performance.now(); await main.call("git.worktrees", { root: cwd }).catch(() => {}); await main.send("nothing"); pings.push(performance.now() - t); await sleep(15); }
  const used = (cpu() - from) / ((Date.now() - t0) / 1000);
  pings.sort((x, y) => x - y);
  check(pings.at(-1)! < 150, "answers stay quick under twelve agents", `half within ${pings[pings.length >> 1].toFixed(1)} ms, worst ${pings.at(-1)!.toFixed(0)} ms`);
  check(used < 0.6, "and cost little", `${Math.round(used * 100)} % of a core`);
  await sleep(4500); links[0].release(); await again;
  check(await until(8000, () => links.every(l => l.st.status === "idle")) !== null, "all twelve end", links.map(l => l.st.status).join(" "));
  const fresh = await Link.open(); await fresh.call("chat.open", { chat: chats[0], limit: 200 }); await sleep(200);
  const told = (l: Link) => JSON.stringify([...l.items.values()]);
  check(told(links[0]) === told(fresh), "a view that fell behind ends with the same conversation", `${links[0].items.size} and ${fresh.items.size} items`);
  check(JSON.parse(readFileSync(join(root, "state/chats.json"), "utf8")).length === 12, "every chat is saved");
  const mb = [a.pid, a.host].reduce((sum, pid) => sum + Number(x("ps", ["-o", "rss=", "-p", String(pid)])), 0) / 1024; check(mb < 200, "memory", `${mb.toFixed(0)} MB`);

  // A codex that never answers: Claude's side goes on, nothing piles up.
  const list = main.send("chat.new", { agent: "codex", cwd }).then(r => r.ok && main.send("chat.send", { chat: r.data.chat, text: "x", files: [] }));
  writeFileSync(join(home, ".codex/sessions/x.jsonl"), "{}"); await sleep(2500);
  const l0 = await Link.open(), c0 = await start(l0, "A new conversation");
  const seen = await until(8000, () => (main.topics.sessions ?? []).some((s: any) => s.session === l0.st.session));
  check(seen !== null, "a new thread is listed while Codex hangs", seen === null ? "not in 8 s" : `${seen} ms`);
  const r = await Promise.race([list, sleep(20_000).then(() => null)]); check(r !== null && r !== undefined && r.ok === false, "a hung Codex becomes an error", r?.error ?? "nothing in 20 s");
  await sleep(500); const pids = readFileSync(join(root, "codex.pids"), "utf8").trim().split("\n").map(Number).filter(up); check(pids.length <= 1, "and leaves no processes behind", `${pids.length} of them`);

  const o = await Link.open(); await start(o, "orphan"); await until(5000, () => o.st.status === "working");
  const fell = await until(8000, () => o.st.status === "idle"); check(fell !== null, "an agent that was killed is noticed", fell === null ? "not in 8 s" : `${fell} ms`);
  const b = await Link.open(); await start(b, "bytes"); const over = await until(6000, () => b.st.status === "idle" && [...b.items.values()].some(i => i.text?.startsWith("Done")));
  check(over !== null, "a line that is not text is skipped");
  const d = await Link.open(), dc = await start(d, "deaf"); await until(4000, () => [...d.items.values()].some(i => i.text === "I can't hear you.")); await d.call("chat.stop", { chat: dc });
  const quiet = await until(25_000, () => d.st.status === "idle"); check(quiet !== null, "an agent that ignores Stop is ended", quiet === null ? "not in 25 s" : `${quiet} ms`);
  const alive = x("ps", ["-axo", "command="]).toString().split("\n").filter(s => s.includes(d.st.session)).length; check(alive === 0, "and its process is gone");

  // Settings changed in the middle of a turn are for the next one: this one goes on, and hears what is said on the way.
  const m = await Link.open(), mc = await start(m, "storm 4 settings"); await until(4000, () => m.st.status === "working" && m.items.size > 2);
  await m.call("chat.set", { chat: mc, mode: "edits" }); const items = m.items.size; await m.call("chat.send", { chat: mc, text: "and one more thing", files: [] });
  await sleep(700); check(m.st.status === "working" && m.items.size > items && ![...m.items.values()].some(i => i.kind === "error" || i.text === "Stopped"), "a changed setting doesn't cut the turn", `${m.st.status}, ${items} → ${m.items.size}`);
  await until(15_000, () => m.st.status === "idle");

  // A waiting message that can't go stays in the queue and says why.
  const q = await Link.open(), qc = await start(q, "storm 2 stiff queue"); await until(4000, () => q.st.status === "working");
  // `stiff`: it takes no new settings as it runs, so another one must start.
  await q.call("chat.send", { chat: qc, text: "later on", files: [], later: true }); await q.call("chat.set", { chat: qc, mode: "edits" });
  chmodSync(join(path, "claude"), 0o644); const why = await until(20_000, () => q.st.status === "idle" && [...q.items.values()].some(i => i.kind === "error"));
  // Asked anew: a view alone may still show what the engine has forgotten.
  await q.call("chat.open", { chat: qc, limit: 200 }); await sleep(200);
  const shown = [...q.items.values()]; check(shown.some(i => i.text === "later on") || q.st.queue.some((x: any) => x.text === "later on"), "a waiting message is never lost"); check(why !== null, "and its trouble is told", shown.find(i => i.kind === "error")?.text ?? "");
  check(shown.some(i => i.kind === "error"), "and stays when the chat is opened anew");
  chmodSync(join(path, "claude"), 0o755);

  // Settings go to the agent that runs: what it does in the background goes on.
  const count = (s: string) => x("ps", ["-axo", "command="]).toString().split("\n").filter(l => l.trim() === s).length, second = 100_000 + process.pid, sh = `sleep ${second}`;
  const g = await Link.open(), gc = await start(g, `shell ${second} and back`); await until(6000, () => g.st.status === "idle" && g.st.jobs.length === 1);
  await g.call("chat.set", { chat: gc, mode: "edits", effort: "low" }); await g.call("chat.send", { chat: gc, text: "carry on", files: [] }); await until(6000, () => g.st.status === "idle");
  check(count(sh) === 1 && g.st.jobs.length === 1, "new settings leave background work alone", `${count(sh)} running, ${g.st.jobs.length} listed`);

  // `/clear` goes on in another session, and the chat with it.
  const before = g.st.session; await g.call("chat.send", { chat: gc, text: "/clear", files: [] }); await until(6000, () => g.st.status === "idle" && g.st.session !== before);
  await g.call("chat.send", { chat: gc, text: "after the clear", files: [] }); await until(6000, () => g.st.status === "idle");
  const after = [...g.items.values()].map(i => i.text); check(g.st.session !== before && after[0] === "The conversation starts anew. The previous one is in the search" && !after.some(t => t?.includes("carry on")), "a cleared chat shows its new conversation", after.join(" | "));

  // Said on the way and not taken when Stop came: back to the queue, and there it stays.
  await g.call("chat.send", { chat: gc, text: "slow", files: [] }); await until(4000, () => g.st.status === "working" && g.items.size > after.length + 1);
  await g.call("chat.send", { chat: gc, text: "never arrived", files: [] }); await g.call("chat.stop", { chat: gc }); await until(6000, () => g.st.status === "idle"); await sleep(300);
  check(g.st.status === "idle" && g.st.queue.length === 1 && g.st.queue[0].text === "never arrived" && ![...g.items.values()].some(i => i.text === "never arrived" && i.kind === "user"), "a message the agent didn't take waits after Stop", JSON.stringify(g.st.queue));

  // The link goes while a message is on its way: the next one asks after it, and waits for its end.
  const lone = await Link.open(), nc = await start(lone, "hello"), other = await Link.open(); await until(8000, () => lone.st.status === "idle");
  lone.call("chat.send", { chat: nc, text: "said once", files: [], mark: "s1" }).catch(() => {}); await other.call("chat.open", { chat: nc }); await until(4000, () => [...other.items.values()].some(i => i.text === "said once")); lone.ws.close();
  check(await other.call("chat.sent", { chat: nc, mark: "s1" }) === true, "a message whose sender lost the link is known by its mark");

  // Of the agents started ahead of time only the last one is kept.
  for (const effort of ["low", "medium", "high"]) await g.call("chat.prepare", { agent: "claude", cwd, mode: "ask", effort });
  const spares = () => x("ps", ["-axo", "command="]).toString().split("\n").filter(l => l.includes(root) && /--effort (low|medium|high)/.test(l) && l.includes("--permission-mode default")).length;
  await until(3000, () => spares() === 1); check(spares() === 1, "one agent waits ahead of time", spares());

  // The public listener disappears mid-turn. No new turn or permission request.
  const ask = await Link.open(), ac = await start(ask, "ask");
  await until(5000, () => ask.st.asks?.length);
  const question = ask.st.asks[0].id, host = a.host;
  await ask.call("chat.send", { chat: ac, text: "once only", later: true, mark: "m1" });
  process.kill(a.pid, "SIGKILL"); await until(3000, () => gone);
  rmSync(join(root, "state/daemon.json"), { force: true });
  serve(); a = await info();
  const back = await Link.open(); await back.call("chat.open", { chat: ac });
  await until(3000, () => back.st.asks?.length);
  check(a.host === host && back.st.asks[0].id === question && back.st.queue.length === 1,
    "after a crash the same agent still waits for the same answer");
  check(await back.call("chat.sent", { chat: ac, mark: "m1" }) === true && await back.call("chat.sent", { chat: ac, mark: "m2" }) === false, "and a window whose link went learns which of its messages got there");
  await back.call("chat.answer", { chat: ac, ask: question, choice: "deny" });
  await until(8000, () => back.st.status === "idle" && [...back.items.values()].at(-1)?.text?.includes("once only"));
  check([...back.items.values()].filter(i => i.kind === "user" && i.text === "once only").length === 1 && !back.st.queue.length,
    "one answer releases the queued message exactly once");

  // If the session host itself dies, no blind replay of a possibly completed command.
  await back.call("chat.send", { chat: gc, text: `slow shell ${second}`, files: [] }); await until(5000, () => count(sh) === 2); await sleep(1500);
  process.kill(a.host, "SIGKILL"); await until(3000, () => gone); rmSync(join(root, "state/daemon.json"), { force: true });
  check(count(sh) === 2, "a crash leaves agents at work", count(sh)); serve(); a = await info();
  const agents = () => x("ps", ["-axo", "command="]).toString().split("\n").filter(l => l.includes(join(path, "claude"))).length;
  await sleep(300); check(count(sh) === 0 && agents() === 0, "and the next daemon ends them with their commands", `${count(sh)} and ${agents()}`);
  const h = await Link.open(); await h.call("chat.open", { chat: gc, limit: 200 }); await until(2000, () => !!h.st.queue);
  check(h.st.status === "idle" && h.st.queue.length === 1 && [...h.items.values()].at(-1).kind === "error", "the queue is still there and the feed ends with what happened", [...h.items.values()].at(-1).text);
  await h.call("chat.queue", { chat: gc, of: h.st.queue[0].id, do: "now" }); await until(8000, () => h.st.status === "idle" && [...h.items.values()].at(-1)?.text?.includes("never arrived"));
  check(h.st.queue.length === 0 && [...h.items.values()].at(-1).text.startsWith("Done"), "and goes when asked", [...h.items.values()].at(-1).text);

  // More windows than the system lets in.
  const many: WebSocket[] = []; for (let i = 0; i < 300; i++) { const w = new WebSocket(`ws://127.0.0.1:${a.port}`); w.onerror = () => {}; many.push(w); }
  await sleep(2500); for (const w of many) w.close(); await sleep(1500);
  check(!gone && (await Promise.race([Link.open().then(l => l.send("nothing")).then(() => true, () => false), sleep(4000).then(() => false)])), "300 connections at once don't end the engine");
} finally {
  Bun.spawnSync([bin, "stop"], { env }); await until(12_000, () => gone);
  const left = x("ps", ["-axo", "pid=,command="]).toString().split("\n").filter(s => s.includes(root)); check(gone && !left.length, "nothing is left after it", left.length);
  for (const s of left) try { process.kill(Number(s.trim().split(" ")[0]), "SIGKILL"); } catch {}
  daemon!.kill("SIGKILL"); for (const d of [root, cwd]) rmSync(d, { recursive: true, force: true });
}
console.log(bad ? `${bad} failed` : "all good"); process.exit(bad ? 1 : 0);
