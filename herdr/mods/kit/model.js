// What the sidebar shows, worked out from plain data: no drawing and no Herdr here, so it can be tested.
import { day, T, Tn } from "./lang.js";

const HOME = /^(\/(Users|home)\/[^/]+|\/root)\/*$/;
export const base = path => HOME.test(path ?? "") ? "~" : (path ?? "").replace(/\/+$/, "").split("/").pop() || "/";
/** Where a row is: its project, and for a terminal the folder in it where it has gone. */
export function whereOf(r) {
  const name = base(r.project), sub = r.kind === "shell" && r.cwd?.startsWith(`${r.project}/`) ? r.cwd.slice(r.project.length + 1).split("/") : [];
  return [name, ...(sub.length > 1 ? ["…"] : []), ...sub.slice(-1)].join("/");
}
const UUID = "[0-9a-f]{8}-[0-9a-f-]{27}";
const RESUMED = new RegExp(`(?:--resume|-r|resume|--session-id)[ =](${UUID})`);
/** What wants the person comes first. */
const RANK = { blocked: 0, failed: 1, done: 2, working: 3, waiting: 4 };
/** Nothing to do for the person: the agent is at it, or what it left in the background. */
const OWN = ["working", "waiting"];
const DAY = 86_400_000;
// What Herdr itself calls a tab it opened for an agent: not a name somebody gave.
const AUTO = new Set(["Claude Code", "Codex", "claude", "codex"]);
/** An agent can ask something before its first status, like Codex about trusting the folder. */
const asks = term => Object.values(term?.records ?? {}).some(r => r.state === "blocked");

