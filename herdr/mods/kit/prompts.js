// The message rail indexes prompts, including those outside the loaded feed.
import { letter } from "./talk.js";

export function prompts(items, older = []) {
  const list = older.slice();
  for (const i of items) {
    if (i.kind !== "user" || letter(i.text)) continue;
    const text = i.text?.trim() || i.files?.[0]?.name || i.files?.[0]?.path || "";
    list.push({ id: i.id, text: text.slice(0, 400).replace(/\s+/g, " ").slice(0, 200), ts: i.ts });
  }
  return list;
}

// A prompt may already be visible by the time the index arrives. Keep the
// loaded copy and count from the end including any new steps since the read.
export function prefix(outline, index) {
  const last = index.get(outline.last);
  if (last === undefined) return [];
  return outline.items.filter(i => !index.has(i.id)).map(i => ({ ...i, back: i.back - last - 1 }));
}

export function preview(p, item) {
  if (item.back) return item.reply;
  const start = p.index.get(item.id);
  if (start === undefined) return "";
  let text = "";
  for (let n = start + 1; n < p.items.length; n++) {
    const row = p.items[n];
    if (row.kind === "user") break;
    if (row.kind === "text" && row.text) text = row.text;
  }
  return text.slice(0, 400).replace(/\s+/g, " ").trim();
}

export function matching(list, query) {
  const q = query.trim().toLowerCase();
  return q ? list.filter(i => i.text.toLowerCase().includes(q)) : list;
}

// Show the matching phrase even when it would be past the clipped end.
export function snippet(text, query, room) {
  const at = query && text.toLowerCase().indexOf(query.trim().toLowerCase());
  if (!at || at < room / 2) return text;
  let from = at - Math.floor(room / 3);
  if (text.charCodeAt(from) >= 0xdc00 && text.charCodeAt(from) <= 0xdfff) from--;
  return "…" + text.slice(from);
}

// At rest the two ends and the active prompt always have a tick.
// While browsing, one wheel step advances one prompt even in a long chat.
export function ticks(list, height, active, slot = null) {
  const count = Math.min(list.length, 20, Math.max(3, Math.floor(height * 0.7 / 11)));
  if (count === list.length) return list;
  const at = list.findIndex(i => i.id === active);
  if (slot !== null && at >= 0) return Array.from({ length: count }, (_, n) => list[at + n - slot]);
  const step = (list.length - 1) / (count - 1);
  const out = Array.from({ length: count }, (_, n) => list[Math.round(n * step)]);
  if (at > 0 && at < list.length - 1) out[Math.max(1, Math.min(count - 2, Math.round(at / step)))] = list[at];
  return out;
}

// Project the marks and their hit areas onto the same arc.
export function arc(slot, count) {
  const a = 1.06, y = n => count * 5.5 * (1 + Math.sin(a * (2 * n / count - 1)) / Math.sin(a));
  return { height: y(slot + 1) - y(slot), depth: Math.cos(a * ((2 * slot + 1) / count - 1)) };
}
