// What the sidebar shows, worked out from plain data: no drawing and no Herdr here, so it can be tested.

export const base = path => (path ?? "").replace(/\/+$/, "").split("/").pop() || "/";
const UUID = "[0-9a-f]{8}-[0-9a-f-]{27}";
const RESUMED = new RegExp(`(?:--resume|-r|resume|--session-id)[ =](${UUID})`);
/** What wants the person comes first. */
const RANK = { blocked: 0, failed: 1, done: 2, working: 3 };
const DAY = 86_400_000, SLACK = 15_000;
// What Herdr itself calls a tab it opened for an agent: not a name somebody gave.
const AUTO = new Set(["Claude Code", "Codex", "claude", "codex"]);
/** An agent can ask something before its first status, like Codex about trusting the folder. */
const asks = term => Object.values(term?.records ?? {}).some(r => r.state === "blocked");

/** A title without the agent's own status glyph in front. */
export const clean = s => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}~/]+/u, "").trim();
/** Marks of pictures and the start of an address say nothing in a list. */
export const neat = s => (s ?? "").replace(/\[Image #\d+\]\s*/g, "").replace(/^https?:\/\/(www\.)?/, "").trim() || "Картинка";
const telling = (title, program) => {
  const s = clean(title);
  return s && !/^[~/]/.test(s) && !s.includes("@") && s.toLowerCase() !== program?.key && s !== program?.name ? s : null;
};

/** The session a terminal's agent has open: by process, by its command line, else (a new Codex thread) by place and time. */
export function sessionOf(term, sessions, taken) {
  if (!term) return null;
  const pids = [term.pid, term.foreground?.pid].filter(Boolean);
  const byPid = sessions.find(s => s.live && pids.includes(s.live.pid));
  if (byPid) return byPid;
  const line = [...(term.foreground?.argv ?? []), ...(term.argv ?? [])].join(" ");
  const id = line.includes("--fork-session") ? null : RESUMED.exec(line)?.[1];
  if (id) return sessions.find(s => s.session === id) ?? null;
  if (!/(^|[/ ])codex( |$)/.test(line)) return null;
  const cwd = term.foreground?.cwd ?? term.cwd;
  return sessions
    .filter(s => s.agent === "codex" && s.cwd === cwd && s.created >= term.created_ms - 3000 && !taken.has(s.session))
    .sort((a, b) => a.created - b.created)[0] ?? null;
}

/** In `visits.at`: the person wants to come back to it. */
export const UNREAD = -1;
/**
 * Every thread, in the order shown: pinned, then waiting, failed, finished, working, the rest by time.
 *
 * What a thread is, the first that fits:
 *   blocked  it asks something, in a terminal or in a chat
 *   working  its agent is at it, here or in another program
 *   failed   its last turn broke off, and the person hasn't been there since
 *   done     it has answered, and the person hasn't been there since; or it's marked unread
 *   idle     nothing of that
 * A terminal's own state is Herdr's to tell. What another program finished, that program tells about.
 *
 * `visits`, { since, at }: when the person last had a thread on screen, by its key; what ended before `since` is no news.
 * `projectOf(folder)` names the repository a folder belongs to. `mine`: sessions once seen in a terminal here. `drafts`: chats with something written and not sent.
 * A row: `ours`: something was said in it from here; `said`: when; `blank`: a copy nobody has written in yet, it's there only while it's open or has a draft; `line`: its question, its trouble or its answer in a few words.
 */
export function buildThreads({ sessions, agents, terminals, panes, spaces, pins, projectOf, chats = [], opened = null, now = Date.now(), mine = {}, visits = { since: 0, at: {} }, drafts = [] }) {
  /** What a quiet thread is, that ended so at `t`. */
  const news = (key, end, t) => visits.at[key] === UNREAD ? "done" : end && t > Math.max(visits.since, visits.at[key] ?? 0) ? end : "idle";
  const chatOf = new Map(chats.filter(c => c.session).map(c => [c.session, c]));
  const term = new Map(terminals.map(t => [t.address, t]));
  const place = new Map(spaces.flatMap(s => s.tabs.map(tab => [tab.id, { space: s, tab }])));
  const agentAt = new Map(agents.map(a => [a.pane, a]));
  // Known by its program before it has reported anything.
  const isAgent = p => agentAt.has(p.pane) || p.program?.agent || ["claude", "codex"].includes(p.program?.key);
  const withAgent = new Set(panes.filter(isAgent).map(p => p.tab));
  const taken = new Set(), shells = new Set(), rows = [];

  for (const p of panes) {
    const at = place.get(p.tab);
    if (!at || at.tab.settled) continue;
    const { space, tab } = at;
    const common = { pane: p.pane, terminal: p.terminal, tab: tab.id, space: space.id, active: !opened && space.active && tab.active, focused: p.focused };
    const where = space.machine ? null : projectOf(p.cwd ?? space.folder);
    const project = where ?? `${space.machine ?? ""}/${space.name}`;
    if (isAgent(p)) {
      const a = agentAt.get(p.pane), t = term.get(p.terminal);
      const s = space.machine ? null : sessionOf(t, sessions, taken);
      if (s) taken.add(s.session);
      const key = s ? `${s.agent}:${s.session}` : null, own = a?.status ?? (asks(t) ? "blocked" : "idle"), status = own === "idle" ? news(key) : own;
      // The name the person gave the thread stays with it wherever it goes on.
      const c = s && chatOf.get(s.session), name = c?.named && c.title || (tab.named && tab.name !== p.program?.name && !AUTO.has(tab.name) ? tab.name : null);
      rows.push({
        ...common, kind: "agent", ours: true, key, id: p.pane, project: s?.project ?? project,
        title: name ?? (s?.title ? neat(s.title) : null) ?? telling(a?.title ?? p.title, p.program) ?? "Новый тред",
        program: p.program, agent: s?.agent ?? p.program?.key, session: s?.session ?? null, chat: c?.id, cwd: s?.cwd ?? p.cwd, branch: s?.branch ?? null,
        status, at: a?.since ?? s?.updated ?? t?.created_ms ?? 0, begun: t?.created_ms ?? 0,
      });
    } else if (!withAgent.has(p.tab) && !shells.has(p.tab)) {
      // A tab without an agent still needs a way back to it: there is no tab strip.
      shells.add(p.tab);
      rows.push({
        ...common, kind: "shell", ours: true, key: null, id: p.pane, project, program: p.program, cwd: p.cwd, status: "idle", at: term.get(p.terminal)?.created_ms ?? 0,
        title: tab.named ? tab.name : p.mod ? p.title : p.program?.shell === false ? p.program.name : "Терминал",
      });
    }
  }
  const here = r => Boolean(opened && (opened.chat && opened.chat === r.chat || opened.session && opened.session === r.session));
  // `s`: a session on disk, or a chat that has none yet; `c`: the chat of it here, if there is one.
  const past = (s, c) => {
    const key = s.session ? `${s.agent}:${s.session}` : `chat:${c.id}`, said = c?.updated ?? 0, busy = Boolean(c) && c.status !== "idle", driven = busy || Boolean(c?.live);
    // One that the person stopped has nothing to tell.
    const status = busy ? c.status : s.live?.busy && !driven ? "working" : news(key, said ? { ok: "done", error: "failed" }[c.end] : null, said);
    const r = {
      kind: "past", key, id: s === c ? `chat:${c.id}` : key, ours: Boolean(said || busy || mine[key]), said, line: said || busy ? c.line || null : null, project: s.project, title: c?.named && c.title || (s.title ? neat(s.title) : "Новый тред"), agent: s.agent, session: s.session ?? null, chat: c?.id,
      cwd: s.cwd, status, elsewhere: driven ? null : s.live?.app ?? null, branch: s.branch ?? null, at: Math.max(s.updated, said),
    };
    return { ...r, active: here(r) };
  };
  for (const s of sessions) if (!taken.has(s.session)) rows.push(past(s, chatOf.get(s.session)));
  // A chat that has just begun isn't on disk yet.
  const listed = new Set(sessions.map(s => s.session));
  for (const c of chats) if (!(c.session && (listed.has(c.session) || taken.has(c.session)))) {
    // Only looked at: an old thread from the search, or a copy without a word in it.
    const r = past(c, c), silent = !c.updated && c.status === "idle", blank = silent && Boolean(c.fork);
    if (r.active || (silent ? blank && drafts.includes(c.id) : c.status !== "idle" || now - c.updated < DAY)) rows.push(blank ? { ...r, blank, ours: true, at: now } : r);
  }
  // A pinned thread stays even once it's too old for the list.
  const have = new Set(rows.map(r => r.key));
  for (const p of pins) if (!have.has(`${p.agent}:${p.session}`)) rows.push(past(p, chatOf.get(p.session)));

  const pinAt = new Map(pins.map((p, i) => [`${p.agent}:${p.session}`, i]));
  for (const r of rows) r.pinned = r.key !== null && pinAt.has(r.key);
  // Open here comes before the past when nothing else tells them apart.
  const rank = r => RANK[r.status] ?? (r.kind === "past" ? 5 : 4);
  return rows.sort((a, b) => b.pinned - a.pinned || (a.pinned ? pinAt.get(a.key) - pinAt.get(b.key) : rank(a) - rank(b) || (a.status === "working" ? steady(a, b) : b.at - a.at)));
}
/** They all write at once: by time they would keep changing places. */
const steady = (a, b) => a.id < b.id ? -1 : 1;
/** Without the threads of other programs, unless one is pinned or on screen. */
export const ownOnly = threads => threads.filter(r => r.ours || r.pinned || r.active);
/** Statuses with how many of each, the most urgent first. */
export const tally = marks => Object.keys(RANK).map(s => [s, marks.filter(m => m === s).length]).filter(([, n]) => n);
/** The next thread that wants the person, after the one on screen. */
export function nextUp(threads, closed) {
  const wants = r => r.status in RANK && r.status !== "working";
  const l = threads.filter(r => !away(r, closed) && (r.active || wants(r))).sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9)), at = l.findIndex(r => r.active);
  return [...l.slice(at + 1), ...l.slice(0, Math.max(0, at))].find(wants) ?? null;
}

