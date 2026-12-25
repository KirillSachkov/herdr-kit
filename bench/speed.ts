// Inside the container: what the window and the engine cost while a person works in them. bench/bench speed [name]
// A heavy life first: a thousand sessions and a conversation of four thousand steps. Then one thing at a time, for some seconds each.
// `main` is the window's own thread, where the mod runs and the frame is laid out; the pixels are drawn by the processor here, not by a graphics card, and aren't counted.
import { existsSync, readFileSync } from "node:fs";
import { execFileSync, execSync } from "node:child_process";
const home = process.env.HOME!, only = process.argv[2], sleep = (ms: number) => Bun.sleep(ms), sh = (s: string) => execSync(s, { env: { ...process.env, DISPLAY: ":7" } }).toString();
if (!existsSync(`${home}/work/project-0`)) { execFileSync("bun", ["/repo/tests/seed.ts", home]); sh("herdr-kitd stop"); await sleep(1500); }
const pid = (n: string) => Number(sh(`pgrep -xo ${n}`)), app = pid("herdr-app"), kitd = pid("herdr-kitd");
/** Milliseconds of the processor so far. */
const cpu = (p: number, thread = false) => { const f = readFileSync(thread ? `/proc/${p}/task/${p}/stat` : `/proc/${p}/stat`, "utf8").replace(/^.*\) /, "").split(" "); return (Number(f[11]) + Number(f[12])) * 10; };
const mb = (p: number) => Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, "utf8"))![1]) / 1024);

