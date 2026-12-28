// Inside the container: what the window and the engine cost while a person works in them. bench/bench speed [name] [times]
// A heavy life first: a thousand sessions and a conversation of four thousand steps. Then one thing at a time, for some seconds each.
// `main` is the window's own thread, where the mod runs and the frame is laid out; the pixels are drawn by the processor here, not by a graphics card, and aren't counted.
// `js` is the mod's code, `build` its description made into elements, `frame` the whole of a frame with the layout: Herdr counts these itself (HERDR_APP_BENCH). `at work`: the longest it was busy without a break, that is what a person feels; `late`: how long a timer of the mod had to wait, which here is half waiting for the drawn pixels.
// Run several times, each number is the middle one: compare by that.
import { existsSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { execFileSync, execSync } from "node:child_process";
// A thread of its own watches the window's: this one waits for each key.
if (!Bun.isMainThread) {
  const [file] = process.argv.slice(2), b = Buffer.alloc(64), f = openSync(file, "r"); let was = [0, 0], run = 0, most = 0;
  onmessage = () => { postMessage(most); most = run = 0; };
  setInterval(() => { const now = [performance.now(), Number(b.toString("utf8", 0, readSync(f, b, 0, 64, 0)).split(" ")[0]) / 1e6], did = now[1] - was[1]; run = was[0] && did > (now[0] - was[0]) * 0.8 ? run + did : 0; most = Math.max(most, run); was = now; }, 3);
  await new Promise(() => {});
}
const home = process.env.HOME!, only = process.argv[2] === "all" ? "" : process.argv[2], times = Number(process.argv[3] ?? 1), sleep = (ms: number) => Bun.sleep(ms), sh = (s: string) => execSync(s, { env: { ...process.env, DISPLAY: ":7" } }).toString();
if (!existsSync(`${home}/work/project-0`)) { execFileSync("bun", ["/repo/tests/seed.ts", home]); sh("herdr-kitd stop"); await sleep(1500); }
const pid = (n: string) => Number(sh(`pgrep -xo ${n}`)), app = pid("herdr-app"), kitd = pid("herdr-kitd");
/** Milliseconds of the processor so far. */
const cpu = (p: number, thread = false) => { if (thread) return Number(readFileSync(`/proc/${p}/task/${p}/schedstat`, "utf8").split(" ")[0]) / 1e6; const f = readFileSync(`/proc/${p}/stat`, "utf8").replace(/^.*\) /, "").split(" "); return (Number(f[11]) + Number(f[12])) * 10; };
/** What Herdr has counted so far; it writes once a second. */
const FRAMES = "/tmp/frames.jsonl", frames = () => (existsSync(FRAMES) ? readFileSync(FRAMES, "utf8") : "").split("\n").filter(l => l.endsWith("}")).map(l => JSON.parse(l)).reduce((a, l) => ({ js: a.js + l.script_ms, build: a.build + l.materialize_ms, frame: a.frame + l.frame_ms, n: a.n + l.window }), { js: 0, build: 0, frame: 0, n: 0 });
const middle = (l: number[]) => [...l].sort((a, b) => a - b)[l.length >> 1];
const mb = (p: number) => Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, "utf8"))![1]) / 1024);

