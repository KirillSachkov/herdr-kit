import { nativeWindows, slash } from "./platform.js";
// Pins, the chosen project and the way from a click to an open thread.
import { closeOverlay, openOverlay, agents, home, layout, notify, panes, pickFolder, props, run, setShared, shared, spaces, terminals } from "herdr";
import { launch, revealed } from "./openers.js";
import { keep, known } from "./known.js";
import { imageName } from "./actions.js";
export { on } from "./openers.js";
export { revealed };
import { ready } from "./agents.js";
import { lang, T } from "./lang.js";
import { buildProjects, buildThreads, guestsOf, heir, LOOK, turned, UNREAD, usedOf } from "./model.js";
import { format } from "./code.js";
import { mail, talk } from "./mail.js";
import { leads, wrong } from "./talk.js";
import { terminalTarget } from "./slots.js";
import { draftKey, folderOf, inScope } from "./where.js";

const PINNED_PROJECTS = "kit.pins.projects", PINNED_THREADS = "kit.pins.threads", ADDED = "kit.projects", HIDDEN = "kit.projects.gone", TOLD = "kit.projects.told", CHOSEN = "kit.project", LOOKED = "kit.look", FOCUS = "kit.focus", SHARE = "kit.share", ONE = "kit.one", FOLDS = "kit.folds", AGENT = "kit.agent", VISITS = "kit.visits";
export const pinnedProjects = () => shared(PINNED_PROJECTS) ?? [];
const pinnedThreads = () => shared(PINNED_THREADS) ?? [];
export const addedProjects = () => shared(ADDED) ?? [];
export const chosen = () => shared(CHOSEN) ?? null;
export const choose = path => { if (path !== chosen()) setShared(CHOSEN, path); };
/** One kept before threads had places of their own was sorted by status; the rest of it is still the person's choice. */
const saved = () => { const l = shared(LOOKED); return !l || l.v === 2 ? l : { ...l, group: "none", calm: "same" }; };
/** How the sidebar looks: model.js has what there is to choose from. */
export const look = () => {
  const l = { ...LOOK, ...saved() };
  // With no list of threads beside them, they have to be under their projects.
  return l.list === "projects" && l.under === "none" ? { ...l, under: "threads" } : l;
};
export const setLook = l => setShared(LOOKED, { ...saved(), ...l, v: 2 });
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
export const lastAgent = () => ready(shared(AGENT) ?? "claude");
export const setAgent = a => setShared(AGENT, a);

