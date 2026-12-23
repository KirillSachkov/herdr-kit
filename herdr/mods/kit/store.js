// Pins, the chosen project and the way from a click to an open thread.
import { closeOverlay, openOverlay, agents, notify, panes, props, run, setShared, shared, spaces, terminals } from "herdr";
import { base, buildThreads } from "./model.js";

const PINNED_PROJECTS = "kit.pins.projects", PINNED_THREADS = "kit.pins.threads", ADDED = "kit.projects", CHOSEN = "kit.project", MODE = "kit.mode", FOLDS = "kit.folds", AGENT = "kit.agent";
export const pinnedProjects = () => shared(PINNED_PROJECTS) ?? [];
export const pinnedThreads = () => shared(PINNED_THREADS) ?? [];
export const addedProjects = () => shared(ADDED) ?? [];
export const chosen = () => shared(CHOSEN) ?? null;
export const choose = path => { if (path !== chosen()) setShared(CHOSEN, path); };
export const mode = () => shared(MODE) === "threads" ? "threads" : "projects";
export const setMode = m => setShared(MODE, m);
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

export const threads = (sessions, projects) =>
  buildThreads({ sessions, agents: agents(), terminals: terminals(), panes: panes(), spaces: spaces(), pins: pinnedThreads(), projectOf: projects.of });

/** A tab in the project's space; the first thread of a project makes the space. */
export function start(project, argv, folder, projectOf) {
  const ps = panes();
  const space = spaces().find(s => !s.machine && projectOf(ps.find(p => p.cwd && s.tabs.some(tab => tab.id === p.tab))?.cwd ?? s.folder) === project);
  const args = { folder: folder ?? project, ...(argv ? { argv } : {}) };
  if (space) run("tab.new", { space: space.id, ...args });
  else run("space.new", { name: base(project), ...args });
  choose(project);
}

export const NEW = { shell: null, claude: ["claude"], codex: ["codex", "--no-daemon"] };
const RESUME = { claude: id => ["claude", "--resume", id], codex: id => ["codex", "--no-daemon", "resume", id] };
const FORK = { claude: id => ["claude", "--resume", id, "--fork-session"], codex: id => ["codex", "--no-daemon", "fork", id] };

export function openThread(r, projectOf) {
  if (r.kind !== "past") return run("pane.focus", { pane: r.pane });
  // Two programs writing one conversation would tangle it.
  if (r.elsewhere) return openOverlay({ mod: "kit", kind: "dialog", width: 400, height: 172, props: { view: "elsewhere", row: r } });
  start(r.project, RESUME[r.agent](r.session), r.cwd, projectOf);
}
export const openCopy = (r, projectOf) => start(r.project, FORK[r.agent](r.session), r.cwd, projectOf);

export const dismiss = () => closeOverlay(props().overlay);
export const say = (title, body) => notify({ title, body, level: "warning" });
