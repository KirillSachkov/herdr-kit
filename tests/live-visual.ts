// Whether real agents draw in the chat by themselves, and whether what they draw is whole: bun tests/live-visual.ts [claude|codex]
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync as x } from "node:child_process";
import { read, scope } from "../herdr/mods/kit/spec.js";
const bin = join(import.meta.dir, "../target/release/herdr-kitd"), state = mkdtempSync(join(tmpdir(), "kit-state-")), dir = mkdtempSync(join(tmpdir(), "kit-repo-")), env = { ...process.env, HERDR_KIT_STATE: state };
// The checks read the engine's English texts, whatever the system speaks.
writeFileSync(join(state, "lang"), "en");
writeFileSync(join(dir, "speed.csv"), "day,read_ms,write_ms\n" + Array.from({ length: 14 }, (_, i) => `2026-12-${i + 1},${90 + i * 7},${200 - i * 5}`).join("\n"));
const a = JSON.parse(x(bin, ["ensure"], { env }).toString());
// Each: what a person would ask, and the kinds of blocks that would do.
const asks: [string, RegExp][] = [
  ["Show on a chart how reads and writes changed by day in speed.csv.", /chart/],
  ["I want to understand how the term and the rate affect a $100,000 deposit with compound interest. Let me play with them myself.", /inputs/],
  ["Compare SQLite and Postgres for a small site so that I can choose. Don't read any files.", /cards|table/], // a Markdown table is as good here
];
let bad = 0;
const check = (name: string, ok: boolean, more = "") => { if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", name, more); };
const kinds = (l: any[]): string[] => l.flatMap(b => [b.type, ...(b.items ?? []).flatMap((i: any) => i?.body ? kinds(i.body) : [])]);
async function one(agent: string, [text, want]: [string, RegExp], n: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${a.port}`), wait = new Map<number, any>(); let id = 0, items = new Map<string, any>(), status = "", sent = false;
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.send(JSON.stringify({ token: a.token }));
  const call = (op: string, args = {}) => new Promise<any>((r, j) => { wait.set(++id, (v: any) => v.ok ? r(v.data) : j(new Error(v.error))); ws.send(JSON.stringify({ id, op, ...args })); });
  const done = new Promise<void>((r, j) => {
    setTimeout(() => j(new Error(`${agent} ${n}: took too long`)), 150_000);
    ws.onmessage = m => { ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) {
      if (!v.ev) { wait.get(v.id)?.(v); continue; }
      const d = v.data; if (d?.snapshot) { items = new Map(d.snapshot.items.map((i: any) => [i.id, i])); status = d.snapshot.state.status; } if (d?.item) items.set(d.item.id, d.item); if (d?.state) status = d.state.status;
      if (sent && status === "idle" && [...items.values()].some(i => i.kind === "text")) r();
    } };
  });
  const { chat } = await call("chat.new", { agent, cwd: dir, mode: "full", title: "" });
  await call("chat.open", { chat }); await call("chat.send", { chat, text, files: [] }); sent = true;
  await done;
  const said = [...items.values()].filter(i => i.kind === "text").map(i => i.text).join("\n\n"), blocks = said.match(/^```visual\n[\s\S]*?^```$/gm) ?? [];
  writeFileSync(join(state, `${agent}-${n}.md`), said);
  const read_ = blocks.map(b => read(b) as any), all = read_.flatMap(r => r.spec ? [...kinds(r.spec.body), ...(r.spec.inputs.length ? ["inputs"] : [])] : []);
  check(`${agent} ${n} draws`, want.test(all.join()) || n === 3 && /^\|.*\|$/m.test(said), `${all.join(" ")} ${blocks.length ? "" : said.slice(0, 200)}`);
  check(`${agent} ${n} draws it whole`, read_.every(r => { if (!r.spec || kinds(r.spec.body).includes("fault")) return false; try { scope(r.spec, {}); return true; } catch { return false; } }), read_.map(r => r.error ?? "").join(""));
  ws.close();
}
const agents = process.argv[2] ? [process.argv[2]] : ["claude", "codex"];
for (const r of await Promise.allSettled(agents.flatMap(g => asks.map((q, n) => one(g, q, n + 1))))) if (r.status === "rejected") check("run", false, String(r.reason));
x(bin, ["stop"], { env });
console.log(bad ? `${bad} bad` : "all good", state);
process.exit(bad ? 1 : 0);
