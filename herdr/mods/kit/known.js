// What the engine has told lately, kept for all copies of the mod: a view that has just come, or came back after a reload, shows it in its first drawing instead of an empty place. No drawing here.
const KNOWN = Symbol.for("herdr-kit.known");
/** `topics`: the last word on each list; `chats`: the copy that has heard the newest list of them; `typing`: the terminal of the panel that has the keyboard and `ended`: those that were closed (side.js); the rest is by folder. */
export const known = () => (globalThis[KNOWN] ??= { topics: new Map(), chats: null, folders: new Map(), trees: new Map(), repos: new Map(), diffs: new Map(), entries: new Map(), typing: null, ended: new Set() });
/** Puts it there; the oldest go when there are many. */
export function keep(map, key, v, most = 24) {
  map.delete(key); map.set(key, v);
  for (const k of map.keys()) { if (map.size <= most) break; map.delete(k); }
}
