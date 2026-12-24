// Tables of a file: what stands in which column, how wide it is and in what order the rows go. No drawing here, tests/viewer.test.ts runs it.

/** What Excel, a bank or a person calls a number; NaN for the rest. */
export function number(s) {
  const m = s.replace(/[\s\u00a0\u202f]|[%₽$€]$|^[$€]/g, "").replace(/^\((.+)\)$/, "-$1").replace("−", "-");
  return /^[-+]?(\d+([.,]\d+)?|[.,]\d+)(e[-+]?\d+)?$/i.test(m) ? Number(m.replace(",", ".")) : NaN;
}

const LOOK = 300, LETTER = 7.3, PAD = 26, SMALL = 56, WIDE = 340;
/** { name, w, num } of every column. The first row names them. */
export function columns(rows) {
  const some = rows.slice(1, LOOK), n = rows.slice(0, LOOK).reduce((m, r) => Math.max(m, r.length), 0);
  return Array.from({ length: n }, (_, i) => {
    const l = some.map(r => r[i] ?? "").filter(Boolean), name = rows[0]?.[i] ?? "";
    const long = l.reduce((m, s) => Math.max(m, s.length), name.length + 2);
    return { name, w: Math.round(Math.min(WIDE, Math.max(SMALL, long * LETTER + PAD))), num: l.length > 0 && l.every(s => !Number.isNaN(number(s))) };
  });
}
/** Words in the order of a dictionary, numbers in them by their size. Herdr's JavaScript has no Intl. */
const plain = s => s.toLowerCase().replaceAll("ё", "е").match(/\d+|\D+/g) ?? [];
function words(a, b) {
  for (let i = 0; i < a.length && i < b.length; i++) {
    const x = a[i], y = b[i], n = Number(x) - Number(y);
    if (x !== y) return Number.isNaN(n) ? x < y ? -1 : 1 : n || (x < y ? -1 : 1);
  }
  return a.length - b.length;
}
/** Numbers of the rows under the head, sorted by { at, down }; empty cells are always last. */
export function order(rows, sort) {
  const l = Array.from({ length: Math.max(0, rows.length - 1) }, (_, i) => i + 1);
  if (!sort) return l;
  const v = i => rows[i][sort.at] ?? "", num = l.every(i => !v(i) || !Number.isNaN(number(v(i)))), d = sort.down ? -1 : 1;
  const key = new Map(l.map(i => [i, v(i) === "" ? null : num ? number(v(i)) : plain(v(i))]));
  return l.sort((a, b) => { const x = key.get(a), y = key.get(b); return x === null || y === null ? (x === null) - (y === null) || a - b : d * (num ? x - y : words(x, y)) || a - b; });
}
/** What a press on a column's name does: up, down, as it was. */
export const turn = (sort, at) => sort?.at !== at ? { at, down: false } : sort.down ? null : { at, down: true };
