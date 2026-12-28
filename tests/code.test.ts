import { expect, test } from "bun:test";
import { breaks, editorLanguage, format, linesOf, quoteOf, locate, locateInDiff, paint, spanOf, startsFolded, untab, wrap, layers } from "../herdr/mods/kit/code.js";

test("large or minified files stay editable without expensive syntax layout", () => {
  expect(editorLanguage("src/app.ts", "const total = 4;")).not.toBe("plain");
  expect(editorLanguage("src/app.ts", "const total = 4;\n".repeat(18000))).toBe("plain");
  expect(editorLanguage("shop.html", "<html>\n" + "x".repeat(16384))).toBe("plain");
  expect(editorLanguage("shop.html", "abc\n".repeat(5000))).toBe("html");
});
test("a comment quotes just the words selected, or the whole lines around them", () => {
  const where = (start: number, end = start) => quoteOf("one\ntwo\nthree\n", { start, end });
  expect(where(0)).toEqual({ a: 1, b: 1, quote: "one" });
  expect(where(4)).toEqual({ a: 2, b: 2, quote: "two" });
  expect(where(5, 7)).toEqual({ a: 2, b: 2, quote: "wo" });
  expect(where(5, 8)).toEqual({ a: 2, b: 2, quote: "wo" });
  expect(where(1, 8)).toEqual({ a: 1, b: 2, quote: "one\ntwo" });
  expect(where(5, 9)).toEqual({ a: 2, b: 3, quote: "two\nthree" });
  expect(where(14)).toEqual({ a: 4, b: 4, quote: "" });
});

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
  // Taken out of a diff, where tabs are spaces, and out of a file with other ends of lines.
  expect(locate(["x", "\tif a {", "\t\treturn\r"], { a: 1, b: 2, quote: "    if a {\n        return" })).toEqual({ a: 2, b: 3, lost: false });
  expect(locate(["one", "two"], { a: 1, b: 2, quote: "one\r\ntwo\r" }).lost).toBe(false);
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
  expect(format([n], "/w/app")).toBe("src/a.ts:14-15\n> if (x)\n>   y()\n\nComment: Зачем?");
  expect(format([{ ...n, b: 14, quote: "if (x)", old: true }], "/w/other")).toBe("/w/app/src/a.ts:14 (deleted lines)\n> if (x)\n\nComment: Зачем?");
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

test("a painted block is a few texts laid over each other, not a box per word", () => {
  const src = ['const a = "x"; // да', "", "  return 1", "let 漢 = 1"];
  const l = layers(src, "js", 80);
  const of = k => l.find(x => x.kind === k)?.text.split("\n");
  expect(l.map(x => x.kind)).toEqual([null, "keyword", "string", "comment", "number"]);
  expect(of("keyword")[0]).toBe("const");
  expect(of("string")[0]).toBe('          "x"');
  expect(of("comment")[0]).toBe("               // да");
  expect(of(null)[2]).toBe("");
  // Letters wider than a cell would push the colours off: such a line stays plain.
  expect(of(null)[3]).toBe("let 漢 = 1");
  // Put together they are the source again, and every layer has all the lines.
  for (const x of l) expect(x.text.split("\n").length).toBe(4);
  const back = src.map((_, y) => { const w = Math.max(...l.map(x => x.text.split("\n")[y].length)); return Array.from({ length: w }, (_, i) => l.map(x => x.text.split("\n")[y][i]).find(c => c && c !== " ") ?? " ").join("").trimEnd(); });
  expect(back).toEqual(src);
});
test("layers break long lines and fill tabs", () => {
  expect(layers(["\ta"], "txt", 80)).toEqual([{ kind: null, text: "    a" }]);
  expect(layers(["aaaa bbbb cccc"], "txt", 10)[0].text).toBe("aaaa bbbb\ncccc");
});
test("a long painted line costs in proportion to its length", () => {
  const line = 'a("b",1);'.repeat(210).slice(0, 1990), at = performance.now();
  const p = paint(line, "js");
  expect(p.map(x => x[0]).join("")).toBe(line);
  expect(performance.now() - at).toBeLessThan(20);
});