export function togglePinnedProject(path) {
  const l = pinnedProjects();
  // One the person holds on to is in the list, whenever they last worked there.
  if (!l.includes(path)) keepProject(path);
  setShared(PINNED_PROJECTS, l.includes(path) ? l.filter(p => p !== path) : [...l, path]);
}
export function togglePinnedThread(r) {
  const l = pinnedThreads(), same = p => `${p.agent}:${p.session}` === r.key;
  // By its key, which stays when another agent goes on with it.
  const cut = r.key.indexOf(":");
  setShared(PINNED_THREADS, l.some(same) ? l.filter(p => !same(p))
    : [...l, { agent: r.key.slice(0, cut), session: r.key.slice(cut + 1), title: r.title, project: r.project, cwd: r.cwd, updated: r.at }]);
}
/** Ends a terminal. The last one of a project takes Herdr's space with it: that is nothing to ask about, the session stays on disk. */
export function end({ pane, tab }) {
  if (panes().some(p => p.tab === tab && p.pane !== pane)) run("pane.close", { pane });
  else run("tab.close", { id: tab, confirmed: true });
}
/** Closes a thread: it leaves the list and stays in the search. The engine keeps which ones are open; a chat at work it won't close. */
export async function putAway(r, engine) {
  const here = r.active, next = here && heir(order(), r);
  if (r.kind !== "past") end(r);
  await shut(r, engine);
  if (r.blank) keepDraft(r.chat, null);
  // The person may have gone elsewhere while it was closing, or the bar has brought back the chat a terminal was opened from.
  if (!here || (r.kind === "past" ? opened().chat !== r.chat : chatShown() || backToChat(rest.chats()))) return;
  if (next) openThread(next); else openNew();
}
/** What a press of the key does to a thread at work: the first one only warns, the second soon after it means it. */
let warned = { id: null, at: 0 };
export function insisted(r, now = Date.now()) {
  const sure = warned.id === r.id && now - warned.at < 5000;
  warned = sure ? { id: null, at: 0 } : { id: r.id, at: now };
  return sure;
}
/** Stops the agent and closes its thread as soon as it has let go. */
export async function stopAndPutAway(r, engine, wait) {
  await engine.call("chat.stop", { chat: r.chat });
  for (let i = 0; ; i++) {
    try { return await putAway(r, engine); } catch (e) { if (i >= 20) throw e; }
    await wait(150);
  }
}
/** Threads as the list shows them, from top to bottom; it puts them here at each drawing. A hidden list draws nothing: then the bar tells which there are. */
let drawn = [], rest = { threads: () => [], chats: () => [] };
export const setOrder = l => { drawn = [...new Map(l.map(r => [r.id, r])).values()]; };
/** 1–9 for the first ones, null for the rest. */
export const placeOf = r => { const at = drawn.findIndex(x => x.id === r.id); return at >= 0 && at < 9 ? at + 1 : null; };
export const setRest = (threads, chats) => { rest = { threads, chats }; };
export function order() {
  const now = new Map(rest.threads().map(r => [r.id, r])), l = node("sidebar")?.hidden ? [] : drawn.map(r => now.get(r.id)).filter(Boolean);
  return l.length ? l : [...now.values()].filter(r => !r.under).flatMap(r => [r, ...r.kids ?? []]);
}
/** The same for one whose terminal goes by itself. */
export async function shut(r, engine) {
  if (r.chat) await engine.call("chat.close", { chat: r.chat });
  else if (r.kind === "agent" && r.session) await engine.call("chat.close", { agent: r.agent, session: r.session, cwd: r.cwd, title: r.title, updated: 0 });
  if (r.pinned) togglePinnedThread(r);
}
/** When the person last had a thread on screen, by its key, written down only where that ends something: { since, at }. What ended before `since` is no news. */
const visits = () => shared(VISITS) ?? { since: Infinity, at: {} };
export const startVisits = () => { if (!shared(VISITS)) setShared(VISITS, { since: Date.now(), at: {} }); };
const visit = (key, when) => { const { since, at } = visits(), { [key]: _, ...rest } = at; setShared(VISITS, { since, at: Object.fromEntries([[key, when], ...Object.entries(rest).slice(0, 499)]) }); };
export const markUnread = r => visit(r.key, UNREAD);
/** The thread on screen, `came`: only now. What it had to tell is told. One marked unread stays so until it's opened anew or goes on. */
export function sawThread(r, came) {
  if (!r?.key) return;
  const unread = visits().at[r.key] === UNREAD;
  if (unread ? came || r.status === "working" : r.kind === "past" && ["done", "failed"].includes(r.status)) visit(r.key, Date.now());
}
function addProject(path) {
  keepProject(path);
  choose(path);
}
// The list of projects is the engine's (src/projects.rs): agents change it too. Here stands what it has told last, for all copies of the mod.
/** Those that were taken out of the list. */
export const hiddenProjects = () => shared(HIDDEN) ?? [];
/** What the engine hasn't heard yet: [{ path, on }]. The bar tells it, once there is an engine to tell. */
const untold = () => shared(TOLD) ?? [];
export const keepProject = path => { if (!addedProjects().includes(path) || hiddenProjects().includes(path)) turnProject(path, true); };
export const removeProject = path => turnProject(path, false);
function turnProject(path, on) {
  const { added, hidden } = turned({ added: addedProjects(), hidden: hiddenProjects() }, path, on);
  setProjects(added, hidden);
  setShared(TOLD, [...untold(), { path, on }]);
  run("kit.do");
}
function setProjects(added, hidden) {
  const gone = hidden.filter(p => !hiddenProjects().includes(p));
  setShared(ADDED, added); setShared(HIDDEN, hidden);
  if (pinnedProjects().some(p => hidden.includes(p))) setShared(PINNED_PROJECTS, pinnedProjects().filter(p => !hidden.includes(p)));
  // Nothing new begins there by itself.
  if (gone.includes(draft().project)) setDraft({ project: null, tree: null });
  if (gone.includes(chosen())) choose(null);
}
/** The bar has heard the list, and has an engine to tell of what was pressed: `call(op, args)`. */
const talks = talk({ untold, told: () => setShared(TOLD, untold().slice(1)), had: () => [...new Set([...pinnedProjects(), ...addedProjects()])], set: d => setProjects(d.added, d.hidden) });
export const hearProjects = talks.hear, tellProjects = talks.tell;
/** The projects to show, by the person's choice. `strays`: see buildProjects. */
export const projects = (threads, used, strays) => buildProjects({ threads, used: usedOf(used), pins: pinnedProjects(), extra: addedProjects(), hidden: hiddenProjects(), now: Date.now(), mine: look().mine, strays });