/** The one line there is room for, of a text from outside: a command or a description may have many, and what cuts off the end of a line doesn't cut off the others. */
export const only = text => { const s = String(text ?? "").trim(), n = s.search(/[\r\n]/); return n < 0 ? s : `${s.slice(0, n).trimEnd()} …`; };
/** A title without the agent's own status glyph in front. */
export const clean = s => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}~/]+/u, "").trim();
/** Marks of pictures and the start of an address say nothing in a list. */
export const neat = s => only((s ?? "").replace(/\[Image #\d+\]\s*/g, "").replace(/^https?:\/\/(www\.)?/, "")) || T("Picture");
const telling = (title, program) => {
  const s = only(clean(title));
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
  // Other agents name their sessions each in its own way.
  const args = line.split(/[ =]/), named = !line.includes("--fork-session") && sessions.find(s => s.session?.length > 7 && args.includes(s.session));
  if (named || !/(^|[/ ])codex( |$)/.test(line)) return named || null;
  const cwd = term.foreground?.cwd ?? term.cwd;
  return sessions
    .filter(s => s.agent === "codex" && s.cwd === cwd && s.created >= term.created_ms - 3000 && !taken.has(s.session))
    .sort((a, b) => a.created - b.created)[0] ?? null;
}

/** What a long list of sessions is asked at every drawing, kept as long as the list is the same one. */
const about = new WeakMap();
function knownOf(sessions) {
  let k = about.get(sessions);
  if (!k) about.set(sessions, k = { onDisk: new Map(sessions.map(s => [s.session, s])), used: usedIn(sessions) });
  return k;
}
/** The projects somebody has worked in, one entry for each: { project, updated }, the latest. */
function usedIn(sessions) {
  const last = new Map();
  for (const { project, updated } of sessions) { const u = last.get(project); if (!u) last.set(project, { project, updated }); else if (u.updated < updated) u.updated = updated; }
  return [...last.values()];
}
export const usedOf = sessions => knownOf(sessions).used;

/** In `visits.at`: the person wants to come back to it. */
export const UNREAD = -1;
/**
 * The threads in the order shown: the pinned ones, then the newest on top.
 *
 * What a thread is, the first that fits:
 *   blocked  it asks something, in a terminal or in a chat
 *   working  its agent is at it, here or in another program
 *   failed   it's open, its last turn broke off, and the person hasn't been there since
 *   done     it's open and has answered, and the person hasn't been there since; or it's marked unread
 *   waiting  nothing of that, but something it began goes on in the background: `going` says what
 *   idle     nothing at all
 * A terminal's own state is Herdr's to tell. What another program finished, that program tells about.
 *
 * What is in the list is the person's to say: a thread stays in its place from the day it began until it's closed, whatever goes on in it.
 * That are the terminals and the chats the engine has open; `sessions` only tell more about them. `every`: with all other sessions and the closed chats, for the search.
 *
 * `visits`, { since, at }: when the person last had a thread on screen, by its key; what ended before `since` is no news.
 * `projectOf(folder)` names the repository a folder belongs to. `drafts`: chats with something written and not sent.
 * A chat may go from one agent to another, and each has a session of its own: its key is that of the first one for good.
 * A row: `order`: when it was put in the list; `blank`: a copy nobody has written in yet, it's there only while it's on screen or has a draft; `line`: its question, its trouble or its answer in a few words;
 * `kids`: its children, the first one first; `under`: the row it's a child of. What a child has to tell goes to its parent: for the person only its question is news.
 */
export function buildThreads({ sessions, agents, terminals, panes, spaces, pins, projectOf, chats = [], opened = null, every = false, visits = { since: 0, at: {} }, drafts = [] }) {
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
  // Not every agent has its sessions on the disk where the engine could read them: those of our chats are known all the same.
  const { onDisk } = knownOf(sessions);
  let whole = null;
  const all = () => whole ??= [...sessions, ...chats.filter(c => c.session && !onDisk.has(c.session)).map(({ session, agent, cwd, project, title }) => ({ session, agent, cwd, project, title }))];

  for (const p of panes) {
    const at = place.get(p.tab);
    if (!at || at.tab.settled) continue;
    const { space, tab } = at;
    const common = { pane: p.pane, terminal: p.terminal, tab: tab.id, space: space.id, active: !opened && space.active && tab.active, focused: p.focused };
    const where = space.machine ? null : projectOf(p.cwd ?? space.folder);
    const project = where ?? `${space.machine ?? ""}/${space.name}`;
    if (isAgent(p)) {
      const a = agentAt.get(p.pane), t = term.get(p.terminal);
      const s = space.machine ? null : sessionOf(t, all(), taken);
      if (s) taken.add(s.session);
      const key = (s && chatOf.get(s.session)?.root) ?? (s ? `${s.agent}:${s.session}` : null), own = a?.status ?? (asks(t) ? "blocked" : "idle"), status = own === "idle" ? news(key) : own;
      // The name the person gave the thread stays with it wherever it goes on.
      const c = s && chatOf.get(s.session), name = c?.named && only(c.title) || (tab.named && tab.name !== p.program?.name && !AUTO.has(tab.name) ? tab.name : null);
      rows.push({
        ...common, kind: "agent", key, id: p.pane, project: s?.project ?? project,
        title: name ?? (s?.title ? neat(s.title) : null) ?? telling(a?.title ?? p.title, p.program) ?? T("New thread"),
        program: p.program, agent: s?.agent ?? p.program?.key, session: s?.session ?? null, chat: c?.id, cwd: s?.cwd ?? p.cwd, branch: s?.branch ?? null,
        status, at: a?.since ?? s?.updated ?? t?.created_ms ?? 0, order: c?.open || t?.created_ms || 0, parent: c?.parent ?? null,
      });
    } else if (!withAgent.has(p.tab) && !shells.has(p.tab)) {
      // A tab without an agent still needs a way back to it: there is no tab strip.
      shells.add(p.tab);
      rows.push({
        ...common, kind: "shell", key: null, id: p.pane, project, program: p.program, cwd: p.cwd, branch: p.branch ?? null, status: "idle", at: term.get(p.terminal)?.created_ms ?? 0, order: term.get(p.terminal)?.created_ms ?? 0,
        title: tab.named ? tab.name : p.mod ? p.title : p.program?.shell === false ? p.program.name : T("Terminal"),
      });
    }
  }
  // The last words of one that gave its work over are no news either.
  const gave = new Map(chats.filter(c => c.handoff && c.from).map(c => [c.from, c.open || c.closed]));
  const here = r => Boolean(opened && (opened.chat && opened.chat === r.chat || opened.session && opened.session === r.session));
  // `s`: a session on disk, or a chat that has none yet; `c`: the chat of it here, if there is one.
  const past = (s, c) => {
    const key = c?.root ?? (s.session ? `${s.agent}:${s.session}` : `chat:${c.id}`), said = c?.updated ?? 0, busy = Boolean(c) && c.status !== "idle", driven = busy || Boolean(c?.live);
    // One that the person stopped has nothing to tell.
    const own = busy ? c.status : s.live?.busy && !driven ? "working" : c?.parent || gave.get(c?.id) > said - 120_000 ? "idle" : news(key, said && c.open ? { ok: "done", error: "failed" }[c.end] : null, said), status = own === "idle" && c?.going ? "waiting" : own;
    const r = {
      kind: "past", key, id: s === c ? `chat:${c.id}` : key, line: said || busy ? c.line || null : null, going: c?.going ?? null, project: s.project, title: c?.named && only(c.title) || (s.title ? neat(s.title) : T("New thread")), agent: s.agent, session: s.session ?? null, chat: c?.id,
      model: c?.model, effort: c?.effort, cwd: s.cwd, status, elsewhere: driven ? null : s.live?.app ?? null, branch: s.branch ?? null, at: Math.max(s.updated ?? 0, said), order: c?.open || 0, parent: c?.parent ?? null, had: c?.legs?.map(l => l.session) ?? [],
    };
    return { ...r, active: here(r) };
  };
  for (const c of chats) if (!(c.session && taken.has(c.session))) {
    const r = past(onDisk.get(c.session) ?? c, c), blank = !c.updated && c.status === "idle" && Boolean(c.fork);
    if (r.active || (blank ? c.open > 0 && drafts.includes(c.id) : c.open > 0 || every && c.updated)) rows.push(blank ? { ...r, blank, at: c.open } : r);
  }
  const have = new Set(rows.map(r => r.key)), add = (s, more) => { const r = past(s, chatOf.get(s.session)); if (have.has(r.key)) return; have.add(r.key); rows.push({ ...r, ...more }); };
  // Pressed in the search a moment ago: the engine hasn't told of it yet.
  if (opened?.session && !rows.some(r => r.active)) add({ ...opened, ...onDisk.get(opened.session) }, { order: opened.at ?? 0 });
  // Pinned from what was never open here.
  for (const p of pins) add(onDisk.get(p.session) ?? p);
  // What an agent had of a chat before another one is no thread of its own.
  const legs = new Set(chats.flatMap(c => (c.legs ?? []).filter(l => !l.theirs).map(l => l.session)));
  if (every) for (const s of sessions) if (!legs.has(s.session)) add(s);

  const pinAt = new Map(pins.map((p, i) => [`${p.agent}:${p.session}`, i]));
  for (const r of rows) r.pinned = r.key !== null && pinAt.has(r.key);
  const byChat = new Map(rows.filter(r => r.chat).map(r => [r.chat, r]));
  for (const r of [...rows].sort((a, b) => a.order - b.order)) {
    const p = r.parent && !r.pinned ? byChat.get(r.parent) : null;
    if (p && p !== r) { r.under = p.id; (p.kids ??= []).push(r); }
  }
  return rows.sort((a, b) => b.pinned - a.pinned || (a.pinned ? pinAt.get(a.key) - pinAt.get(b.key) : b.order - a.order || b.at - a.at));
}
/** What the mark of a thread with folded children tells: the most urgent of them all. */
export const loudest = r => [r, ...r.kids ?? []].reduce((m, x) => (RANK[x.status] ?? 9) < (RANK[m] ?? 9) ? x.status : m, "idle");
/** Statuses with how many of each, the most urgent first. */
export const tally = marks => Object.keys(RANK).map(s => [s, marks.filter(m => m === s).length]).filter(([, n]) => n);
/** The next thread that wants the person, after the one on screen. */
export function nextUp(threads) {
  const wants = r => r.status in RANK && !OWN.includes(r.status);
  const l = threads.filter(r => r.active || wants(r)).sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9)), at = l.findIndex(r => r.active);
  return [...l.slice(at + 1), ...l.slice(0, Math.max(0, at))].find(wants) ?? null;
}

/**
 * Pinned projects in their order, then the ones used in the last two weeks, by day and name.
 * `used`: sessions of any program, closed ones too: they tell where the person works.
 * `mine`: only the pinned and the added ones (`extra`), as the person put them; `strays`: with those where something goes on now, at the end.
 * `hidden`: taken out of the list by the person or by an agent at their word, wherever somebody works; as a stray one shows even then, at the very end, or its threads would have no place.
 */
export function buildProjects({ threads, used = [], pins, extra = [], now, mine = false, strays = false, hidden = [] }) {
  const all = new Map();
  for (const s of used) if ((all.get(s.project)?.at ?? -1) < s.updated) all.set(s.project, { path: s.project, name: base(s.project), at: s.updated, open: false, marks: [] });
  for (const r of threads) {
    const p = all.get(r.project) ?? { path: r.project, name: base(r.project), at: 0, open: false, marks: [] };
    p.at = Math.max(p.at, r.at);
    p.open ||= r.kind !== "past" || r.order > 0;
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
  const gone = p => hidden.includes(p.path), list = [...all.values()]
    .filter(p => !gone(p) || strays && (p.open || p.marks.length))
    .filter(p => p.pinned || added(p) || (own ? strays && (p.open || p.marks.length) : p.open || now - p.at < 14 * DAY))
    .sort((a, b) => gone(a) - gone(b) || b.pinned - a.pinned || (a.pinned ? pins.indexOf(a.path) - pins.indexOf(b.path) : own && (added(b) - added(a) || added(a) && extra.indexOf(a.path) - extra.indexOf(b.path)) || recent(a, b)));
  // Two folders called "home": say where each one is.
  for (const p of list) p.hint = list.some(o => o !== p && o.name === p.name) ? base(p.path.split("/").slice(0, -1).join("/")) : null;
  return list;
}

/** The list of projects after one was put in it or taken out: { added, hidden }. The same as `set` in src/projects.rs. */
export const turned = ({ added, hidden }, path, on) => {
  const without = l => l.filter(p => p !== path), and = l => l.includes(path) ? l : [...l, path];
  return on ? { added: and(added), hidden: without(hidden) } : { added: without(added), hidden: and(hidden) };
};

/** A number for a project's colour, the same every time. */
export function hueOf(path) {
  let n = 0;
  for (const c of base(path)) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return n;
}

export function initials(path) {
  const words = base(path).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? base(path)).slice(0, 2)).toUpperCase();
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
 * The checkouts of a project that have something to show: the main one always, a worktree while a thread in it is open.
 * `topOf(folder)`: the checkout a folder is in, null while nobody knows; `known`: { trees } of git, the main one first.
 */
export function checkouts(path, rows, topOf, known) {
  const all = new Map();
  const at = top => { if (!all.has(top)) all.set(top, { path: top, main: top === path, branch: known?.trees?.find(x => x.path === top)?.branch ?? null, rows: [] }); return all.get(top); };
  at(path);
  for (const r of rows) at(topOf(r.cwd) ?? r.cwd ?? path).rows.push(r);
  for (const c of all.values()) c.branch ??= (c.rows.length ? c.rows : rows.filter(r => r.cwd === c.path)).find(r => r.branch)?.branch ?? null;
  return [...all.values()];
}

/** How the sidebar can look.
 *  `mine`: only the projects the person has put in the list.
 *  `list`: split (two parts, `first` is the upper one), both (projects pick what is listed), threads, projects.
 *  Threads – `row`: line | two | card; `calm`, the idle ones: line | same; `step`: its question or the beginning of its answer; `icon`: agent | project (its folder) | letters (of the project) | none; `group`: status | time | none; `branch`; `lower`, beside the projects: live | all.
 *  Projects – `mark`: folder | letters | none; `under`: what is under one – threads | trees (its checkouts with the open threads) | none (a press picks whose threads are listed); `nest`, a thread under its project: line | two; `few`: how many of them, 0 for all; `unfold`: one | many; `count`: how many threads it has.
 *  `high` and `scale`: height of the rows and size of everything. */
const THREADS = { group: "none", row: "two", calm: "same", step: true, icon: "agent", branch: true };
const PROJECTS = { mark: "folder", under: "threads", nest: "line", few: 5, unfold: "many", count: false };
/** Starting points to compare; what is listed, heights, size and how long stay as they are. */
export const LOOKS = [
  { id: "t3", name: "T3 Code", about: T("Cards: the project, the thread and its branch"), list: "threads", ...THREADS, row: "card", icon: "letters" },
  { id: "orca", name: "Orca", about: T("Projects with branches on top, all threads below"), list: "split", first: "projects", lower: "all", ...THREADS, ...PROJECTS, mark: "letters", under: "trees" },
  { id: "herdr", name: "Herdr", about: T("Projects on top, agents by urgency below"), list: "split", first: "projects", lower: "live", ...THREADS, row: "line", step: false, group: "status", ...PROJECTS, mark: "letters", under: "none" },
  { id: "focus", name: T("Attention"), about: T("What needs you is on top, the idle ones take one line"), list: "threads", ...THREADS, group: "status", calm: "line" },
  { id: "desk", name: T("Desk"), about: T("Live threads on top, all projects below them"), list: "split", first: "threads", lower: "live", ...THREADS, ...PROJECTS },
  { id: "tree", name: T("Projects"), about: T("One tree, threads show what they are busy with"), list: "projects", icon: "agent", calm: "same", step: true, branch: true, ...PROJECTS, nest: "two" },
  { id: "dense", name: T("Dense"), about: T("A line for a thread, fits the most"), list: "threads", ...THREADS, row: "line", step: false, branch: false },
];
/** What a new person sees, the first of them. */
export const LOOK = { mine: false, first: "projects", lower: "live", ...THREADS, ...PROJECTS, list: "threads", row: "card", icon: "letters", high: 1, scale: 1 };
export const lookId = l => LOOKS.find(x => Object.entries(x).every(([k, v]) => ["id", "name", "about"].includes(k) || l[k] === v))?.id ?? null;

const NAMES = { pinned: T("Pinned"), waits: T("Need you"), check: T("Done"), works: T("Working##many"), recent: T("Recent"), all: T("Threads"), today: T("Today"), yesterday: T("Yesterday"), week: T("This week"), older: T("Earlier") };
/** Which part by status a thread is in; the quiet ones are the recent. */
const PART = { blocked: "waits", failed: "waits", done: "check", working: "works", waiting: "works" };
/**
 * The list in parts: [{ id, title, rows }], empty ones left out. In one piece, by what a thread wants from the person, or by time. Children aren't in it: they stand under their parents.
 * `held`, { id, status }: a thread that was just opened and wants nothing any more: it stays where it was pressed, by the status it had.
 */
export function sections(threads, now, { group = "none", held } = {}) {
  const all = Object.fromEntries(Object.keys(NAMES).map(k => [k, []])), today = new Date(now).setHours(0, 0, 0, 0);
  const time = r => r.at >= today ? "today" : r.at >= today - DAY ? "yesterday" : r.at >= today - 6 * DAY ? "week" : "older";
  const was = r => ["idle", "waiting"].includes(r.status) && r.id === held?.id ? held.status : r.status;
  for (const r of threads) if (!r.under) all[r.pinned ? "pinned" : group === "time" ? time(r) : group === "status" ? PART[was(r)] ?? "recent" : "all"].push(r);
  // By time and by status the latest comes first; in one piece every thread keeps its place.
  for (const id of ["recent", "today", "yesterday", "week", "older"]) all[id].sort((a, b) => b.at - a.at);
  for (const id of ["waits", "check"]) all[id].sort((a, b) => RANK[was(a)] - RANK[was(b)] || b.at - a.at);
  return Object.entries(all).filter(([, rows]) => rows.length).map(([id, rows]) => ({ id, title: NAMES[id], rows }));
}
/** What goes on now: open in a terminal, at work, waiting, just finished, pinned or on screen, itself or a child. `held`: as in `sections`. */
export const lively = (threads, held) => threads.filter(r => [r, ...r.kids ?? []].some(r => r.kind !== "past" || r.status !== "idle" || r.pinned || r.active || r.id === held?.id));
/** A right click belongs to the displayed chat, even while the next page is being prepared. */
export function feedMenu(rows, chat, { message, code, selection, through } = {}) {
  const thread = rows.find(r => r.kind === "past" && r.active && r.chat === chat);
  if (!thread) return null;
  const copies = [];
  if (selection) copies.push([T("Copy selection"), selection]);
  if (code) copies.push([T("Copy code"), code]);
  if (message) copies.push([T("Copy message"), message]);
  return { thread, copies, ...(through && !thread.elsewhere ? { through } : {}) };
}
/** Whether our agent is in the middle of something: to go on elsewhere it has to be stopped first. */
export const busy = r => ["working", "blocked"].includes(r.status) && !r.elsewhere;
/** A terminal has its own live agent. Read its saved session only for a fresh start. */
export function transfers(r) {
  if (r.blank || r.elsewhere) return [];
  if (r.kind === "agent") return r.session && !busy(r) ? ["handoff"] : [];
  if (r.kind !== "past" || !r.chat) return [];
  return [...(busy(r) ? [] : ["handoff"]), ...(r.parent ? [] : ["report", "start"])];
}
/** Whether it can be closed now. An agent of ours at work would be cut off, so it's stopped first; what another program runs is only taken out of the list. */
export const closable = r => Boolean(r.elsewhere) || (r.kind === "past" ? !busy(r) : r.status !== "working");
/** The chat that was closed last. A thread closes with its children, all at one moment: then it's the thread, and it brings them back. */
export const lastClosed = chats => {
  const last = chats.reduce((a, c) => c.closed > (a?.closed ?? 0) ? c : a, null);
  return last && (chats.find(c => c.id === last.parent && c.closed === last.closed) ?? last);
};

/** "now", "4m", "2h", "yesterday", "3d", "12 Nov" */
export function ago(at, now) {
  if (!at) return "";
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return T("now");
  if (min < 60) return T`${min}m`;
  const d = new Date(at), start = new Date(now).setHours(0, 0, 0, 0);
  if (at >= start) return T`${Math.floor(min / 60)}h`;
  const days = Math.ceil((start - at) / DAY);
  if (days === 1) return T("yesterday");
  if (days < 7) return T`${days}d`;
  return day(d);
}

const APPS = { orca: "Orca", cli: T("the terminal"), "claude-desktop": "Claude", "claude-vscode": "VS Code" };
export const appName = a => APPS[a] ?? T("another program");
/** Words of the agent itself: its question, its trouble, its answer, or what it has going in the background. What state it's in the mark tells. */
export const saying = r => r.blank ? T("A copy, no messages yet") : r.status === "waiting" ? only(r.going) : ["blocked", "failed", "done"].includes(r.status) ? only(r.line) || null : null;

/** Words in any order, anywhere in the title or the project's name. */
export function matches(r, query) {
  if (query && [r.chat, r.session, ...r.had ?? []].includes(query)) return true;
  const text = `${r.title ?? ""} ${r.name ?? base(r.project)}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every(w => text.includes(w));
}

/** The thread `by` places further down the list, around its end; from outside of it, the first or the last one. */
export function step(order, id, by) {
  const at = order.findIndex(r => r.id === id), n = order.length;
  return n ? order[at < 0 ? (by > 0 ? 0 : n - 1) : (at + by + n) % n] : null;
}
/** Who takes the place of a closed one: the next below, or the one above. Its children go with it. */
export function heir(order, r) {
  const l = order.filter(x => !r.kids?.some(k => k.id === x.id)), at = l.findIndex(x => x.id === r.id);
  return at < 0 ? null : l[at + 1] ?? l[at - 1] ?? null;
}

/** What is left in the window that runs out first; the rest is for the tooltip. */
export function limitsOf(data) {
  const all = data?.windows ?? [];
  // A model's own weekly limit stops that model only: it doesn't speak for the plan.
  const plan = all.filter(w => w.plan);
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

/** The buttons of the window are ours to draw only where Herdr says so: on Windows, and on a Linux whose system draws no frame. */
export function captionMode(w, width) {
  if (!w?.buttons || w.fullscreen) return null;
  return width < 730 ? "compact" : "full";
}

/** Tabs other mods have in the panel, by its node of the layout: [{ id, title, icon, width }]. `title`: one text, or one for each language. */
export const guestsOf = (panel, lang) => (panel?.children ?? []).map(n => ({ id: n.id, tab: n.content?.props?.tab, mod: n.content?.mod })).filter(x => x.id && x.tab && x.mod !== "kit")
  .map(({ id, tab: { title, icon, width }, mod }) => ({ id, title: typeof title === "string" ? title : title?.[lang] ?? title?.en ?? mod, icon: icon ?? "mods/workspace-chrome/layers.svg", width: Number(width) || 420 }));

export function weekOf(now) {
  const d = new Date(now);
  return Array.from({ length: 8 }, (_, i) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6 + i));
}

export const resetTime = value => typeof value === "string" ? Date.parse(value) : value;

/** When a limit comes back: `near` in a few words, `exact` with the date. Both are empty when that isn't known or has passed. */
export function resetWords(at, now) {
  if (!at || at <= now) return { near: "", exact: "" };
  const min = Math.ceil((at - now) / 60_000), h = Math.floor(min / 60), days = Math.floor(h / 24), d = new Date(at);
  const near = days > 0 ? Tn(days, "in {} day", "in {} days") : h > 0 ? T`in ${h}h ${min % 60}m` : T`in ${min}m`;
  return { near, exact: `${day(d)}, ${[d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, "0")).join(":")}` };
}

// A manual read is throttled for 15 seconds. Only schedule resets not yet checked.
export function nextReset(data) {
  const times = [data?.claude, data?.codex].flatMap(plan =>
    limitsOf(plan).all.filter(w => w.plan && w.percent >= 100).map(w => resetTime(w.resets)).filter(at => at > (data.at || plan.at || 0)));
  return times.length ? Math.max(Math.min(...times) + 1000, (data.at || 0) + 15000) : null;
}
