import { expect, test } from "bun:test";
import { cited, blocks, definitions, table, spaceUnder } from "../herdr/mods/kit/markdown.js";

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
test("link targets travel with the blocks", () => { expect(definitions(text)).toBe("[дом]: https://x.y"); });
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
  expect(cited('Готово :codex-file-citation{path="/a b/speed.csv" purpose="source"}.')).toBe("Готово [speed.csv](</a b/speed.csv>).");
  expect(cited("просто текст")).toBe("просто текст");
});

test("paragraphs apart stand where they'll stand together", () => {
  expect([spaceUnder("Абзац.\n\n", "Ещё."), spaceUnder("Абзац.\n\n", "## Два"), spaceUnder("## Два\n\n", "Абзац."), spaceUnder("Абзац.\n\n# Раз\n", "## Два"), spaceUnder("- #1", "#тег")]).toEqual([10, 30, 6.7, 8.7 + 4.7, 10]);
});
