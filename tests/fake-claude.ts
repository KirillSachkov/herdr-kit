#!/usr/bin/env bun
// Claude Code's protocol without a model, to try the chat in a window: put it on PATH as `claude`.
// Words in a message choose what it does: ask, question, plan, edit, long, slow, fail, table, mixed, agent, back, wake, heredoc, tasks, picture, mermaid, visual (calc, charts, more, map, heavy, bad), tell <file>, retry, limit, squeeze, shell, speed, stiff; a line `$ command` is run; `/clear` begins a new session.
import { appendFileSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { pages } from "./visuals.ts";
/** The same words as a person would say them, for pictures. */
const PLAIN: Record<string, string> = { edit: "Fix the login", ask: "Rebuild the site", table: "Compare ", visual: "Work out ", calc: "Work out " };
/** A small story for the pictures of the README, see bench/demo.ts: what is said -> what is done and answered. */
const LINK = ["  const link = `${site}/login?token=${token}`;\n  mail.send(user.email, link);\n", "  const link = `${site}/login?token=${encodeURIComponent(token)}`;\n  await mail.send(user.email, link);\n"];
const STORY: Record<string, { edit?: string[]; run?: string; say: string }> = {
  "the email with the link never arrives": { edit: LINK, say: "Found two bugs in [src/login.js](src/login.js:4):\n\n- the email was sent **without waiting**, so the server replied before the mail service had accepted it;\n- the token went into the link as is, and a `+` turned into a space.\n\nBoth are fixed, the tests pass." },
  "Have Codex check it": { run: "kit new --report --agent codex --title 'Login check' 'Check the login fix in src/login.js'", say: "Codex is checking it, its answer will come back here." },
  "The fix is right": { say: "Codex agrees with the fix. I added its remark to the ticket: throttle resending the email." },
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
let stop = false, busy = false, stiff = false, n = 0, fast = (arg("--settings") ?? "").includes(`"fastMode":true`);
const life = (uuid: string, state: string) => out({ type: "command_lifecycle", command_uuid: uuid, state });
const queue: any[] = [], sleep = (ms: number) => Bun.sleep(ms);
const say = async (text: string, ms = 12, stop_reason: string | null = null) => {
  const id = `msg${process.pid}-${++n}`;
  out({ type: "stream_event", event: { type: "message_start", message: { id, usage: { input_tokens: 41000 + n * 900 } } } });
  out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text" } } });
  for (const w of text.match(/\S+\s*|\s+/g) ?? []) { if (stop) break; out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { text: w } } }); await sleep(ms); }
  const m = { type: "assistant", message: { id, role: "assistant", stop_reason, content: [{ type: "text", text }] } }; out(m); keep(m);
  if (stop_reason) out({ type: "stream_event", event: { type: "message_delta", delta: { stop_reason } } });
};
const child = (parent_tool_use_id: string, role: string, content: any[]) => out({ type: role, parent_tool_use_id, message: { id: `c${++n}`, role, content } });
/** A sub-agent of a few steps; `back`: it goes on after the turn. */
const helper = async (description: string, steps: number, back = false) => {
  const id = `tool${process.pid}-${++n}`, task = `t${n}`, input = { description, prompt: `${description}. Read the files and briefly say what you found.`, subagent_type: "Explore" };
  const m = { type: "assistant", message: { id: `m${id}`, role: "assistant", content: [{ type: "tool_use", id, name: "Agent", input }] } }; out(m); keep(m);
  out({ type: "system", subtype: "task_started", task_id: task, tool_use_id: id, description, task_type: "local_agent", is_backgrounded: back });
  if (back) out({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "Async agent launched successfully." }] }, tool_use_result: { isAsync: true, status: "async_launched" } });
  let over = false; tasks.set(task, () => { over = true; });
  child(id, "assistant", [{ type: "text", text: "I'll start with the project layout." }]);
  for (let i = 0; i < steps && (back || !stop) && !over; i++) {
    const k = `k${++n}`, what = [["Bash", { command: `ls src/${i}`, description: `List folder ${i + 1}` }], ["Read", { file_path: `${cwd}/src/app.js` }], ["Grep", { pattern: "login" }]][i % 3] as [string, any];
    child(id, "assistant", [{ type: "tool_use", id: k, name: what[0], input: what[1] }]); out({ type: "system", subtype: "task_progress", task_id: task, tool_use_id: id, description: what[1].description ?? `${what[0]} src/app.js`, usage: { total_tokens: 9000 + i * 800 } });
    await sleep(700); child(id, "user", [{ type: "tool_result", tool_use_id: k, content: "ok", is_error: i === 4 }]);
  }
  const text = over ? "Stopped" : `Found **${steps} places** where the login is checked:\n\n- \`src/app.js\` – the main check\n- \`src/login.js\` – the form`;
  out({ type: "system", subtype: "task_notification", task_id: task, tool_use_id: id, status: over ? "stopped" : "completed", summary: text });
  const r = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }], is_error: over }] }, toolUseResult: { status: "completed", content: [{ type: "text", text }] } }; out({ ...r, tool_use_result: r.toolUseResult }); keep(r);
};
/** A command that goes on in the background. `script`: one of many lines that says nothing, as an agent runs it without a description. */
const dev = async (script?: string) => {
  const id = `tool${process.pid}-${++n}`, task = `b${n}`, f = `/tmp/${task}-${process.pid}.txt`, input = script ? { command: script, run_in_background: true } : { command: "npm run dev", description: "Start the server", run_in_background: true };
  writeFileSync(f, script ? "" : "> vite dev\n\n  Local: http://localhost:5173/\n");
  const m = { type: "assistant", message: { id: `m${id}`, role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input }] } }; out(m); keep(m);
  out({ type: "system", subtype: "task_started", task_id: task, tool_use_id: id, description: input.description ?? script, task_type: "local_bash", is_backgrounded: true });
  const more = setInterval(() => script || appendFileSync(f, `${new Date().toISOString().slice(11, 19)} [vite] hmr update /src/app.js\n`), 1000);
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
  const text = brief ? "handing over" : whole.startsWith("The agent of that thread broke off") ? "taking over" : whole.replace(/^<thread [^>]*>\n/, "").replace(/\n<note>.*<\/note>\n<\/thread>$/, "").replace(/^\$ .*\n?/gm, "").trim() || "command", has = (w: string) => text.includes(w) || Boolean(PLAIN[w] && text.includes(PLAIN[w]));
  if (text === "/clear") { session = crypto.randomUUID(); file = `${dir}/${session}.jsonl`; parent = null; out({ type: "conversation_reset" }); }
  else keep({ type: "user", uuid, message: { role: "user", content } });
  out({ type: "system", subtype: "init", session_id: session, model: "claude-opus-5-6", claude_code_version: "2.1.358" });
  let bad = false;
  await sleep(200);
  const story = Object.entries(STORY).find(([w]) => text.includes(w))?.[1];
  if (story?.run) run.push(story.run);
  if (brief) run.push(`printf '# Goal\\n\\nGet the login fixed.\\n\\n## Left\\n\\n- run the tests' | ${brief}`);
  for (const command of run) { const p = Bun.spawn(["sh", "-c", command], { cwd, stderr: "pipe" }), [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); await tool("Bash", { command, description: "" }, o + e, 100, await p.exited !== 0); if (/ (read|threads|find) /.test(`${command} `) || await p.exited) await say(o + e); }
  if (has("retry")) for (let i = 1; i < 4 && !stop; i++) { out({ type: "system", subtype: "api_retry", attempt: i, max_retries: 10, retry_delay_ms: 3000, error_status: 529 }); await sleep(3000); }
  if (has("squeeze") || text.startsWith("/compact")) { out({ type: "system", subtype: "status", status: "compacting" }); await sleep(3000); out({ type: "system", subtype: "compact_boundary", compact_metadata: { pre_tokens: 182_000, post_tokens: 21_000 } }); }
  if (has("agent")) { await say("I'll split the check between two helpers."); await Promise.all([helper("Check the login", 9), helper("Find outdated pages in the project docs", 5)]); }
  if (has("beside")) helper("Compare the changelogs", 60, true);
  if (has("back")) await dev();
  if (has("heredoc")) await dev("cd ~/work/shop; python3 - <<'E'\nimport json\nd=json.load(open('prices.json'));print(json.dumps(d,indent=1)[:9000])\nE\nls src | wc -l; git log --oneline -8");
  // A command in a group of its own, as Claude's shells are.
  if (has("shell")) Bun.spawn(["sleep", /shell (\d+)/.exec(text)?.[1] ?? "977"], { detached: true, stdio: ["ignore", "ignore", "ignore"] });
  if (has("stiff")) stiff = true;
  if (has("tasks")) {
    const l = ["Read the login code", "Fix the password check", "Run the tests and see what is left"];
    for (const [i, subject] of l.entries()) await tell("TaskCreate", { subject }, { task: { id: String(i + 1), subject } });
    for (const i of [1, 2, 3]) { if (stop) break; await tell("TaskUpdate", { taskId: String(i), status: "in_progress" }, { taskId: String(i), statusChange: { from: "pending", to: "in_progress" } }); await tool("Bash", { command: `sleep ${i}`, description: l[i - 1] }, "ok", 2500); if (!stop) await tell("TaskUpdate", { taskId: String(i), status: "completed" }, { taskId: String(i), statusChange: { from: "in_progress", to: "completed" } }); }
  }
  if (has("picture")) { await tool("Read", { file_path: `${cwd}/shot.png` }, "", 300); await say(`Here is how the screen looks:\n\n![Screen](${cwd}/shot.png)\n\nThe sign-in button is visible now.`); }
  // As much as an agent can say: long words of every kind and quick steps, for about `storm` seconds (30, or a number after it).
  if (has("mixed")) await say("Start.\n\n# One\n\nA paragraph under the first.\n\n## Two\n\nA paragraph under the second.\n\n- item\n- another\n\n### Three\n\nA paragraph under the third.\n\n#### Four\n\n> a quote\n\nA paragraph.\n\n## The end\n\n### And under it\n\nThe last paragraph.\n\nThe very last one.");
  if (has("storm")) {
    const until = Date.now() + 1000 * Number(/storm (\d+)/.exec(text)?.[1] ?? 30);
    for (let i = 1; Date.now() < until && !stop; i++) {
      await say(`## Part ${i}\n\nA long paragraph about how the login works, what it checks and why the list updates at once, with no delay and no extra requests.\n\n- the first **important** item\n- the second item with a link [src/app.js](src/app.js:2)\n\n\`\`\`ts\n${Array.from({ length: 14 }, (_, n) => `export const value${n} = compute(${i}, "line ${n}");`).join("\n")}\n\`\`\`\n\n| Name | Time |\n|---|---|\n| sign in | ${i} ms |\n| sign out | ${i * 2} ms |\n\nOne more paragraph of plain text, so there is something to read.`, 8);
      for (let n = 0; n < 4; n++) await tool("Read", { file_path: `${cwd}/src/file${n}.js` }, "…", 60);
    }
  }
  // Ways to go wrong: killed while a child holds its output, a line that is not text, deaf to being asked to stop.
  if (has("orphan")) { await say("About to crash."); Bun.spawn(["sleep", "40"], { stdout: "inherit" }); process.kill(process.pid, "SIGKILL"); await sleep(1e6); }
  if (has("bytes")) { process.stdout.write(new Uint8Array([0x7b, 0xff, 0xfe, 0x22, 0x0a])); await say("After the junk."); }
  if (has("deaf")) { process.on("SIGTERM", () => {}); await say("I can't hear you."); await sleep(1e6); }
  if (has("slow")) { await say("Let me see what is going on in the project."); for (let i = 0; i < 8 && !stop; i++) await tool("Bash", { command: `sleep ${i}`, description: `Slow command ${i + 1}` }, "ok", 1200); }
  if (has("question")) { const r = await ask("AskUserQuestion", { questions: [{ question: "Which option should we start from?", header: "Option", multiSelect: false, options: [{ label: "Simple", description: "One page without settings" }, { label: "Full", description: "Every screen at once, takes longer" }] }, { question: "What should be checked at the end?", header: "Check", multiSelect: true, options: [{ label: "Tests" }, { label: "Speed" }, { label: "Phone layout" }] }] }); await say(`Answers: ${JSON.stringify(r.updatedInput?.answers ?? r.message)}`); }
  if (has("plan")) { const plan = "# Plan\n\n1. Read the code\n2. Fix the login\n3. Run the tests\n\nIt all fits in **one** pass.", r = await ask("ExitPlanMode", { plan }); if (r.behavior === "allow") await tool("ExitPlanMode", { plan }, "ok"); await say(r.behavior === "allow" ? "Starting on the plan." : `I'll rework it: ${r.message}`); }
  if (has("ask")) { const r = await ask("Bash", { command: "rm -rf build && npm run build", description: "Rebuild the project" }, { permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm run build:*" }], behavior: "allow", destination: "localSettings" }] }); if (r.behavior === "allow") await tool("Bash", { command: "rm -rf build && npm run build", description: "Rebuild the project" }, "built in 3s"); else await say(`All right, I won't. Reason: ${r.message}`); }
  if (story?.edit) {
    const file_path = `${cwd}/src/login.js`, [old_string, new_string] = story.edit;
    await tool("Grep", { pattern: "mail.send" }, "src/login.js:5"); await tool("Read", { file_path }, "…");
    writeFileSync(file_path, readFileSync(file_path, "utf8").replace(old_string, new_string));
    await tool("Edit", { file_path, old_string, new_string }, "ok"); await tool("Bash", { command: "npm test", description: "Run the tests" }, "12 passed", 400);
  } else if (has("edit")) {
    await tool("Read", { file_path: `${cwd}/README.md` }, "…"); await tool("Grep", { pattern: "login" }, "src/a.js:1"); await tool("Bash", { command: "ls -la", description: "List the files" }, "total 4\nREADME.md");
    await tool("Read", { file_path: `${cwd}/src/app.js` }, "…"); await tool("Bash", { command: "npm test" }, "1 failed\nExpected 2", 300, true);
    mkdirSync(`${cwd}/src`, { recursive: true });
    writeFileSync(`${cwd}/src/app.js`, "export const a = 2;\nexport const b = 3;\n");
    await tool("Edit", { file_path: `${cwd}/src/app.js`, old_string: "export const a = 1;\n", new_string: "export const a = 2;\nexport const b = 3;\n" }, "ok");
  }
  if (has("speed")) await say(`Fast mode: ${fast}.`);
  if (has("limit")) { bad = true; out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: Math.floor(Date.now() / 1000) + 5400 } }); out({ type: "assistant", error: "rate_limit", message: { id: "x", role: "assistant", content: [{ type: "text", text: "You've hit your session limit" }] } }); }
  else if (has("fail")) bad = true;
  else if (story) await say(story.say);
  else if (has("tell ")) await say(readFileSync(/tell (\S+)/.exec(text)![1], "utf8"), 2);
  else if (has("visual")) { for (const [k, v] of Object.entries(pages)) if (has(k)) await say(v, 4); }
  else if (has("mermaid")) await say("This is how signing in works:\n\n```mermaid\nflowchart LR\n  A[Login form] --> B{Password correct?}\n  B -->|yes| C[Home]\n  B -->|no| D[Error]\n  D --> A\n```\n\nAnd the order of requests:\n\n```mermaid\nsequenceDiagram\n  participant B as Browser\n  participant S as Server\n  B->>S: Login and password\n  S-->>B: Token\n  Note over B,S: The token lives for an hour\n```\n\nA broken one:\n\n```mermaid\nthis is not a diagram\n```");
  else if (has("picture")) {}
  else if (has("wake")) await say("## What I found\n\nThis is the whole answer, and it has to stay in sight.\n\n- The form loses the token\n- The link lives for an hour\n\nShall I fix it?", 12, "end_turn");
  else if (has("table")) await say("## Comparison\n\n| Tier | Setup | Price per month |\n|---|---|---|\n| Starter | a few minutes | $9 |\n| Team | about an hour | $29 |\n\nTo preview the page:\n\n```sh\nnpm run dev -- --port 3000\n```\n\nThe prices live in [src/app.js](src/app.js:2), the reference is [example](https://example.com).\n\n- Starter covers one project\n- Team adds **shared** threads\n\n> Start with Starter, upgrading takes one click.");
  else if (has("long")) await say(Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}. ${["This is a long answer to check scrolling and how the feed stays at the end while the text grows.", "Every next one differs from the previous in words and length.", "Signing in checks the password, then the age of the link, and then opens the home page, where the list updates with no extra requests to the server and no delay.", "Briefly about the tests.", "Next it is worth looking at payments: two buttons, one check and an email that goes out once the money has arrived."][i * 7 % 5]}`).join("\n\n"), 6);
  else if (!stop && text !== "/clear" && !text.startsWith("/compact")) await say(`Done. Got: "${text.split("\n")[0].slice(0, 80)}", images attached: ${content.filter(b => b.type === "image").length}.`);
  out({ type: "result", ...speed(), is_error: bad, result: bad ? "API Error: 529 overloaded" : "", terminal_reason: stop ? "aborted" : "completed", modelUsage: { "claude-opus-5-6": { contextWindow: 1000000 } } });
  if (has("wake") && !stop) {
    // A background task has come back: the agent goes on with no message of the person.
    state("idle"); await sleep(1500);
    keep({ type: "user", message: { role: "user", content: "<task-notification>\n<status>completed</status>\n</task-notification>" } });
    out({ type: "system", subtype: "init", session_id: session, model: "claude-opus-5-6", claude_code_version: "2.1.358" }); await sleep(800);
    await tool("Bash", { command: "cat result.txt", description: "Read the result" }, "60 of 60");
    await say("The check in the background is over: 60 of 60.", 12, "end_turn");
    out({ type: "result", is_error: false, result: "", terminal_reason: "completed", modelUsage: { "claude-opus-5-6": { contextWindow: 1000000 } } });
  }
  busy = false;
  if (queue.length) turn(queue.shift()); else state("idle");
}
// Fast mode as with the credits off: asked for, it stays off and says why.
function speed() { return { fast_mode_state: "off", fast_mode_disabled_reason: fast ? "extra_usage_disabled" : "sdk_opt_in_required" }; }
const effort = ["low", "medium", "high", "xhigh", "max"], model = (value: string, displayName: string) => ({ value, displayName, description: "", supportedEffortLevels: effort, ...(/Fable|Opus 5\.5|Opus 5$/.test(displayName) ? { supportsFastMode: true } : {}) });
for await (const l of console) {
  let v: any; try { v = JSON.parse(l); } catch { continue; }
  if (v.type === "control_request" && v.request.subtype === "initialize") out({ type: "control_response", response: { subtype: "success", request_id: v.request_id, response: {
    models: [model("default", "Default (recommended)"), model("opus", "Opus 5.6"), model("fable", "Fable 5.2"), model("sonnet", "Sonnet 5.6"), model("haiku", "Haiku 5.5"), model("claude-opus-5-5", "Opus 5.5"), model("claude-sonnet-5-5", "Sonnet 5.5"), model("claude-opus-5", "Opus 5")],
    commands: [["review", "Review the changes"], ["code-review", "Two-axis code review"], ["compact", "Compact the context"], ["init", "Create CLAUDE.md"], ["research", "Research a question"]].map(([name, description]) => ({ name, description, ...(["compact", "init"].includes(name) ? { builtin: true } : {}) })) } } });
  else if (v.type === "control_request" && v.request.subtype === "get_context_usage" && v.request.detail === "summary") out({ type: "control_response", response: { subtype: "success", request_id: v.request_id, response: { rawMaxTokens: 1000000, autoWindowAhead: 400000 } } });
  else if (v.type === "control_request" && v.request.subtype === "get_usage") {
    const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
    out({ type: "control_response", response: { subtype: "success", request_id: v.request_id, response: { rate_limits: { limits: [{ kind: "session", percent: 58, resets_at: at(2.2) }, { kind: "weekly_all", percent: 81, resets_at: at(77) }, { kind: "weekly_scoped", percent: 95, resets_at: at(77), scope: { model: { display_name: "Fable" } } }] } } } });
  }
  else if (v.type === "control_request" && v.request.subtype === "stop_task") { tasks.get(v.request.task_id)?.(); out({ type: "control_response", response: { subtype: "success", request_id: v.request_id } }); }
  else if (v.type === "control_request" && v.request.subtype !== "interrupt") { if (!stiff && "fastMode" in (v.request.settings ?? {})) fast = v.request.settings.fastMode; out({ type: "control_response", response: stiff ? { subtype: "error", request_id: v.request_id, error: "not now" } : { subtype: "success", request_id: v.request_id } }); }
  else if (v.type === "control_request") { stop = true; if (v.request.cancel_queued) for (const m of queue.splice(0)) life(m.uuid, "cancelled"); for (const f of waiting.values()) f({ behavior: "deny", message: "stop" }); waiting.clear(); out({ type: "control_response", response: { subtype: "success", request_id: v.request_id } }); }
  else if (v.type === "control_response") { const id = v.response.request_id; waiting.get(id)?.(v.response.response); waiting.delete(id); }
  else if (v.type === "user") { const m = { content: v.message.content, uuid: v.uuid }; life(v.uuid, "queued"); if (busy) queue.push(m); else turn(m); }
}
