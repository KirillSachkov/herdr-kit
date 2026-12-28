// The keys as the person has them: their names for tooltips, the list of them, and the digits in the list of threads. tests/keys.test.ts runs it.
import { div } from "gpui-kit";
import { keys, window } from "herdr";
import bindings from "./bindings.js";
import { known } from "./known.js";
import { T } from "./lang.js";
import { guests } from "./store.js";

export const mac = () => window()?.platform === "macos";
const MAC = { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘" }, OTHER = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Super" };
const NAMES = { home: "Home", end: "End", up: "↑", down: "↓", left: "←", right: "→", enter: "↵", escape: "Esc", tab: "Tab", pageup: "PgUp", pagedown: "PgDn", space: "Space" };
/** "ctrl-shift--" → { mods: ["ctrl", "shift"], key: "-" } */
function parse(stroke, onMac) {
  const at = stroke.endsWith("-") ? stroke.length - 1 : stroke.lastIndexOf("-") + 1, mods = stroke.slice(0, at).split("-").filter(Boolean);
  return { mods: mods.map(m => m === "secondary" ? (onMac ? "cmd" : "ctrl") : ["super", "win"].includes(m) ? "cmd" : m), key: stroke.slice(at) };
}
/** "⇧⌘T" on a Mac, "Ctrl+Shift+T" elsewhere. */
export function label(stroke, onMac = mac()) {
  const { mods, key } = parse(stroke, onMac), names = onMac ? MAC : OTHER, last = NAMES[key] ?? (key === "backspace" ? (onMac ? "⌫" : "Backspace") : key.length === 1 || /^f\d+$/.test(key) ? key.toUpperCase() : key);
  return [...Object.keys(names).filter(m => mods.includes(m)).map(m => names[m]), last].join(onMac ? "" : "+");
}
/** Whether this press is the one that the window knows by the name. */
export function pressed(e, name) {
  const want = parse(bindings.local[name], mac()), m = e.modifiers;
  return e.key === want.key && Boolean(m.platform) === want.mods.includes("cmd") && Boolean(m.control) === want.mods.includes("ctrl") && Boolean(m.shift) === want.mods.includes("shift") && !m.alt;
}
/** Every key that does something here: { "kit.new": ["cmd-n"] }, the first is the one to tell of. `list`: as Herdr has them. */
export function byAction(list, onMac) {
  const out = {}, table = bindings[onMac ? "mac" : "other"];
  // One the person has moved elsewhere is no longer ours to name; the order is that of the table.
  for (const section of ["layout:kit", "mod:kit"]) {
    const has = new Map(list.filter(k => k.section === section).map(k => [k.keys, k.action])), order = Object.keys(table[section] ?? {});
    for (const [k, action] of [...has].sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99))) if (action.startsWith("kit.") && !out[action]?.includes(k)) (out[action] ??= []).push(k);
  }
  return out;
}
/** What a text field of Herdr keeps for itself (gpui-base, input/state.rs): more cursors, a menu of its own, a selection by lines. Its keys come before those of keys.json. */
const FIELD = { mac: ["cmd-alt-down", "cmd-alt-up", "cmd-.", "cmd-shift-f", "ctrl-shift-a", "ctrl-shift-e"], other: ["alt-shift-down", "alt-shift-up", "ctrl-.", "ctrl-shift-home", "ctrl-shift-end"] };
const same = stroke => { const { mods, key } = parse(stroke, false); return [...mods.sort(), key].join("-"); };
/** Keys of ours that a field would keep: [{ keystroke, name }]. */
export function taken(list, onMac) {
  const field = new Set(FIELD[onMac ? "mac" : "other"].map(same)), out = new Map();
  for (const section of ["layout:kit", "mod:kit"]) for (const k of list) if (k.section === section && k.action?.startsWith("kit.") && field.has(same(k.keys))) out.set(same(k.keys), { keystroke: k.keys, name: k.action.slice(4) });
  return [...out.values()];
}
export const heldKeys = () => taken(keys() ?? [], mac());
/** They are bound once more, at the field itself: the last binding wins there. The contexts are those that stand right around a field: ">" means the nearest one. main.js hears them. */
export const bindTaken = cx => { const l = heldKeys().flatMap(k => ["KitPart", "KitWrite", "KitRecall", "KitList", "KitFind"].map(c => ({ keystroke: k.keystroke, action: `kit_key_${k.name}`, context: `${c} > Input` }))); if (l.length) cx.bind_keys(l); };
let read = null, at = 0;
/** Herdr reads its file for every question, and a tooltip is made at each drawing. */
function mine() {
  if (!read || Date.now() - at > 3000) { read = byAction(keys() ?? [], mac()); at = Date.now(); }
  return read;
}
/** The key for something, "" when there is none. */
export function hint(name) {
  const own = bindings.local[name], k = own ?? mine()[`kit.${name}`]?.[0];
  return k ? label(k) : "";
}
/** Words for a tooltip with the key after them. */
export const tip = (text, name) => { const k = hint(name); return k ? `${text} ${k}` : text; };

