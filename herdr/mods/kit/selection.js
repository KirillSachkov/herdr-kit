import { blocks, spaceUnder } from "./markdown.js";

// Leave every rendered letter at its UTF-16 offset in the Markdown source.
// In particular, a path Kit made clickable must never copy the added URL.
const hide = s => "\0".repeat(s.length);
function visible(raw) {
  return raw.replace(/^ {0,3}(?:>|#{1,6}|[-*+]|\d+[.)])[ \t]+/gm, hide)
    .replace(/\[([^\]\n]+)\](?:\((?:[^()\n]|\([^()]*\))*\)|\[[^\]\n]*\])/g, (all, label) => "\0" + label + hide(all.slice(label.length + 1)))
    .replace(/(\*\*?|~~|`+)(\S(?:[^\n]*?\S)?)\1/g, (_, mark, body) => hide(mark) + body + hide(mark))
    .replace(/\\(?=\$)/g, "\0");
}

/** Word targets exist only while the second press is held. */
export function wordRows(source) {
  const rows = [];
  let previous = "";
  for (const b of blocks(source)) {
    const raw = source.slice(b.start, b.end);
    if (/^ {0,3}\[[^\]]+\]:\s/.test(raw)) continue;
    const label = visible(raw);
    let row = { kind: b.kind, gap: previous ? spaceUnder(previous, raw) : 0, words: [] };
    previous = raw;
    rows.push(row);
    let at = 0;
    for (const m of label.matchAll(/[^\s\0]+/g)) {
      const gap = label.slice(at, m.index);
      if (/ {2,}\n/.test(gap)) { row = { kind: "break", gap: 0, words: [] }; rows.push(row); }
      const start = b.start + m.index, text = m[0];
      row.words.push({ start, end: start + text.length, text, space: row.words.length > 0 && /\s/.test(gap) });
      at = m.index + text.length;
    }
  }
  return rows.filter(row => row.words.length);
}

/** A drag keeps the original word, even when it reverses direction. */
export function extendWord(anchor, word, rows) {
  const start = Math.min(anchor.start, word.start), end = Math.max(anchor.end, word.end);
  let text = "";
  for (const row of rows) {
    let line = "";
    for (const w of row.words) {
      if (w.end <= start || w.start >= end) continue;
      if (line && w.space) line += " ";
      line += w.text.slice(Math.max(0, start - w.start), end - w.start);
    }
    if (line) text += (text ? row.kind === "break" ? "\n" : "\n\n" : "") + line;
  }
  return { start, end, text };
}

/** Each TextView reports its part separately, even on a drag from the margin
 *  where the chat itself keeps keyboard focus. */
export class Selections {
  parts = new Map();
  clear() { this.parts.clear(); this.press = null; }
  begin(id, e) {
    this.clear();
    if (e.click_count === 2) this.press = { id, position: e.position };
  }
  report(id, item, selection, source) {
    const old = this.parts.get(id);
    if (!selection) this.parts.delete(id);
    else {
      const next = { item, text: selection.text, anchor: selection.range };
      if (this.press?.id === id && selection.range) {
        next.press = this.press.position;
        next.rows = wordRows(source);
      }
      this.parts.set(id, next);
    }
    return Boolean(old?.extended || old?.rows || this.parts.get(id)?.rows);
  }
  release(id) {
    if (this.press?.id !== id) return false;
    this.press = null;
    const s = this.parts.get(id);
    if (s) s.rows = null;
    return Boolean(s);
  }
  copy(index) {
    return [...this.parts.values()].sort((a, b) => index.get(a.item) - index.get(b.item)).map(s => s.text).join("\n\n");
  }
  message(item) { return [...this.parts.values()].filter(s => s.item === item).map(s => s.text).join("\n\n"); }
}
