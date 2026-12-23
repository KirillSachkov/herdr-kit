#!/usr/bin/env bun
// Claude Code's protocol without a model, to try the chat in a window: put it on PATH as `claude`.
// Words in a message choose what it does: ask, question, plan, edit, long, slow, fail, table.
import { appendFileSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
const arg = (n: string) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const session = arg("--session-id") ?? arg("--resume") ?? crypto.randomUUID(), cwd = process.cwd();
const dir = `${homedir()}/.claude/projects/${cwd.replace(/[^a-zA-Z0-9]/g, "-")}`, file = `${dir}/${session}.jsonl`;
const out = (v: any) => process.stdout.write(JSON.stringify(v) + "\n");
const keep = (v: any) => { mkdirSync(dir, { recursive: true }); appendFileSync(file, JSON.stringify({ sessionId: session, cwd, entrypoint: "sdk-cli", uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), ...v }) + "\n"); };
if (arg("--fork-session") !== null && process.argv.includes("--fork-session")) { const from = `${dir}/${arg("--resume")}.jsonl`; if (existsSync(from) && !existsSync(file)) { mkdirSync(dir, { recursive: true }); writeFileSync(file, readFileSync(from)); } }
const waiting = new Map<string, (v: any) => void>();
let stop = false, busy = false, n = 0;
const queue: any[] = [], sleep = (ms: number) => Bun.sleep(ms);
const say = async (text: string, ms = 12) => {
  const id = `msg${process.pid}-${++n}`;
  out({ type: "stream_event", event: { type: "message_start", message: { id, usage: { input_tokens: 41000 + n * 900 } } } });
  out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text" } } });
  for (const w of text.match(/\S+\s*|\s+/g) ?? []) { if (stop) break; out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { text: w } } }); await sleep(ms); }
  const m = { type: "assistant", message: { id, role: "assistant", content: [{ type: "text", text }] } }; out(m); keep(m);
};
const tool = async (name: string, input: any, result: string, ms = 350, bad = false) => {
  if (stop) return;
  const id = `tool${process.pid}-${++n}`, m = { type: "assistant", message: { id: `m${id}`, role: "assistant", content: [{ type: "tool_use", id, name, input }] } };
  out(m); keep(m); for (let t = 0; t < ms && !stop; t += 50) await sleep(50);
  const r = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result, is_error: bad }] } }; out(r); keep(r);
};
const ask = (tool_name: string, input: any, more = {}) => new Promise<any>(done => { const id = `ask${++n}`; waiting.set(id, done); out({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name, input, ...more } }); });
async function turn(content: any[]) {
  busy = true; stop = false;
  const text = content.filter(b => b.type === "text").map(b => b.text).join("\n"), has = (w: string) => text.includes(w);
  keep({ type: "user", message: { role: "user", content } });
  out({ type: "system", subtype: "init", model: "claude-opus-5-6[1m]" });
  let bad = false;
  await sleep(200);
  if (has("slow")) { await say("Сейчас посмотрю, что происходит в проекте."); for (let i = 0; i < 8 && !stop; i++) await tool("Bash", { command: `sleep ${i}`, description: `Долгая команда ${i + 1}` }, "ok", 1200); }
  if (has("question")) { const r = await ask("AskUserQuestion", { questions: [{ question: "Какой вариант взять за основу?", header: "Вариант", multiSelect: false, options: [{ label: "Простой", description: "Одна страница без настроек" }, { label: "Полный", description: "Все экраны сразу, дольше делать" }] }, { question: "Что проверить в конце?", header: "Проверка", multiSelect: true, options: [{ label: "Тесты" }, { label: "Скорость" }, { label: "Вид на телефоне" }] }] }); await say(`Ответы: ${JSON.stringify(r.updatedInput?.answers ?? r.message)}`); }
  if (has("plan")) { const r = await ask("ExitPlanMode", { plan: "# План\n\n1. Прочитать код\n2. Поправить вход\n3. Прогнать тесты\n\nВсё займёт **один** заход." }); await say(r.behavior === "allow" ? "Начинаю по плану." : `Доработаю: ${r.message}`); }
  if (has("ask")) { const r = await ask("Bash", { command: "rm -rf build && npm run build", description: "Пересобрать проект" }, { permission_suggestions: [{}] }); if (r.behavior === "allow") await tool("Bash", { command: "rm -rf build && npm run build", description: "Пересобрать проект" }, "built in 3s"); else await say(`Хорошо, не буду. Причина: ${r.message}`); }
  if (has("edit")) {
    await tool("Read", { file_path: `${cwd}/README.md` }, "…"); await tool("Grep", { pattern: "login" }, "src/a.js:1"); await tool("Bash", { command: "ls -la", description: "Показать файлы" }, "total 4\nREADME.md");
    await tool("Read", { file_path: `${cwd}/src/app.js` }, "…"); await tool("Bash", { command: "npm test" }, "1 failed\nExpected 2", 300, true);
    writeFileSync(`${cwd}/src/app.js`, "export const a = 2;\nexport const b = 3;\n");
    await tool("Edit", { file_path: `${cwd}/src/app.js`, old_string: "export const a = 1;\n", new_string: "export const a = 2;\nexport const b = 3;\n" }, "ok");
  }
  if (has("fail")) bad = true;
  else if (has("table")) await say("## Сравнение\n\n| Вариант | Скорость | Цена |\n|---|---|---|\n| Простой | быстро, несколько секунд | 0 |\n| Полный | медленно | 10 |\n\nКоманда для запуска:\n\n```sh\nnpm run dev -- --port 3000\n```\n\nФайл [src/app.js](src/app.js:2), сайт [example](https://example.com).\n\n- первый пункт\n- второй **важный** пункт\n\n> Цитата в конце.");
  else if (has("long")) await say(Array.from({ length: 40 }, (_, i) => `Абзац ${i + 1}. Это длинный ответ, чтобы проверить прокрутку и то, как лента держится у конца, пока текст растёт.`).join("\n\n"), 6);
  else if (!stop) await say(`Готово. Получил: «${text.split("\n")[0].slice(0, 80)}», вложений-картинок: ${content.filter(b => b.type === "image").length}.`);
  out({ type: "result", is_error: bad, result: bad ? "API Error: 529 перегружен" : "", terminal_reason: stop ? "aborted" : "completed", modelUsage: { x: { contextWindow: 200000 } } });
  busy = false;
  if (queue.length) turn(queue.shift());
}
const effort = ["low", "medium", "high", "xhigh", "max"], model = (value: string, displayName: string) => ({ value, displayName, description: "", supportedEffortLevels: effort });
for await (const l of console) {
  let v: any; try { v = JSON.parse(l); } catch { continue; }
  if (v.type === "control_request" && v.request.subtype === "initialize") out({ type: "control_response", response: { subtype: "success", request_id: v.request_id, response: {
    models: [model("default", "Default (recommended)"), model("opus", "Opus 5.6"), model("fable", "Fable 5.2"), model("sonnet", "Sonnet 5.6"), model("haiku", "Haiku 5.5"), model("claude-opus-5-5", "Opus 5.5"), model("claude-sonnet-5-5", "Sonnet 5.5"), model("claude-opus-5", "Opus 5")],
    commands: [["review", "Посмотреть изменения"], ["code-review", "Проверка кода по двум осям"], ["compact", "Сжать контекст"], ["init", "Создать CLAUDE.md"], ["research", "Исследовать вопрос"]].map(([name, description]) => ({ name, description })) } } });
  else if (v.type === "control_request") { stop = true; for (const f of waiting.values()) f({ behavior: "deny", message: "stop" }); waiting.clear(); out({ type: "control_response", response: { subtype: "success", request_id: v.request_id } }); }
  else if (v.type === "control_response") { const id = v.response.request_id; waiting.get(id)?.(v.response.response); waiting.delete(id); }
  else if (v.type === "user") { if (busy) queue.push(v.message.content); else turn(v.message.content); }
}
