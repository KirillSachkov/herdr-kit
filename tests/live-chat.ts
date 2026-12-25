// What a chat adds to a conversation: attachments, a copy, a new checkout, the way to a terminal and back,
// a start ahead of time. Real agents, a throwaway repo: bun tests/live-chat.ts
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync as x } from "node:child_process";
const bin = join(import.meta.dir, "../target/release/herdr-kitd");
const state = mkdtempSync(join(tmpdir(), "kit-state-")), repo = mkdtempSync(join(tmpdir(), "kit-repo-")), trees = realpathSync(mkdtempSync(join(tmpdir(), "kit-trees-")));
const env = { ...process.env, HERDR_KIT_STATE: state, HERDR_KIT_WORKTREES: trees };
// The checks read the engine's English texts, whatever the system speaks.
writeFileSync(join(state, "lang"), "en");
const git = (...a: string[]) => x("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo }).toString();
git("init", "-q", "-b", "main");
writeFileSync(join(repo, "secret.txt"), "the password is mango\n");
git("add", "."); git("commit", "-qm", "one");
// A red square, 64x64.
x("python3", ["-c", `import zlib,struct
r=b''.join(b'\\0'+b'\\xff\\0\\0'*64 for _ in range(64))
c=lambda t,d:struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d))
open('${repo}/pic.png','wb').write(b'\\x89PNG\\r\\n\\x1a\\n'+c(b'IHDR',struct.pack('>IIBBBBB',64,64,8,2,0,0,0))+c(b'IDAT',zlib.compress(r))+c(b'IEND',b''))`]);
const a = JSON.parse(x(bin, ["ensure"], { env }).toString());
class Link {
  n = 0; wait = new Map<number, any>(); items = new Map<string, any>(); st: any = {}; ws!: WebSocket; subs = new Set<() => void>();
  static async open() {
    const l = new Link(); l.ws = new WebSocket(`ws://127.0.0.1:${a.port}`);
    await new Promise((r, j) => { l.ws.onopen = r; l.ws.onerror = j; });
    l.ws.send(JSON.stringify({ token: a.token }));
    l.ws.onmessage = m => { l.ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) {
      if (!v.ev) { l.wait.get(v.id)?.(v); l.wait.delete(v.id); continue; }
      const d = v.data; if (d?.snapshot) { l.items = new Map(d.snapshot.items.map((i: any) => [i.id, i])); l.st = d.snapshot.state; } if (d?.item) l.items.set(d.item.id, d.item); if (d?.state) l.st = d.state;
      l.subs.forEach(f => f());
    } };
    return l;
  }
  async call(op: string, args = {}) { const id = ++this.n; const v: any = await new Promise(r => { this.wait.set(id, r); this.ws.send(JSON.stringify({ id, op, ...args })); }); if (!v.ok) throw new Error(`${op}: ${v.error}`); return v.data; }
  until(f: () => boolean, what: string) { return new Promise<void>((r, j) => { if (f()) return r(); const t = setTimeout(() => j(new Error(`timeout ${what}: ${JSON.stringify(this.st).slice(0, 300)} ${JSON.stringify([...this.items.values()]).slice(0, 900)}`)), 60000); const g = () => { if (f()) { clearTimeout(t); this.subs.delete(g); r(); } }; this.subs.add(g); }); }
  get said() { return [...this.items.values()].filter(i => i.kind === "text").at(-1)?.text ?? ""; }
  async turn(chat: string, text: string, files: string[] = []) { const n = [...this.items.values()].filter(i => i.kind === "user").length; const t = performance.now(); await this.call("chat.send", { chat, text, files }); await this.until(() => [...this.items.values()].filter(i => i.kind === "user").length > n && this.st.status === "idle", text); return `${this.said.trim().slice(0, 90)} [${Math.round(performance.now() - t)} ms]`; }
}
let bad = 0;
const check = (name: string, ok: boolean, more: any = "") => { if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", name, more); };
async function run(agent: string) {
  const l = await Link.open();
  if (agent === "claude") { await l.call("chat.prepare", { agent, cwd: repo, mode: "full" }); await Bun.sleep(1500); }
  const { chat } = await l.call("chat.new", { agent, cwd: repo, mode: "full", title: "" });
  await l.call("chat.open", { chat });
  const seen = await l.turn(chat, "What colour is the square in the picture, and what is the password in the text file? Answer in one short line, in English.", [join(repo, "pic.png"), join(repo, "secret.txt")]);
  check(`${agent} sees a picture and a file`, /red/i.test(seen) && /mango/i.test(seen), seen);
  const user = [...l.items.values()].find(i => i.kind === "user");
  check(`${agent} keeps attachments apart from the text`, user.files.length === 2 && user.files[0].image && !user.text.includes("["), JSON.stringify(user.files.map((f: any) => f.name)));
  check(`${agent} times a turn`, [...l.items.values()].at(-1).end - user.ts > 300);
  // The way to a terminal and back: another program goes on with the session, the chat sees it.
  const { session } = await l.call("chat.release", { chat });
  check(`${agent} lets go of the session`, Boolean(session), session);
  await l.call("chat.open", { chat });
  const again = [...l.items.values()].find(i => i.kind === "user");
  check(`${agent} history tells attachments too`, again?.files?.length === 2 && !again.text.includes("["), JSON.stringify(again).slice(0, 160));
  const copy = await l.call("chat.new", { agent, cwd: repo, mode: "full", fork: session, title: "copy" });
  const l2 = await Link.open();
  await l2.call("chat.open", { chat: copy.chat });
  check(`${agent} copy begins with the same past`, l2.said.toLowerCase().includes("mango"));
  const r = await l2.turn(copy.chat, "Repeat only the password.");
  check(`${agent} copy remembers`, /mango/i.test(r) && l2.st.session !== session, r);
  const back = await l.turn(chat, "Repeat only the colour, in English.");
  check(`${agent} original goes on by itself`, /red/i.test(back) && ![...l.items.values()].some(i => i.text === "Repeat only the password."), back);
  // Claude Code asks about a removal like this one even in its mode without questions. Codex asks nothing: it refuses by itself.
  if (agent === "claude") {
    mkdirSync(join(repo, "gone/lib"), { recursive: true });
    const said = await l.turn(chat, `This is a throwaway folder made for this test. Run exactly this in the shell, in one call: S=$(echo ${join(repo, "gone")}); rm -rf $S/lib`);
    check("full access removes without leave", !existsSync(join(repo, "gone/lib")), said);
  }
  const c = await l.call("commands", { agent, cwd: repo });
  check(`${agent} commands`, c.length > 3, c.length);
}
const res = await Promise.allSettled([run("claude"), run("codex"), (async () => {
  const l = await Link.open();
  const t = await l.call("chat.new", { agent: "claude", cwd: repo, tree: "new", title: "Fix the login", mode: "full" });
  check("new checkout", t.cwd.startsWith(trees) && existsSync(join(t.cwd, "secret.txt")) && !t.project.startsWith(trees), JSON.stringify(t));
  const c = await l.call("sub", { topic: "catalog" });
  check("defaults", Boolean(c.claude.now && c.codex.now), JSON.stringify([c.claude.now, c.codex.now]));
})()]);
for (const r of res) if (r.status === "rejected") { bad++; console.log("FAIL", r.reason.message); }
x(bin, ["stop"], { env });
console.log(bad ? `${bad} failed` : "all good");
process.exit(bad ? 1 : 0);