/**
 * Pinned projects in their order, then the ones used in the last two weeks, by day and name.
 * `mine`: only the pinned and the added ones (`extra`), as the person put them; `strays`: with those where something goes on now, at the end.
 */
export function buildProjects({ threads, pins, extra = [], now, mine = false, strays = false }) {
  const all = new Map();
  for (const r of threads) {
    const p = all.get(r.project) ?? { path: r.project, name: base(r.project), at: 0, open: false, marks: [] };
    p.at = Math.max(p.at, r.at);
    p.open ||= r.kind !== "past";
    if (r.status in RANK) p.marks.push(r.status);
    all.set(r.project, p);
  }
  for (const path of [...pins, ...extra]) if (!all.has(path)) all.set(path, { path, name: base(path), at: 0, open: false, marks: [] });
  for (const p of all.values()) {
    p.pinned = pins.includes(p.path);
    p.marks.sort((a, b) => RANK[a] - RANK[b]);
  }
  const day = p => Math.floor(p.at / DAY), added = p => extra.includes(p.path), own = mine && pins.length + extra.length > 0;
  const recent = (a, b) => b.open - a.open || day(b) - day(a) || a.name.localeCompare(b.name);
  const list = [...all.values()]
    .filter(p => p.pinned || added(p) || (own ? strays && (p.open || p.marks.length) : p.open || now - p.at < 14 * DAY))
    .sort((a, b) => b.pinned - a.pinned || (a.pinned ? pins.indexOf(a.path) - pins.indexOf(b.path) : own && (added(b) - added(a) || added(a) && extra.indexOf(a.path) - extra.indexOf(b.path)) || recent(a, b)));
  // Two folders called "home": say where each one is.
  for (const p of list) p.hint = list.some(o => o !== p && o.name === p.name) ? base(p.path.split("/").slice(0, -1).join("/")) : null;
  return list;
}

