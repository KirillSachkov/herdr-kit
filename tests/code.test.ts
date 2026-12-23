import { expect, test } from "bun:test";
import { breaks, format, linesOf, locate, locateInDiff, paint, spanOf, startsFolded, untab, wrap } from "../herdr/mods/kit/code.js";

const text = "one\ntwo\nthree\nfour";
test("a selection becomes whole lines and back", () => {
  expect(linesOf(text, { start: 5, end: 10 })).toEqual({ a: 2, b: 3 });
  expect(linesOf(text, { start: 4, end: 8 })).toEqual({ a: 2, b: 2 });
  expect(linesOf(text, { start: 4, end: 4 })).toEqual({ a: 2, b: 2 });
  const s = spanOf(text, 2, 3);
  expect(text.slice(s.start, s.end)).toBe("two\nthree");
  expect(spanOf(text, 9, 9)).toEqual({ start: 14, end: 18 });
});
test("a comment follows its lines and says when they are gone", () => {
  const note = { a: 2, b: 3, quote: "two\nthree" };
  expect(locate(["new", "new", "one", "two", "three"], note)).toEqual({ a: 4, b: 5, lost: false });
  expect(locate(["one", "three"], note).lost).toBe(true);
  expect(locate(["x", "x", "a two b"], { a: 1, b: 1, quote: "two" }).a).toBe(3);
});
test("in a diff a comment sits under its line, or nowhere when the line isn't shown", () => {
  const rows = [{ k: "h" }, { k: " ", o: 6, n: 7, s: "a" }, { k: "-", o: 7, s: "old" }, { k: "+", n: 8, s: "new" }];
  expect(locateInDiff(rows, { a: 7, b: 7, quote: "new" })).toEqual({ a: 8, b: 8, lost: false });
  expect(locateInDiff(rows, { a: 7, b: 7, quote: "old", old: true })).toEqual({ a: 7, b: 7, lost: false });
  expect(locateInDiff(rows, { a: 90, b: 90, quote: "zzz" })).toBeNull();
  expect(locateInDiff(rows, { a: 8, b: 8, quote: "zzz" }).lost).toBe(true);
});
test("the agent gets the place, the code and the words", () => {
  const n = { root: "/w/app", path: "src/a.ts", a: 14, b: 15, quote: "if (x)\n  y()", text: "Зачем?" };
  expect(format([n], "/w/app")).toBe("src/a.ts:14-15\n> if (x)\n>   y()\n\nКомментарий: Зачем?");
  expect(format([{ ...n, b: 14, quote: "if (x)", old: true }], "/w/other")).toBe("/w/app/src/a.ts:14 (удалённые строки)\n> if (x)\n\nКомментарий: Зачем?");
});
test("colors and changed words never lose text", () => {
  const line = "const url = 'https://x.y'; // note";
  const p = paint(line, "js", [[6, 9]]);
  expect(p.map(x => x[0]).join("")).toBe(line);
  expect(p.filter(x => x[1]).map(x => [x[0], x[1]])).toEqual([["const", "keyword"], ["'https://x.y'", "string"], ["// note", "comment"]]);
  expect(p.find(x => x[2])[0]).toBe("url");
  expect(breaks(line, 16)).toEqual([12, 27, line.length]);
  expect(wrap(p, breaks(line, 16)).map(r => r.map(x => x[0]).join("")).join("|")).toBe("const url = |'https://x.y'; |// note");
  expect([breaks("", 5), breaks("abcdefgh", 3)]).toEqual([[0], [3, 6, 8]]);
  expect(paint("", "js")).toEqual([]);
});
test("tabs become spaces and marks move with them", () => {
  expect(untab("\ta\tb", [[1, 2]])).toEqual(["    a   b", [[4, 5]]]);
});
test("lock files start folded", () => {
  expect([startsFolded({ path: "a/Cargo.lock", add: 1, del: 0 }, 0), startsFolded({ path: "a.rs", add: 1, del: 0 }, 0)]).toEqual([true, false]);
});
