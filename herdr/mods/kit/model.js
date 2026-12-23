// What the sidebar shows, worked out from plain data: no drawing and no Herdr here, so it can be tested.

export const base = path => (path ?? "").replace(/\/+$/, "").split("/").pop() || "/";
const UUID = "[0-9a-f]{8}-[0-9a-f-]{27}";
const RESUMED = new RegExp(`(?:--resume|-r|resume|--session-id)[ =](${UUID})`);
const RANK = { blocked: 0, working: 1, done: 2 };
const DAY = 86_400_000;
// What Herdr itself calls a tab it opened for an agent: not a name somebody gave.
const AUTO = new Set(["Claude Code", "Codex", "claude", "codex"]);
/** An agent can ask something before its first status, like Codex about trusting the folder. */
const asks = term => Object.values(term?.records ?? {}).some(r => r.state === "blocked");

/** A title without the agent's own status glyph in front. */
export const clean = s => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}~/]+/u, "").trim();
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

/**
 * Every thread, in the order shown: pinned, then waiting, working, finished, the rest by time.
 * `projectOf(folder)` names the repository a folder belongs to.
 */
export function buildThreads({ sessions, agents, terminals, panes, spaces, pins, projectOf, chats = [], opened = null, now = Date.now() }) {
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
      const name = tab.named && tab.name !== p.program?.name && !AUTO.has(tab.name) ? tab.name : null;
      rows.push({
        ...common, kind: "agent", key: s ? `${s.agent}:${s.session}` : null, id: p.pane, project: s?.project ?? project,
        title: name ?? s?.title ?? telling(a?.title ?? p.title, p.program) ?? "Новый тред",
        program: p.program, agent: s?.agent ?? p.program?.key, session: s?.session ?? null, cwd: s?.cwd ?? p.cwd,
        status: a?.status ?? (asks(t) ? "blocked" : "idle"), at: a?.since ?? s?.updated ?? t?.created_ms ?? 0,
      });
    } else if (!withAgent.has(p.tab) && !shells.has(p.tab)) {
      // A tab without an agent still needs a way back to it: there is no tab strip.
      shells.add(p.tab);
      rows.push({
        ...common, kind: "shell", key: null, id: p.pane, project, program: p.program, cwd: p.cwd, status: "idle", at: term.get(p.terminal)?.created_ms ?? 0,
        title: tab.named ? tab.name : p.mod ? p.title : p.program?.shell === false ? p.program.name : "Терминал",
      });
    }
  }
  const here = r => Boolean(opened && (opened.chat && opened.chat === r.chat || opened.session && opened.session === r.session));
  const past = s => {
    const c = chatOf.get(s.session), ours = c && (c.live || c.status !== "idle");
    const r = {
      kind: "past", key: `${s.agent}:${s.session}`, id: `${s.agent}:${s.session}`, project: s.project, title: c?.named && c.title || s.title, agent: s.agent, session: s.session, chat: c?.id,
      cwd: s.cwd, status: c && c.status !== "idle" ? c.status : c && !c.seen ? "done" : s.live?.busy && !ours ? "working" : "idle", elsewhere: ours ? null : s.live?.app ?? null, at: Math.max(s.updated, c?.updated ?? 0),
    };
    return { ...r, active: here(r) };
  };
  for (const s of sessions) if (!taken.has(s.session)) rows.push(past(s));
  // A chat that has just begun isn't on disk yet.
  const listed = new Set(sessions.map(s => s.session));
  for (const c of chats) if (!listed.has(c.session) && !taken.has(c.session) && (c.status !== "idle" || now - c.updated < DAY) && c.title) {
    rows.push({ ...past({ ...c, session: c.session ?? c.id }), session: c.session, key: c.session ? `${c.agent}:${c.session}` : null, id: `chat:${c.id}`, active: here({ chat: c.id }) });
  }
  // A pinned thread stays even once it's too old for the list.
  const have = new Set(rows.map(r => r.key));
  for (const p of pins) if (!have.has(`${p.agent}:${p.session}`)) rows.push(past(p));

  const pinAt = new Map(pins.map((p, i) => [`${p.agent}:${p.session}`, i]));
  for (const r of rows) r.pinned = r.key !== null && pinAt.has(r.key);
  // Open here comes before the past when nothing else tells them apart.
  const rank = r => RANK[r.status] ?? (r.kind === "past" ? 4 : 3);
  return rows.sort((a, b) => b.pinned - a.pinned || (a.pinned ? pinAt.get(a.key) - pinAt.get(b.key) : rank(a) - rank(b) || b.at - a.at));
}

/** Pinned projects in their order, then the ones used in the last two weeks, by day and name. */
export function buildProjects({ threads, pins, extra = [], now }) {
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
  const day = p => Math.floor(p.at / DAY);
  const list = [...all.values()]
    .filter(p => p.pinned || p.open || extra.includes(p.path) || now - p.at < 14 * DAY)
    .sort((a, b) => b.pinned - a.pinned || (a.pinned ? pins.indexOf(a.path) - pins.indexOf(b.path) : b.open - a.open || day(b) - day(a) || a.name.localeCompare(b.name)));
  // Two folders called "home": say where each one is.
  for (const p of list) p.hint = list.some(o => o !== p && o.name === p.name) ? base(p.path.split("/").slice(0, -1).join("/")) : null;
  return list;
}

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
export function statusText(r) {
  if (r.elsewhere) return r.status === "working" ? `работает в ${appName(r.elsewhere)}` : `открыт в ${appName(r.elsewhere)}`;
  return { blocked: "ждёт ответа", working: "работает", done: "готово" }[r.status] ?? null;
}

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
