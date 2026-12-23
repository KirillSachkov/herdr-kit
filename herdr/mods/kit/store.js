// Pins, the chosen project and the way from a click to an open thread.
import { closeOverlay, openOverlay, agents, layout, notify, panes, props, run, setShared, shared, spaces, terminals } from "herdr";
import { base, buildThreads, LOOK } from "./model.js";
import { format } from "./code.js";

const PINNED_PROJECTS = "kit.pins.projects", PINNED_THREADS = "kit.pins.threads", ADDED = "kit.projects", CHOSEN = "kit.project", LOOKED = "kit.look", FOCUS = "kit.focus", SHARE = "kit.share", ONE = "kit.one", FOLDS = "kit.folds", AGENT = "kit.agent", CLOSED = "kit.closed", ARCHIVE = "kit.archive";
export const pinnedProjects = () => shared(PINNED_PROJECTS) ?? [];
export const pinnedThreads = () => shared(PINNED_THREADS) ?? [];
export const addedProjects = () => shared(ADDED) ?? [];
export const chosen = () => shared(CHOSEN) ?? null;
export const choose = path => { if (path !== chosen()) setShared(CHOSEN, path); };
/** How the sidebar looks: model.js has what there is to choose from. */
export const look = () => ({ ...LOOK, ...shared(LOOKED) });
export const setLook = l => setShared(LOOKED, { ...shared(LOOKED), ...l });
/** The share of the sidebar its upper part takes at most. */
export const share = () => shared(SHARE) ?? 0.5;
export const setShare = n => setShared(SHARE, Math.round(n * 1000) / 1000);
/** The one project that is unfolded, where only one can be; "" for none. */
export const unfoldedOne = () => shared(ONE) ?? chosen();
export const setUnfoldedOne = path => setShared(ONE, path);
/** The one project whose threads are listed, when both lists are shown. */
export const only = () => shared(FOCUS) ?? null;
export const setOnly = path => setShared(FOCUS, path);
export const folds = () => shared(FOLDS) ?? {};
export const setFold = (path, open) => setShared(FOLDS, { ...folds(), [path]: open });
/** What the last new thread was started with. */
export const lastAgent = () => shared(AGENT) ?? "claude";
export const setAgent = a => setShared(AGENT, a);

export function togglePinnedProject(path) {
  const l = pinnedProjects();
  setShared(PINNED_PROJECTS, l.includes(path) ? l.filter(p => p !== path) : [...l, path]);
}
export function togglePinnedThread(r) {
  const l = pinnedThreads(), same = p => `${p.agent}:${p.session}` === r.key;
  setShared(PINNED_THREADS, l.some(same) ? l.filter(p => !same(p))
    : [...l, { agent: r.agent, session: r.session, title: r.title, project: r.project, cwd: r.cwd, updated: r.at }]);
}
/** Threads put away, and when. The session stays on disk; its agent, if one is ready, is let go. */
export const closed = () => shared(CLOSED) ?? {};
export function putAway(r, engine) {
  if (r.kind !== "past") run("pane.close", { pane: r.pane });
  else if (r.chat && r.status !== "working") engine?.call("chat.release", { chat: r.chat }).catch(() => {});
  if (r.key) setShared(CLOSED, Object.fromEntries([[r.key, Date.now()], ...Object.entries(closed()).filter(([k]) => k !== r.key).slice(0, 499)]));
  if (r.pinned) togglePinnedThread(r);
  if (r.active && r.kind === "past") openNew();
}
export const bringBack = r => { const { [r.key]: _, ...rest } = closed(); setShared(CLOSED, rest); };
export function reopen(r) { bringBack(r); openThread(r); }
export const archiveOpen = () => shared(ARCHIVE) === true;
export const setArchiveOpen = on => setShared(ARCHIVE, on);
export function addProject(path) {
  if (!addedProjects().includes(path)) setShared(ADDED, [...addedProjects(), path]);
  choose(path);
}
export const removeProject = path => setShared(ADDED, addedProjects().filter(p => p !== path));

/** Which repository a folder is in. Unknown ones are asked once; the answer redraws whoever asked. */
export class Projects {
  constructor(engine) { this.engine = engine; this.known = new Map(); this.asking = new Set(); }
  learn(sessions) { for (const s of sessions) { this.known.set(s.cwd, s.project); this.known.set(s.project, s.project); } }
  of = folder => {
    if (!folder) return null;
    if (this.known.has(folder)) return this.known.get(folder);
    if (!this.asking.has(folder) && this.engine.ws) {
      this.asking.add(folder);
      this.engine.call("root", { dir: folder }).then(r => this.known.set(folder, r.project), () => {}).finally(() => this.asking.delete(folder));
    }
    return folder;
  };
}

export const threads = (sessions, projects, chats = []) =>
  buildThreads({ sessions, chats, opened: chatShown() ? opened() : null, agents: agents(), terminals: terminals(), panes: panes(), spaces: spaces(), pins: pinnedThreads(), projectOf: projects.of });

