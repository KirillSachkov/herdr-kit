// Where a new chat will work. A draft says { project, tree, from }: `tree` is a checkout's path, "new" (from the branch `from`), or null for the project's own. No drawing here, tests/place.test.ts runs it.

/** The folder of a draft; a new worktree isn't there yet, so it's the project. */
export const folderOf = d => d.tree && d.tree !== "new" ? d.tree : d.project;
/** New chats in different workspaces never reuse one another’s unsent words. */
export const draftKey = d => d.workspace ? `new:${d.workspace.id}:${d.workspace.revision}` : "new";
export const startOf = d => ({ cwd: folderOf(d), ...(d.workspace ? { workspace: { id: d.workspace.id, revision: d.workspace.revision } } : {}), ...(d.tree === "new" ? { tree: "new", from: d.from ?? undefined } : {}) });

/** The same draft, once its checkout isn't there any more: back in the project's own. `trees`: all there are now. */
export const there = (d, trees) => d.tree && d.tree !== "new" && !trees.some(x => x.path === d.tree) ? { ...d, tree: null, from: null } : d;

/** `git`: { trees, branches } of the project, the main checkout first.
 *  `fresh`: in a new worktree; `here`: the checkout it's in or goes from; `linked`: that isn't the main one; `branch`, and `names` of all there are, that one first.
 *  `tree(name)`: the checkout of a branch, if it has one of its own beside the main. `pick`, `stay` and `anew` tell what changes in the draft. */
export function where(d, { trees = [], branches = [] }) {
  const fresh = d.tree === "new", home = trees[0], at = name => trees.find(x => x.branch === name);
  const here = fresh ? at(d.from) ?? home : trees.find(x => x.path === d.tree) ?? home, branch = fresh ? d.from ?? home?.branch : here?.branch;
  const go = x => ({ tree: x && x !== home ? x.path : null, from: null });
  return {
    fresh, here, branch, linked: Boolean(here && here !== home), names: [...new Set([branch, ...trees.map(x => x.branch), ...branches].filter(Boolean))],
    tree: name => { const x = at(name); return x && x !== home ? x : null; },
    // A branch without a folder of its own can only be worked on in a new one: switching this folder would pull it from under others.
    pick: name => fresh || !at(name) ? { tree: "new", from: name } : go(at(name)),
    stay: () => go(here),
    anew: () => ({ tree: "new", from: branch ?? null }),
  };
}

/** A saved pin may refer to a session retired by /clear. The engine must
 *  identify it before a terminal can take over, even without an open chat. */
export async function releaseForTerminal(engine, row) {
  const { agent, session, cwd, title } = row;
  if (!row.chat && !session) return null;
  const chat = row.chat ?? (await engine.call("chat.new", { agent, session, cwd, title, updated: 0, open: false })).chat;
  return (await engine.call("chat.release", { chat })).session;
}
