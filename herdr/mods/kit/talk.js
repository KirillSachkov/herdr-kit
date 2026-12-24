// A conversation as turns, and what a chat says about agents: no drawing here, tests/talk.test.ts runs it.

export const ms = ts => typeof ts === "string" ? Date.parse(ts) || 0 : ts ?? 0;
const LETTERS = { task: "Задача от", start: "Создан из", handoff: "Передано из", report: "Ответ", message: "Сообщение от" };
/** A message another thread sent: { kind, id, agent, title, project, end, text, says }; null for the person's own words. src/chat/threads.rs writes them. */
export function letter(text) {
  const m = /^\s*<thread ([^>\n]*)>\n([\s\S]*?)(?:\n<note>[^\n]*<\/note>)?\n<\/thread>\s*$/.exec(text ?? "");
  if (!m) return null;
  const l = Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map(x => [x[1], x[2]]));
  return LETTERS[l.kind] ? { ...l, text: m[2], says: l.kind === "report" && l.end === "error" ? "Прервался" : LETTERS[l.kind] } : null;
}
/** The first words of a text, without its marks. */
export const opening = text => (text.split("\n").find(l => /[\p{L}\p{N}]/u.test(l)) ?? "").replace(/^[\s#>*-]+/, "").replace(/\*\*|`/g, "").trim();
/** The Russian form of a word for a number: plural(2, "файл", "файла", "файлов"). */
export const plural = (n, one, few, many) => { const a = n % 100, b = n % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many; };

/** "меньше секунды", "13 с", "2 мин 5 с", "1 ч 4 мин" */
export function took(t) {
  const s = Math.round(t / 1000);
  if (s < 1) return "меньше секунды";
  if (s < 60) return `${s} с`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} мин${s % 60 ? ` ${s % 60} с` : ""}` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ""}`;
}

/** The same for a clock that runs: "13 с", "2 мин", "1 ч 4 мин" */
export function ago(t) {
  const s = Math.max(0, Math.floor(t / 1000)), m = Math.floor(s / 60);
  return s < 60 ? `${s} с` : m < 60 ? `${m} мин${m < 10 && s % 60 ? ` ${s % 60} с` : ""}` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ""}`;
}
/** Until something happens; null once it has. */
export const left = t => t > 0 ? ago(t + 999) : null;
export const stage = n => plural(n, "", "а", "ов");

/**
 * A message and all that came after it up to the next one.
 * `steps`: what the agent did on the way; `answer`: what it said once it was done with that.
 * A turn that ended without an answer keeps everything in `steps` and shows it.
 */
export function turns(items, working = false) {
  const out = [];
  let t = null;
  const open = user => { out.push(t = { id: user?.id ?? "start", user, rest: [] }); };
  for (const i of items) {
    if (i.tool?.quiet) continue;
    if (i.kind === "user") open(i);
    else { if (!t) open(null); t.rest.push(i); }
  }
  out.forEach((t, n) => {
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
    t.ms = t.user && last ? Math.max(0, ms(last.end ?? last.ts) - ms(t.user.ts)) : 0;
    t.at = ms(last?.end ?? last?.ts);
    t.files = t.live ? [] : changed(t.rest);
    // A picture the agent made is a result, not a step on the way.
    t.pics = t.steps.flatMap(i => i.tool?.icon === "image" ? i.tool.pics ?? [] : []);
  });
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
  return d?.k === "retry" && state.status !== "blocked" ? { text: `${d.n ? d.why : "Нет связи"}. ${d.n ? `Попытка ${d.n} из ${d.max}` : "Пробую снова"}${wait ? ` через ${wait}` : ""}`, why: d.why } : null;
}

/** Who works on its own, with steps and a report. */
export const isAgent = i => i.kind === "tool" && i.tool.icon === "agent" && i.tool.title.startsWith("Субагент");
/** What a tool call has for the person to read: a plan. */
const toRead = i => i.kind === "tool" && i.tool.md;
/** Neighbouring actions become one group; words, notes, errors, plans and sub-agents stand on their own. */
export function parts(items) {
  const out = [];
  for (const i of items) {
    if (i.kind !== "tool" && i.kind !== "think" || isAgent(i) || toRead(i)) out.push({ id: i.id, item: i });
    else if (out.at(-1)?.group) out.at(-1).group.push(i);
    else out.push({ id: `g-${i.id}`, group: [i] });
  }
  return out;
}

/** "3 файла, 2 команды, поиск" */
export function summary(items) {
  const n = {};
  for (const i of items) { const k = i.kind === "think" ? "think" : i.tool?.icon ?? i.kind; n[k] = (n[k] ?? 0) + 1; }
  n.tool = (n.tool ?? 0) + (n.image ?? 0) + (n.list ?? 0); n.list = 0;
  const say = (k, one, few, many) => n[k] ? `${n[k]} ${plural(n[k], one, few, many)}` : null;
  const s = [say("edit", "правка", "правки", "правок"), say("terminal", "команда", "команды", "команд"), say("file", "файл прочитан", "файла прочитано", "файлов прочитано"),
    n.search || n.globe ? `${(n.search ?? 0) + (n.globe ?? 0)} ${plural((n.search ?? 0) + (n.globe ?? 0), "поиск", "поиска", "поисков")}` : null,
    say("agent", "субагент", "субагента", "субагентов"), (n.tool ?? 0) + (n.list ?? 0) ? `${(n.tool ?? 0) + (n.list ?? 0)} ${plural((n.tool ?? 0) + (n.list ?? 0), "действие", "действия", "действий")}` : null].filter(Boolean);
  return s.length ? s.join(", ") : "Размышление";
}

/** The part of `now` that a long paste put into `was`: [start, end], or null. */
export function pasted(was, now, min = 20_000) {
  if (now.length - was.length < min) return null;
  let a = 0, z = 0;
  while (a < was.length && was[a] === now[a]) a++;
  while (z < was.length - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
  return [a, now.length - z];
}

/** What the text before the cursor asks for: `/name` at a word's start, or `@file`. */
export function wanted(text, cursor, agent) {
  const head = text.slice(0, cursor), m = /(^|\s)([/$@])([^\s/@$]*(?:[/.][^\s@]*)?)$/.exec(head);
  if (!m) return null;
  const start = head.length - m[3].length - 1;
  if (m[2] === "@") return { kind: "file", q: m[3], start, end: cursor };
  // A path isn't a command, and Claude reads one only at the very start.
  if (m[3].includes("/") || m[2] === "$" && agent !== "codex" || agent === "claude" && start > 0) return null;
  return { kind: "command", q: m[3], start, end: cursor };
}
/** Names that start with it, then ones with a word that does, then the rest that have it. */
export function pick(list, q, max = 40) {
  q = q.toLowerCase();
  const score = n => n.startsWith(q) ? 0 : n.split(/[-:_ ]/).some(w => w.startsWith(q)) ? 1 : n.includes(q) ? 2 : 9;
  return list.map((x, i) => ({ x, i, s: score(x.name.toLowerCase()) })).filter(x => x.s < 9).sort((a, b) => a.s - b.s || a.i - b.i).slice(0, max).map(x => x.x);
}

/** "claude-opus-5-6[1m]" and "opus" are both "Opus 5.6". */
export function modelName(id, models = []) {
  if (!id) return null;
  const known = models.find(m => m.id === id && m.id !== "default");
  if (known) return known.name.replace(/^GPT-/, "");
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?![\d])/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id.replace(/^gpt-/, "");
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
  return { name: NAMES[agent], back, waits: !taken && (s.status !== "idle" || jobs), how: !taken && s.status === "blocked" ? `когда ${NAMES[back]} получит ответ и закончит` : !taken && s.status !== "idle" ? `когда ${NAMES[back]} закончит` : !taken && jobs ? `когда закончится фоновая работа ${NAMES[back]}` : knows ? "узнает, что было без него" : "получит краткий пересказ разговора" };
}
export const NAMES = { claude: "Claude", codex: "Codex" };
export const EFFORTS = { low: "Low", medium: "Medium", high: "High", xhigh: "XHigh", max: "Max", ultra: "Ultra", persistent: "Persistent" };
export const MODES = [
  { id: "ask", name: "Спрашивать", about: "Разрешение на каждую правку и команду" },
  { id: "edits", name: "Правки сразу", about: "Файлы правит сам, об остальном спрашивает" },
  { id: "plan", name: "Только план", about: "Читает и предлагает, ничего не меняет" },
  { id: "full", name: "Полный доступ", about: "Работает без вопросов" },
];

/** The same choice for an agent in a terminal: { model, effort, mode } as its own arguments. */
export function flags(agent, { model, effort, mode } = {}) {
  if (agent === "claude") return [...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), ...(mode ? ["--permission-mode", { ask: "default", edits: "acceptEdits", plan: "plan", full: "bypassPermissions" }[mode]] : [])];
  const [approval, sandbox] = { ask: ["untrusted", "workspace-write"], edits: ["on-request", "workspace-write"], plan: ["on-request", "read-only"], full: ["never", "danger-full-access"] }[mode] ?? [];
  return [...(model ? ["-m", model] : []), ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : []), ...(mode ? ["-a", approval, "-s", sandbox] : [])];
}

/** What went wrong, for a person: { text, why }. The engine speaks in words; what others say is in English and for programmers, so it's only the detail. */
export function wrong(e, text = "Не получилось") {
  const said = String(e?.message ?? e).replace(/^Error: /, "");
  return /[а-яё]/i.test(said) ? { text: said, why: said } : { text: `${text}. Подробности – под указателем`, why: said };
}
/** Only the link to the engine went: it comes back by itself, and what was asked for isn't wrong. */
export const unlinked = text => /^Движок (ещё не готов|перезапускается)/.test(text ?? "");

/** A path from a folder, without "." and ".."; one that starts with "/" needs no folder. */
export function resolve(dir, path) {
  const to = [];
  for (const p of `${path.startsWith("/") ? "" : dir}/${path}`.split("/")) if (p === "..") to.pop(); else if (p && p !== ".") to.push(p);
  return `/${to.join("/")}`;
}
/** Files are known by their folder's root and the path in it; one from elsewhere, by its whole path. */
export const fullOf = (root, path) => path.startsWith("/") ? path : `${root}/${path}`;
export const within = (root, full) => full.startsWith(`${root}/`) ? full.slice(root.length + 1) : full;
const EDITORS = /^(?:vscode|vscode-insiders|vscodium|cursor|windsurf|zed|antigravity|trae|kiro):\/\/file\/?(\/.*)$/i;
/** Where a link leads, whoever wrote it: { page } to a site, { path, line } to a file of this disk, { out } to another program, a letter for example; null: nowhere. */
export function leads(url) {
  const s = url.trim();
  if (/^https?:\/\//i.test(s)) return { page: s };
  if (/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(s)) return { page: `http://${s}` };
  if (/^www\.[^/\s]+\.[a-z]/i.test(s)) return { page: `https://${s}` };
  // A link made for an editor is a link to the file.
  const file = EDITORS.exec(s)?.[1] ?? /^(?:idea|webstorm|pycharm|txmt|subl|mvim):\/\/open\/?\?(.*)$/i.exec(s)?.[1];
  if (file?.startsWith("/")) return place(file);
  if (file) { const q = k => decodeURIComponent(new RegExp(`(?:^|&)(?:${k})=([^&]*)`).exec(file)?.[1] ?? ""), p = q("file|url"); return p ? { ...place(p), ...(q("line") ? { line: Number(q("line")) || null } : {}) } : null; }
  if (/^(?!file:)[a-z][a-z+.-]*:(?!\d+(?:[:-]\d+)?$)/i.test(s)) return /^(?:javascript|data|about|blob|chrome|view-source):/i.test(s) ? null : { out: s };
  const to = place(s);
  return to.path ? to : null;
}
/** What a person writes where the address is: an address, also without its beginning, or words to look for. */
export function typed(s) {
  const text = s.trim(), to = text && leads(text);
  if (!text) return null;
  if (to?.page) return to.page;
  if (/^[^\s/]+\.[a-zа-яё]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(text)) return `https://${text}`;
  if (/^[\w-]+:\d+(?:[/?#]\S*)?$/.test(text)) return `http://${text}`;
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}
/** An address as it's read: without what every one has. */
export const plain = url => { try { return decodeURI(url).replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, ""); } catch { return url; } };
/** "/a/b.js:12", "b.js#L12-L20", "b.md#part" → { path, line } */
export function place(url) {
  let s = url.replace(/^file:\/\/(?:localhost)?/, "").replace(/#(?!L\d)[^#/]*$/, "");
  try { s = decodeURIComponent(s); } catch {}
  const m = /^(.*?)(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?:[:-]\d+)?)?$/.exec(s);
  return { path: m[1], line: Number(m[2] ?? m[3]) || null };
}
