import { nativeWindows, shell } from "./platform.js";
// Which terminal of the right panel stands where. No drawing here, tests/place.test.ts runs it.
// Herdr shows a terminal only in a block of the layout, and changing the layout redraws the whole window. So the blocks are there from the start, each waiting for a terminal of its own name.
import { within } from "./talk.js";

// A request to open a terminal can outlive the selection that made it.
export const terminalTarget = (workspace, root) => JSON.stringify([workspace?.id, workspace?.revision, workspace?.excluded ?? [], root]);
export const openingDelay = (request, target, now = Date.now()) =>
  request && request.target === target ? Math.max(0, Math.min(3000, request.at + 3000 - now)) : 0;

export const SLOTS = 12;
const NAME = "kit-side-", LABEL = "kit.side", OVER = "kit:over";
const SHELLS = new Set(["sh", "bash", "zsh", "fish", "nu", "dash", "ksh", "tcsh", "pwsh", "powershell", "powershell.exe", "pwsh.exe", "login"]);
export const nameOf = slot => NAME + slot;
/** The id of its block in the layout. */
export const blockOf = slot => `side-${slot}`;
/** What runs in one. Herdr takes a block away together with a terminal that ends in it, so this one says that its shell is over, by its title, and waits to be ended out of sight. */
const HOST = `trap : INT QUIT; "\${SHELL:-/bin/sh}" -l; printf '\\033]2;${OVER}\\007'; exec sleep 86400`;
export const runs = (slot, root, cwd) => ["run", "--bg", "--no-parent", "--rm", "--cwd", cwd, "--name", nameOf(slot), "--label", `${LABEL}=${root}`, "--", ...(nativeWindows ? [shell, "-NoLogo"] : ["/bin/sh", "-c", HOST])];

/** The terminals of the panel, the oldest first. `root`: the folder they belong to; `busy`: a program runs in the shell; `over`: the shell has ended. */
export const sides = terminals => terminals.filter(t => t.name?.startsWith(NAME) && t.labels?.[LABEL] && t.state !== "finished").map(t => {
  const p = t.foreground, over = t.title === OVER, name = (p?.name ?? "").replace(/^-/, "");
  return { slot: Number(t.name.slice(NAME.length)), name: t.name, address: t.address, root: t.labels[LABEL], at: t.created_ms ?? 0, cwd: p?.cwd ?? t.cwd, over, busy: !over && Boolean(name) && !SHELLS.has(name), program: name };
}).sort((a, b) => a.at - b.at);

/** The one a folder shows: the last chosen, or the newest. */
export const pick = (list, root, chosen) => { const l = list.filter(x => x.root === root && !x.over); return l.find(x => x.name === chosen) ?? l.at(-1) ?? null; };
/** What takes the place of one that goes: its neighbour in the same folder. */
export function next(list, gone) {
  const l = list.filter(x => x.root === gone.root && (!x.over || x.name === gone.name)), i = l.findIndex(x => x.name === gone.name);
  return l[i + 1] ?? l[i - 1] ?? null;
}
/** Where a new one can stand: { slot }, with `gone` when a quiet one nobody looks at has to make room. `slots`: the blocks there are; `seen`: the one on screen. null: programs run in all of them. */
export function room(list, slots, seen) {
  const free = slots.find(n => !list.some(x => x.slot === n));
  if (free) return { slot: free };
  const gone = list.find(x => slots.includes(x.slot) && x.slot !== seen && !x.busy);
  return gone ? { slot: gone.slot, gone } : null;
}
/** Those that go with closed threads: nothing runs in them, and no open thread works in their folder. `closed` and `open`: folders of threads. */
export const left = (list, closed, open, seen) => {
  const at = (x, dirs) => dirs.some(d => d === x.root || within(x.root, d) !== d);
  return list.filter(x => !x.busy && x.slot !== seen && at(x, closed) && !at(x, open));
};
