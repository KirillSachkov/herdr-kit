// A Markdown source as blocks that are drawn and commented on one at a time. Pure: tests/markdown.test.ts runs it.
import { isPicture } from "./actions.js";
import { absolute } from "./platform.js";
import { fullOf, leads, place, resolve, within } from "./talk.js";

const FENCE = /^ {0,3}(`{3,}|~{3,})/, LIST = /^ {0,3}([-*+]|\d+[.)])(\s|$)/, HEAD = /^ {0,3}(#{1,6})(\s|$)/, RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/, TABLE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const blank = l => !l.trim();

/** [{ kind, start, end, a, b }]: offsets in the text, lines from 1. Blank lines belong to no block. */
export function blocks(text) {
  const lines = text.split("\n"), starts = [0], out = [];
  for (const l of lines) starts.push(starts[starts.length - 1] + l.length + 1);
  const put = (kind, i, j) => out.push({ kind, start: starts[i], end: starts[j] - 1, a: i + 1, b: j });
  let i = 0;
  // Keep the original offsets for comments. Only the displayed metadata uses LF.
  if (/^\uFEFF?---[ \t]*\r?$/.test(lines[0])) {
    const end = lines.findIndex((line, n) => n > 0 && /^---[ \t]*\r?$/.test(line));
    if (end > 0) {
      put("front", 0, end + 1);
      out[0].content = lines.slice(1, end).join("\n").replace(/\r$/gm, "");
      i = end + 1;
    }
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

const escapedPath = s => s.replaceAll("%", "%25").replaceAll("#", "%23").replaceAll("?", "%3F").replaceAll(" ", "%20");
/** Codex names its sources with a mark of its own app: here it's a link to the file. */
export const cited = text => text.includes(":codex-file-citation{") ? text.replace(/:codex-file-citation\{([^{}\n]*)\}/g, (all, a) => { const path = /path="([^"]+)"/.exec(a)?.[1]; return path ? `[${path.split("/").at(-1)}](<${escapedPath(path)}>)` : ""; }) : text;

/** Where a link on a page leads: { path, line, or } in `root` or elsewhere on the disk, `or`: where else it may be; { open } for a page of the web or another program, null for a place on the same page. `dir`: the folder of the page. */
export function target(root, dir, url) {
  const to = leads(url);
  if (!to?.path) return to && { open: to.page ?? to.out };
  const { path, line, suffix } = to, more = { ...(line ? { line } : {}), ...(suffix ? { suffix } : {}) };
  // Explicit file and editor URLs, including Windows drives, are already on this disk.
  if (/^(?:[a-z-]+:\/\/|file:|[a-z]:[\\/])/i.test(url)) return { path: within(root, resolve("", path)), ...more };
  if (!absolute(path)) return { path: within(root, resolve(fullOf(root, dir), path)), ...more };
  // On a site "/" is the root of the project; on this disk it's the root of the disk.
  return path.startsWith(`${root}/`) ? { path: within(root, resolve("", path)), ...more } : { path: within(root, resolve(root, `.${path}`)), or: [resolve("", path)], ...more };
}

const PIC = /(`+)[^`][\s\S]*?\1(?!`)|\[\s*!\[([^\]]*)\]\(\s*(<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+?)(?:\s+"[^"\n]*")?\s*\)\s*\]\(\s*(?<link><[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+?)(?:\s+"[^"\n]*")?\s*\)|!\[([^\]]*)\]\(\s*(<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+?)(?:\s+"[^"\n]*")?\s*\)|<img\b[^>]*>/gi;
const BARE = /^(?:\s|<\/?[a-z][^>]*>|&nbsp;)*$/i, MARK = /^\s*(?:[-*+]|\d+[.)]|>)\s*$/;
/** A text with pictures of this disk in it, in parts: { text, start } and { pic, alt, wide }. null: it has none. */
export function pictures(source) {
  if (!source.includes("![") && !/<img/i.test(source)) return null;
  const out = [];
  let from = 0;
  const words = to => { const raw = source.slice(from, to), text = raw.trimEnd(), skip = text.length - text.trimStart().length; if (!BARE.test(text) && !MARK.test(text)) out.push({ text: text.slice(skip), start: from + skip }); };
  for (const m of source.matchAll(PIC)) {
    if (m[1]) continue;
    const tag = m[0][0] === "<" ? k => new RegExp(`\\b${k}\\s*=\\s*["']?([^"'>]+)`, "i").exec(m[0])?.[1] : null;
    const url = (tag ? tag("src") : m[3] ?? m[6])?.trim().replace(/^<|>$/g, "").replace(/[?#].*$/, "");
    if (!url || /^(?!file:)[a-z][a-z+.-]+:/i.test(url) || !isPicture(url)) continue;
    words(m.index);
    const wide = tag && /^\d+(?:px)?$/.test(tag("width")?.trim() ?? "") ? parseInt(tag("width")) : null;
    const link = m.groups?.link?.trim().replace(/^<|>$/g, "");
    out.push({ pic: place(url).path, alt: (tag ? tag("alt") : m[2] ?? m[5]) ?? "", ...(wide ? { wide } : {}), ...(link && leads(link) ? { link } : {}) });
    from = m.index + m[0].length;
  }
  if (!from) return null;
  words(source.length);
  return out;
}

const CODE = /(^|[^`[])(`+)([^`\n]+)\2(?!`|\]\()/g;
// Inline code is a literal file name, not a URL. Spaces, #, % and parentheses are common in downloads.
const PATH = /^(?:[a-z]:[\\/])?[^`"<>|*?{}$;=:\u0000-\u001f]+(?::\d+(?:[:-]\d+)?)?$/i;
const pathy = s => s.length < 400 && !/^(?:\.{1,2}|-.*|[\\/]+)$/.test(s) && PATH.test(s) && (/[\\/]/.test(s) || /\.[a-z][a-z0-9]{0,8}(?::\d+(?:[:-]\d+)?)?$/i.test(s));
export const literalPath = s => s.replace(/:\d+(?:[:-]\d+)?$/, "");
/** Words written as code that may be the path of a file. */
export const paths = source => source.includes("`") ? [...source.matchAll(CODE)].map(m => m[3].trim()).filter(pathy) : [];
/** Herdr takes "$15** and 8, then $" for a formula, draws it as it's written and loses the bold in it: a dollar is a dollar. Code and addresses keep theirs. */
const DOLLAR = /(`+)[\s\S]*?[^`]\1(?!`)|\S*:\/\/\S*|\\[\s\S]|\$/g;
/** What makes links of them: [{ at, add }] to put in, in their order. `to` tells the whole path of one, or nothing; without `to` there are none. A dollar gets its backslash here too. */
export function linkMarks(source, to) {
  const out = to && source.includes("$") ? [...source.matchAll(DOLLAR)].filter(m => m[0] === "$").map(m => ({ at: m.index, add: "\\" })) : [];
  if (to && source.includes("`")) for (const m of source.matchAll(CODE)) {
    const s = m[3].trim(), at = m.index + m[1].length, end = m.index + m[0].length;
    const dest = !/[\s<>]/.test(s) && leads(s);
    const link = dest?.page ?? (dest?.path && /^[a-z][a-z-]+:\/\//i.test(s) || /^(?:mailto|tel):/i.test(s) && dest?.out ? s : null);
    const full = !link && pathy(s) && to(s);
    const url = link || (full && `${escapedPath(full)}${/:\d+/.exec(s)?.[0] ?? ""}`);
    if (url) out.push({ at, add: "[" }, { at: end, add: `](<${url}>)` });
  }
  return out.sort((a, b) => a.at - b.at);
}
const put = (source, marks) => { let s = "", from = 0; for (const { at, add } of marks) { s += source.slice(from, at) + add; from = at; } return s + source.slice(from); };
/** The same words as links. */
export const linkPaths = (source, to) => put(source, linkMarks(source, to));
/** The same, with the way between the places of both: in the new text, where a part begins at `there(n)` and ends at `there(n, true)`; `back(n)` in the source. */
export function placedLinks(source, to) {
  const marks = linkMarks(source, to);
  return {
    text: put(source, marks),
    there: (n, end = false) => marks.reduce((k, m) => k + (m.at < n || m.at === n && !end ? m.add.length : 0), n),
    back: n => { let more = 0; for (const m of marks) { const at = m.at + more; if (n <= at) break; more += Math.min(m.add.length, n - at); } return n - more; },
  };
}

/** The space Herdr's Markdown leaves around a heading of each level, measured at the size of the chat's text: over it after other text, over it after another heading, and under it. */
const OVER = [28, 30, 22.7, 20, 18.7, 18.7], STACKED = [6, 4.7, 4, 3.3, 3.3, 3.3], UNDER = [8.7, 6.7, 5.3, 4.7, 4.7, 4.7], PLAIN = 10;
const level = line => /^ {0,3}(#{1,6})(?:\s|$)/.exec(line)?.[1].length ?? 0;
/** The space between a text and what comes after it, as Herdr sets it when both are one text. */
export function spaceUnder(before, next) {
  const over = level(before.trimEnd().split("\n").at(-1)), at = level(next);
  return over ? UNDER[over - 1] + (at ? STACKED[at - 1] : 0) : at ? OVER[at - 1] : PLAIN;
}
