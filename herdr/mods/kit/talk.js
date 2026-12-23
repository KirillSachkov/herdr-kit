// A conversation as turns, and what a chat says about agents: no drawing here, tests/talk.test.ts runs it.

export const ms = ts => typeof ts === "string" ? Date.parse(ts) || 0 : ts ?? 0;
const plural = (n, one, few, many) => { const a = n % 100, b = n % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many; };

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
    t.live = working && n === out.length - 1;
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
  for (const { tool } of items) if (tool?.icon === "edit" && tool.path && tool.st === "ok") {
    const f = m.get(tool.path) ?? { path: tool.path, add: 0, del: 0 };
    for (const r of tool.diff ?? []) if (r.k === "+") f.add++; else if (r.k === "-") f.del++;
    m.set(tool.path, f);
  }
  return [...m.values()];
}

const DOES = { file: "Читает", edit: "Правит", terminal: "Выполняет команду", search: "Ищет", globe: "Ищет в интернете", image: "Рисует", list: "Обновляет задачи" };
/** What the agent is at right now: { id, text, glyph }, or with `still` when it waits and `bad` when it's stuck. */
export function doing(state, turn, now = Date.now()) {
  const d = state?.doing, run = turn.rest.filter(i => i.kind === "tool" && i.tool.st === "run" && !i.tool.back), last = turn.rest.at(-1), wait = d?.until ? left(d.until - now) : null;
  if (state?.status === "blocked") return { id: "asks", text: "Ждёт твоего ответа", still: true };
  if (d?.k === "retry") return { id: "retry", text: `${d.n ? d.why : "Нет связи"}. ${d.n ? `Попытка ${d.n} из ${d.max}` : "Пробую снова"}${wait ? ` через ${wait}` : ""}`, still: true, bad: true };
  if (d?.k === "compact") return { id: "compact", text: "Сжимает контекст", glyph: "layers" };
  if (run.length) {
    const kids = run.filter(isAgent).length, i = run.at(-1).tool;
    if (kids) return { id: "agents", text: kids > 1 ? `Работают ${kids} субагент${stage(kids)}` : "Работает субагент", glyph: "agent" };
    return { id: i.icon, text: DOES[i.icon] ?? "Работает", glyph: i.icon };
  }
  if (last?.kind === "text" && !last.end) return { id: "text", text: "Пишет", glyph: "edit" };
  return { id: "think", text: "Думает", glyph: "think" };
}

/** Who works on its own, with steps and a report. */
export const isAgent = i => i.kind === "tool" && i.tool.icon === "agent" && i.tool.title.startsWith("Субагент");
/** Neighbouring actions become one group; words, notes, errors and sub-agents stand on their own. */
export function parts(items) {
  const out = [];
  for (const i of items) {
    if (i.kind !== "tool" && i.kind !== "think" || isAgent(i)) out.push({ id: i.id, item: i });
    else if (out.at(-1)?.group) out.at(-1).group.push(i);
    else out.push({ id: `g-${i.id}`, group: [i] });
  }
  return out;
}

/** Parts of one turn drawn at once: an agent makes a thousand steps in one. */
export const PARTS = 40;
/** The first of `n` parts to draw. `from`: the one before. It moves by leaps, and only for one who follows the end: nothing slides under a reader. */
export function since(n, from, { follow, hit = -1 }) {
  let f = from ?? Math.max(0, n - PARTS);
  if (follow && n - f > PARTS * 2 || f >= n) f = Math.max(0, n - PARTS);
  return hit >= 0 ? Math.min(f, hit) : f;
}
/** Which of `n` turns are drawn. Both numbers count from the end. */
export function span(n, { shown, tail = 0 }) { return { from: Math.max(0, n - shown), to: tail < n ? n - tail : n }; }
/** The same numbers for a place far back: some turns from it on, not everything up to the end. */
export const around = (n, at, some) => ({ shown: Math.max(some, n - at), tail: Math.max(0, n - at - some) });

/** The stretch of a conversation worth drawing: the screen and one and a half more on both sides. `was` holds until the screen comes near its edge. */
export function aim(was, { off, vh, total }) {
  if (was && (was.a <= 0 || off - was.a >= vh * 0.6) && (was.b >= total || was.b - off - vh >= vh * 0.6)) return was;
  return { a: Math.round(off - vh * 1.6), b: Math.round(off + vh * 2.6) };
}
/** What of a turn lies in it: "" all, "-" nothing, else "from to" counted from its top. A turn whose end is in it has no "to": it may have grown since it was measured. */
export function nearby(r, top, h) {
  if (!r || h === undefined || top >= r.a && top + h <= r.b) return "";
  return top + h < r.a || top > r.b ? "-" : `${Math.max(0, r.a - top)} ${top + h <= r.b ? "Infinity" : r.b - top}`;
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
export const EFFORTS = { low: "Low", medium: "Medium", high: "High", xhigh: "XHigh", max: "Max", ultra: "Ultra", persistent: "Persistent" };
export const MODES = [
  { id: "ask", name: "Спрашивать", about: "Разрешение на каждую правку и команду" },
  { id: "edits", name: "Правки сразу", about: "Файлы правит сам, об остальном спрашивает" },
  { id: "plan", name: "Только план", about: "Читает и предлагает, ничего не меняет" },
  { id: "full", name: "Полный доступ", about: "Работает без вопросов" },
];

/** "/a/b.js:12", "b.js#L12-L20" → { path, line } */
export function place(url) {
  let s = url.replace(/^file:\/\//, "");
  try { s = decodeURIComponent(s); } catch {}
  const m = /^(.*?)(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?::\d+)?)?$/.exec(s);
  return { path: m[1], line: Number(m[2] ?? m[3]) || null };
}
