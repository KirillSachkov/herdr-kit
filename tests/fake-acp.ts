#!/usr/bin/env bun
// An agent that speaks ACP, without a model. The name it's put on PATH by says whose habits it has:
//   opencode  does all there is: options, delete, fork, words into a turn that goes on, questions by a form
//   gemini    the older lists of models and modes, only loads a session, tells everything anew
//   dsh       can't tell a past session, asks nothing, is put into its sandbox by the environment
// Sessions live in ~/.fake-acp/<name>/<id>.json. Words in a message choose what it does: slow, steps, plan, ask, question, limit, login, crash, deaf,
// recall (tells what came in front of the message); `$ command` runs it; otherwise it answers.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
const me = basename(process.argv[1]), full = me === "opencode", old = me === "gemini", bare = me === "dsh";
if (process.argv.includes("--version")) { console.log("2.6.7"); process.exit(); }
const dir = `${homedir()}/.fake-acp/${me}`; mkdirSync(dir, { recursive: true });
appendFileSync(`${dir}/starts.log`, JSON.stringify({ argv: process.argv.slice(2), rules: process.env.OPENCODE_CONFIG_CONTENT ?? null, sandbox: process.env.DSH_PERMISSION_MODE ?? null }) + "\n");
type Session = { id: string; cwd: string; title?: string; at: string; said: any[]; model: string; effort: string; mode: string };
const out = (v: any) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...v }) + "\n"), id = () => crypto.randomUUID(), file = (s: string) => `${dir}/${s}.json`;
const open = new Map<string, Session>(), stops = new Set<string>(), waits = new Map<string, (v: any) => void>(), into = new Map<string, string[]>();
const no = (message: string, code = -32603, data?: any) => Object.assign(new Error(message), { code, data });
const read = (s: string): Session => { if (!existsSync(file(s))) throw no("Session not found", -32602); return JSON.parse(readFileSync(file(s), "utf8")); };
const keep = (s: Session) => { s.at = new Date().toISOString(); if (s.said.length) writeFileSync(file(s.id), JSON.stringify(s)); };
const tell = (s: Session, sessionUpdate: string, more: any = {}, kept = true) => { const update = { sessionUpdate, ...more }; if (kept) s.said.push(update); out({ method: "session/update", params: { sessionId: s.id, update } }); };
const ask = (method: string, params: any) => new Promise<any>(r => { const n = id(); waits.set(n, r); out({ id: n, method, params }); });
const MODELS = [["shop/large", "Large"], ["shop/small", "Small"]], MODES = old ? ["default", "autoEdit", "plan", "yolo"] : ["build", "plan"];
const options = (s: Session) => bare || full ? [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: s.model, options: MODELS.map(([value, name]) => ({ value, name })) },
  ...(s.model === "shop/large" ? [{ id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: s.effort, options: ["off", "low", "high"].map(value => ({ value, name: value })) }] : []),
  ...(full ? [{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: s.mode, options: MODES.map(value => ({ value, name: value })) }] : [])] : undefined;
const shown = (s: Session) => { setTimeout(() => tell(s, "available_commands_update", { availableCommands: [{ name: "init", description: "Describe the project" }, { name: "yolo", description: "no" }] }, false), 5);
  return { configOptions: options(s), ...(old ? { models: { currentModelId: s.model, availableModels: MODELS.map(([modelId, name]) => ({ modelId, name })) }, modes: { currentModeId: s.mode, availableModes: MODES.map(id => ({ id, name: id })) } } : {}) }; };
const text = (s: string) => ({ type: "text", text: s }), call = (s: Session, name: string, kind: string, rawInput: any) => { const toolCallId = id(); tell(s, "tool_call", { toolCallId, title: name, kind: bare ? "other" : kind, status: "pending", rawInput: {} }); tell(s, "tool_call_update", { toolCallId, status: "in_progress", rawInput }); return toolCallId; };
const done = (s: Session, toolCallId: string, printed: string, status = "completed") => tell(s, "tool_call_update", { toolCallId, status, content: [{ type: "content", content: text(printed) }], rawOutput: { output: printed } });