/** Asks for a folder and adds the project it's in. Tells which one; null when the person thought better of it. */
export async function askProject(folders) {
  const picked = await pickFolder({ prompt: T("Add") });
  const dir = nativeWindows ? slash(picked) : picked;
  if (!dir) return null;
  const { project } = await folders.find(dir);
  addProject(project);
  return project;
}

/** `every`: with the closed ones and those of other programs, for the search. */
export const threads = (sessions, folders, chats, every = false) =>
  buildThreads({ sessions, chats, every, opened: chatShown() ? opened() : null, agents: agents(), terminals: terminals(), panes: panes(), spaces: spaces(), pins: pinnedThreads(), projectOf: folders.project, visits: visits(), drafts: Object.keys(shared(DRAFTS) ?? {}) });

// The centre: the open terminals, or a chat in their place. One chat view shows any of them.
const OPENED = "kit.open", DRAFT = "kit.draft", TASTE = "kit.taste";
/** What the chat view shows: { new: true }, or { chat?, session?, fork?, before?, agent, cwd, project, title }. */
export const spaceRoot = ref => {
  const chosen = shared("kit.workspace.root");
  return chosen?.id === ref.id && chosen.revision === ref.revision ? chosen.root : null;
};
export const chooseRoot = (ref, root) => setShared("kit.workspace.root", { id: ref.id, revision: ref.revision, root });
export const opened = () => shared(OPENED) ?? { new: true };
export const chatShown = () => node("center")?.active === "chat";
const centre = id => { if (node("center")?.active !== id) run("layout.select", { stack: "center", child: id }); };
export function openChat(c) { setShared(OPENED, { ...c, at: Date.now() }); if (c.project) choose(c.project); centre("chat"); }
/** The same chat, better known: its id came from the engine. */
export const knowChat = c => setShared(OPENED, { ...opened(), ...c });
/** Whether a chat was on screen before the terminals. */
let before = false;
export const showTerminals = () => { before = chatShown(); centre("main"); };
/** The terminal on screen is gone: what it was opened from comes back. `chats`: as the engine tells of them. False when there is nothing to come back to. */
export function backToChat(chats) {
  const o = opened(), there = before && (o.new || Boolean(chats.find(c => c.id === o.chat)?.open));
  before = false;
  // `back`: the page is as it was left, only the keyboard has to come to it.
  if (there) { knowChat({ back: Date.now() }); centre("chat"); }
  return there;
}
/** An empty chat; `d` sets what it starts with: { project, tree }. */
export function editSpace(id) { openNew({ spaceEditor: id || "new" }); }
export function openNew(d) {
  const project = d?.project ?? chosen();
  setDraft({ spaceEditor: null, ...(project !== draft().project ? { tree: null } : {}), project, ...d });
  if (project) choose(project);
  setShared(OPENED, { new: true, at: Date.now() });
  centre("chat");
}
/** Where a new chat goes; where.js reads it. */
export const draft = () => shared(DRAFT) ?? { project: chosen(), tree: null };
export const setDraft = d => setShared(DRAFT, { ...draft(), ...("project" in d ? { workspace: null } : {}), ...d });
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
/** Which part has the keyboard, for the key that closes: every copy of the mod hears a command. `find`: the search in the conversation. */
export const keyboard = { chat: false, find: false, feed: null };
export const inChat = () => keyboard.chat || keyboard.find || Boolean(keyboard.feed?.is_focused());

