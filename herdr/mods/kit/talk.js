import { absolute, slash } from "./platform.js";
// A conversation as turns, and what a chat says about agents: no drawing here, tests/talk.test.ts runs it.
import { commandOptions, nameOf } from "./agents.js";
import { T, Tn } from "./lang.js";

export const ms = ts => typeof ts === "string" ? Date.parse(ts) || 0 : ts ?? 0;
const LETTERS = { task: T("Task from"), start: T("Created from"), handoff: T("Handed over from"), report: T("Reply from"), message: T("Message from") };
/** A message another thread sent: { kind, id, agent, title, project, end, text, says }; null for the person's own words. src/chat/threads.rs writes them. */
export function letter(text) {
  const m = /^\s*<thread ([^>\n]*)>\n([\s\S]*?)(?:\n<note>[^\n]*<\/note>)?\n<\/thread>\s*$/.exec(text ?? "");
  if (!m) return null;
  const l = Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map(x => [x[1], x[2]]));
  return LETTERS[l.kind] ? { ...l, text: m[2], says: l.kind === "report" && l.end === "error" ? T("Broke off") : LETTERS[l.kind] } : null;
}
/** The first words of a text, without its marks. */
export const opening = text => (text.split("\n").find(l => /[\p{L}\p{N}]/u.test(l)) ?? "").replace(/^[\s#>*-]+/, "").replace(/\*\*|`/g, "").trim();

const sec = n => T`${n}s`, min = n => T`${n}m`, hour = n => T`${n}h`;
/** "less than a second", "13s", "2m 5s", "1h 4m" */
export function took(t) {
  const s = Math.round(t / 1000);
  if (s < 1) return T("less than a second");
  if (s < 60) return sec(s);
  const m = Math.floor(s / 60);
  return m < 60 ? `${min(m)}${s % 60 ? ` ${sec(s % 60)}` : ""}` : `${hour(Math.floor(m / 60))}${m % 60 ? ` ${min(m % 60)}` : ""}`;
}

/** The same for a clock that runs: "13s", "2m", "1h 4m" */
export function ago(t) {
  const s = Math.max(0, Math.floor(t / 1000)), m = Math.floor(s / 60);
  return s < 60 ? sec(s) : m < 60 ? `${min(m)}${m < 10 && s % 60 ? ` ${sec(s % 60)}` : ""}` : `${hour(Math.floor(m / 60))}${m % 60 ? ` ${min(m % 60)}` : ""}`;
}
/** Until something happens; null once it has. */
export const left = t => t > 0 ? ago(t + 999) : null;

/**
 * A message and all that came after it up to the next one.
 * `steps`: what the agent did on the way; `answer`: what it said once it was done with that.
 * A turn that ended without an answer keeps everything in `steps` and shows it.
 * An agent may go on by itself after it has answered: a background task came back, a hook sent it on. That is a turn with no message, or the answer would be taken for a step.
 */
export function turns(items, working = false, start = 0, out = []) {
  const kept = out.length;
  let t = null, end = null;
  const open = (user, id = user?.id ?? "start") => { end = null; out.push(t = { id, user, rest: [] }); };
  const goOn = () => { if (end) open(null, `on-${end.id}`); };
  for (let j = start; j < items.length; j++) {
    const i = items[j];
    if (i.tool?.quiet) continue;
    if (i.kind === "user") open(i);
    else {
      if (!t) open(null);
      else if (["text", "think", "tool"].includes(i.kind)) goOn();
      t.rest.push(i);
      if (i.over) end ??= i;
    }
  }
  // At work again, with nothing to show yet: the answer before is final all the same.
  if (working) goOn();
  for (let n = kept; n < out.length; n++) {
    const t = out[n];
    // Whose part of the chat it is, by its number, and the part before when another agent begins here.
    const was = out[n - 1]?.leg;
    t.leg = t.user ? t.user.leg ?? 0 : was ?? 0;
    t.after = was !== undefined && was !== t.leg ? was : null;
    t.live = working && n === out.length - 1;
    // Something it started still runs after the answer: its rows are not final either.
    t.back = t.rest.some(i => i.tool?.back && i.tool.st === "run");
    let k = t.rest.length;
    while (k > 0 && !["tool", "think"].includes(t.rest[k - 1].kind)) k--;
    const tail = t.rest.slice(k), said = tail.some(i => i.kind === "text");
    t.steps = said && !t.live ? t.rest.slice(0, k) : [];
    t.answer = said && !t.live ? tail : t.rest;
    const last = t.rest.at(-1);
    // The beginning of what isn't loaded is unknown; one that began by itself is counted from its first step.
    t.since = ms(t.user?.ts ?? (n ? t.rest[0]?.ts : null));
    t.ms = t.since && last ? Math.max(0, ms(last.end ?? last.ts) - t.since) : 0;
    t.at = ms(last?.end ?? last?.ts);
    t.files = t.live ? [] : changed(t.rest);
    // A picture the agent made is a result, not a step on the way.
    t.pics = t.steps.flatMap(i => i.tool?.icon === "image" ? i.tool.pics ?? [] : []);
  }
  return out;
}

/** Files the agent edited: [{ path, add, del }], in the order it did. */
export function changed(items) {
  const m = new Map();
  // The engine counts: of a long change only a part comes here.
  for (const { tool } of items) if (tool?.icon === "edit" && tool.st === "ok") for (const { path, add, del } of tool.files ?? []) {
    const f = m.get(path) ?? { path, add: 0, del: 0 };
    f.add += add; f.del += del;
    m.set(path, f);
  }
  return [...m.values()];
}

/** What keeps the agent from going on: { text, why }; null when nothing does. That it works or waits a mark tells. */
export function stuck(state, now = Date.now()) {
  const d = state?.doing, wait = d?.until ? left(d.until - now) : null;
  return d?.k === "retry" && state.status !== "blocked" ? { text: `${d.n ? d.why : T("No connection")}. ${d.n ? T`Attempt ${d.n} of ${d.max}` : T("Trying again")}${wait ? T` in ${wait}` : ""}`, why: d.why } : null;
}

/** Who works on its own, with steps and a report. */
export const isAgent = i => i.kind === "tool" && Boolean(i.tool.sub);
/** What a tool call has for the person to read: a plan. */
const toRead = i => i.kind === "tool" && i.tool.md;
// Turn item arrays are immutable. Reuse earlier runs when only the last
// paragraph grows, including a long tool group just before that paragraph.
const grouped = new WeakMap();
export function streamingText(x, item) {
  const last = x?.rest.at(-1);
  if (!x?.live || !last || last.kind !== "text" || item?.kind !== "text" || last.id !== item.id || item.over || last.over) return null;
  const rest = x.rest.slice(), at = ms(item.end ?? item.ts);
  rest[rest.length - 1] = item;
  const rows = grouped.get(x.rest);
  if (rows) {
    const next = rows.slice();
    next[next.length - 1] = { id: item.id, item };
    grouped.set(rest, next);
  }
  return { ...x, rest, answer: rest, at, ms: x.since ? Math.max(0, at - x.since) : 0 };
}

/** Neighbouring actions become one group; words, notes, errors, plans and sub-agents stand on their own. */
export function parts(items) {
  if (grouped.has(items)) return grouped.get(items);
  const out = [];
  for (const i of items) {
    if (i.kind !== "tool" && i.kind !== "think" || isAgent(i) || toRead(i)) out.push({ id: i.id, item: i });
    else if (out.at(-1)?.group) out.at(-1).group.push(i);
    else out.push({ id: `g-${i.id}`, group: [i] });
  }
  grouped.set(items, out);
  return out;
}

/** "3 edits, 2 commands, 1 search" */
export function summary(items) {
  const n = {};
  for (const i of items) { const k = i.kind === "think" ? "think" : i.tool?.icon ?? i.kind; n[k] = (n[k] ?? 0) + 1; }
  const all = (...kinds) => kinds.reduce((sum, k) => sum + (n[k] ?? 0), 0), found = all("search", "globe"), rest = all("tool", "image", "list");
  const s = [n.edit && Tn(n.edit, "{} edit", "{} edits"), n.terminal && Tn(n.terminal, "{} command", "{} commands"), n.file && Tn(n.file, "{} file read", "{} files read"), found && Tn(found, "{} search", "{} searches"),
    n.agent && Tn(n.agent, "{} subagent", "{} subagents"), rest && Tn(rest, "{} action", "{} actions")].filter(Boolean);
  return s.length ? s.join(", ") : T("Thinking");
}

/** Keep a supplied description. Only name commands whose purpose is clear
 *  from the first words. The exact saved text stays in the disclosure. */
export function stepTitle(i) {
  if (i.kind === "think") return T("Thinking");
  const x = i.tool, cmd = x.detail || x.title;
  if (x.icon !== "terminal" || !cmd) return x.title;
  if (x.title && x.title !== cmd.split("\n", 1)[0] && !(x.title.endsWith("…") && cmd.startsWith(x.title.slice(0, -1)))) return x.title;
  if (/[;&|`$<>\n]/.test(cmd)) return x.title;
  const name = cmd.trim().split(/\s+/).slice(0, 3).join(" ");
  if (/^(?:(?:npm|bun|pnpm|yarn|cargo|go) (?:run )?test|pytest)(?: |$)/.test(name)) return T("Run tests");
  if (/^(?:rg|grep) /.test(name)) return T("Search files");
  if (/^git (?:diff|status)(?: |$)/.test(name)) return T("Check changes");
  if (/^git log(?: |$)/.test(name)) return T("Read commit history");
  if (/^(?:npm|bun|pnpm|yarn|cargo) (?:run )?build(?: |$)/.test(name)) return T("Build project");
  return x.title;
}

/** Report failed calls even after a successful retry. Identical saved
 *  commands are evidence of a retry, not proof the issue is resolved. */
export function activity(items) {
  let failed = 0, target, running, retried = true;
  const passed = new Set();
  for (let j = items.length - 1; j >= 0; j--) {
    const i = items[j], x = i.tool;
    if (!x) continue;
    if (x.st === "run" && !x.back) running ??= i;
    const cmd = x.icon === "terminal" && x.detail && !x.detail.endsWith("…") && x.detail;
    if (x.st === "ok" && cmd) passed.add(cmd);
    if (x.st !== "error") continue;
    failed++;
    if (!cmd || !passed.has(cmd)) {
      if (retried) target = i;
      retried = false;
    }
    target ??= i;
  }
  return { failed, target, running, retried: failed > 0 && retried };
}

const runs = new WeakMap();
export function runInfo(items) {
  if (!runs.has(items)) runs.set(items, { ...activity(items), label: summary(items) });
  return runs.get(items);
}

/** What goes on in the background, in a few words: "1 subagent · 2 commands" */
export function behind(jobs) {
  const agents = jobs.filter(j => j.kind === "agent").length, rest = jobs.length - agents, commands = Tn(rest, "{} command", "{} commands");
  return !agents ? T`${commands} in the background` : [Tn(agents, "{} subagent", "{} subagents"), rest && commands].filter(Boolean).join(" · ");
}

/** The same for a list, where one is told by its name; null when nothing goes on there. It changes only when something begins or ends. */
export function going(jobs) {
  const l = (jobs ?? []).filter(j => j.back);
  return l.length === 1 && l[0].title || (l.length ? behind(l) : null);
}

/** The part of `now` that a long paste put into `was`: [start, end], or null. */
export function pasted(was, now, min = 20_000) {
  if (now.length - was.length < min) return null;
  let a = 0, z = 0;
  while (a < was.length && was[a] === now[a]) a++;
  while (z < was.length - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
  return [a, now.length - z];
}

/** What the text before the cursor asks for: `/name` or `@file`, at the start of any word. `first`: nothing stands before it. */
export function wanted(text, cursor, agent) {
  const head = text.slice(0, cursor), m = /(^|[\s(\[{«“„"'])([/$@])([^\s/@$]*(?:[/.][^\s@]*)?)$/.exec(head);
  if (!m) return null;
  const start = head.length - m[3].length - 1;
  if (m[2] === "@") return { kind: "file", q: m[3], start, end: cursor };
  // A path isn't a command.
  if (m[3].includes("/") || m[2] === "$" && !commandOptions(agent).dollar) return null;
  return { kind: "command", q: m[3], start, end: cursor, first: m[2] === "/" && !head.slice(0, start).trim() };
}
/** Names that start with it, then ones with a word that does, then the rest that have it. */
export function pick(list, q, max = 40) {
  q = q.toLowerCase();
  const score = n => n === q ? -1 : n.startsWith(q) ? 0 : n.split(/[-:_ ]/).some(w => w.startsWith(q)) ? 1 : n.includes(q) ? 2 : 9;
  return list.map((x, i) => ({ x, i, s: score(x.name.toLowerCase()) })).filter(x => x.s < 9).sort((a, b) => a.s - b.s || a.i - b.i).slice(0, max).map(x => x.x);
}

/** Who had each part of a chat; the last one has it now. */
export const agentsOf = s => [...(s?.legs ?? []).map(l => l.agent), s?.agent];
/** Who answers the next message: the one chosen to go on, or the one of now. */
export const upNext = s => s?.to?.agent ?? s?.agent;
/**
 * What the person is told of the one that goes on: { name, how, waits, back }, `back` is who had the chat until now; null when the same one does, or there's nothing to go on with.
 * One that has taken the chat over is told of until its first message is here: the line goes and the message comes in one step.
 */
export function handover(s, items) {
  if (!s || !items.length) return null;
  const legs = s.legs ?? [], said = items.findLast(i => i.kind === "user"), taken = !s.to && said && (said.leg ?? 0) < legs.length;
  if (!s.to && !taken) return null;
  const agent = upNext(s), back = taken ? legs.at(-1).agent : s.agent, knows = legs.some(l => l.agent === agent && !l.theirs), jobs = s.jobs?.length > 0;
  return { name: nameOf(agent), back, waits: !taken && (s.status !== "idle" || jobs), how: !taken && s.status === "blocked" ? T`when ${nameOf(back)} gets an answer and finishes` : !taken && s.status !== "idle" ? T`when ${nameOf(back)} finishes` : !taken && jobs ? T`when the background work of ${nameOf(back)} ends` : knows ? T("will learn what happened without it") : T("will get a short summary of the conversation") };
}
export { suits, modelName, EFFORTS, speedsOf } from "./choice.js";

/** The same choice for an agent in a terminal: { model, effort, speed, mode } as its own arguments. */
export function flags(agent, { model, effort, speed, mode } = {}) {
  if (agent === "claude") return [...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), ...(speed === "fast" ? ["--settings", '{"fastMode":true}'] : []), ...(mode ? ["--permission-mode", { ask: "default", edits: "acceptEdits", plan: "plan", full: "bypassPermissions" }[mode]] : [])];
  if (agent !== "codex") return [];
  const [approval, sandbox] = { ask: ["untrusted", "workspace-write"], edits: ["on-request", "workspace-write"], plan: ["on-request", "read-only"], full: ["never", "danger-full-access"] }[mode] ?? [];
  return [...(model ? ["-m", model] : []), ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : []), ...(speed ? ["-c", `service_tier="${speed}"`] : []), ...(mode ? ["-a", approval, "-s", sandbox] : [])];
}

export const GONE = T("The engine is restarting"), EARLY = T("The engine isn't ready yet");
/** What went wrong, for a person: { text, why }. The engine tells which words are its own (`said`); what others say is for programmers, so it's only the detail. */
export function wrong(e, text = T("It didn't work")) {
  const said = String(e?.message ?? e).replace(/^Error: /, "");
  return e?.said || unlinked(said) ? { text: said, why: said } : { text: T`${text}. Hover to see the details`, why: said };
}
/** Only the link to the engine went: it comes back by itself, and what was asked for isn't wrong. */
export const unlinked = text => text === GONE || text === EARLY;

/** A path from a folder, without "." and ".."; one that starts with "/" needs no folder. */
export function resolve(dir, path) {
  const win = /^[A-Za-z]:[\\/]|^\\\\/.test(dir) || /^[A-Za-z]:[\\/]|^\\\\/.test(path);
  if (win) { dir = slash(dir); path = slash(path); }
  const whole = absolute(path) ? path : dir + "/" + path;
  const drive = /^[A-Za-z]:\//.test(whole), unc = win && whole.startsWith("//");
  const parts = [], floor = drive ? 1 : unc ? 2 : 0;
  for (const p of whole.split("/")) {
    if (p === "..") { if (parts.length > floor) parts.pop(); }
    else if (p && p !== ".") parts.push(p);
  }
  return (drive ? "" : unc ? "//" : "/") + parts.join("/") + (drive && parts.length === 1 ? "/" : "");
}
/** Files are known by their folder's root and the path in it; one from elsewhere, by its whole path. */
export const fullOf = (root, path) => absolute(path) ? path : `${root}/${path}`;
export const within = (root, full) => full.startsWith(`${root}/`) ? full.slice(root.length + 1) : full;
const decode = s => { try { return decodeURIComponent(s); } catch { return s; } };
const EDITORS = /^(?:vscode|vscode-insiders|vscodium|cursor|windsurf|zed|antigravity|trae|kiro):\/\/file\/?(\/.*)$/i;
/** What the person's browser shows as a page. */
export const isPage = path => /\.x?html?$/i.test(path);
/** Where a link leads, whoever wrote it: { page } to a site, { path, line } to a file of this disk, { out } to another program, a letter for example; null: nowhere. */
export function leads(url) {
  if (typeof url !== "string" || /[\u0000-\u001f\u007f]/.test(url)) return null;
  const s = url.trim();
  if (/^https?:\/\//i.test(s)) return { page: s };
  if (/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(s)) return { page: `http://${s}` };
  if (/^www\.[^/\s]+\.[a-z]/i.test(s)) return { page: `https://${s}` };
  // A link made for an editor is a link to the file.
  const file = EDITORS.exec(s)?.[1] ?? /^(?:idea|webstorm|pycharm|txmt|subl|mvim):\/\/open\/?\?(.*)$/i.exec(s)?.[1];
  if (absolute(file)) return place(file);
  if (file) { const q = k => decode(new RegExp(`(?:^|&)(?:${k})=([^&]*)`).exec(file)?.[1] ?? ""), p = q("file|url"); return p ? { ...place(p), ...(q("line") ? { line: Number(q("line")) || null } : {}) } : null; }
  if (!absolute(s) && /^(?!file:)[a-z][a-z\d+.-]*:(?!\d+(?:[:-]\d+)?$)/i.test(s)) return /^(?:javascript|vbscript|data|about|blob|chrome(?:-extension)?|view-source|devtools):/i.test(s) ? null : { out: s };
  if (/^file:\/\//i.test(s) && !/^file:\/\/(?:localhost)?\//i.test(s)) return null;
  const to = place(s);
  return to.path ? to : null;
}
/** "/a/b.js:12", "b.js#L12-L20", "b.md#part" → { path, line } */
export function place(url) {
  const s = url.replace(/^file:\/\/(?:localhost)?(?=\/)/i, "").replace(/^file:(?=\/)/i, "");
  const at = s.search(/[?#]/), suffix = at < 0 ? "" : s.slice(at);
  const raw = at < 0 ? s : s.slice(0, at), m = /:(\d+)(?:[:-]\d+)?$/.exec(raw);
  const path = decode(m ? raw.slice(0, m.index) : raw).replace(/^\/(?=[A-Za-z]:[\\/])/, "");
  const line = Number(/^#L(\d+)(?:-L?\d+)?$/i.exec(suffix)?.[1] ?? m?.[1]) || null;
  return { path: path.includes("\0") ? "" : path, line, ...(suffix && !line && isPage(path) ? { suffix } : {}) };
}
