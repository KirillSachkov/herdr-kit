import { expect, test } from "bun:test";
import { blocks, caret, definitions, table } from "../herdr/mods/kit/markdown.js";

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
  expect(b.map(x => x.kind)).toEqual(["front", "h1", "text", "list", "quote", "table", "code", "rule", "text"]);
  expect(text.slice(b[3].start, b[3].end)).toBe("- раз\n\n  продолжение\n- два");
  expect([b[6].a, b[6].b]).toEqual([18, 22]);
  expect(b[8].end).toBe(text.length);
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
test("a press puts the cursor near its word", () => {
  const at = { x: 0, y: 0, width: 400, size: 14, line: 22 };
  expect(caret("Привет мир", "text", { ...at, x: 60 })).toBe(10);
  expect(caret("Привет мир", "text", { ...at, x: 20 })).toBe(6);
  expect(caret("- раз\n- два\n- три", "list", { ...at, y: 30 })).toBe(11);
});
test("table cells know where they stand in the source", () => {
  const s = "| Имя | Зачем |\n| :-- | --: |\n| a | `x|y` и \\| |\n| b | |";
  const t = table(s);
  expect(t.rows.map(r => r.map(c => c.text))).toEqual([["Имя", "Зачем"], ["a", "`x|y` и \\|"], ["b", ""]]);
  expect(t.align).toEqual(["left", "right"]);
  for (const c of t.rows.flat()) expect(s.slice(c.start, c.start + c.text.length)).toBe(c.text);
  expect(table("a | b\n--- | ---\n1 | 2").rows.map(r => r.map(c => c.text))).toEqual([["a", "b"], ["1", "2"]]);
});