const a = JSON.parse(readFileSync(`${home}/.local/state/herdr-kit/daemon.json`, "utf8")), ws = new WebSocket(`ws://127.0.0.1:${a.port}`), wait = new Map<number, (v: any) => void>(); let n = 0;
await new Promise(r => { ws.onopen = r; }); ws.send(JSON.stringify({ token: a.token }));
ws.onmessage = m => { ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) wait.get(v.id)?.(v); };
const call = async (op: string, o = {}) => { const id = ++n, v = await new Promise<any>(r => { wait.set(id, r); ws.send(JSON.stringify({ id, op, ...o })); }); if (!v.ok) throw new Error(`${op}: ${v.error}`); return v.data; };
// A repository with a long file and a long list of changes.
if (!existsSync(`${home}/work/big`)) sh(`mkdir -p ${home}/work/big/src && cd ${home}/work/big && git init -q && for i in $(seq 400); do for j in $(seq 30); do echo "export const value$j = compute($i, \\"part $j\\"); // check the form"; done > src/part-$i.ts; done && for j in $(seq 8000); do echo "export function step$j(form, list) { return list.map(x => form.check(x, $j)); } // the error stays"; done > src/huge.ts && git add . && git commit -qm "Initial commit" && for i in $(seq 120); do sed -i "3,20s/compute/reckon/" src/part-$i.ts; done && sed -i "100,2600s/check/verify/" src/huge.ts`);
// And a long page to read.
if (!existsSync(`${home}/work/big/long.md`)) { writeFileSync(`${home}/work/big/long.md`, Array.from({ length: 120 }, (_, i) => `## Part ${i}\n\nThe **form** checks \`part-${i}.ts\` and [shows](src/part-${i}.ts) what is wrong with it, a line for each field that needs a look.\n\n- the first field of ${i}\n- the second one\n`).join("\n")); sh(`cd ${home}/work/big && git add long.md && git commit -qm "A long page"`); }
const list = await call("sub", { topic: "chats" }), uid = (k: number) => `${k.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const chats: Record<string, string> = {};
for (const k of [9, 8, 7, 6, 5, 4, 3, 2, 1]) chats[k] = list.find((c: any) => c.session === uid(k))?.id ?? (await call("chat.new", { agent: "claude", session: uid(k), cwd: `${home}/work/project-${k - 1}`, title: k === 1 ? "Huge talk" : `Task ${k - 1}` })).chat;
const live = list.find((c: any) => c.title === "Storm")?.id ?? (await call("chat.new", { agent: "claude", cwd: `${home}/work/shop`, title: "Storm", mode: "full" })).chat;
await call("chat.set", { chat: live, title: "Storm" });
const big = list.find((c: any) => c.title === "Big repository")?.id ?? (await call("chat.new", { agent: "claude", cwd: `${home}/work/big`, title: "Big repository", mode: "full" })).chat;
await call("chat.set", { chat: big, title: "Big repository" });
const ask = async (name: string, op: string, o = {}, times = 20) => { const l = []; for (let i = 0; i < times; i++) { const t = performance.now(); await call(op, o); l.push(performance.now() - t); } l.sort((x, y) => x - y); console.log(`engine  ${name.padEnd(34)} half ${l[times >> 1].toFixed(1)} ms, worst ${l.at(-1)!.toFixed(1)} ms`); };

const key = (k: string) => sh(`xdotool key ${k}`), type = (s: string, ms = 50) => sh(`xdotool type --delay ${ms} '${s}'`), at = (x: number, y: number) => sh(`xdotool mousemove ${x * 2} ${y * 2}`);
const eye = new Worker(import.meta.url, { argv: [`/proc/${app}/task/${app}/schedstat`] }), worked = () => new Promise<number>(r => { eye.onmessage = m => r(m.data); eye.postMessage(0); });
/** Runs `act` with the meter on and says what it cost. `ready` goes before each time. */
async function measure(name: string, act: () => Promise<any> | any, ready?: () => Promise<any> | any) {
  if (only && !name.includes(only)) return;
  const all: any[] = [];
  for (let k = 0; k < times; k++) {
    await ready?.();
    const from = readFileSync("/tmp/app.log", "utf8").length;
    sh("herdr-app do kit.perf"); await sleep(1300);
    const f = frames(), t = Date.now(), c = [cpu(app, true), cpu(kitd)]; await worked(); await act(); const ms = Date.now() - t, main = cpu(app, true) - c[0], engine = cpu(kitd) - c[1], work = await worked();
    await sleep(1300); const g = frames();
    sh("herdr-app do kit.perf"); await sleep(700);
    const parts: Record<string, any> = {}; let stall = 0;
    for (const l of readFileSync("/tmp/app.log", "utf8").slice(from).split("\n").filter(l => l.includes("kit-perf "))) {
      const [, part, rest] = /kit-perf ([\w-]+): (.*)/.exec(l)!;
      stall = Math.max(stall, Number(/stall=(-?\d+)/.exec(rest)?.[1] ?? 0));
      for (const m of rest.matchAll(/([\w-]+) n=(\d+) avg=([\d.]+) max=(\d+)/g)) { const p = parts[`${part}.${m[1]}`] ??= { n: 0, sum: 0, max: 0 }; p.n += +m[2]; p.sum += m[2] * +m[3]; p.max = Math.max(p.max, +m[4]); }
    }
    all.push({ work, main: main / ms * 100, engine: engine / ms * 100, stall, js: g.js - f.js, build: g.build - f.build, frame: g.frame - f.frame, n: g.n - f.n, parts });
  }
  const of = (k: string) => Math.round(middle(all.map(r => r[k]))), last = all.sort((x, y) => x.main - y.main)[times >> 1].parts;
  const top = Object.entries(last).sort((x: any, y: any) => y[1].sum - x[1].sum).slice(0, 5).map(([k, p]: any) => `${k} ${p.n}×${(p.sum / p.n).toFixed(1)} max ${p.max}`).join(", ");
  console.log(`window  ${name.padEnd(34)} main ${String(of("main")).padStart(3)} %, engine ${String(of("engine")).padStart(3)} %, at work for ${String(of("work")).padStart(4)} ms at a time${times > 1 ? ` (${all.map(r => Math.round(r.work)).sort((x, y) => x - y).join(" ")})` : ""}, late ${of("stall")} | ${of("n")} frames ${of("frame")} ms, js ${of("js")}, build ${of("build")} | ${top}`);
}

if (!only) {
  console.log(`memory  window ${mb(app)} MB, engine ${mb(kitd)} MB`);
  await ask("open a chat of 4000 steps", "chat.open", { chat: chats[1], limit: 60 }); await ask("open a small chat", "chat.open", { chat: chats[5], limit: 60 });
  await ask("find a file", "find", { root: `${home}/work/shop`, q: "lo" }); await ask("commands", "commands", { agent: "claude", cwd: `${home}/work/shop` }); await ask("branches", "git.trees", { root: `${home}/work/shop` });
}
const go = async (id: string) => {
  const list = (await call("sub", { topic: "chats" })).filter((c: any) => c.open).sort((x: any, y: any) => y.open - x.open);
  const position = list.findIndex((c: any) => c.id === id) + 1;
  if (!position) throw Error("The measured thread is closed");
  // The numbered scroll fixtures can push a measured thread past the
  // nine shortcuts. xdotool takes "10" as a raw keycode and opens #1.
  key(`ctrl+${Math.min(position, 9)}`);
  for (let n = 9; n < position; n++) { await sleep(220); key("alt+Down"); }
  await sleep(1200);
};
const wheel = async (n: number, b: number) => { for (let i = 0; i < n; i++) { sh(`xdotool click ${b}`); await sleep(40); } }, storm = (id: string, s = 5) => call("chat.send", { chat: id, text: `storm ${s}`, files: [] });
const closed = async () => { key("ctrl+shift+e"); await sleep(400); key("ctrl+shift+e"); await sleep(700); };
at(700, 400); key("ctrl+1"); await sleep(1000);
await measure("nothing happens", () => sleep(3000));
await measure("switching, 4 a second", async () => { for (let i = 0; i < 20; i++) { key("alt+Down"); await sleep(210); } });
await measure("the switch key held down", async () => { sh("xdotool keydown alt; for i in $(seq 90); do xdotool key Down; sleep 0.02; done; xdotool keyup alt"); await sleep(500); });
await measure("a new thread and back", async () => { for (let i = 0; i < 5; i++) { key("ctrl+shift+n"); await sleep(400); key("ctrl+3"); await sleep(400); } });
await measure("menus and windows", async () => { for (let i = 0; i < 4; i++) { key("ctrl+shift+slash"); await sleep(300); key("Escape"); await sleep(200); at(120, 130); sh("xdotool click 3"); await sleep(300); key("Escape"); await sleep(200); } at(700, 400); });
await measure("scrolling the huge one", async () => { await wheel(45, 4); await wheel(15, 5); }, async () => {
  await go(chats[1]);
  // Selecting the same chat preserves its position. Compare the same
  // stretch each time, including on versions that don't handle End.
  if (times > 1) { sh("xdotool click --repeat 55 --delay 8 5"); await sleep(600); }
});
await measure("typing in the huge one", async () => { key("ctrl+l"); type("the quick brown fox jumps over the lazy dog and runs away from it", 45); key("ctrl+a"); key("BackSpace"); }, () => go(chats[1]));
// Keep moving through earlier pages, including their first layout.
await measure("continuous history", async () => {
  sh("xdotool click --repeat 220 --delay 27 4");
  sh("xdotool click --repeat 40 --delay 27 5");
}, () => go(chats[1]));
await measure("an agent that talks on screen", async () => { await storm(live); await sleep(5000); }, () => go(live));
await measure("three at work behind", async () => { for (const id of [live, chats[8], chats[9]]) await storm(id); await sleep(5000); }, () => go(chats[5]));
await measure("work in the background", async () => { await call("chat.send", { chat: live, text: "back beside", files: [] }); await sleep(5000); await call("chat.stop", { chat: live }).catch(() => {}); }, () => go(live));
await measure("files, changes and back", async () => { for (let i = 0; i < 6; i++) { key("ctrl+shift+e"); await sleep(400); key("ctrl+shift+g"); await sleep(400); } key("ctrl+shift+g"); }, () => go(chats[5]));
await measure("a file of 8000 lines", async () => { key("ctrl+shift+o"); await sleep(400); type("huge"); await sleep(400); key("Return"); await sleep(800); at(1100, 400); await wheel(30, 5); await wheel(10, 4); at(700, 400); }, async () => { await go(big); await closed(); });
await measure("a long page of Markdown", async () => { key("ctrl+shift+o"); await sleep(400); type("long.md"); await sleep(400); key("Return"); await sleep(800); at(1100, 400); await wheel(30, 5); for (let y = 200; y < 600; y += 20) { at(1100, y); await sleep(30); } await wheel(10, 4); at(700, 400); }, async () => { await go(big); await closed(); });
await measure("changes in 121 files", async () => { key("ctrl+shift+g"); await sleep(1000); at(1150, 500); await wheel(30, 5); await wheel(10, 4); at(700, 400); }, async () => { await go(big); await closed(); });
await closed();
await measure("the terminal on the right", async () => { for (let i = 0; i < 3; i++) { key("ctrl+shift+j"); await sleep(700); key("ctrl+shift+j"); await sleep(500); } }, () => go(big));
await measure("the search through all sessions", async () => { key("ctrl+shift+k"); await sleep(400); type("task 12", 120); await sleep(800); key("Escape"); });
if (!only) {
  const was = [mb(app), mb(kitd)]; for (let i = 0; i < 100; i++) { key("alt+Down"); await sleep(50); } await sleep(1500);
  console.log(`memory  after 100 switches: window ${was[0]} → ${mb(app)} MB, engine ${was[1]} → ${mb(kitd)} MB`);
}
process.exit(0);