async function turn(p: any) {
  const s = open.get(p.sessionId); if (!s) throw no("Session not found", -32602);
  const all: string[] = p.prompt.filter((b: any) => b.type === "text").map((b: any) => b.text), about = all.findIndex(x => x.trimStart().startsWith("<about-this-chat>")), before = all.find(x => x.startsWith("<earlier-conversation>"));
  const said = all.filter((x, n) => n !== about && x !== before).join("\n"), has = (w: string) => said.includes(w), over = () => stops.has(s.id);
  stops.delete(s.id); into.set(s.id, []);
  for (const b of p.prompt) s.said.push({ sessionUpdate: "user_message_chunk", content: b.type === "image" ? text("[image]") : b });
  if (!s.title) { s.title = said.split("\n")[0].slice(0, 40); if (full) tell(s, "session_info_update", { title: s.title }, false); }
  const say = async (words: string) => { const messageId = full ? id() : undefined; if (bare) { if (!over()) tell(s, "agent_message_chunk", { content: text(words) }); return; } for (const w of words.match(/\S+\s*|\s+/g) ?? []) { if (over()) return; tell(s, "agent_message_chunk", { messageId, content: text(w) }); await Bun.sleep(12); } };
  await Bun.sleep(100);
  if (has("crash")) { console.error("panic: the bus burned down"); process.exit(3); }
  if (has("login")) throw no("Authentication required", -32000);
  if (has("limit")) throw no("Usage limit reached", -32603, { resetsAt: new Date(Date.now() + 3600_000).toISOString() });
  tell(s, "agent_thought_chunk", { content: text("Looking at what is here.") });
  if (has("plan")) tell(s, "plan", { entries: [["Read the login code", "completed"], ["Fix the email", "in_progress"], ["Run the tests", "pending"]].map(([content, status]) => ({ content, status, priority: "medium" })) });
  for (let n = 0; n < (has("slow") || has("deaf") ? 30 : has("steps") ? 3 : 0) && (!over() || has("deaf")); n++) { const c = call(s, "bash", "execute", { command: `sleep ${n}` }); await Bun.sleep(400); done(s, c, `step ${n}`); }
  const cmd = said.trim().split("\n")[0].startsWith("$ ") ? said.trim().split("\n")[0].slice(2) : null;
  if (cmd) { const c = call(s, "bash", "execute", { command: cmd }), r = Bun.spawnSync(["sh", "-c", cmd], { cwd: s.cwd, env: process.env }); done(s, c, r.stdout.toString() + r.stderr.toString(), r.exitCode ? "failed" : "completed"); }
  if (has("ask") && !over()) {
    const rawInput = { filePath: `${s.cwd}/note.txt`, content: "hello\n" }, c = call(s, "write", "edit", rawInput);
    const r = bare ? null : await ask("session/request_permission", { sessionId: s.id, toolCall: { toolCallId: c, title: "write", kind: "edit", rawInput, content: [{ type: "diff", path: rawInput.filePath, oldText: null, newText: rawInput.content }] }, options: [{ optionId: "once", name: "Allow once", kind: "allow_once" }, { optionId: "always", name: "Always allow", kind: "allow_always" }, { optionId: "reject", name: "Reject", kind: "reject_once" }] });
    if (!r || ["once", "always"].includes(r.outcome.optionId)) { writeFileSync(rawInput.filePath, rawInput.content); done(s, c, "ok"); } else done(s, c, "The user rejected this", "failed");
    if (!over()) await say(r ? `Answer to the request: ${r.outcome.optionId ?? r.outcome.outcome}.` : "Wrote it without asking.");
  }
  if (has("question") && !over()) { const r = await ask("elicitation/create", { sessionId: s.id, mode: "form", message: "Question", requestedSchema: { type: "object", properties: { q0: { type: "string", title: "Color", description: "Which color should I use?", oneOf: [{ const: "red", title: "Red", description: "warm" }, { const: "blue", title: "Blue" }] }, q0_custom: { type: "string" } } } }); if (!over()) await say(`Chosen: ${JSON.stringify(r)}.`); }
  if (over()) return { stopReason: "cancelled" };
  if (has("recall")) await say(before ? before.split("\n").filter(l => l.trim() && !l.startsWith("<")).map(l => `> ${l}`).join("\n") : "There was nothing before the message.");
  else if (!has("ask") && !has("question")) await say(`${me} here. Got: "${said.split("\n")[0].slice(0, 80)}"${before ? ", the earlier conversation too" : ""}${about >= 0 ? ", and where I am" : ""}.`);
  for (const w of into.get(s.id) ?? []) await say(` Heard on the way: "${w}".`);
  tell(s, "usage_update", { used: 21000 + s.said.length * 90, size: 200000 }, false);
  return { stopReason: over() ? "cancelled" : "end_turn" };
}
const begin = (cwd: string): Session => ({ id: `ses_${id().slice(0, 8)}`, cwd, at: new Date().toISOString(), said: [], model: "shop/large", effort: "low", mode: MODES[0] });
const does: Record<string, (p: any) => any> = {
  initialize: () => ({ protocolVersion: 1, agentInfo: { name: me, version: full ? "2.6.7" : "0.80.0" }, authMethods: [], ...(full ? { _meta: { steering: { supported: true } } } : {}),
    agentCapabilities: { loadSession: !bare, promptCapabilities: { image: !bare }, sessionCapabilities: { ...(full ? { delete: {}, fork: {}, resume: {} } : {}), ...(bare ? { resume: {} } : {}), ...(old ? {} : { list: {} }) } } }),
  "session/new": p => { const s = begin(p.cwd); open.set(s.id, s); if (full) writeFileSync(file(s.id), JSON.stringify(s)); return { sessionId: s.id, ...shown(s) }; },
  "session/load": p => { const s = read(p.sessionId); open.set(s.id, s); for (const update of s.said) out({ method: "session/update", params: { sessionId: s.id, update } }); return shown(s); },
  "session/resume": p => { const s = read(p.sessionId); open.set(s.id, s); return shown(s); },
  "session/fork": p => { const s = { ...read(p.sessionId), id: `ses_${id().slice(0, 8)}` }; open.set(s.id, s); keep(s); return { sessionId: s.id, ...shown(s) }; },
  "session/delete": p => { open.delete(p.sessionId); rmSync(file(p.sessionId), { force: true }); return {}; },
  "session/list": () => ({ sessions: readdirSync(dir).filter(f => f.endsWith(".json")).map(f => read(f.slice(0, -5))).map(s => ({ sessionId: s.id, cwd: s.cwd, title: s.title ?? "New session", updatedAt: s.at })) }),
  "session/set_config_option": p => { const s = open.get(p.sessionId)!; (s as any)[p.configId] = p.value; return { configOptions: options(s) }; },
  "session/set_model": p => { open.get(p.sessionId)!.model = p.modelId; return {}; },
  "session/set_mode": p => { open.get(p.sessionId)!.mode = p.modeId; return {}; },
  "session/prompt": async p => { try { return await turn(p); } finally { const s = open.get(p.sessionId); if (s) keep(s); into.delete(p.sessionId); } },
  "_session/steering": p => { const l = into.get(p.sessionId); if (!l) return { outcome: "promptRequired" }; l.push(p.prompt.map((b: any) => b.text).join("\n")); return { outcome: "injected" }; },
};
for await (const l of console) {
  let v: any; try { v = JSON.parse(l); } catch { continue; }
  if (v.method === "session/cancel") stops.add(v.params.sessionId);
  else if (v.method === undefined) { waits.get(v.id)?.(v.result ?? {}); waits.delete(v.id); }
  else if (v.id !== undefined) (async () => { try { const f = does[v.method]; if (!f) throw no("Method not found", -32601); out({ id: v.id, result: await f(v.params ?? {}) ?? {} }); } catch (e: any) { out({ id: v.id, error: { code: e.code ?? -32603, message: e.message, data: e.data } }); } })();
}