const box = (key, fresh) => mail(() => shared(key), v => setShared(key, v), fresh);
/** Work the bar does: a menu closes, and its link with it, before anything is done. { what, row }, `what` is one of Bar's `acts`. */
export const wishes = box("kit.do");
export function please(what, row) { wishes.post({ what, row }); run("kit.do"); }
/** A tab in the project's space; `project` null: the one the folder is in. `argv`: null for a shell. `tree`: { from }, to make a new worktree of `folder` for it. */
export const start = (project, argv, folder = project, tree = null) => please("start", { project, argv, folder, tree });
/** The pane on screen: the one with the keyboard, or the first of the open tab while something else has it. */
function onTab() {
  const l = panes(), tab = spaces().find(s => s.active)?.tabs.find(x => x.active)?.id;
  return l.find(p => p.focused) ?? l.find(p => p.tab === tab);
}
/** Where the window is now: { project, folder, tree } for `start`. `project` is null where only the engine can tell. */
export function here() {
  const o = opened(), d = draft();
  if (!chatShown()) return { project: null, folder: onTab()?.cwd ?? home(), tree: null };
  if (!o.new) return { project: o.project ?? null, folder: o.cwd ?? home(), tree: null };
  return { project: d.project ?? null, folder: folderOf(d) ?? home(), tree: d.tree === "new" ? { from: d.from } : null };
}
/** A terminal there. The new worktree that was asked for is made for it, once. */
export function startHere(argv = null) {
  const { project, folder, tree } = here();
  start(project, argv, folder, tree);
  if (tree) setDraft({ tree: null, from: null });
}
/** Comments of a folder go to the chat on screen: { root }. */
export const said = box("kit.say");
/** Words for the message field of the chat on screen, not sent: { text, first }. `first`: a command, it stands before what is written there. */
export const words = box("kit.words");


export function openThread(r) {
  if (r.kind === "past") return openChat({ chat: r.chat, workspace: r.workspace, session: r.session, agent: r.agent, cwd: r.cwd, project: r.project, title: r.title, order: r.order });
  showTerminals();
  run("pane.focus", { pane: r.pane });
}
/** One that is known by its chat: from a link in another thread, or the last closed one. `rows`: where it may stand in a terminal. */
export function goTo(c, rows = []) { openThread(rows.find(r => r.chat === c.id) ?? { ...c, kind: "past", chat: c.id }); }
/** Work given over to a new thread; it opens once it's there, if the person still looks at the old one: { from, at }. */
export let handing = null;
export const setHanding = h => { handing = h; };
/** `before`: the copy ends before this message. `leg`: in whose part of the chat, when it had more agents than one. */
export const openCopy = r => openChat({ fork: r.session, before: r.before, of: r.chat, leg: r.leg, agent: r.agent, cwd: r.cwd, project: r.project, title: r.title });

export const dismiss = () => closeOverlay(props().overlay);
export const say = (title, body, level = "warning") => notify({ title, body, level });

