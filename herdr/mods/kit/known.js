// What the engine has told lately, kept for all copies of the mod: a view that has just come, or came back after a reload, shows it in its first drawing instead of an empty place. No drawing here.
const KNOWN = Symbol.for("herdr-kit.known");
/** `topics`: the last word on each list; `chats`: the copy that has heard the newest list of them; `typing`: the terminal of the panel that has the keyboard and `ended`: those that were closed (side.js); `numbers`: draws the list anew, for the digits in it (keys.js); `tab`: where the window of the look comes back to (look.js); `commands`: by agent and folder (hints.js); the rest is by folder. */
const kept = (globalThis[KNOWN] ??= {});
// It outlives the build that made it: what this one adds isn't there yet.
for (const [k, v] of Object.entries({ topics: new Map(), chats: null, folders: new Map(), trees: new Map(), repos: new Map(), diffs: new Map(), entries: new Map(), commands: new Map(), typing: null, ended: new Set(), numbers: null, tab: null })) if (!(k in kept)) kept[k] = v;
export const known = () => kept;
/** Puts it there; the oldest go when there are many. */
export function keep(map, key, v, most = 24) {
  map.delete(key); map.set(key, v);
  for (const k of map.keys()) { if (map.size <= most) break; map.delete(k); }
}
