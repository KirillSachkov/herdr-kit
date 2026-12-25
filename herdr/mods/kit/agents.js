import { nativeWindows, shell } from "./platform.js";
// The agents as the engine knows them: their names, whether they're here, what each can be told. No drawing here.
import { known } from "./known.js";
import { T } from "./lang.js";

const FIRST = { claude: { name: "Claude", installed: true, n: 0 }, codex: { name: "Codex", installed: true, n: 1 } };
/** { id: { name, installed, n, models?, now?, modes?, run?, again?, login?, install?, site?, acp? } } */
export const catalog = () => known().topics.get("catalog") ?? FIRST;
export const agentOf = id => ({ ...FIRST[id], ...catalog()[id] });
export const nameOf = id => agentOf(id).name ?? id ?? "";
const listed = on => Object.entries({ ...FIRST, ...catalog() }).map(([id, a]) => ({ id, ...FIRST[id], ...a })).filter(a => a.name && Boolean(a.installed) === on).sort((a, b) => a.n - b.n);
/** The ones a person can choose, in the order of the engine. */
export const here = () => listed(true);
export const absent = () => listed(false);
/** The one a new thread begins with: `id`, or the first that is here when that one isn't. */
export const ready = id => agentOf(id).installed ? id : here()[0]?.id ?? id;
/** Another one to go on with instead of `id`; null when it's the only one. */
export const other = id => here().find(a => a.id !== id)?.id ?? null;

const MODES = [
  { id: "ask", name: T("Ask first"), about: T("Asks before every edit and command") },
  { id: "edits", name: T("Edit freely"), about: T("Edits files by itself, asks about the rest") },
  { id: "plan", name: T("Plan only"), about: T("Reads and proposes, changes nothing") },
  { id: "full", name: T("Full access"), about: T("Works without asking") },
];
/** What an agent may do without asking: each has its own part of these, and some mean another thing by them. */
export const modesOf = id => { const own = agentOf(id).modes; return own ? own.map(m => ({ ...MODES.find(x => x.id === m.id), ...m })) : MODES; };

/** How it's started in a terminal, and how it goes on there with a session; null: it can't. */
const NEW = { claude: ["claude"], codex: ["codex", "--no-daemon"] }, AGAIN = { claude: ["claude", "--resume", "{}"], codex: ["codex", "--no-daemon", "resume", "{}"] };
export const startOf = id => NEW[id] ?? agentOf(id).run ?? [id];
export const resumeOf = (id, session) => (AGAIN[id] ?? agentOf(id).again)?.map(a => a.replace("{}", session)) ?? null;
/** Words for a shell, the way the person's own terminal would run them; it stays open after them. */
export const inShell = words => nativeWindows ? [shell, "-NoLogo", "-NoExit", "-Command", words] : ["/bin/sh", "-c", `"\${SHELL:-/bin/sh}" -ilc "$1"; exec "\${SHELL:-/bin/sh}" -il`, "sh", words];
export const loginOf = id => { const l = agentOf(id).login ?? [id]; return inShell(l.map(w => /^[\w./-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`).join(" ")); };