// The centre: the open terminals, or a chat in their place. One chat view shows any of them.
const OPENED = "kit.open", DRAFT = "kit.draft", TASTE = "kit.taste", DO = "kit.do", SAY = "kit.say";
/** What the chat view shows: { new: true }, or { chat?, session?, agent, cwd, project, title }. */
export const opened = () => shared(OPENED) ?? { new: true };
export const chatShown = () => node("center")?.active === "chat";
const centre = id => { if (node("center")?.active !== id) run("layout.select", { stack: "center", child: id }); };
export function openChat(c) { setShared(OPENED, { ...c, at: Date.now() }); if (c.project) choose(c.project); centre("chat"); }
/** The same chat, better known: its id came from the engine. */
export const knowChat = c => setShared(OPENED, { ...opened(), ...c });
export const showTerminals = () => centre("main");
/** An empty chat; `d` sets what it starts with: { project, tree }. */
export function openNew(d) {
  const project = d?.project ?? chosen();
  setDraft({ ...(project !== draft().project ? { tree: null } : {}), project, ...d });
  if (project) choose(project);
  setShared(OPENED, { new: true, at: Date.now() });
  centre("chat");
}
/** Where a new chat goes: `tree` is a checkout's path, "new" (from the branch `from`), or null for the project's own. */
export const draft = () => shared(DRAFT) ?? { project: chosen(), tree: null };
export const setDraft = d => setShared(DRAFT, { ...draft(), ...d });
/** Model, effort and access last chosen for each agent. Nothing chosen: the agent's own settings. */
export const taste = agent => shared(TASTE)?.[agent] ?? {};
export const setTaste = (agent, t) => setShared(TASTE, { ...shared(TASTE), [agent]: { ...taste(agent), ...t } });
/** Messages begun and not sent, by chat: { text, files }. */
const DRAFTS = "kit.drafts";
export const draftOf = id => shared(DRAFTS)?.[id] ?? null;
export function keepDraft(id, d) {
  const { [id]: was, ...rest } = shared(DRAFTS) ?? {}, full = d?.text || d?.files?.length;
  if (!full && !was || full && was?.text === d.text && was.files.length === d.files.length) return;
  const l = Object.entries(rest).sort((a, b) => b[1].at - a[1].at).slice(0, 29);
  setShared(DRAFTS, Object.fromEntries(full ? [[id, { ...d, at: Date.now() }], ...l] : l));
}
/** Which part has the keyboard, for ⌘W: every copy of the mod hears a command. */
export const keyboard = { chat: false, feed: null };
export const inChat = () => keyboard.chat || Boolean(keyboard.feed?.is_focused());

/** Work the bar does, since menus close before it's done: { what: "terminal" | "chat" | "rename", row }. */
export function please(what, row) { setShared(DO, { what, row, at: Date.now() }); run("kit.do"); }
export const pleased = () => { const d = shared(DO); return d && Date.now() - d.at < 5000 ? d : null; };
/** Comments of a folder go to the chat on screen. */
export const sayNotes = root => setShared(SAY, { root, at: Date.now() });
export const toSay = () => shared(SAY) ?? null;

/** A tab in the project's space; the first thread of a project makes the space. */
export function start(project, argv, folder, projectOf, task) {
  const ps = panes();
  const space = spaces().find(s => !s.machine && projectOf(ps.find(p => p.cwd && s.tabs.some(tab => tab.id === p.tab))?.cwd ?? s.folder) === project);
  const args = { folder: folder ?? project, ...(argv ? { argv } : {}), ...(task ? { task } : {}) };
  if (space) run("tab.new", { space: space.id, ...args });
  else run("space.new", { name: base(project), ...args });
  choose(project);
  showTerminals();
}

export const NEW = { shell: null, claude: ["claude"], codex: ["codex", "--no-daemon"] };
export const RESUME = { claude: id => ["claude", "--resume", id], codex: id => ["codex", "--no-daemon", "resume", id] };

export function openThread(r) {
  if (r.kind === "past") return openChat({ chat: r.chat, session: r.session, agent: r.agent, cwd: r.cwd, project: r.project, title: r.title });
  showTerminals();
  run("pane.focus", { pane: r.pane });
}
/** `before`: the copy ends before this message. */
export const openCopy = r => openChat({ fork: r.session, before: r.before, agent: r.agent, cwd: r.cwd, project: r.project, title: r.title });

export const dismiss = () => closeOverlay(props().overlay);
export const say = (title, body) => notify({ title, body, level: "warning" });

/** One dialog or menu of ours at a time: a second click replaces the first. */
let overlay = null;
function open(spec) {
  try { if (overlay) closeOverlay(overlay); } catch {}
  overlay = openOverlay({ mod: "kit", ...spec });
}
export const openSearch = () => open({ kind: "dialog", width: 560, height: 440, props: { view: "search" } });
export const openRename = row => open({ kind: "dialog", width: 420, height: 60, props: { view: "rename", row } });
export const openLook = () => open({ kind: "popup", width: 336, props: { view: "look" } });
export const openMenu = (data, width = 230) => open({ kind: "popup", width, props: { view: "menu", ...data } });

