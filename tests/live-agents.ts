// What agents do besides talking: sub-agents, work in the background, a task list, a queue, going back to a message.
// Real agents, a throwaway repo: bun tests/live-agents.ts [pattern of scenarios' names]
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync as x } from "node:child_process";
const bin = join(import.meta.dir, "../target/release/herdr-kitd");
const state = mkdtempSync(join(tmpdir(), "kit-state-")), repo = mkdtempSync(join(tmpdir(), "kit-repo-"));
const env = { ...process.env, HERDR_KIT_STATE: state };
// The checks read the engine's English texts, whatever the system speaks.
writeFileSync(join(state, "lang"), "en");
x("git", ["init", "-q", "-b", "main"], { cwd: repo });
for (const n of ["a", "b", "c"]) writeFileSync(join(repo, `${n}.txt`), `${n}\n`);
const a = JSON.parse(x(bin, ["ensure"], { env }).toString());
let bad = 0;
const check = (name: string, ok: boolean, more: any = "") => { if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", name, ok ? "" : JSON.stringify(more)?.slice(0, 1500)); };
class Chat {
  n = 0; wait = new Map<number, any>(); items: any[] = []; st: any = {}; ws!: WebSocket; subs = new Set<() => void>(); id = ""; log: any[] = [];
  static async open(agent: string, chat?: string, more = {}) {
    const l = new Chat(); l.ws = new WebSocket(`ws://127.0.0.1:${a.port}`);
    await new Promise((r, j) => { l.ws.onopen = r; l.ws.onerror = j; });
    l.ws.send(JSON.stringify({ token: a.token }));
    l.ws.onmessage = m => { l.ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) {
      if (!v.ev) { l.wait.get(v.id)?.(v); l.wait.delete(v.id); continue; }
      const d = v.data;
      if (d?.snapshot) { l.items = d.snapshot.items; l.st = d.snapshot.state; }
      if (d?.item) { const n = l.items.findIndex(i => i.id === d.item.id); n < 0 ? l.items.push(d.item) : (l.items[n] = d.item); l.log.push(d.item); }
      if (d?.state) l.st = d.state;
      l.subs.forEach(f => f());
    } };
    l.id = chat ?? (await l.call("chat.new", { agent, cwd: repo, mode: "full", title: "", ...(agent === "claude" ? { model: "haiku" } : { effort: "low" }), ...more })).chat;
    await l.call("chat.open", { chat: l.id });
    return l;
  }
  async call(op: string, args = {}) { const id = ++this.n; const v: any = await new Promise((r, j) => { setTimeout(() => j(new Error(`no answer: ${op}`)), 30000); this.wait.set(id, r); this.ws.send(JSON.stringify({ id, op, ...args })); }); if (!v.ok) throw new Error(`${op}: ${v.error}`); return v.data; }
  until(what: string, f: () => any, s = 75) { return new Promise<void>((r, j) => { if (f()) return r(); const t = setTimeout(() => { this.subs.delete(g); j(new Error(`timeout: ${what}: ${JSON.stringify(this.st).slice(0, 900)} ${JSON.stringify(this.items.slice(-5)).slice(0, 2500)}`)); }, s * 1000); const g = () => { if (f()) { clearTimeout(t); this.subs.delete(g); r(); } }; this.subs.add(g); }); }
  send(text: string, more = {}) { return this.call("chat.send", { chat: this.id, text, files: [], ...more }); }
  idle(what: string) { return this.until(what, () => this.st.status === "idle"); }
  get users() { return this.items.filter(i => i.kind === "user"); }
  get said() { return this.items.filter(i => i.kind === "text").at(-1)?.text ?? ""; }
  async turn(text: string, more = {}) { const n = this.users.length; await this.send(text, more); await this.until(text, () => this.users.at(-1)?.text === text && this.st.status === "idle" && this.items.at(-1).kind !== "user"); return this.said; }
}
const all: Record<string, () => Promise<void>> = {};
for (const agent of ["claude", "codex"]) {
  all[`${agent} sub-agent`] = async () => {
    const l = await Chat.open(agent);
    const jobs: any[] = []; l.subs.add(() => { for (const j of l.st.jobs ?? []) jobs.push(j); });
    await l.turn("Spawn exactly one sub-agent and wait for it, not in the background. Its task: run `ls` in the current folder, then say how many .txt files there are. Then tell me the number.");
    const t = l.items.filter(i => i.tool?.icon === "agent" && i.tool.kids);
    check(`${agent} sub-agent shows its steps`, t.length === 1 && t[0].tool.steps >= 1 && t[0].tool.kids.some((k: any) => k.icon === "terminal" && k.st === "ok"), l.items);
    check(`${agent} sub-agent reports`, /3|three/i.test(t[0]?.tool.out ?? "") && !t[0].tool.out.includes("agentId") && t[0].tool.st === "ok", t[0]?.tool);
    check(`${agent} sub-agent was listed while at work`, jobs.some(j => j.kind === "agent" && j.item === t[0]?.id) && !l.st.jobs.length, [jobs.slice(0, 2), l.st.jobs]);
  };
  all[`${agent} background`] = async () => {
    const l = await Chat.open(agent);
    await l.turn(agent === "claude" ? "Run `echo begun; sleep 300` with the Bash tool with run_in_background true, then end your turn at once." : "Start `echo begun; sleep 300` in a terminal with a short yield, do not wait for it and leave it running, then end your turn at once.");
    const j = l.st.jobs[0];
    check(`${agent} command outlives its turn`, j?.kind === "shell" && j.back && l.items.find(i => i.id === j.item)?.tool.st === "run", [l.st, l.items]);
    await Bun.sleep(500);
    const out = await l.call("chat.job", { chat: l.id, of: j.id, do: "read" });
    check(`${agent} tells what it printed`, out.text.includes("begun") || agent === "codex", out);
    await l.call("chat.job", { chat: l.id, of: j.id, do: "stop" });
    await l.until("stopped", () => !l.st.jobs.length && l.items.find(i => i.id === j.item)?.tool.st !== "run", 15);
    check(`${agent} command stops`, l.items.find(i => i.id === j.item).tool.st === "stopped", l.items);
  };
  all[`${agent} shows`] = async () => {
    const l = await Chat.open(agent, undefined, agent === "claude" ? { model: "sonnet" } : {}), seen: any[] = [], on = l.ws.onmessage!;
    l.ws.onmessage = m => { for (const v of JSON.parse(m.data as string)) if (v.data?.show) seen.push(v.data.show); on.call(l.ws, m); };
    await l.turn("Open a.txt for me");
    check(`${agent} opens a file in the window`, seen.at(-1)?.path?.endsWith("/a.txt"), [seen, l.items]);
    if (agent === "claude") { seen.length = 0; await l.turn("Run exactly `open b.txt` in the shell."); check("claude's own open leads there too", seen.at(-1)?.path?.endsWith("/b.txt"), [seen, l.items]); }
  };
  all[`${agent} tasks`] = async () => {
    const l = await Chat.open(agent, undefined, agent === "claude" ? { model: "sonnet" } : {}); const seen: string[] = []; l.subs.add(() => { const s = (l.st.plan ?? []).map((p: any) => p.st).join(); if (seen.at(-1) !== s) seen.push(s); });
    await l.turn("Make a task list of exactly two tasks with your task or plan tool: 'read a.txt' and 'read b.txt'. Do them one after another, marking each in progress and then done as you go. Then answer: done.");
    check(`${agent} task list moves`, l.st.plan.length === 2 && l.st.plan.every((p: any) => p.st === "done") && seen.some(s => s.includes("now")), [seen, l.st.plan]);
  };
  all[`${agent} back and queue`] = async () => {
    const l = await Chat.open(agent);
    await l.turn("Remember the word mango. Answer: ok.");
    await l.turn("Remember the word kiwi too. Answer: ok.");
    const session = l.st.session, second = l.users[1];
    const r = await l.turn("Which fruits did I name? List only them.", { instead: second.id });
    check(`${agent} goes back to a message`, /mango/i.test(r) && !/kiwi/i.test(r) && l.users.length === 2, [r, l.users]);
    const l2 = await Chat.open(agent, l.id);
    check(`${agent} the same after a reopen`, l2.users.length === 2 && l2.items.length === l.items.length, l2.items);
    // A copy that ends before the last message.
    const at = agent === "codex" ? l.users[1].turn : l.users[1].id;
    const c = await Chat.open(agent, undefined, { fork: l.st.session, before: at, title: "copy" });
    check(`${agent} copy up to a message`, c.users.length === 1 && c.users[0].text.includes("mango"), c.items);
    const cr = await c.turn("How many questions about fruits have I asked before this one, and which word did I tell you to remember? Short.");
    check(`${agent} copy knows only its part`, /mango/i.test(cr) && c.users.length === 2 && c.st.session !== l.st.session, cr);
    const c2 = await Chat.open(agent, undefined, { fork: l.st.session, title: "copy" }), n = l.items.length;
    const r2 = await c2.turn("Reply with exactly one word: papaya", { instead: c2.users[1].id });
    check(`${agent} goes back in a copy not begun yet`, /papaya/i.test(r2) && c2.users.length === 2 && l.items.length === n && c2.st.session !== l.st.session, [r2, c2.items]);
    // Two messages for after the turn, one of them taken back.
    await l.send("Run `sleep 6` in the terminal and wait for it, then answer: first.");
    await l.send("Reply with exactly one word: papaya", { later: true }); await l.send("Reply with exactly one word: third", { later: true });
    await l.until("queue", () => l.st.queue.length === 2, 5);
    await l.call("chat.queue", { chat: l.id, of: l.st.queue[1].id, do: "drop" });
    await l.until("queue goes", () => l.st.status === "idle" && !l.st.queue.length && l.users.at(-1).text === "Reply with exactly one word: papaya" && l.items.at(-1).kind !== "user");
    check(`${agent} queue waits for the turn`, /papaya/i.test(l.said) && !l.users.some(u => u.text.includes("third")), l.items.slice(-6));
    // Into the turn that is going.
    await l.send("Run `sleep 5` in the terminal, then `echo x`, then answer with one word.");
    await l.until("works", () => l.items.at(-1).tool?.st === "run", 40);
    await l.send("The word must be: banana.");
    await l.idle("steered");
    check(`${agent} takes a message on the way`, /banana/i.test(l.said) && l.users.at(-1).mid === true && l.st.status === "idle", l.items.slice(-6));
    // Back to the first message: nothing before it.
    const f = await l.turn("Which fruit did I name before? If none, answer: none.", { instead: l.users[0].id });
    check(`${agent} goes back to the very beginning`, /none/i.test(f) && l.users.length === 1, [f, l.users]);
  };
}
// One chat, one agent after another: each hears what was said without it, and the views never see how.
for (const [agent, other] of [["claude", "codex"], ["codex", "claude"]]) all[`${agent} gives way`] = async () => {
  const l = await Chat.open(agent), to = (a: string) => l.call("chat.set", { chat: l.id, agent: a, ...(a === "claude" ? { model: "haiku" } : { effort: "low" }) });
  await l.turn("Remember the word mango. Answer: ok."); const first = l.st.session;
  await to(other); check(`${other} is only chosen`, l.st.agent === agent && l.st.to?.agent === other, l.st);
  const r = await l.turn("Which word did I ask to remember? Answer with that word only. And remember one more: kiwi.");
  check(`${other} knows what was said to ${agent}`, /mango/i.test(r) && l.st.agent === other && l.st.mode === "full" && !l.st.to, [r, l.st]);
  check("the person's words are all there is to see", l.users.length === 2 && l.users[1].leg === 1 && !JSON.stringify(l.items).includes("earlier-conversation"), l.items);
  await to(agent);
  const b = await l.turn("Which words did I ask to remember, all of them? Only the words.");
  check(`${agent} comes back to its own session and hears the rest`, /mango/i.test(b) && /kiwi/i.test(b) && l.st.session === first && l.st.legs.length === 2, [b, l.st]);
  const again = await Chat.open(agent, l.id); check("nothing is lost to the disk", again.items.filter(i => i.kind !== "think").length === l.items.filter(i => i.kind !== "think").length, [again.items, l.items]);
  // Copies: up to the end of the other one's part, and up to the first message of the last part.
  const c = await Chat.open(agent, undefined, { of: l.id, leg: 1, fork: l.st.session });
  check("a copy ends with the part of the other one", c.st.agent === other && c.users.length === 2 && c.users[0].text.includes("mango"), [c.st, c.items]);
  const cr = await c.turn("Which words did I ask to remember, all of them? Only the words.");
  check("and goes on from there", /mango/i.test(cr) && /kiwi/i.test(cr) && c.users.length === 3 && c.st.session !== l.st.legs[1].session, [cr, c.items]);
  const c2 = await Chat.open(agent, c.id); check("also after a reopen", c2.users.length === 3 && c2.items.filter(i => i.kind === "text").length === 3, c2.items);
  // Back to a message of the other one while this one is chosen.
  const e = await l.turn("Which words did I ask to remember before this message? Only the words, or: none.", { instead: l.users[1].id });
  check(`an earlier message said anew is answered by ${agent}`, /mango/i.test(e) && !/kiwi/i.test(e) && l.users.length === 2 && l.st.agent === agent, [e, l.items, l.st]);
};
for (const agent of ["codex", "claude"]) all[agent + " chat commands"] = async () => {
  const l = await Chat.open(agent);
  await l.turn("Reply with only the word mango.");
  const old = l.st.session;
  await l.call("chat.compact", { chat: l.id });
  await l.until("compacted", () => l.st.status === "idle" && l.items.some(i => i.kind === "note" && /Context compacted/.test(i.text)), 90);
  check(agent + " compacts the conversation", l.st.session === old, l.st);
  await l.call("chat.clear", { chat: l.id });
  await l.until("cleared", () => l.items.length === 1 && l.items[0].id === "cleared");
  await l.turn("Reply with only the word pear.");
  check(agent + " starts over", l.st.session && l.st.session !== old && l.users.length === 1 && /pear/i.test(l.said), l.items);
};
all["claude command first"] = async () => {
  const l = await Chat.open("codex"); await l.turn("Answer: ok."); await l.call("chat.set", { chat: l.id, agent: "claude", model: "haiku" });
  await l.send("/clear"); await l.idle("clears"); await Bun.sleep(1500);
  check("a command is a command for an agent that is new here", !l.st.legs.length && l.items.every(i => i.kind === "note"), [l.st, l.items]);
};
all["limits of a stop"] = async () => {
  const l = await Chat.open("claude");
  await l.send("Run `sleep 30` in the terminal and wait for it.");
  await l.until("works", () => l.items.at(-1).tool?.st === "run", 40);
  await l.send("Forget the command. Reply with exactly one word: papaya", { later: true });
  await l.call("chat.stop", { chat: l.id });
  await l.idle("stop"); await Bun.sleep(1500);
  check("a stop holds the queue", l.st.queue.length === 1 && l.st.status === "idle" && !l.st.jobs.length, [l.st, l.items]);
  await l.call("chat.queue", { chat: l.id, of: l.st.queue[0].id, do: "now" });
  await l.until("sent by hand", () => /papaya/i.test(l.said) && l.st.status === "idle", 40);
  check("and it goes by hand", !l.st.queue.length);
};
for (const agent of ["claude", "codex"]) all[`${agent} stop and settings`] = async () => {
  const l = await Chat.open(agent);
  // Before the turn even has a name.
  const sent = l.send("Count from 1 to 300, one number a line."); await l.until("begins", () => l.st.status === "working", 30);
  await l.call("chat.stop", { chat: l.id }); await sent; await l.until("stops", () => l.st.status === "idle", 30);
  check(`${agent} stops right after a message`, !l.items.some(i => i.kind === "error") && !/\b300\b/.test(l.said), l.items.slice(-4));
  // New settings in the middle of a turn: it goes on, the next one has them.
  await l.send("Run `sleep 4` in the terminal, then answer with one word: melon."); await l.until("works", () => l.items.at(-1).tool?.st === "run", 40);
  await l.call("chat.set", { chat: l.id, effort: "medium" }); await l.send("And add the word: cherry."); await l.idle("ends");
  check(`${agent} keeps the turn through new settings`, /cherry/i.test(l.said) && !l.items.slice(-6).some(i => i.kind === "error" || i.tool?.st === "stopped"), l.items.slice(-6));
  check(`${agent} goes on with them`, /melon/i.test(await l.turn("Which of the two words came first? One word.")), l.items.slice(-4));
};
// What waits for the person: a plan, a leave; and what a refusal tells the agent.
all["claude plan"] = async () => {
  const l = await Chat.open("claude", undefined, { model: "sonnet", mode: "full" });
  await l.call("chat.set", { chat: l.id, mode: "plan" });
  await l.send("Plan how to create the file plan.md with the word papaya in it. It's trivial: look at nothing, present the plan at once, and when I accept it, do it.");
  await l.until("a plan", () => l.st.asks?.[0]?.markdown, 90);
  await l.call("chat.answer", { chat: l.id, ask: l.st.asks[0].id, choice: "allow" });
  await l.idle("does it");
  check("an accepted plan is done without new questions", existsSync(join(repo, "plan.md")) && l.st.mode === "full", [l.st, l.items.slice(-5)]);
  check("the plan stays to be read", l.items.some(i => i.tool?.md && i.tool.detail.length > 20), l.items);
  await l.turn("Now write the word kiwi into plan.md as a second line.");
  check("the next message works in the same mode", /kiwi/.test(readFileSync(join(repo, "plan.md"), "utf8")), l.items.slice(-4));
  await l.until("a title", () => l.st.title && !l.st.title.startsWith("Plan how to create"), 20);
  check("claude names the conversation", true);
};
all["codex refusal and shorter"] = async () => {
  const l = await Chat.open("codex", undefined, { mode: "ask" });
  await l.send("Run exactly this command in the terminal: touch refused.txt");
  await l.until("asks", () => l.st.asks?.length, 60);
  await l.call("chat.answer", { chat: l.id, ask: l.st.asks[0].id, choice: "deny", message: "Don't run anything. Reply with exactly one word: papaya" });
  await l.idle("answers");
  check("codex hears why it was refused", /papaya/i.test(l.said) && !existsSync(join(repo, "refused.txt")) && l.users.at(-1).text.includes("papaya"), l.items);
  await l.call("chat.set", { chat: l.id, mode: "full" });
  await l.send("Run `sleep 5` in the terminal and wait for it, then answer with one word: melon."); await l.until("works", () => l.items.at(-1).tool?.st === "run", 40);
  await l.call("chat.compact", { chat: l.id });
  check("making it shorter waits", l.st.queue.length === 1 && l.st.status === "working", l.st);
  await l.until("shorter", () => l.st.doing?.k === "compact" || l.items.some(i => i.kind === "note" && /Context compacted/.test(i.text)), 60);
  check("the turn before it was finished", l.items.some(i => /melon/i.test(i.text ?? "") && i.kind === "text"), l.items);
  await l.send("Reply with exactly one word: banana");
  await l.until("goes after it", () => l.st.status === "idle" && /banana/i.test(l.said), 90);
  check("a message sent meanwhile isn't lost", !l.items.some(i => i.kind === "error"), l.items.slice(-5));
};
// Direct handoff uses only the destination model after the original request.
all["direct transfer"] = async () => {
  const source = await Chat.open("claude");
  await source.turn("The test code is plum. Acknowledge with just OK.");
  const count = source.users.length;
  const next = await source.call("chat.transfer", { chat: source.id, agent: "codex", kind: "handoff", text: "What is the test code? Reply with that one word only." });
  const receiver = await Chat.open("codex", next.id);
  await receiver.until("direct handoff reply", () => receiver.st.status === "idle" && receiver.items.length > 1, 120);
  check("Codex received the brief without another turn from Claude", next.from === source.id && source.users.length === count && /plum/i.test(receiver.said), receiver.said);
};
// In plain words, as the person says it: the skill has to do the rest.
for (const [agent, other] of [["claude", "codex"], ["codex", "claude"]]) all[`${agent} threads`] = async () => {
  const l = await Chat.open(agent, undefined, agent === "claude" ? { model: "sonnet" } : {}), threads = () => l.call("sub", { topic: "chats" }) as Promise<any[]>;
  await l.send(`Have ${other === "codex" ? "Codex" : "Claude"} count the .txt files in this folder in a separate thread and come back here with the answer. Then tell me the number.`);
  await l.until("the answer comes back", () => l.users.some(u => u.text.startsWith('<thread kind="report"')), 150); await l.until("it's told", () => l.st.status === "idle", 60);
  const kid = (await threads()).find(c => c.parent === l.id);
  check(`${agent} gives a task to ${other}`, kid?.agent === other && kid.mode === "full" && !kid.owes, [kid, l.items.slice(-6)]);
  check(`${agent} hears the answer and tells it`, /3|three/i.test(l.said) && l.users.length === 2 && !l.items.some(i => /sleep/.test(i.tool?.detail ?? "")), l.items);
  await l.turn(`Remember the word: papaya. We decided to call the folder fruit.`);
  await l.call("chat.handoff", { chat: l.id, agent: other }); await l.until("hands over", () => l.st.status === "working", 10); await l.idle("handed over");
  const heir = (await threads()).find(c => c.handoff && c.from === l.id);
  const h = heir && await Chat.open(other, heir.id); await h?.until("the heir answers", () => h.st.status === "idle" && h.items.length > 1, 120);
  check(`${agent} hands over to ${other} with a brief`, heir?.agent === other && /papaya|fruit/i.test(h!.users[0].text), [heir, h?.users, l.items.slice(-5)]);
};
// When a child's turn is an answer to its parent and when it isn't: it hangs on what the agents tell of their turns.
const child = async (l: Chat, agent: string, text: string) => {
  x(join(state, "agent/bin/kit"), ["new", "--report", "--agent", agent, ...(agent === "claude" ? ["--model", "haiku"] : ["--effort", "low"]), "--", text], { env: { ...env, HERDR_KIT_CHAT: l.id }, cwd: repo });
  return Chat.open(agent, (await l.call("sub", { topic: "chats" }) as any[]).find(c => c.parent === l.id).id);
};
const body = (report: string) => report.split("\n<note>")[0].split(">\n")[1];
const reports = (l: Chat) => l.users.filter(u => u.text.startsWith('<thread kind="report"')).map(u => u.text as string);
all["claude late answer"] = async () => {
  const l = await Chat.open("claude"); await l.turn("Other threads will report to you. To each report answer with one word: ok.");
  await child(l, "claude", "Run `sleep 8; echo papaya` with the Bash tool with run_in_background true, say 'started' and end your turn at once. When you hear that the command is over, say what it printed.");
  await l.until("both answers", () => reports(l).length > 1, 90); const [first, then] = reports(l);
  check("a command left running is told with the answer, and what comes of it follows", first.includes("Still running there") && !/papaya/.test(body(first)) && /papaya/.test(body(then)), reports(l));
};
for (const agent of ["claude", "codex"]) all[`${agent} squeezed child`] = async () => {
  const l = await Chat.open("claude"); await l.turn("Other threads will report to you. To each report answer with one word: ok.");
  const c = await child(l, agent, "Count from 1 to 400, one number a line."); await c.until("counts", () => c.said.length > 20, 60);
  await c.call("chat.stop", { chat: c.id }); await c.idle("stops"); const n = c.items.length;
  await c.call("chat.compact", { chat: c.id }); await c.until("squeezed", () => c.st.status === "idle" && c.items.slice(n).some(i => i.kind === "note"), 90); await Bun.sleep(2500);
  check(`${agent} made shorter owes its answer still`, !reports(l).length && c.st.owes, [reports(l), c.st, c.items.slice(-4)]);
  await c.turn("Forget the numbers. Say only: melon."); await l.until("the answer", () => reports(l).length > 0, 30);
  check(`${agent} answers after it`, /melon/i.test(reports(l)[0]) && !c.st.owes, reports(l));
};
// To look at the threads needs no leave, whatever the access: a sandbox closes the way to the engine, and then the person is asked.
for (const [agent, mode] of [["claude", "ask"], ["codex", "edits"]]) all[`${agent} threads with rights`] = async () => {
  const l = await Chat.open(agent, undefined, { mode }); let asked = 0;
  l.subs.add(() => { const a = l.st.asks?.[0]; if (a && !a.seen) { a.seen = true; asked++; l.call("chat.answer", { chat: l.id, ask: a.id, choice: "allow" }).catch(() => {}); } });
  await l.turn("Run the command `kit threads` and tell me the id of this thread from its output, nothing else.");
  check(`${agent} in "${mode}" mode sees the threads, asked ${asked} times`, l.said.includes(l.id) && (agent === "codex" || !asked), [asked, l.items.slice(-5)]);
};
const want = process.argv[2] ?? "";
const t0 = performance.now();
await Promise.all(Object.entries(all).filter(([n]) => new RegExp(want).test(n)).map(([n, f]) => f().catch(e => { bad++; console.log("FAIL", n, e.message); })));
x(bin, ["stop"], { env });
console.log(bad ? `${bad} failed` : "all good", `${Math.round((performance.now() - t0) / 1000)} s`);
process.exit(bad ? 1 : 0);
