import { expect, test } from "bun:test";
import { extendWord, Selections, wordRows } from "../herdr/mods/kit/selection.js";
const index = new Map([["question", 0], ["answer", 1]]);

test("double-click drag keeps the word when crossing paragraphs in either direction", () => {
  const source = "🛍️ Выбрать товар в магазине.\n\n> Затем оформить заказ.";
  const rows = wordRows(source), first = rows[0].words[1], last = rows[1].words[1];
  expect(first.start).toBe(source.indexOf("Выбрать"));
  const span = { start: first.start, end: last.end, text: "Выбрать товар в магазине.\n\nЗатем оформить" };
  expect(extendWord(first, last, rows)).toEqual(span);
  expect(extendWord(last, first, rows)).toEqual(span);
  expect(extendWord(first, first, rows).text).toBe("Выбрать");
});

test("word targets keep source offsets while copying the link label, hard break and visible punctuation", () => {
  const source = "See **prices**, [the shop](https://shop.example/path) and [`src/app.js`](</shop/src/app.js>).  \nCosts \\$5.\n\n[shop]: https://shop.example";
  const rows = wordRows(source), words = rows.flatMap(r => r.words);
  for (const w of words) expect(source.slice(w.start, w.end)).toBe(w.text);
  expect(extendWord(words[0], words.at(-1), rows).text).toBe("See prices, the shop and src/app.js.\nCosts $5.");
});

test("a second selection replaces the last copy, including when a late clear comes from another view", () => {
  const selections = new Selections(), text = "one two three", range = { start: 4, end: 7 };
  selections.begin("a", { click_count: 2, position: { x: 1, y: 1 } });
  selections.report("a", "answer", { text: "two", range }, text);
  const a = selections.parts.get("a");
  Object.assign(a, extendWord(range, a.rows[0].words[2], a.rows));
  selections.release("a");
  expect(a.rows).toBeNull();
  expect(selections.copy(index)).toBe("two three");
  expect(selections.message("answer")).toBe("two three");
  expect(selections.message("question")).toBe("");
  selections.begin("b", { click_count: 1 });
  selections.report("b", "question", { text: "one" }, text);
  selections.report("a", "answer", null, text);
  expect(selections.message("answer")).toBe("");
  expect(selections.copy(index)).toBe("one");
  selections.report("c", "answer", { text: "three" }, text);
  expect(selections.copy(index)).toBe("one\n\nthree");
  selections.clear();
  expect(selections.message("question")).toBe("");
  expect(selections.copy(index)).toBe("");
});

test("a release before the selection arrives leaves the native word alone", () => {
  const selections = new Selections();
  selections.begin("a", { click_count: 2, position: { x: 2, y: 3 } });
  selections.release("a");
  selections.report("a", "answer", { text: "one", range: { start: 0, end: 3 } }, "one two");
  expect(selections.parts.get("a").rows).toBeUndefined();
  expect(selections.copy(index)).toBe("one");
  selections.report("a", "answer", null, "");
  expect(selections.copy(index)).toBe("");
});
