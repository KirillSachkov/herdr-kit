#!/usr/bin/env bun
// Claude Code's protocol without a model, to try the chat in a window: put it on PATH as `claude`.
// Words in a message choose what it does: ask, question, plan, edit, long, slow, fail, table, mixed, agent, back, tasks, picture, mermaid, visual (calc, charts, more, map, heavy, bad), tell <file>, retry, limit, squeeze, shell, stiff; a line `$ command` is run; `/clear` begins a new session.
import { appendFileSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { pages } from "./visuals.ts";
/** The same words as a person would say them, for pictures. */
const PLAIN: Record<string, string> = { edit: "Почини вход", ask: "Собери сайт", table: "Сравни ", visual: "Посчитай, ", calc: "Посчитай, " };
/** A small story for the pictures of the README, see bench/demo.ts: what is said -> what is done and answered. */
const LINK = ["  const link = `${site}/login?token=${token}`;\n  mail.send(user.email, link);\n", "  const link = `${site}/login?token=${encodeURIComponent(token)}`;\n  await mail.send(user.email, link);\n"];
const STORY: Record<string, { edit?: string[]; run?: string; say: string }> = {
  "письмо со ссылкой не приходит": { edit: LINK, say: "Нашёл две ошибки в [src/login.js](src/login.js:4):\n\n- письмо отправлялось **без ожидания**, и сервер отвечал раньше, чем почта его принимала;\n- токен попадал в ссылку как есть, и знак `+` превращался в пробел.\n\nИсправил обе, тесты проходят." },
  "Пусть Codex проверит": { run: "kit new --report --agent codex --title 'Проверка входа' 'Проверь исправление входа в src/login.js'", say: "Codex проверяет, его ответ вернётся сюда." },
  "Исправление верное": { say: "Codex согласен с исправлением. Добавил его замечание в задачу: ограничить повторную отправку письма." },
};
const arg = (n: string) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
let session = arg("--session-id") ?? arg("--resume") ?? crypto.randomUUID(); const cwd = process.cwd();
const dir = `${homedir()}/.claude/projects/${cwd.replace(/[^a-zA-Z0-9]/g, "-")}`; let file = `${dir}/${session}.jsonl`;
const out = (v: any) => process.stdout.write(JSON.stringify(v) + "\n");
let parent: string | null = arg("--resume-session-at");
const keep = (v: any) => { mkdirSync(dir, { recursive: true }); const uuid = v.uuid ?? crypto.randomUUID(); appendFileSync(file, JSON.stringify({ sessionId: session, cwd, entrypoint: "sdk-cli", gitBranch: process.pid % 3 ? "main" : "fix/login-page", timestamp: new Date().toISOString(), parentUuid: parent, ...v, uuid }) + "\n"); parent = uuid; };
const state = (s: string) => out({ type: "system", subtype: "session_state_changed", state: s });
if (arg("--fork-session") !== null && process.argv.includes("--fork-session")) { const from = `${dir}/${arg("--resume")}.jsonl`; if (existsSync(from) && !existsSync(file)) { mkdirSync(dir, { recursive: true }); writeFileSync(file, readFileSync(from)); } }
if (!parent && existsSync(file)) parent = JSON.parse(readFileSync(file, "utf8").trim().split("\n").at(-1)!).uuid;
const tasks = new Map<string, () => void>();
const waiting = new Map<string, (v: any) => void>();
let stop = false, busy = false, stiff = false, n = 0;
const life = (uuid: string, state: string) => out({ type: "command_lifecycle", command_uuid: uuid, state });
const queue: any[] = [], sleep = (ms: number) => Bun.sleep(ms);
const say = async (text: string, ms = 12) => {
  const id = `msg${process.pid}-${++n}`;
  out({ type: "stream_event", event: { type: "message_start", message: { id, usage: { input_tokens: 41000 + n * 900 } } } });
  out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text" } } });
  for (const w of text.match(/\S+\s*|\s+/g) ?? []) { if (stop) break; out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { text: w } } }); await sleep(ms); }
  const m = { type: "assistant", message: { id, role: "assistant", content: [{ type: "text", text }] } }; out(m); keep(m);
};
const child = (parent_tool_use_id: string, role: string, content: any[]) => out({ type: role, parent_tool_use_id, message: { id: `c${++n}`, role, content } });
/** A sub-agent of a few steps; `back`: it goes on after the turn. */
const helper = async (description: string, steps: number) => {
  const id = `tool${process.pid}-${++n}`, task = `t${n}`, input = { description, prompt: `${description}. Прочитай файлы и коротко расскажи, что нашёл.`, subagent_type: "Explore" };
  const m = { type: "assistant", message: { id: `m${id}`, role: "assistant", content: [{ type: "tool_use", id, name: "Agent", input }] } }; out(m); keep(m);
  out({ type: "system", subtype: "task_started", task_id: task, tool_use_id: id, description, task_type: "local_agent", is_backgrounded: false });
  let over = false; tasks.set(task, () => { over = true; });
  child(id, "assistant", [{ type: "text", text: "Начну со структуры проекта." }]);
  for (let i = 0; i < steps && !stop && !over; i++) {
    const k = `k${++n}`, what = [["Bash", { command: `ls src/${i}`, description: `Посмотреть папку ${i + 1}` }], ["Read", { file_path: `${cwd}/src/app.js` }], ["Grep", { pattern: "login" }]][i % 3] as [string, any];
    child(id, "assistant", [{ type: "tool_use", id: k, name: what[0], input: what[1] }]); out({ type: "system", subtype: "task_progress", task_id: task, tool_use_id: id, description: what[1].description ?? `${what[0]} src/app.js`, usage: { total_tokens: 9000 + i * 800 } });
    await sleep(700); child(id, "user", [{ type: "tool_result", tool_use_id: k, content: "ok", is_error: i === 4 }]);
  }
  const text = over ? "Остановлен" : `Нашёл **${steps} мест**, где проверяется вход:\n\n- \`src/app.js\` – основная проверка\n- \`src/login.js\` – форма`;
  out({ type: "system", subtype: "task_notification", task_id: task, tool_use_id: id, status: over ? "stopped" : "completed", summary: text });
  const r = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }], is_error: over }] }, toolUseResult: { status: "completed", content: [{ type: "text", text }] } }; out({ ...r, tool_use_result: r.toolUseResult }); keep(r);
};
/** A command that goes on in the background. */
const dev = async () => {
  const id = `tool${process.pid}-${++n}`, task = `b${n}`, f = `/tmp/${task}-${process.pid}.txt`, input = { command: "npm run dev", description: "Запустить сервер", run_in_background: true };
  writeFileSync(f, "> vite dev\n\n  Local: http://localhost:5173/\n");
  const m = { type: "assistant", message: { id: `m${id}`, role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input }] } }; out(m); keep(m);
  out({ type: "system", subtype: "task_started", task_id: task, tool_use_id: id, description: input.description, task_type: "local_bash", is_backgrounded: true });
  const more = setInterval(() => appendFileSync(f, `${new Date().toISOString().slice(11, 19)} [vite] hmr update /src/app.js\n`), 1000);
  const end = (status: string) => { clearInterval(more); tasks.delete(task); out({ type: "system", subtype: "task_notification", task_id: task, tool_use_id: id, status, summary: status, output_file: f }); };
  tasks.set(task, () => end("stopped"));
  const r = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: `Command running in background with ID: ${task}` }] }, toolUseResult: { backgroundTaskId: task, backgroundOutputPath: f } }; out({ ...r, tool_use_result: r.toolUseResult }); keep(r);
};
const tell = async (name: string, input: any, toolUseResult: any) => { const id = `tool${process.pid}-${++n}`, m = { type: "assistant", message: { id: `m${id}`, role: "assistant", content: [{ type: "tool_use", id, name, input }] } }; out(m); keep(m); await sleep(200); const r = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult }; out({ ...r, tool_use_result: toolUseResult }); keep(r); };
const tool = async (name: string, input: any, result: string, ms = 350, bad = false) => {
  if (stop) return;
  const id = `tool${process.pid}-${++n}`, m = { type: "assistant", message: { id: `m${id}`, role: "assistant", content: [{ type: "tool_use", id, name, input }] } };
  out(m); keep(m); for (let t = 0; t < ms && !stop; t += 50) await sleep(50);
  const r = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result, is_error: bad }] } }; out(r); keep(r);
};
const ask = (tool_name: string, input: any, more = {}) => new Promise<any>(done => { const id = `ask${++n}`; waiting.set(id, done); out({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name, input, ...more } }); });
async function turn({ content, uuid }: any) {
  busy = true; stop = false; life(uuid, "started"); state("running");
  // What was said before with another agent comes as a text of its own in front.
  const whole = content.filter(b => b.type === "text").at(-1)?.text ?? "", run = [...whole.matchAll(/^\$ (.+)$/gm)].map(m => m[1]), brief = /`(kit new --handoff [^`]*)`/.exec(whole)?.[1];
  // Of a message of another thread only its words count, and of all of them not the commands.
  const text = brief ? "передаю" : whole.replace(/^<thread [^>]*>\n/, "").replace(/\n<note>.*<\/note>\n<\/thread>$/, "").replace(/^\$ .*\n?/gm, "").trim() || "команда", has = (w: string) => text.includes(w) || Boolean(PLAIN[w] && text.includes(PLAIN[w]));
  if (text === "/clear") { session = crypto.randomUUID(); file = `${dir}/${session}.jsonl`; parent = null; out({ type: "conversation_reset" }); }
  else keep({ type: "user", uuid, message: { role: "user", content } });
  out({ type: "system", subtype: "init", session_id: session, model: "claude-opus-5-6[1m]" });
  let bad = false;
  await sleep(200);
  const story = Object.entries(STORY).find(([w]) => text.includes(w))?.[1];
  if (story?.run) run.push(story.run);
  if (brief) run.push(`printf '# Цель\\n\\nПочинить вход.\\n\\n## Осталось\\n\\n- прогнать тесты' | ${brief}`);
  for (const command of run) { const p = Bun.spawn(["sh", "-c", command], { cwd, stderr: "pipe" }), [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); await tool("Bash", { command, description: "" }, o + e, 100, await p.exited !== 0); if (/ (read|threads|find) /.test(`${command} `) || await p.exited) await say(o + e); }
  if (has("retry")) for (let i = 1; i < 4 && !stop; i++) { out({ type: "system", subtype: "api_retry", attempt: i, max_retries: 10, retry_delay_ms: 3000, error_status: 529 }); await sleep(3000); }
  if (has("squeeze")) { out({ type: "system", subtype: "status", status: "compacting" }); await sleep(3000); out({ type: "system", subtype: "compact_boundary", compact_metadata: { pre_tokens: 182_000, post_tokens: 21_000 } }); }
  if (has("agent")) { await say("Раздам проверку двум помощникам."); await Promise.all([helper("Проверка входа", 9), helper("Поиск устаревших страниц в документации проекта", 5)]); }
  if (has("back")) await dev();
  // A command in a group of its own, as Claude's shells are.
  if (has("shell")) Bun.spawn(["sleep", /shell (\d+)/.exec(text)?.[1] ?? "977"], { detached: true, stdio: ["ignore", "ignore", "ignore"] });
  if (has("stiff")) stiff = true;
  if (has("tasks")) {
    const l = ["Прочитать код входа", "Исправить проверку пароля", "Прогнать тесты и посмотреть, что осталось"];
    for (const [i, subject] of l.entries()) await tell("TaskCreate", { subject }, { task: { id: String(i + 1), subject } });
    for (const i of [1, 2, 3]) { if (stop) break; await tell("TaskUpdate", { taskId: String(i), status: "in_progress" }, { taskId: String(i), statusChange: { from: "pending", to: "in_progress" } }); await tool("Bash", { command: `sleep ${i}`, description: l[i - 1] }, "ok", 2500); if (!stop) await tell("TaskUpdate", { taskId: String(i), status: "completed" }, { taskId: String(i), statusChange: { from: "in_progress", to: "completed" } }); }
  }
  if (has("picture")) { await tool("Read", { file_path: `${cwd}/shot.png` }, "", 300); await say(`Вот как выглядит экран:\n\n![Экран](${cwd}/shot.png)\n\nКнопка входа теперь видна.`); }
  // As much as an agent can say: long words of every kind and quick steps, for about `storm` seconds (30, or a number after it).
  if (has("mixed")) await say("Начало.\n\n# Раз\n\nАбзац под первым.\n\n## Два\n\nАбзац под вторым.\n\n- пункт\n- ещё\n\n### Три\n\nАбзац под третьим.\n\n#### Четыре\n\n> цитата\n\nАбзац.\n\n## Конец\n\n### И под ним\n\nПоследний абзац.\n\nСовсем последний.");
  if (has("storm")) {
    const until = Date.now() + 1000 * Number(/storm (\d+)/.exec(text)?.[1] ?? 30);
    for (let i = 1; Date.now() < until && !stop; i++) {
      await say(`## Часть ${i}\n\nДлинный абзац о том, как устроен вход, что в нём проверяется и почему список обновляется сразу, без задержки и лишних запросов.\n\n- первый **важный** пункт\n- второй пункт со ссылкой [src/app.js](src/app.js:2)\n\n\`\`\`ts\n${Array.from({ length: 14 }, (_, n) => `export const value${n} = compute(${i}, "строка ${n}");`).join("\n")}\n\`\`\`\n\n| Имя | Время |\n|---|---|\n| вход | ${i} мс |\n| выход | ${i * 2} мс |\n\nИ ещё один абзац обычного текста, чтобы было что читать.`, 8);
      for (let n = 0; n < 4; n++) await tool("Read", { file_path: `${cwd}/src/file${n}.js` }, "…", 60);
    }
  }
  // Ways to go wrong: killed while a child holds its output, a line that is not text, deaf to being asked to stop.
  if (has("orphan")) { await say("Сейчас упаду."); Bun.spawn(["sleep", "40"], { stdout: "inherit" }); process.kill(process.pid, "SIGKILL"); await sleep(1e6); }
  if (has("bytes")) { process.stdout.write(new Uint8Array([0x7b, 0xff, 0xfe, 0x22, 0x0a])); await say("После мусора."); }
  if (has("deaf")) { process.on("SIGTERM", () => {}); await say("Не слышу."); await sleep(1e6); }
  if (has("slow")) { await say("Сейчас посмотрю, что происходит в проекте."); for (let i = 0; i < 8 && !stop; i++) await tool("Bash", { command: `sleep ${i}`, description: `Долгая команда ${i + 1}` }, "ok", 1200); }
  if (has("question")) { const r = await ask("AskUserQuestion", { questions: [{ question: "Какой вариант взять за основу?", header: "Вариант", multiSelect: false, options: [{ label: "Простой", description: "Одна страница без настроек" }, { label: "Полный", description: "Все экраны сразу, дольше делать" }] }, { question: "Что проверить в конце?", header: "Проверка", multiSelect: true, options: [{ label: "Тесты" }, { label: "Скорость" }, { label: "Вид на телефоне" }] }] }); await say(`Ответы: ${JSON.stringify(r.updatedInput?.answers ?? r.message)}`); }
  if (has("plan")) { const plan = "# План\n\n1. Прочитать код\n2. Поправить вход\n3. Прогнать тесты\n\nВсё займёт **один** заход.", r = await ask("ExitPlanMode", { plan }); if (r.behavior === "allow") await tool("ExitPlanMode", { plan }, "ok"); await say(r.behavior === "allow" ? "Начинаю по плану." : `Доработаю: ${r.message}`); }
  if (has("ask")) { const r = await ask("Bash", { command: "rm -rf build && npm run build", description: "Пересобрать проект" }, { permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm run build:*" }], behavior: "allow", destination: "localSettings" }] }); if (r.behavior === "allow") await tool("Bash", { command: "rm -rf build && npm run build", description: "Пересобрать проект" }, "built in 3s"); else await say(`Хорошо, не буду. Причина: ${r.message}`); }
  if (story?.edit) {
    const file_path = `${cwd}/src/login.js`, [old_string, new_string] = story.edit;
    await tool("Grep", { pattern: "mail.send" }, "src/login.js:5"); await tool("Read", { file_path }, "…");
    writeFileSync(file_path, readFileSync(file_path, "utf8").replace(old_string, new_string));
    await tool("Edit", { file_path, old_string, new_string }, "ok"); await tool("Bash", { command: "npm test", description: "Прогнать тесты" }, "12 passed", 400);
  } else if (has("edit")) {
    await tool("Read", { file_path: `${cwd}/README.md` }, "…"); await tool("Grep", { pattern: "login" }, "src/a.js:1"); await tool("Bash", { command: "ls -la", description: "Показать файлы" }, "total 4\nREADME.md");
    await tool("Read", { file_path: `${cwd}/src/app.js` }, "…"); await tool("Bash", { command: "npm test" }, "1 failed\nExpected 2", 300, true);
    mkdirSync(`${cwd}/src`, { recursive: true });
    writeFileSync(`${cwd}/src/app.js`, "export const a = 2;\nexport const b = 3;\n");
    await tool("Edit", { file_path: `${cwd}/src/app.js`, old_string: "export const a = 1;\n", new_string: "export const a = 2;\nexport const b = 3;\n" }, "ok");
  }
  if (has("limit")) { bad = true; out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: Math.floor(Date.now() / 1000) + 5400 } }); out({ type: "assistant", error: "rate_limit", message: { id: "x", role: "assistant", content: [{ type: "text", text: "You've hit your session limit" }] } }); }
  else if (has("fail")) bad = true;
  else if (story) await say(story.say);
  else if (has("tell ")) await say(readFileSync(/tell (\S+)/.exec(text)![1], "utf8"), 2);
  else if (has("visual")) { for (const [k, v] of Object.entries(pages)) if (has(k)) await say(v, 4); }
  else if (has("mermaid")) await say("Так устроен вход:\n\n```mermaid\nflowchart LR\n  A[Форма входа] --> B{Пароль верный?}\n  B -->|да| C[Главная]\n  B -->|нет| D[Ошибка]\n  D --> A\n```\n\nИ порядок запросов:\n\n```mermaid\nsequenceDiagram\n  participant Б as Браузер\n  participant С as Сервер\n  Б->>С: Логин и пароль\n  С-->>Б: Токен\n  Note over Б,С: Токен живёт час\n```\n\nСломанная:\n\n```mermaid\nэто не схема\n```");
  else if (has("picture")) {}
  else if (has("table")) await say("## Сравнение\n\n| Вариант | Скорость | Цена |\n|---|---|---|\n| Простой | быстро, несколько секунд | 0 |\n| Полный | медленно | 10 |\n\nКоманда для запуска:\n\n```sh\nnpm run dev -- --port 3000\n```\n\nФайл [src/app.js](src/app.js:2), сайт [example](https://example.com).\n\n- первый пункт\n- второй **важный** пункт\n\n> Цитата в конце.");
  else if (has("long")) await say(Array.from({ length: 40 }, (_, i) => `Абзац ${i + 1}. ${["Это длинный ответ, чтобы проверить прокрутку и то, как лента держится у конца, пока текст растёт.", "Каждый следующий отличается от прошлого словами и длиной.", "Вход проверяет пароль, потом срок ссылки, а потом пускает на главную, где список обновляется без лишних запросов к серверу и без задержки.", "Коротко о тестах.", "Дальше стоит посмотреть на оплату: там две кнопки, одна проверка и письмо, которое уходит после того, как деньги пришли."][i * 7 % 5]}`).join("\n\n"), 6);
  else if (!stop && text !== "/clear") await say(`Готово. Получил: «${text.split("\n")[0].slice(0, 80)}», вложений-картинок: ${content.filter(b => b.type === "image").length}.`);
  out({ type: "result", is_error: bad, result: bad ? "API Error: 529 перегружен" : "", terminal_reason: stop ? "aborted" : "completed", modelUsage: { x: { contextWindow: 200000 } } });
  busy = false;
  if (queue.length) turn(queue.shift()); else state("idle");
}
const effort = ["low", "medium", "high", "xhigh", "max"], model = (value: string, displayName: string) => ({ value, displayName, description: "", supportedEffortLevels: effort });
for await (const l of console) {
  let v: any; try { v = JSON.parse(l); } catch { continue; }
  if (v.type === "control_request" && v.request.subtype === "initialize") out({ type: "control_response", response: { subtype: "success", request_id: v.request_id, response: {
    models: [model("default", "Default (recommended)"), model("opus", "Opus 5.6"), model("fable", "Fable 5.2"), model("sonnet", "Sonnet 5.6"), model("haiku", "Haiku 5.5"), model("claude-opus-5-5", "Opus 5.5"), model("claude-sonnet-5-5", "Sonnet 5.5"), model("claude-opus-5", "Opus 5")],
    commands: [["review", "Посмотреть изменения"], ["code-review", "Проверка кода по двум осям"], ["compact", "Сжать контекст"], ["init", "Создать CLAUDE.md"], ["research", "Исследовать вопрос"]].map(([name, description]) => ({ name, description })) } } });
  else if (v.type === "control_request" && v.request.subtype === "stop_task") { tasks.get(v.request.task_id)?.(); out({ type: "control_response", response: { subtype: "success", request_id: v.request_id } }); }
  else if (v.type === "control_request" && v.request.subtype !== "interrupt") out({ type: "control_response", response: stiff ? { subtype: "error", request_id: v.request_id, error: "not now" } : { subtype: "success", request_id: v.request_id } });
  else if (v.type === "control_request") { stop = true; if (v.request.cancel_queued) for (const m of queue.splice(0)) life(m.uuid, "cancelled"); for (const f of waiting.values()) f({ behavior: "deny", message: "stop" }); waiting.clear(); out({ type: "control_response", response: { subtype: "success", request_id: v.request_id } }); }
  else if (v.type === "control_response") { const id = v.response.request_id; waiting.get(id)?.(v.response.response); waiting.delete(id); }
  else if (v.type === "user") { const m = { content: v.message.content, uuid: v.uuid }; life(v.uuid, "queued"); if (busy) queue.push(m); else turn(m); }
}
