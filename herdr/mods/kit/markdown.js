// A Markdown source as blocks that are drawn and commented on one at a time. Pure: tests/markdown.test.ts runs it.
import { place, resolve } from "./talk.js";

const FENCE = /^ {0,3}(`{3,}|~{3,})/, LIST = /^ {0,3}([-*+]|\d+[.)])(\s|$)/, HEAD = /^ {0,3}(#{1,6})(\s|$)/, RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/, TABLE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const blank = l => !l.trim();

/** [{ kind, start, end, a, b }]: offsets in the text, lines from 1. Blank lines belong to no block. */
export function blocks(text) {
  const lines = text.split("\n"), starts = [0], out = [];
  for (const l of lines) starts.push(starts[starts.length - 1] + l.length + 1);
  const put = (kind, i, j) => out.push({ kind, start: starts[i], end: starts[j] - 1, a: i + 1, b: j });
  let i = 0;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) { put("front", 0, end + 1); i = end + 1; }
  }
  while (i < lines.length) {
    const l = lines[i];
    if (blank(l)) { i++; continue; }
    let j = i + 1, kind = "text";
    const fence = FENCE.exec(l)?.[1];
    if (fence) {
      kind = "code";
      while (j < lines.length && !(FENCE.exec(lines[j])?.[1].startsWith(fence) && !lines[j].trim().slice(fence.length).replace(/[`~]/g, "").trim())) j++;
      j = Math.min(j + 1, lines.length);
    } else if (HEAD.test(l)) kind = `h${HEAD.exec(l)[1].length}`;
    else if (RULE.test(l)) kind = "rule";
    else if (LIST.test(l)) {
      kind = "list";
      for (; j < lines.length; j++) {
        if (blank(lines[j])) {
          let k = j;
          while (k < lines.length && blank(lines[k])) k++;
          // A gap inside a list: the next line is another item or belongs to this one.
          if (k < lines.length && (LIST.test(lines[k]) || /^\s{2,}\S/.test(lines[k]))) { j = k; continue; }
          break;
        }
        if (HEAD.test(lines[j]) || FENCE.test(lines[j]) && !/^\s/.test(lines[j])) break;
      }
    } else {
      if (/^ {0,3}>/.test(l)) kind = "quote";
      else if (l.includes("|") && TABLE.test(lines[j] ?? "") && lines[j].includes("-")) kind = "table";
      while (j < lines.length && !blank(lines[j]) && !HEAD.test(lines[j]) && !FENCE.test(lines[j]) && (kind === "table" || !/^ {0,3}([-*+]|1[.)])\s/.test(lines[j]))) j++;
    }
    if (kind === "list") {
      // Every top item is a block; what's nested stays with it.
      const deep = l => /^ */.exec(l)[0].length, base = deep(l);
      let from = i;
      for (let k = i + 1; k <= j; k++) if (k === j || LIST.test(lines[k]) && deep(lines[k]) <= base) {
        let to = k;
        while (blank(lines[to - 1])) to--;
        put("item", from, to);
        from = k;
      }
    } else put(kind, i, j);
    i = j;
  }
  return out;
}

/** Link targets defined elsewhere in the file: a block drawn alone still needs them. */
export const definitions = text => (text.match(/^ {0,3}\[[^\]]+\]:\s+\S.*$/gm) ?? []).join("\n");

/** A table's rows of cells, { text, start } with offsets in its source, and its columns' alignment. */
export function table(source) {
  const rows = [];
  let at = 0;
  for (const line of source.split("\n")) {
    const cells = [];
    let from = 0, code = false;
    const put = to => { const raw = line.slice(from, to), text = raw.trim(); cells.push({ text, start: at + from + (text ? raw.indexOf(text) : 0) }); };
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "\\") i++;
      else if (line[i] === "`") code = !code;
      else if (line[i] === "|" && !code) { if (line.slice(from, i).trim() || from) put(i); from = i + 1; }
    }
    if (line.slice(from).trim()) put(line.length);
    rows.push(cells);
    at += line.length + 1;
  }
  const align = (rows.splice(1, 1)[0] ?? []).map(({ text: s }) => s.endsWith(":") ? s.startsWith(":") ? "center" : "right" : "left");
  const wide = rows[0].map((_, i) => Math.max(...rows.map(r => r[i]?.text.length ?? 0)));
  return { rows, align, wide };
}

/** Codex names its sources with a mark of its own app: here it's a link to the file. */
export const cited = text => text.includes(":codex-file-citation{") ? text.replace(/:codex-file-citation\{([^{}\n]*)\}/g, (all, a) => { const path = /path="([^"]+)"/.exec(a)?.[1]; return path ? `[${path.split("/").at(-1)}](<${path}>)` : ""; }) : text;

/** Where a link on a page leads: { path, line } inside `root`, { open } for another program, null for a place on the same page. `dir`: the folder of the page. */
export function target(root, dir, url) {
  const file = /^file:/i.test(url);
  if (!file && /^[a-z]+:(?!\d+$)/i.test(url)) return { open: url };
  const { path, line } = place(url.replace(/#(?!L\d)[^#]*$/, "")), own = path.startsWith(`${root}/`);
  if (file && !own) return { open: path };
  const to = path && resolve(dir, own ? path.slice(root.length) : path).slice(1);
  return to ? { path: to, ...(line ? { line } : {}) } : null;
}
