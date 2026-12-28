import { absolute } from "./platform.js";
// Lines, comments and colors of code. Pure: no Herdr here, tests/code.test.ts runs it.
import { T } from "./lang.js";

/** Lines (from 1) a selection covers. One that ends at the very start of a line doesn't take that line. */
export function linesOf(text, { start, end }) {
  const line = to => { let n = 1; for (let i = text.indexOf("\n"); i >= 0 && i < to; i = text.indexOf("\n", i + 1)) n++; return n; };
  const a = line(start), b = line(end);
  return { a, b: b > a && text[end - 1] === "\n" ? b - 1 : b };
}

/** A bare cursor or a selection across lines quotes whole lines, otherwise just the selected words.
 * Only copy the range being quoted, even when a very long file is redrawn. */
export function quoteOf(text, range) {
  const { start, end } = range, at = linesOf(text, range);
  if (at.a === at.b && end > start) return { ...at, quote: text.slice(start, end).replace(/\n$/, "") };
  const from = start ? text.lastIndexOf("\n", start - 1) + 1 : 0;
  const to = end > start && text[end - 1] === "\n" ? end - 1 : text.indexOf("\n", end);
  return { ...at, quote: text.slice(from, to < 0 ? undefined : to) };
}

/** Offsets of whole lines a…b, for putting a selection there. */
export function spanOf(text, a, b) {
  let at = 0, start = 0;
  for (let n = 1; ; n++) {
    if (n === a) start = at;
    const next = text.indexOf("\n", at);
    if (n >= b || next < 0) return { start: n < a ? at : start, end: next < 0 ? text.length : next };
    at = next + 1;
  }
}

// A quote out of a diff has spaces for tabs, and a file may end its lines another way: to find a place both are the same.
const plain = l => l.replace(/\r$/, "").replace(/[ \t]+/g, " ");
/** Where a comment's lines are now: edits above move them, an edit inside loses them. */
export function locate(text, note) {
  // Not `map`: a diff has holes where the file isn't shown.
  const want = note.quote.split("\n").map(plain), n = want.length, lines = Array.from(text, l => l === undefined ? l : plain(l));
  // A part of one line is quoted as it was selected.
  const at = i => n === 1 ? (lines[i] ?? "").includes(want[0]) : want.every((w, k) => k === 0 ? lines[i]?.endsWith(w) : k === n - 1 ? lines[i + k]?.startsWith(w) : lines[i + k] === w);
  if (!note.quote.trim()) return { a: note.a, b: note.b, lost: false };
  for (let d = 0; d < lines.length; d++) {
    for (const i of d ? [note.a - 1 - d, note.a - 1 + d] : [note.a - 1]) if (i >= 0 && i < lines.length && at(i)) return { a: i + 1, b: i + n, lost: false };
  }
  return { a: note.a, b: note.b, lost: true };
}

/** The same inside a diff, which has only some of the file. Null: its lines aren't in there. */
export function locateInDiff(rows, note) {
  const lines = [];
  for (const r of rows) if (note.old ? r.k === "-" : r.k === "+" || r.k === " ") lines[(note.old ? r.o : r.n) - 1] = r.s;
  const at = locate(lines, note);
  return at.lost && lines[note.a - 1] === undefined ? null : at;
}

/** The text without the new line a field has put before its cursor: Enter sends here. */
export const unbroken = (text, at) => text[at - 1] === "\n" ? text.slice(0, at - 1) + text.slice(at) : text;
export const linesLabel = n => n.a === n.b ? (n.old ? T`Deleted line ${n.a}` : T`Line ${n.a}`) : n.old ? T`Deleted lines ${n.a}–${n.b}` : T`Lines ${n.a}–${n.b}`;

const QUOTE = 14;
/** What the agent reads. Paths are short when it works in the same checkout, full otherwise. */
export function format(notes, home) {
  return [...notes].sort((x, y) => x.path.localeCompare(y.path) || x.a - y.a).map(n => {
    const q = n.quote.split("\n"), cut = q.length > QUOTE ? [...q.slice(0, QUOTE), "…"] : q;
    return T`${n.root === home || absolute(n.path) ? "" : `${n.root}/`}${n.path}:${n.a}${n.b > n.a ? `-${n.b}` : ""}${n.old ? T(" (deleted lines)") : ""}${n.lost ? T(" (the code here has changed since, the numbers are old)") : ""}\n${cut.map(l => `> ${l}`).join("\n")}\n\nComment: ${n.text}`;
  }).join("\n\n");
}

const EXT = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html", zsh: "sh", bash: "sh", yml: "yaml", markdown: "md" };
export const langOf = path => { const e = path.includes(".") ? path.split(".").pop().toLowerCase() : "txt"; return EXT[e] ?? e; };
// Syntax highlighting in the native editor traverses the whole buffer on scroll.
// Plain mode keeps editing, folding, line numbers and selections even for large or minified files.
export function editorLanguage(path, text) {
  if (text.length > 256 * 1024) return "plain";
  for (let from = 0; from + 16384 <= text.length;) {
    const end = text.indexOf("\n", from);
    if (end < 0 || end - from >= 16384) return "plain";
    from = end + 1;
  }
  return langOf(path);
}
export const isMarkdown = path => langOf(path) === "md";

