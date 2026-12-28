#!/usr/bin/env bun
// `codex app-server` without a model, to try two agents in one chat: put it on PATH as `codex`. Threads live in ~/.codex/sessions/<id>.json.
// Words in a message choose what it does: slow, speed, steps, plan, limit, recall (tells what came in front of the message); otherwise it answers.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
const dir = `${homedir()}/.codex/sessions`; mkdirSync(dir, { recursive: true });
const out = (v: any) => process.stdout.write(JSON.stringify(v) + "\n"), id = () => crypto.randomUUID(), tell = (method: string, params: any) => out({ method, params });
type Thread = { id: string; cwd: string; name?: string; tier?: string; createdAt: number; updatedAt: number; turns: any[] };
const loaded = new Map<string, Thread>(), stops = new Set<string>(), file = (t: string) => `${dir}/${t}.json`, now = () => Math.floor(Date.now() / 1000);
const read = (t: string): Thread => { if (loaded.has(t)) return loaded.get(t)!; if (!existsSync(file(t))) throw new Error(`no rollout found for thread id ${t}`); return JSON.parse(readFileSync(file(t), "utf8")); };
const keep = (t: Thread) => { t.updatedAt = now(); if (t.turns.length) writeFileSync(file(t.id), JSON.stringify(t)); };
const words = (c: any[]) => c.filter(b => b.type === "text").map(b => b.text), shown = (t: Thread) => ({ ...t, turns: undefined, preview: words(t.turns[0]?.items[0]?.content ?? []).at(-1) ?? "" });
async function turn(t: Thread, u: any, p: any) {
  const threadId = t.id, all = words(p.input), text = all.at(-1) ?? "", has = (w: string) => text.includes(w), over = () => stops.has(u.id);
  const put = (i: any) => { u.items.push(i); tell("item/completed", { threadId, turnId: u.id, item: i }); };
  tell("turn/started", { threadId, turn: { id: u.id } }); tell("item/completed", { threadId, item: u.items[0] });
  const say = async (text: string) => { const i = { type: "agentMessage", id: id(), text }; for (const w of text.match(/\S+\s*|\s+/g) ?? []) { if (over()) return; tell("item/agentMessage/delta", { threadId, itemId: i.id, delta: w }); await Bun.sleep(12); } put(i); };
  await Bun.sleep(200);
  if (has("plan")) tell("turn/plan/updated", { threadId, plan: [{ step: "Read the login code", status: "completed" }, { step: "Fix the email", status: "inProgress" }, { step: "Run the tests", status: "pending" }] });
  for (let n = 0; n < (has("slow") ? 8 : has("steps") ? 3 : 0) && !over(); n++) { const i = { type: "commandExecution", id: id(), command: `sleep ${n}`, cwd: t.cwd, status: "inProgress", commandActions: [] }; tell("item/started", { threadId, item: i }); await Bun.sleep(900); put({ ...i, status: "completed", aggregatedOutput: "ok", exitCode: 0 }); }
  const bad = has("limit") ? { message: "usage limit", codexErrorInfo: "usageLimitExceeded" } : null;
  if (has("recall")) await say(all.length > 1 ? all[0].split("\n").filter(l => l.trim() && !l.startsWith("<")).map(l => `> ${l}`).join("\n") : "There was nothing before the message.");
  else if (has("speed")) await say(`Speed: ${t.tier ?? "as set"}.`);
  // For the pictures, see STORY in fake-claude.ts.
  else if (has("Check the login fix")) await say("The fix is right: the link opens, including with a `+` in the token.\n\nOne remark: nothing throttles resending the email, a one-minute pause is worth adding.");
  else if (!bad && !over()) await say(`Codex here. Got: "${text.split("\n")[0].slice(0, 80)}"${all.length > 1 ? ", the earlier conversation too" : ""}.`);
  u.status = over() ? "interrupted" : bad ? "failed" : "completed"; keep(t);
  tell("thread/tokenUsage/updated", { threadId, tokenUsage: { last: { totalTokens: 21000 + t.turns.length * 900 }, modelContextWindow: 258400 } });
  tell("turn/completed", { threadId, turn: { id: u.id, status: u.status, error: bad } });
}
const fork = (p: any) => { const from = read(p.threadId), n = p.beforeTurnId ? from.turns.findIndex(u => u.id === p.beforeTurnId) : from.turns.length; if (n < 0) throw new Error("no such turn"); const t = { ...structuredClone(from), id: id(), createdAt: now(), turns: structuredClone(from.turns.slice(0, n)) }; loaded.set(t.id, t); keep(t); return { thread: shown(t), model: "gpt-5.6" }; };
let used = 72, resets = 2; const keys = new Set<string>();
const does: Record<string, (p: any) => any> = {
  "model/list": () => ({ data: [["gpt-5.6", "GPT-5.6"], ["gpt-5.6-mini", "GPT-5.6 Mini"], ["gpt-5.5-codex", "GPT-5.5 Codex"]].map(([model, displayName]) => ({ model, displayName, description: "", hidden: false, serviceTiers: [{ id: "priority", name: "Fast" }, ...(model === "gpt-5.6" ? [{ id: "ultrafast", name: "Ultrafast" }] : [])], supportedReasoningEfforts: ["low", "medium", "high", "xhigh"].map(reasoningEffort => ({ reasoningEffort })) })) }),
  "thread/compact/start": ({ threadId }) => {
    const t = read(threadId), item = { type: "contextCompaction", id: id() }, turn = { id: id(), status: "inProgress", items: [item] };
    t.turns.push(turn);
    tell("turn/started", { threadId, turn });
    tell("item/started", { threadId, turnId: turn.id, item });
    setTimeout(() => {
      turn.status = "completed"; keep(t);
      tell("item/completed", { threadId, turnId: turn.id, item });
      tell("thread/tokenUsage/updated", { threadId, tokenUsage: { last: { totalTokens: 3000 }, modelContextWindow: 258400 } });
      tell("turn/completed", { threadId, turn });
    }, 500);
    return {};
  },
  "thread/start": p => { const t: Thread = { id: id(), cwd: p.cwd, createdAt: now(), updatedAt: now(), turns: [] }; loaded.set(t.id, t); return { thread: shown(t), model: p.model ?? "gpt-5.6" }; },
  "thread/resume": p => { if (loaded.has(p.threadId)) loaded.delete(p.threadId); const t = read(p.threadId); loaded.set(t.id, t); return { thread: shown(t), model: "gpt-5.6" }; },
  "thread/fork": fork,
  "thread/revert": p => { const t = read(p.threadId), n = t.turns.findIndex(u => u.id === p.beforeTurnId); if (n < 0) throw new Error("no such turn"); t.turns.length = n; writeFileSync(file(t.id), JSON.stringify(t)); return {}; },
  "thread/read": p => { const t = read(p.threadId); return { thread: { ...shown(t), turns: p.includeTurns ? t.turns : [] } }; },
  "thread/list": p => ({ data: [...new Bun.Glob("*.json").scanSync(dir)].map(f => shown(JSON.parse(readFileSync(`${dir}/${f}`, "utf8")))).filter(t => !p.searchTerm || (t.name ?? t.preview).toLowerCase().includes(p.searchTerm)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, p.limit) }),
  "thread/loaded/list": () => ({ data: [...loaded.keys()] }),
  "thread/unsubscribe": p => { loaded.delete(p.threadId); return {}; },
  "thread/backgroundTerminals/list": () => ({ data: [] }),
  "skills/list": p => ({ data: [{ cwd: p.cwds[0], skills: [["review", "Review the changes"], ["docs", "Write the docs"]].map(([name, description]) => ({ name, description, enabled: true })) }] }),
  "account/rateLimits/read": () => ({ rateLimits: { primary: { usedPercent: used, windowDurationMins: 10080, resetsAt: now() + 4 * 86400 } }, rateLimitResetCredits: { availableCount: resets, credits: Array.from({ length: resets }, (_, i) => ({ id: `r${i}`, status: "available", expiresAt: now() + (i + 9) * 86400 })) } }),
  // With ~/.codex/deaf the reset goes through and its answer is lost.
  "account/rateLimitResetCredit/consume": p => {
    if (keys.has(p.idempotencyKey)) return { outcome: "alreadyRedeemed" };
    if (!used || !resets) return { outcome: used ? "noCredit" : "nothingToReset" };
    keys.add(p.idempotencyKey); resets--; used = 0;
    if (existsSync(`${homedir()}/.codex/deaf`)) throw new Error("no answer");
    return { outcome: "reset" };
  },
  "turn/interrupt": p => { stops.add(p.turnId); return {}; },
  "turn/start": p => { const t = loaded.get(p.threadId); if (!t) throw new Error(`thread not found: ${p.threadId}`); t.tier = p.serviceTier ?? t.tier; const u = { id: id(), status: "inProgress", items: [{ type: "userMessage", id: id(), clientId: p.clientUserMessageId, content: p.input }] }; t.turns.push(u); keep(t); setTimeout(() => turn(t, u, p)); return { turn: { id: u.id } }; },
  "turn/steer": () => { throw new Error("no active turn to steer"); },
};
for await (const l of console) {
  let v: any; try { v = JSON.parse(l); } catch { continue; }
  if (v.id === undefined) continue;
  try { out({ id: v.id, result: does[v.method]?.(v.params ?? {}) ?? {} }); } catch (e: any) { out({ id: v.id, error: { code: -32600, message: e.message } }); }
}