/** A number for a project's colour, the same every time. */
export function hueOf(path) {
  let n = 0;
  for (const c of base(path)) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return n;
}

export function initials(path) {
  const words = base(path).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

/** How many colours projects have. */
export const HUES = 8;
/** Two letters and a colour for each project, a Map by path. The person's `own` ones never share a colour while there are enough; two that start alike differ where their names do: PL and PR, not AP and AP. */
export function badges(own, rest) {
  const out = new Map(), taken = new Set(), same = new Map();
  for (const path of new Set([...own, ...rest])) {
    let hue = hueOf(path) % HUES;
    if (own.includes(path)) { while (taken.has(hue) && taken.size < HUES) hue = (hue + 1) % HUES; taken.add(hue); }
    const text = initials(path);
    out.set(path, { text, hue });
    same.set(text, [...(same.get(text) ?? []), path]);
  }
  for (const l of same.values()) if (l.length > 1) {
    const last = l.map(p => base(p).split(/[^\p{L}\p{N}]+/u).filter(Boolean).pop()?.toUpperCase() ?? "");
    let i = 1;
    while (i < 20 && new Set(last.map(w => w[0] + w[i])).size < l.length) i++;
    const texts = last.map(w => (w[0] ?? "?") + (w[i] ?? ""));
    if (new Set(texts).size === l.length && texts.every(x => !same.has(x))) l.forEach((p, n) => { out.get(p).text = texts[n]; });
  }
  return out;
}

/**
 * The checkouts of a project that have something to show: the main one always, a worktree while a thread in it is open or asks for something.
 * `topOf(folder)`: the checkout a folder is in, null while nobody knows; `known`: { trees } of git, the main one first.
 */
export function checkouts(path, rows, topOf, known) {
  const live = rows.filter(r => r.kind !== "past" || r.status !== "idle" || r.pinned || r.active), all = new Map();
  const at = top => { if (!all.has(top)) all.set(top, { path: top, main: top === path, branch: known?.trees?.find(x => x.path === top)?.branch ?? null, rows: [] }); return all.get(top); };
  at(path);
  for (const r of live) at(topOf(r.cwd) ?? r.cwd ?? path).rows.push(r);
  for (const c of all.values()) c.branch ??= (c.rows.length ? c.rows : rows.filter(r => r.cwd === c.path)).find(r => r.branch)?.branch ?? null;
  return [...all.values()];
}

/** How the sidebar can look.
 *  `own`: only the threads of Herdr; `mine`: only the projects the person has put in the list.
 *  `list`: split (two parts, `first` is the upper one), both (projects pick what is listed), threads, projects.
 *  Threads – `row`: line | two | card; `calm`, the quiet ones: line | same; `rest`: how many quiet ones, 0 for all; `step`: its question or the beginning of its answer; `icon`: agent | project (its folder) | letters (of the project) | none; `group`: status | time | none; `branch`; `lower`, beside the projects: live | all.
 *  Projects – `mark`: folder | letters | none; `under`: what is under one – threads | trees (its checkouts with the open threads) | none (a press picks whose threads are listed); `nest`, a thread under its project: line | two; `few`: how many of them, 0 for all; `unfold`: one | many; `count`: how many threads it has.
 *  `high` and `scale`: height of the rows and size of everything; `keep`: how many days a quiet thread stays in the list, 0 for always; the search finds it later too. */
const THREADS = { group: "status", row: "two", calm: "line", rest: 5, step: true, icon: "agent", branch: true };
const PROJECTS = { mark: "folder", under: "threads", nest: "line", few: 5, unfold: "many", count: false };
/** Starting points to compare; what is listed, heights, size and how long stay as they are. */
export const LOOKS = [
  { id: "t3", name: "T3 Code", about: "Карточки: проект, тред и его ветка", list: "threads", ...THREADS, row: "card", icon: "letters", calm: "same" },
  { id: "orca", name: "Orca", about: "Проекты с ветками сверху, все треды снизу", list: "split", first: "projects", lower: "all", ...THREADS, calm: "same", group: "none", ...PROJECTS, mark: "letters", under: "trees" },
  { id: "herdr", name: "Herdr", about: "Сверху проекты, снизу агенты по срочности", list: "split", first: "projects", lower: "live", ...THREADS, row: "line", step: false, ...PROJECTS, mark: "letters", under: "none" },
  { id: "focus", name: "Внимание", about: "Сверху то, что ждёт тебя, тихое – одной строкой", list: "threads", ...THREADS },
  { id: "desk", name: "Пульт", about: "Живые треды сверху, все проекты под ними", list: "split", first: "threads", lower: "live", ...THREADS, ...PROJECTS },
  { id: "tree", name: "Проекты", about: "Одно дерево, у тредов видно, чем они заняты", list: "projects", icon: "agent", calm: "line", step: true, branch: true, ...PROJECTS, nest: "two" },
  { id: "dense", name: "Плотно", about: "Строка на тред, помещается больше всего", list: "threads", ...THREADS, row: "line", step: false, branch: false, rest: 10 },
];
export const LOOK = { own: true, mine: false, first: "projects", lower: "live", ...THREADS, ...PROJECTS, list: "threads", high: 1, scale: 1, keep: 1 };
export const lookId = l => LOOKS.find(x => Object.entries(x).every(([k, v]) => ["id", "name", "about"].includes(k) || l[k] === v))?.id ?? null;

/** Closed is out of every list until the person opens it again: from the search, or as the last closed one. What another program does in it changes nothing; the last seconds of our own agent neither. */
const away = (r, closed) => r.kind === "past" && r.key in closed && !((r.said ?? 0) > closed[r.key] + SLACK);
const NAMES = { pinned: "Закреплённые", waits: "Ждут тебя", check: "Готово", works: "Работают", recent: "Недавние", all: "Треды", today: "Сегодня", yesterday: "Вчера", week: "За неделю", older: "Раньше" };
/** Which part by status a thread is in; the quiet ones are the recent. */
const PART = { blocked: "waits", failed: "waits", done: "check", working: "works" };
/**
 * The list in parts: [{ id, title, rows }], empty ones left out. By what it wants from the person, by time, or in one piece. What was closed, and what lay quiet for `keep` days, isn't in it.
 * `held`, { id, status }: a thread that was just opened and wants nothing any more: it stays where it was pressed, by the status it had.
 */
export function sections(threads, closed, now, { group = "status", keep = 1, held } = {}) {
  const all = Object.fromEntries(Object.keys(NAMES).map(k => [k, []])), today = new Date(now).setHours(0, 0, 0, 0);
  const time = r => r.at >= today ? "today" : r.at >= today - DAY ? "yesterday" : r.at >= today - 6 * DAY ? "week" : "older";
  const was = r => r.status === "idle" && r.id === held?.id ? held.status : r.status;
  for (const r of threads) {
    const old = keep > 0 && r.kind === "past" && r.status === "idle" && now - r.at > keep * DAY && !r.active && !r.pinned;
    if (old || away(r, closed)) continue;
    all[r.pinned ? "pinned" : group === "time" ? time(r) : group === "none" ? "all" : PART[was(r)] ?? "recent"].push(r);
  }
  // Only the parts by status keep what is urgent on top: that's what they are.
  for (const id of ["recent", "all", "today", "yesterday", "week", "older"]) all[id].sort((a, b) => b.at - a.at);
  for (const id of ["waits", "check"]) all[id].sort((a, b) => RANK[was(a)] - RANK[was(b)] || b.at - a.at);
  all.works.sort(steady);
  return Object.entries(all).filter(([, rows]) => rows.length).map(([id, rows]) => ({ id, title: NAMES[id], rows }));
}
/** What goes on now: open in a terminal, at work, waiting, just finished, pinned or on screen. `held`: as in `sections`. */
export const lively = (threads, closed, held) => threads.filter(r => !away(r, closed) && (r.kind !== "past" || r.status !== "idle" || r.pinned || r.active || r.id === held?.id));
/** Whether our agent is in the middle of something: to go on elsewhere it has to be stopped first. */
export const busy = r => ["working", "blocked"].includes(r.status) && !r.elsewhere;
/** Whether it can be closed now. An agent of ours at work would be cut off, so it's stopped first; what another program runs is only taken out of the list. */
export const closable = r => r.status !== "working" || Boolean(r.elsewhere);
/** The thread that was closed last. */
export const lastAway = (threads, closed) => threads.filter(r => away(r, closed)).sort((a, b) => closed[b.key] - closed[a.key])[0] ?? null;
/** What a project shows: everything but what was closed. */
export const kept = (threads, closed) => threads.filter(r => !away(r, closed));

/** "сейчас", "4 мин", "2 ч", "вчера", "3 дн", "12 ноя" */
export function ago(at, now) {
  if (!at) return "";
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "сейчас";
  if (min < 60) return `${min} мин`;
  const d = new Date(at), start = new Date(now).setHours(0, 0, 0, 0);
  if (at >= start) return `${Math.floor(min / 60)} ч`;
  const days = Math.ceil((start - at) / DAY);
  if (days === 1) return "вчера";
  if (days < 7) return `${days} дн`;
  return `${d.getDate()} ${["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"][d.getMonth()]}`;
}

const APPS = { orca: "Orca", cli: "терминале", "claude-desktop": "Claude", "claude-vscode": "VS Code" };
export const appName = a => APPS[a] ?? "другой программе";
/** Words of the agent itself: its question, its trouble, its answer. What state it's in the mark tells. */
export const saying = r => r.blank ? "Копия, пока без сообщений" : ["blocked", "failed", "done"].includes(r.status) ? r.line || null : null;

/** Words in any order, anywhere in the title or the project's name. */
export function matches(r, query) {
  const text = `${r.title ?? ""} ${r.name ?? base(r.project)}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every(w => text.includes(w));
}

/** What is left in the window that runs out first; the rest is for the tooltip. */
export function limitsOf(data) {
  const all = data?.windows ?? [];
  // A model's own weekly limit stops that model only: it doesn't speak for the plan.
  const plan = all.filter(w => /^(\d+ (ч|дн)|Неделя)$/.test(w.name));
  const used = plan.length ? Math.max(...plan.map(w => w.percent)) : null;
  return { left: used === null ? null : Math.max(0, Math.round(100 - used)), all, error: data?.error ?? null };
}

/** Whether a project shows its threads: as the person left it, else open when something is going on in it. */
export const unfolded = (p, folds) => folds[p.path] ?? (p.open || p.marks.length > 0);

/** Which rows [from, to) touch the screen, with `more` px on each side. */
export function near(heights, top, view, more) {
  let i = 0, y = 0;
  while (i < heights.length && y + heights[i] <= top - more) y += heights[i++];
  let j = i;
  while (j < heights.length && y < top + view + more) y += heights[j++];
  return [i, j];
}

/** Changed files as a tree: folders that hold only one folder share a row, folders go first.
 *  Rows: { dir, path, name, depth, open } or { f, name, depth }. */
export function folderRows(files, closed = new Set()) {
  const top = { dirs: new Map(), files: [] }, out = [];
  for (const f of files) {
    const parts = f.path.split("/"), name = parts.pop();
    let at = top;
    for (const p of parts) { if (!at.dirs.has(p)) at.dirs.set(p, { dirs: new Map(), files: [] }); at = at.dirs.get(p); }
    at.files.push({ f, name });
  }
  const walk = (node, prefix, depth) => {
    for (let [name, d] of [...node.dirs].sort((x, y) => x[0].localeCompare(y[0]))) {
      while (!d.files.length && d.dirs.size === 1) { const [n, next] = [...d.dirs][0]; name += `/${n}`; d = next; }
      const path = prefix + name, open = !closed.has(path);
      out.push({ dir: true, path, name, depth, open });
      if (open) walk(d, `${path}/`, depth + 1);
    }
    for (const x of node.files) out.push({ ...x, depth });
  };
  walk(top, "", 0);
  return out;
}
