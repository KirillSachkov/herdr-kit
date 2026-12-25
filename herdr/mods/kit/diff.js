// The list of changed files and of their diffs, as flat rows with heights: what is drawn, in which order, how tall. No drawing here, tests/place.test.ts runs it.
import { breaks, linesLabel, locateInDiff, startsFolded } from "./code.js";
import { T } from "./lang.js";
import { base, folderRows } from "./model.js";

const PICTURE = /\.(png|jpe?g|gif|webp|bmp|ico)$/i;
/** Whether a changed file can be shown as it is now. A commit's own version of it isn't on the disk. */
export const pictured = (section, f) => PICTURE.test(f.path) && f.m !== "D" && ["work", "branch"].includes(section);
/** How tall a picture stands in a room so wide; until its size is known, as tall as it may be. */
const PIC = 420;
export const picHeight = (p, room) => Math.round(!p?.w ? 160 : Math.min(PIC, p.h, p.h * (room - 28) / p.w)) + 24;
/** `head`: a file's name over its diff; `name` and `sect`: rows of the file list; `note`: a line of a comment; `side`: what stands beside its words. */
export const ROOM = { head: 34, name: 28, sect: 28, note: 20, side: 28 };
export const keyOf = (section, f) => `${section}:${f.path}`;
/** Whether a file shows only its name: as the person left it, else the long and the dull ones do. */
export const folded = (folds, key, f, i) => folds.get(key) ?? startsFolded(f, i);
/** The file whose diff is open: the one picked, else the first. */
export function chosen(sections, active) {
  for (const s of sections) for (const f of s.files) if (keyOf(s.id, f) === active) return { s, f };
  return sections.length ? { s: sections[0], f: sections[0].files[0] } : null;
}

const rowsOf = (text, width) => text.split("\n").reduce((n, l) => n + breaks(l, Math.max(16, Math.floor(width / 7.1))).length, 0);
/** What stands over the words of a comment. `at`: where its lines are now; `label`: name them. */
export const noteAbout = (n, at, label) => [label && linesLabel({ ...n, ...at }), at.lost && T("the code has changed"), n.sent && T("sent")].filter(Boolean).join(" · ");
export const noteHeight = (n, at, width, label) => rowsOf(n.text, width - 84) * ROOM.note + 14 + (noteAbout(n, at, label) ? 17 : 0);
/** The field a comment is written in. */
export const draftHeight = (text, width) => Math.min(8, rowsOf(text, width - 60)) * ROOM.note + 18;

/** Everything the list of diffs draws: { k, h, … }, `k`: pad, sect, file, row, gap, say, pic, note, draft.
 *  `sections`: [{ id, files }]; `diffs` and `folds`: by `keyOf`; `notes`: comments of this checkout; `all`: every file in a row, else the one open; `draft`: { at, target, height }, a comment being written; `pic(f)`: { w, h } of a changed picture;
 *  `cols`, `line`, `room`: letters in a line, its height and the width of all. */
export function build({ sections, diffs, folds, notes, all, active, draft, error, cols, line, room, pic = () => null }) {
  const out = [], put = (h, x) => out.push({ h, ...x }), mine = new Map();
  // One set for all diffs of a file: what the first of them has drawn the next doesn't.
  const of = path => mine.get(path) ?? mine.set(path, new Set(notes.filter(n => n.path === path))).get(path);
  const one = (f, key, left, again, section) => {
    if (diffs.get(key)?.binary && pictured(section, f)) return put(picHeight(pic(f), room), { k: "pic", f });
    const d = diffs.get(key), said = d?.error ?? (!d ? error ?? T("Loading…") : d.binary ? T("This isn't text") : d.big ? T`A new file, ${Math.round(d.big / 1048576)} MB. Such files aren't shown here` : null);
    if (said) return put(34, { k: "say", text: said });
    // What the lines themselves don't tell.
    const about = [d.ends && T`Line endings are now ${d.ends}`, d.runs != null && (d.runs ? T("The file is now executable") : T("The file is no longer executable"))].filter(Boolean).join(" · ") || (d.rows.length ? null : T("The contents are the same"));
    if (about) put(34, { k: "say", text: about });
    if (!d.rows.length) return;
    const own = draft?.at === key ? draft : null, card = (n, at, label) => put(noteHeight(n, at, room - ROOM.side, label) + 8, { k: "note", n, at, key, label }), form = () => put(own.height + 10, { k: "draft" });
    let drawn = false;
    d.places ??= new Map();
    const where = n => { if (!d.places.has(n.id)) d.places.set(n.id, locateInDiff(d.rows, n)); return d.places.get(n.id); };
    const under = r => {
      for (const n of left) {
        const at = where(n);
        if (!at || at.lost || (n.old ? r.k !== "-" || r.o !== at.b : r.k === "-" || r.n !== at.b)) continue;
        left.delete(n);
        if (own?.target.id === n.id) { form(); drawn = true; } else card(n, at);
      }
      if (own && !own.target.id && !drawn && (own.target.old ? r.k === "-" && r.o === own.target.b : r.k !== "-" && r.n === own.target.b)) { form(); drawn = true; }
    };
    d.rows.forEach((r, j) => {
      if (r.k === "h") return j && put(line + 6, { k: "gap", text: r.s });
      if (r.cols !== cols) { r.cols = cols; r.ends = breaks(r.s, cols); }
      put(line * r.ends.length, { k: "row", r, f, key, j, lang: d.lang });
      under(r);
    });
    if (d.cut) put(34, { k: "say", text: T("The first 3000 lines are shown. The rest is in the file itself") });
    // Lines outside the diff: the comment still has to be seen, and says where it belongs.
    if (!again) for (const [n, at] of [...left].map(n => [n, where(n) ?? { a: n.a, b: n.b }]).sort((x, y) => x[1].a - y[1].a)) if (own?.target.id === n.id) form(); else card(n, at, true);
  };
  if (!all) {
    const c = chosen(sections, active);
    if (!c) return out;
    put(4, { k: "pad" });
    one(c.f, keyOf(c.s.id, c.f), of(c.f.path), false, c.s.id);
    return out;
  }
  let index = 0;
  sections.forEach((s, i) => {
    if (sections.length > 1) put(ROOM.head, { k: "sect", s });
    for (const f of s.files) {
      const key = keyOf(s.id, f), shut = folded(folds, key, f, index++), left = of(f.path);
      put(ROOM.head, { k: "file", f, key, folded: shut, count: left.size });
      // A comment is drawn once: where its lines are, else in the last diff of its file.
      if (!shut) one(f, key, left, sections.slice(i + 1).some(s => s.files.some(o => o.path === f.path)), s.id);
    }
  });
  return out;
}

/** Rows of the file list, flat or as a tree. Sections are named only when there are two. `closed`: folders of the tree, each as section:path. */
export function names(sections, tree, closed = new Set()) {
  const out = [];
  for (const s of sections) {
    if (sections.length > 1) out.push({ k: "sect", h: ROOM.sect, id: s.id, title: s.title, n: s.files.length });
    if (!tree) for (const f of s.files) out.push({ k: "file", h: ROOM.name, id: s.id, f, name: base(f.path), about: f.path.slice(0, -base(f.path).length - 1), depth: 0 });
    else {
      const own = new Set([...closed].filter(k => k.startsWith(`${s.id}:`)).map(k => k.slice(s.id.length + 1)));
      for (const x of folderRows(s.files, own)) out.push({ k: x.dir ? "dir" : "file", h: ROOM.name, id: s.id, ...x });
    }
  }
  return out;
}