/** One dialog or menu of ours at a time: a second click replaces the first. */
let overlay = null, left = 0;
/** The key closes what is on top, and only that. One that has just gone took this press with it. */
export const covered = () => overlay !== null || Date.now() - left < 150;
export const uncover = () => { try { if (overlay) closeOverlay(overlay); } catch { overlay = null; } };
/** What a dialog tells of itself: Esc and a press beside it close it, too. */
export const came = id => { overlay = id; };
export const went = id => { if (overlay === id) { overlay = null; left = Date.now(); } };
function open(spec) {
  try { if (overlay) closeOverlay(overlay); } catch {}
  overlay = openOverlay({ mod: "kit", ...spec });
}
export const openMobile = () => open({ kind: "dialog", width: 436, height: 514, props: { view: "mobile" } });
export const openUpdates = () => open({ kind: "dialog", width: 540, height: 442, props: { view: "updates" } });
export const openSearch = () => open({ kind: "dialog", width: 560, height: 440, props: { view: "search" } });
export const openKeys = () => open({ kind: "dialog", width: 720, height: 560, props: { view: "keys" } });
export const openSave = file => open({ kind: "dialog", width: 470, height: 214, props: { view: "save", file } });
export const openRename = row => open({ kind: "dialog", width: 420, height: 60, props: { view: "rename", row } });
/** `tall`: the room below the button; there is more to choose from than a low window can show. */
export const openLook = tall => open({ kind: "popup", width: 336, props: { view: "look", tall } });
export const openHandoff = row => open({ kind: "dialog", width: 510, height: 414, props: { view: "transfer", row } });
/** Who does the work another mod gives: { ask, tree }, `ask` comes back with the answer in `gave`. */
export const openGive = ({ ask, tree }) => open({ kind: "popup", width: 290, props: { view: "give", ask, tree } });
export const gave = box("kit.given");
/** What other mods may ask the bar for. */
export const TAKES = ["thread", "file", "words", "agent"];
export const tellTakes = () => { if (JSON.stringify(shared("kit.takes")) !== JSON.stringify(TAKES)) setShared("kit.takes", TAKES); };
/** Where a terminal could be opened. */
export const openPlaces = () => openMenu({ places: true }, 250);
export const openMenu = (data, width = 230) => open({ kind: "popup", width, props: { view: "menu", ...data } });

// The right panel. A list of names is narrow, code is wide; each keeps the width the person gave it.
const WIDTHS = "kit.widths", TREES = "kit.trees", SCOPE = "kit.view", TREE = "kit.tree", ALL = "kit.all", SPLIT = "kit.split", ROOM = "kit.room", NOTES = "kit.notes", CAME = "kit.came", PREVIEW = "kit.preview", READING = "kit.reading";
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
/** Tabs other mods have in the panel: blocks of `panel-body` with `tab` in their props, { title, icon, width }. docs/architecture.md, "Tabs of other mods", is their side of it. */
export const guests = () => guestsOf(node("panel-body"), lang());
const widths = () => ({ now: "list", list: 300, code: 560, ...Object.fromEntries(guests().map(g => [g.id, g.width])), ...shared(WIDTHS) });
export function fit(next) {
  const px = node("panel")?.size?.px, w = widths();
  if (w.now === next) return;
  const to = roomFor(next);
  setShared(WIDTHS, { ...w, ...(px ? { [w.now]: px } : {}), now: next });
  cameUp("fit");
  run("layout.resize", { id: "panel", px: to });
}
/** How wide the panel is, or will be, with this kind of thing in it. */
export function roomFor(kind) {
  const px = node("panel")?.size?.px, w = widths();
  return w.now === kind && px ? px : Math.round(Math.min(w[kind], Math.max(300, (shared(ROOM) ?? 1200) * 0.55)));
}
/** How wide the panel is or, still hidden, was. */
export const panelWidth = () => Math.floor(node("panel")?.size?.px ?? 0);
/** When a side of the window was opened, by its block; `fit`: when the panel took the width of another kind of thing. */
const cameUp = id => setShared(CAME, { ...shared(CAME), [id]: Date.now() });
export const cameAt = id => shared(CAME)?.[id] ?? 0;
/** What the sides take of the window now. */
export function sides() {
  const l = layout(), w = id => { const n = node(id, l); return n && !n.hidden ? n.size?.px ?? 0 : 0; };
  return { left: w("sidebar"), right: w("panel") };
}
export function showSidebar(on) {
  if (on) cameUp("sidebar");
  run(on ? "layout.show" : "layout.hide", { id: "sidebar" });
  run(on ? "layout.hide" : "layout.show", { id: "sheet-left-margin" });
}
export function showPanel(id, wide) {
  if (!panelShown()) cameUp("panel");
  fit(guests().some(g => g.id === id) ? id : wide ? "code" : "list");
  run("layout.select", { stack: "panel-body", child: id });
  run("layout.show", { id: "panel" });
}
export const hidePanel = () => run("layout.hide", { id: "panel" });