const HASH = new Set(["py", "sh", "yaml", "rb", "txt", "conf"]), PLAIN = new Set(["md", "txt", "lock", "csv", "log"]);
const WORDS = new Set(("abstract and as async await break case catch class const continue crate def default defer del do elif else enum except export extends false fi finally fn for from func function global if impl implements import in "
  + "instanceof interface is lambda let loop match mod module mut new nil none not null of or package pass private protected pub public raise readonly return self static struct super switch then this throw trait true try type typeof undefined union unsafe use var void where while with yield None True False").split(" "));
const TOKEN = /(\/\/.*|\/\*.*?(?:\*\/|$)|<!--.*?(?:-->|$))|(#.*)|("(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*')|(\b\d[\w.]*\b)|([A-Za-z_$][\w$]*)/g;

/** A line as [text, kind, changed] pieces. Good enough for a diff, where a file's context is missing anyway. */
export function paint(line, lang, marks = []) {
  const kinds = [];
  if (!PLAIN.has(lang) && line.length < 2000) for (const m of line.matchAll(TOKEN)) {
    const [s, note, hash, string, number, word] = m;
    // In Rust 'a is a lifetime; a URL's // is not a comment.
    if (note && s.startsWith("//") && line[m.index - 1] === ":") continue;
    const kind = note && !HASH.has(lang) ? "comment" : hash && HASH.has(lang) ? "comment" : string && !(lang === "rs" && s[0] === "'" && s.length > 4) ? "string" : number ? "number" : word && WORDS.has(s) && lang !== "json" && lang !== "css" ? "keyword" : null;
    if (kind) kinds.push([m.index, m.index + s.length, kind]);
  }
  const cuts = new Set([0, line.length]);
  for (const [a, b] of [...kinds, ...marks]) { cuts.add(Math.min(a, line.length)); cuts.add(Math.min(b, line.length)); }
  const at = [...cuts].sort((a, b) => a - b), out = [];
  // Both lists go forward only: a minified line has a thousand of them.
  let k = 0;
  for (let i = 0; i + 1 < at.length; i++) {
    while (k < kinds.length && kinds[k][1] <= at[i]) k++;
    out.push([line.slice(at[i], at[i + 1]), kinds[k] && at[i] >= kinds[k][0] ? kinds[k][2] : null, marks.some(([a, b]) => at[i] >= a && at[i] < b)]);
  }
  return out;
}

/** Letters as wide as one cell of the code font. */
const CELLS = /^[\x20-\x7e\u00a0-\u024f\u0400-\u04ff\u2010-\u2027\u2500-\u257f]*$/;
/** A block of code as one text per colour, to be laid over each other: every sign is in one of them, the rest have a space there.
 *  A box per word costs the window two hundred elements for a short block; this costs five for any. */
export function layers(lines, lang, cols) {
  const of = new Map([[null, []]]);
  let n = 0;
  for (const s of lines) {
    const [line] = untab(s), ends = breaks(line, cols);
    for (const row of CELLS.test(line) ? wrap(paint(line, lang), ends) : wrap([[line, null]], ends)) {
      let at = 0;
      for (const [s, kind] of row) {
        if (s.trim()) {
          let l = of.get(kind);
          if (!l) of.set(kind, l = []);
          while (l.length <= n) l.push("");
          l[n] += " ".repeat(at - l[n].length) + s.trimEnd();
        }
        at += s.length;
      }
      n++;
    }
  }
  return [...of].map(([kind, l]) => { while (l.length < n) l.push(""); return { kind, text: l.join("\n") }; });
}

/** Where a line breaks to fit `cols`: after a space when there's one to break at. Offsets of each row's end. */
export function breaks(line, cols) {
  const ends = [];
  let at = 0;
  while (line.length - at > cols) {
    const space = line.lastIndexOf(" ", at + cols - 1);
    at = space > at + cols * 0.5 ? space + 1 : at + cols;
    ends.push(at);
  }
  return [...ends, line.length];
}
/** Pieces laid out in the rows `breaks` found. */
export function wrap(pieces, ends) {
  const rows = ends.map(() => []);
  let row = 0, at = 0;
  for (let [s, ...rest] of pieces) while (s) {
    const n = Math.min(s.length, ends[row] - at);
    if (n) rows[row].push([s.slice(0, n), ...rest]);
    s = s.slice(n); at += n;
    if (at >= ends[row] && row < ends.length - 1) row++;
    else if (!n) break;
  }
  return rows;
}

/** Tabs draw as nothing: fill each up to the next stop. Marks move along. */
export function untab(line, marks = []) {
  if (!line.includes("\t")) return [line, marks];
  let out = "";
  const to = [];
  for (const c of line) { for (let i = 0; i < c.length; i++) to.push(out.length); out += c === "\t" ? " ".repeat(4 - out.length % 4) : c; }
  to.push(out.length);
  return [out, marks.map(([a, b]) => [to[Math.min(a, line.length)], to[Math.min(b, line.length)]])];
}

const GENERATED = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|Cargo\.lock|uv\.lock|poetry\.lock|go\.sum)$|\.min\.(js|css)$|\.(map|svg)$/;
/** Files nobody reads line by line start folded, and so does the tail of a huge change. */
export const startsFolded = (f, index) => GENERATED.test(f.path) || f.add + f.del > 800 || index >= 50;
