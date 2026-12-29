import { expect, test } from "bun:test";
import { cited, blocks, table, linkPaths, placedLinks, literalPath, paths, pictures } from "../herdr/mods/kit/markdown.js";

test("Windows skill metadata stays compact and preserves source positions", () => {
  const text = "\uFEFF---\r\nname: shop\r\ndescription: |\r\n  Read **this**.\r\n---  \r\n# Shop\r\n";
  const [front, title] = blocks(text);
  expect(front.kind).toBe("front");
  expect(front.content).toBe("name: shop\ndescription: |\n  Read **this**.");
  expect([front.a, front.b, title.a]).toEqual([1, 5, 6]);
  expect(text.slice(title.start, title.end).trim()).toBe("# Shop");
  expect(blocks("---\r\nname: shop\r\n---")[0].kind).toBe("front");
  expect(blocks("---\r\n# Shop")[0].kind).toBe("rule");
  expect(blocks("Title\r\n---")[0].kind).toBe("text");
});

const text = `---
title: x
---
# Заголовок
Абзац в две
строки
- раз

  продолжение
- два

> цитата

| a | b |
| - | - |
| 1 | 2 |

\`\`\`sh
# не заголовок

ls
\`\`\`
***
[дом]: https://x.y
Конец`;
test("a file splits into blocks that cover every line with text", () => {
  const b = blocks(text);
  expect(b.map(x => x.kind)).toEqual(["front", "h1", "text", "item", "item", "quote", "table", "code", "rule", "text"]);
  expect(text.slice(b[3].start, b[3].end)).toBe("- раз\n\n  продолжение");
  expect([b[7].a, b[7].b]).toEqual([18, 22]);
  expect(b[9].end).toBe(text.length);
  const lines = text.split("\n"), covered = new Set(b.flatMap(x => Array.from({ length: x.b - x.a + 1 }, (_, i) => x.a + i)));
  expect(lines.every((l, i) => !l.trim() || covered.has(i + 1))).toBe(true);
});
test("putting blocks back unchanged gives the same file", () => {
  let out = "", at = 0;
  for (const b of blocks(text)) { out += text.slice(at, b.start) + text.slice(b.start, b.end); at = b.end; }
  expect(out + text.slice(at)).toBe(text);
});
test("an unclosed fence and an empty file don't break it", () => {
  expect(blocks("```\nx").map(b => [b.kind, b.end])).toEqual([["code", 5]]);
  expect(blocks("")).toEqual([]);
});
test("list items stand alone with what is nested in them", () => {
  const s = "1. раз\n   - внутри\n2. два\n\n   хвост\n3. три";
  expect(blocks(s).map(b => s.slice(b.start, b.end))).toEqual(["1. раз\n   - внутри", "2. два\n\n   хвост", "3. три"]);
});
test("table cells know where they stand in the source", () => {
  const s = "| Имя | Зачем |\n| :-- | --: |\n| a | `x|y` и \\| |\n| b | |";
  const t = table(s);
  expect(t.rows.map(r => r.map(c => c.text))).toEqual([["Имя", "Зачем"], ["a", "`x|y` и \\|"], ["b", ""]]);
  expect(t.align).toEqual(["left", "right"]);
  for (const c of t.rows.flat()) expect(s.slice(c.start, c.start + c.text.length)).toBe(c.text);
  expect(table("a | b\n--- | ---\n1 | 2").rows.map(r => r.map(c => c.text))).toEqual([["a", "b"], ["1", "2"]]);
});
test("a source Codex names is a link", () => {
  expect(cited('Готово :codex-file-citation{path="/a b/speed.csv" purpose="source"}.')).toBe("Готово [speed.csv](</a%20b/speed.csv>).");
  expect(cited(':codex-file-citation{path="/shop/Cover #2.png"}')).toBe("[Cover #2.png](</shop/Cover%20%232.png>)");
  expect(cited("просто текст")).toBe("просто текст");
});