// The right panel. A list of names is narrow, code is wide; each keeps the width the person gave it.
const WIDTHS = "kit.widths", FILE = "kit.file", TREES = "kit.trees", CHANGE = "kit.change", SCOPE = "kit.view", TREE = "kit.tree", ALL = "kit.all", SPLIT = "kit.split", ROOM = "kit.room", NOTES = "kit.notes", PASTE = "kit.paste", PREVIEW = "kit.preview", READING = "kit.reading";
export function node(id, n = layout()) {
  if (n?.id === id) return n;
  for (const c of n?.children ?? []) { const f = node(id, c); if (f) return f; }
  return null;
}
export const panelShown = () => { const p = node("panel"); return p && !p.hidden ? node("panel-body")?.active : null; };
/** Whether the files view has a file open, kept by that view. */
export const fileOpen = () => shared(READING) === true;
export const setFileOpen = on => { if (on !== fileOpen()) setShared(READING, on); };
/** Width of the thread and the panel together, measured by the bar above them. */
export const setRoom = w => { if (w !== shared(ROOM)) setShared(ROOM, w); };
export function fit(next) {
  const px = node("panel")?.size?.px, w = shared(WIDTHS) ?? { now: "list", list: 300, code: 560 };
  if (w.now === next) return;
  setShared(WIDTHS, { ...w, ...(px ? { [w.now]: px } : {}), now: next });
  run("layout.resize", { id: "panel", px: Math.round(Math.min(w[next], Math.max(300, (shared(ROOM) ?? 1200) * 0.55))) });
}
export function showPanel(id, wide) {
  fit(wide ? "code" : "list");
  run("layout.select", { stack: "panel-body", child: id });
  run("layout.show", { id: "panel" });
}
export const hidePanel = () => run("layout.hide", { id: "panel" });

/** Asks the files view to show a file (`path`), its search (`find`) or the tree. The newest request wins. */
export const request = () => shared(FILE) ?? null;
export function openFile(root, path, more = {}) {
  setShared(FILE, { root, path, ...more, at: Date.now() });
  showPanel("files", true);
}
export function findFile() {
  setShared(FILE, { find: true, at: Date.now() });
  showPanel("files", false);
}

/** Which checkout of a repository to show when it has several. */
export const treeOf = home => shared(TREES)?.[home] ?? home;
export const setTree = (home, path) => { const { [home]: _, ...rest } = shared(TREES) ?? {}; setShared(TREES, path === home ? rest : { ...rest, [home]: path }); };
/** What the changes view shows of a checkout: "all", "work" or one commit { id, title, at }. */
export const scopeOf = root => { const s = shared(SCOPE); return s?.root === root ? s : { id: "all" }; };
export const setScope = (root, s) => setShared(SCOPE, { root, ...s });
/** Changed files as a tree, diffs of all files in a row, and the height of the file list. */
export const tree = () => shared(TREE) === true;
export const setTreeView = on => setShared(TREE, on);
export const all = () => shared(ALL) === true;
export const setAll = on => setShared(ALL, on);
export const split = () => shared(SPLIT) ?? null;
export const setSplit = h => setShared(SPLIT, Math.round(h));
/** Asks the changes view to show one file's diff. */
export const changeRequest = () => shared(CHANGE) ?? null;
export function openChange(root, path) {
  setShared(CHANGE, { root, path, at: Date.now() });
  showPanel("changes", true);
}
export const preview = () => shared(PREVIEW) !== false;
export const setPreview = on => setShared(PREVIEW, on);

// Comments. One is waiting until it's sent; a sent one stays for a few days as a reminder.
const KEEP = 3 * 86_400_000;
export const notes = () => shared(NOTES) ?? [];
const setNotes = l => setShared(NOTES, l.filter(n => !n.sent || Date.now() - n.sent < KEEP));
export const waiting = root => notes().filter(n => n.root === root && !n.sent);
export const addNote = n => setNotes([...notes(), { ...n, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }]);
export const editNote = (id, text) => setNotes(notes().map(n => n.id === id ? { ...n, text, sent: undefined } : n));
export const removeNote = id => setNotes(notes().filter(n => n.id !== id));
const sent = list => { const ids = new Set(list.map(n => n.id)); setNotes(notes().map(n => ids.has(n.id) ? { ...n, sent: Date.now() } : n)); };

/** Comments go into the open thread's message field, not sent: the person may want to add a word. */
export function sendHere(cx, list, home, pane) {
  cx.write_to_clipboard(format(list, home));
  setShared(PASTE, { pane, at: Date.now() });
  run("kit.paste");
  sent(list);
}
export const pasteTo = () => shared(PASTE);
/** A new chat with the comments waiting in it. */
export function sendNew(home, agent, projects) {
  const project = projects.of(home);
  setAgent(agent);
  openNew({ project, tree: home === project ? null : home });
}
export const markSent = list => sent(list);
export const copyNotes = (cx, list, home) => cx.write_to_clipboard(format(list, home));