/** Asks the files view to show a file, { root, path, a?, b?, from? }, or its search, { find }. The newest request wins. */
export const files = box("kit.file");
export function openFile(root, path, more = {}) {
  files.post({ root, path, ...more });
  showPanel("files", true);
}
export const outside = target => launch(target).catch(e => say(T("Couldn't open it"), wrong(e).why));
let download = 0;
/** A toast can outlive a file or a change of thread. Bind it to this exact saved copy. */
export function copySaved(path) {
  const recent = known().downloads ??= new Map();
  const id = `saved-${Date.now()}-${++download}`;
  keep(recent, id, path);
  notify({ title: T("Copy saved") + " · " + revealed(), body: path, level: "success", action: { name: `kit.${id}` } });
}
export function showSaved(id) {
  const path = known().downloads?.get(id);
  if (path) outside({ path, reveal: true });
}
export const fileMenu = (file, more = {}) => openMenu({ file, ...more }, 268);
export const fileAction = (id, file, app) => please("asset", { id, file, app });
/** Files an agent refers to open here, sites and what belongs to other programs, such as a letter, outside. */
export function openLink(url) {
  const to = leads(url), out = to?.page ?? to?.out;
  if (out) outside({ url: out }); else if (to) openFile(null, to.path, { a: to.line, suffix: to.suffix });
}
/** The menu of a link or of a file in the chat. `paths`: where the file may be, the first that is there counts; `url`: what isn't a file. */
export async function linkMenu(engine, { paths, url, ...more }) {
  if (!paths) return openMenu({ link: url, selected: more.selected }, 248);
  const there = await engine.call("exists", { paths }, true).catch(() => []), n = paths.findIndex((_, i) => there[i]);
  const path = paths[Math.max(0, n)];
  fileMenu({ path, suggested: imageName(path, more.resource), gone: n < 0, dir: there[n] === "dir", ...more });
}
// The terminals of the panel, see side.js: which one each folder shows, and a request to open one there, { fresh } for one more.
const SIDE = "kit.side";
/** What is on screen, for the mods beside us: { cwd, agent, chat, pane } or { away: true }, see `guests`. */
export const tellHere = h => { if (JSON.stringify(h) !== JSON.stringify(shared("kit.here") ?? null)) setShared("kit.here", h); };
export const sideOf = root => shared(SIDE)?.[root] ?? null;
export const setSide = (root, name) => { const { [root]: was, ...rest } = shared(SIDE) ?? {}; if ((was ?? null) !== name) setShared(SIDE, Object.fromEntries([...(name ? [[root, name]] : []), ...Object.entries(rest).slice(0, 49)])); };
export const side = box("kit.side.ask");
export const sideAsked = () => shared("kit.side.ask");
export function sideTarget() {
  const o = opened();
  const w = chatShown() && (o.new ? draft().workspace : o.workspace ?? known().chats?.list.find(c => c.id === o.chat)?.workspace);
  return terminalTarget(w, w ? spaceRoot(w) : here().folder);
}
export function askSide(fresh = false) { side.post({ fresh, target: sideTarget() }); if (panelShown() !== "side") showPanel("side", true); }
/** The keyboard goes back to the thread. */
export function backToThread() {
  if (chatShown()) return knowChat({ back: Date.now() });
  const p = onTab();
  if (p) run("pane.focus", { pane: p.pane });
}
export function findFile() {
  files.post({ find: true });
  showPanel("files", false);
}