/** The list of them: [{ title, rows: [[what, keys]] }]. */
export function sheet() {
  const all = mine(), of = (name, most = 2) => (bindings.local[name] ? [bindings.local[name]] : all[`kit.${name}`] ?? []).slice(0, most).map(k => label(k));
  const row = (text, name, most) => [text, of(name, most)], both = (a, b) => [...of(a, 1), ...of(b, 2)].slice(0, 2), first = of("go-1", 1)[0], last = of("go-9", 1)[0];
  return [
    { title: T("Threads"), rows: [[T("Thread by its place in the list"), first && last ? [`${first} … ${last}`] : []], [T("Next one down"), both("below", "down")], [T("Next one up"), both("above", "up")], row(T("Next one that needs you"), "next"), row(T("Find a thread or project"), "search"),
      row(T("New thread"), "new"), row(T("Close the thread or what is over it"), "end-tab"), row(T("Close the thread at once"), "archive"), row(T("Bring back the last closed one"), "reopen"), row(T("Rename"), "rename")] },
    { title: T("Message"), rows: [[T("Send"), [label("enter")]], [T("New line"), [label("shift-enter")]], row(T("Send now, in the middle of the work"), "now"), [T("Stop the agent"), [label("escape")]], row(T("Go to the message field"), "write"), row(T("Find in the chat"), "find"), row(T("Find your messages"), "prompts"), [T("Scroll a page"), both("pageup", "pagedown")], [T("First and last messages"), both("first", "last")]] },
    { title: T("Window"), rows: [row(T("Files"), "files"), row(T("Changes"), "changes"), row(T("Terminal beside the thread"), "side"), row(T("Find a file or text"), "file"), row(T("Save the file"), "save"), row(T("Reload preview"), "reload"), row(T("Comment on the lines"), "comment"), row(T("Sidebar"), "sidebar"), ...guests().map(g => row(g.title, `tab-${g.id}`))] },
    { title: T("Terminals"), rows: [row(T("New terminal"), "terminal"), row(T("Split to the right"), "split-right"), row(T("Split down"), "split-down")] },
  ].map(p => ({ ...p, rows: p.rows.filter(([, k]) => k.length) })).filter(p => p.rows.length);
}

let held = false, wait = null;
export const holding = () => held;
/** ⌘ alone, or Ctrl where digits go with it, held for a moment: the list shows the digits. */
export function watchHold(e, cx) {
  const m = e.modifiers, on = (mac() ? m.platform && !m.control : m.control && !m.platform) && !m.alt && !m.shift, me = wait = {};
  if (!on) { if (held) { held = false; known().numbers?.(); } return; }
  cx.timer.after(350, () => { if (wait !== me || held || window()?.active === false) return; held = true; known().numbers?.(); });
}
/** A digit on a key. */
export const cap = (t, n, size) => div().flex_none().min_w(18).px(4).rounded(5).border_1().border_color(t.border).bg(t.raised).text_center().text_size(size - 1).line_height("16px").text_color(t.foreground).child(String(n));