const a = JSON.parse(readFileSync(`${home}/.local/state/herdr-kit/daemon.json`, "utf8")), ws = new WebSocket(`ws://127.0.0.1:${a.port}`), wait = new Map<number, (v: any) => void>(); let n = 0;
await new Promise(r => { ws.onopen = r; }); ws.send(JSON.stringify({ token: a.token }));
ws.onmessage = m => { ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) wait.get(v.id)?.(v); };
const call = async (op: string, o = {}) => { const id = ++n, v = await new Promise<any>(r => { wait.set(id, r); ws.send(JSON.stringify({ id, op, ...o })); }); if (!v.ok) throw new Error(`${op}: ${v.error}`); return v.data; };
const list = await call("sub", { topic: "chats" }), uid = (k: number) => `${k.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const chats: Record<string, string> = {};
for (const k of [9, 8, 7, 6, 5, 4, 3, 2, 1]) chats[k] = list.find((c: any) => c.session === uid(k))?.id ?? (await call("chat.new", { agent: "claude", session: uid(k), cwd: `${home}/work/project-${k - 1}`, title: k === 1 ? "Huge talk" : `Task ${k - 1}` })).chat;
const live = list.find((c: any) => c.title === "Storm")?.id ?? (await call("chat.new", { agent: "claude", cwd: `${home}/work/shop`, title: "Storm", mode: "full" })).chat;
await call("chat.set", { chat: live, title: "Storm" });
const ask = async (name: string, op: string, o = {}, times = 20) => { const l = []; for (let i = 0; i < times; i++) { const t = performance.now(); await call(op, o); l.push(performance.now() - t); } l.sort((x, y) => x - y); console.log(`engine  ${name.padEnd(34)} half ${l[times >> 1].toFixed(1)} ms, worst ${l.at(-1)!.toFixed(1)} ms`); };

const key = (k: string) => sh(`xdotool key ${k}`), type = (s: string, ms = 50) => sh(`xdotool type --delay ${ms} '${s}'`), at = (x: number, y: number) => sh(`xdotool mousemove ${x * 2} ${y * 2}`);
/** Runs `act` with the meter on and says what it cost. */
async function measure(name: string, act: () => Promise<any> | any) {
  if (only && !name.includes(only)) return;
  const from = readFileSync("/tmp/app.log", "utf8").length;
  sh("herdr-app do kit.perf"); await sleep(300);
  const t = Date.now(), c = [cpu(app, true), cpu(kitd)]; await act(); const ms = Date.now() - t, used = [cpu(app, true) - c[0], cpu(kitd) - c[1]];
  sh("herdr-app do kit.perf"); await sleep(700);
  const parts: Record<string, any> = {}; let stall = 0;
  for (const l of readFileSync("/tmp/app.log", "utf8").slice(from).split("\n").filter(l => l.includes("kit-perf "))) {
    const [, part, rest] = /kit-perf ([\w-]+): (.*)/.exec(l)!;
    stall = Math.max(stall, Number(/stall=(-?\d+)/.exec(rest)?.[1] ?? 0));
    for (const m of rest.matchAll(/([\w-]+) n=(\d+) avg=([\d.]+) max=(\d+)/g)) { const p = parts[`${part}.${m[1]}`] ??= { n: 0, sum: 0, max: 0 }; p.n += +m[2]; p.sum += m[2] * +m[3]; p.max = Math.max(p.max, +m[4]); }
  }
  const top = Object.entries(parts).sort((x, y) => y[1].sum - x[1].sum).slice(0, 5).map(([k, p]) => `${k} ${p.n}×${(p.sum / p.n).toFixed(1)} max ${p.max}`).join(", ");
  console.log(`window  ${name.padEnd(34)} main ${String(Math.round(used[0] / ms * 100)).padStart(3)} %, engine ${String(Math.round(used[1] / ms * 100)).padStart(3)} %, stood still ${stall} ms | ${top}`);
}

if (!only) {
  console.log(`memory  window ${mb(app)} MB, engine ${mb(kitd)} MB`);
  await ask("open a chat of 4000 steps", "chat.open", { chat: chats[1], limit: 60 }); await ask("open a small chat", "chat.open", { chat: chats[5], limit: 60 });
  await ask("find a file", "find", { root: `${home}/work/shop`, q: "lo" }); await ask("commands", "commands", { agent: "claude", cwd: `${home}/work/shop` }); await ask("branches", "git.trees", { root: `${home}/work/shop` });
}
at(700, 400); key("ctrl+1"); await sleep(1500);
await measure("nothing happens", () => sleep(3000));
await measure("switching, 4 a second", async () => { for (let i = 0; i < 20; i++) { key("alt+Down"); await sleep(210); } });
await measure("the switch key held down", async () => { sh("xdotool keydown alt; for i in $(seq 90); do xdotool key Down; sleep 0.02; done; xdotool keyup alt"); await sleep(500); });
const go = async (id: string) => { const l = (await call("sub", { topic: "chats" })).filter((c: any) => c.open).sort((x: any, y: any) => y.open - x.open); key(`ctrl+${l.findIndex((c: any) => c.id === id) + 1}`); await sleep(1500); };
await go(chats[1]);
await measure("scrolling the huge one", async () => { for (let i = 0; i < 60; i++) { sh(`xdotool click ${i < 45 ? 4 : 5}`); await sleep(50); } });
await measure("typing in the huge one", async () => { key("ctrl+l"); type("the quick brown fox jumps over the lazy dog and runs away from it", 45); });
key("ctrl+a"); key("BackSpace");
await go(live);
await measure("an agent that talks on screen", async () => { await call("chat.send", { chat: live, text: "storm 6", files: [] }); await sleep(5000); });
await go(chats[5]);
await measure("the same behind another thread", async () => { await call("chat.send", { chat: live, text: "storm 6", files: [] }); await sleep(5000); });
await measure("files, changes and back", async () => { for (let i = 0; i < 6; i++) { key("ctrl+shift+e"); await sleep(400); key("ctrl+shift+g"); await sleep(400); } key("ctrl+shift+g"); });
await measure("the search through all sessions", async () => { key("ctrl+k"); await sleep(400); type("task 12", 120); await sleep(800); key("Escape"); });
if (!only) {
  const was = [mb(app), mb(kitd)]; for (let i = 0; i < 100; i++) { key("alt+Down"); await sleep(50); } await sleep(1500);
  console.log(`memory  after 100 switches: window ${was[0]} → ${mb(app)} MB, engine ${was[1]} → ${mb(kitd)} MB`);
}
process.exit(0);