test("pictures are taken out of the words around them", () => {
  const src = "Кадры:\n![один](a/1.jpg)\n![два](<b c/2.png> \"имя\")\nи `![код](x.png)` слова";
  const l = pictures(src)!;
  expect(l.map((x: any) => x.pic ?? x.text)).toEqual(["Кадры:", "a/1.jpg", "b c/2.png", "и `![код](x.png)` слова"]);
  expect(src.slice((l[3] as any).start)).toBe("и `![код](x.png)` слова");
  expect(pictures("- ![a](x%20(1).svg)")).toEqual([{ pic: "x (1).svg", alt: "a" }]);
  expect(pictures('<p align="center"><img src="logo.png" alt="Знак" width="120"></p>')).toEqual([{ pic: "logo.png", alt: "Знак", wide: 120 }]);
  expect(pictures("[![знак](file:///r/s.svg?raw=1)](https://a.b)")).toEqual([{ pic: "/r/s.svg", alt: "знак", link: "https://a.b" }]);
  expect([pictures("![x](https://a.b/c.png)"), pictures("просто"), pictures("![x](clip.mp4)"), pictures("`![x](a.png)`")]).toEqual([null, null, null, null]);
});

test("a path written as code becomes a link once the file is there", () => {
  const src = "Готово: `docs/a.md:12-20`, `~/out/b.pdf`, `npm test`, `x = 1`, `nope.md` и [`c.js`](c.js).";
  expect(paths(src)).toEqual(["docs/a.md:12-20", "~/out/b.pdf", "nope.md"]);
  expect(linkPaths(src, s => s.startsWith("nope") ? null : `/r/100%/${s.replace(/:.*|^~\//g, "")}`)).toBe("Готово: [`docs/a.md:12-20`](</r/100%25/docs/a.md:12>), [`~/out/b.pdf`](</r/100%25/out/b.pdf>), `npm test`, `x = 1`, `nope.md` и [`c.js`](c.js).");
  for (const [source, link] of [["localhost:4321/intro?x=3#end", "http://localhost:4321/intro?x=3#end"], ["file:///shop/page.html#here", "file:///shop/page.html#here"], ["cursor://file/shop/view.rs:42", "cursor://file/shop/view.rs:42"]]) {
    expect(linkPaths("`" + source + "`", () => null)).toBe("[`" + source + "`](<" + link + ">)");
  }
  expect(linkPaths("`javascript:alert(1)`", () => null)).toBe("`javascript:alert(1)`");
  const photos = "`Cover #2 (final).png` `C:\\Shop\\100% off.jpg` `docs/review #1.md:8-9`";
  expect(paths(photos)).toEqual(["Cover #2 (final).png", "C:\\Shop\\100% off.jpg", "docs/review #1.md:8-9"]);
  expect(linkPaths(photos, s => literalPath(s).replaceAll("\\", "/"))).toBe("[`Cover #2 (final).png`](<Cover%20%232%20(final).png>) [`C:\\Shop\\100% off.jpg`](<C:/Shop/100%25%20off.jpg>) [`docs/review #1.md:8-9`](<docs/review%20%231.md:8>)");
  expect(paths("`https://a.b/c` `--flag` `..` `/` `v1.2.3` `a.b.c` `/tmp/x`")).toEqual(["a.b.c", "/tmp/x"]);
});

test("a link made of a word keeps the places of the source", () => {
  const src = "см. `a.md` и `https://x.y/z`, всё", r = placedLinks(src, s => s === "a.md" ? "/r/a.md" : null);
  expect(r.text).toBe("см. [`a.md`](</r/a.md>) и [`https://x.y/z`](<https://x.y/z>), всё");
  for (const word of ["см", "a.md", " и ", "https://x.y/z", "всё"]) {
    const at = src.indexOf(word), to = at + word.length;
    expect(r.text.slice(r.there(at), r.there(to, true))).toBe(word);
    expect([r.back(r.there(at)), r.back(r.there(to, true))]).toEqual([at, to]);
  }
  expect([r.back(0), r.back(r.text.length)]).toEqual([0, src.length]);
});
test("a dollar is no formula", () => {
  const of = (s: string) => linkPaths(s, () => null);
  expect(of("**$15** and $4,577, `$HOME` and ``a`$b``, \\$1 https://a.b/$x")).toBe("**\\$15** and \\$4,577, `$HOME` and ``a`$b``, \\$1 https://a.b/$x");
  expect(of("```sh\necho $A\n```\n$2")).toBe("```sh\necho $A\n```\n\\$2");
  expect(linkPaths("$5 in `a.md`", () => "/r/a.md")).toBe("\\$5 in [`a.md`](</r/a.md>)");
  const r = placedLinks("a $5 b", () => null); expect([r.text, r.there(4), r.back(5)]).toEqual(["a \\$5 b", 5, 4]);
});