/** Which checkout of a repository to show when it has several. */
export const treeOf = home => shared(TREES)?.[home] ?? home;
export const setTree = (home, path) => { if (path === treeOf(home)) return; const { [home]: _, ...rest } = shared(TREES) ?? {}; setShared(TREES, path === home ? rest : { ...rest, [home]: path }); };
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
/** Asks the changes view to show one file's diff: { root, path }. */
export const diffs = box("kit.change");
export function openChange(root, path) {
  diffs.post({ root, path });
  showPanel("changes", true);
}
export const preview = () => shared(PREVIEW) !== false;
export const setPreview = on => setShared(PREVIEW, on);

// What is written and not kept yet: it outlives a press elsewhere, a restart and an update.
const EDITS = "kit.edits", HALVES = "kit.halves";
const one = (key, id, v) => { const { [id]: was, ...rest } = shared(key) ?? {}; if (v || was) setShared(key, v ? { ...rest, [id]: v } : rest); };
/** Unsaved edits of files, by full path: { text, version, root, path }. */
export const editOf = full => shared(EDITS)?.[full] ?? null;
export const edits = () => Object.values(shared(EDITS) ?? {});
export const keepEdit = (full, v) => one(EDITS, full, v);
/** A comment begun and left, one for a file: its target and `text`. */
// No NUL between them: Herdr cuts a key there.
const half = (root, path, workspace) => (workspace ? draftKey({ workspace }) + "\n" : "") + root + "\n" + path;
export const halfOf = (root, path, workspace) => shared(HALVES)?.[half(root, path, workspace)] ?? null;
export const keepHalf = (root, path, v, workspace = v?.workspace) => one(HALVES, half(root, path, workspace), v);

// Mutations retain the other scopes. Only the active one is visible in a view.
const KEEP = 3 * 86_400_000;
const allNotes = () => shared(NOTES) ?? [];
export const notes = workspace => allNotes().filter(n => inScope(n, workspace));
const setNotes = l => setShared(NOTES, l.filter(n => !n.sent || Date.now() - n.sent < KEEP));
export const waiting = (root, workspace) => notes(workspace).filter(n => n.root === root && !n.sent);
export const addNote = n => setNotes([...allNotes(), { ...n, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }]);
export const editNote = (id, text) => setNotes(allNotes().map(n => n.id === id ? { ...n, text, sent: undefined } : n));
export const removeNote = id => setNotes(allNotes().filter(n => n.id !== id));
export const markSent = list => { const ids = new Set(list.map(n => n.id)); setNotes(allNotes().map(n => ids.has(n.id) ? { ...n, sent: Date.now() } : n)); };

/** Comments go into the open thread's message field, not sent: the person may want to add a word. The bar pastes them: { pane }. */
export const pastes = box("kit.paste", 3000);
export function sendHere(cx, list, home, pane) {
  cx.write_to_clipboard(format(list, home));
  pastes.post({ pane });
  run("kit.paste");
  markSent(list);
}
export const copyNotes = (cx, list, home) => cx.write_to_clipboard(format(list, home));

export const openLimits = () => open({ kind: "popup", width: 312, props: { view: "limits" } });
export const autoLimits = () => !!shared("kit.autoLimits");
export const toggleLimits = () => setShared("kit.autoLimits", !autoLimits());
