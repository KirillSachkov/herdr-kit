import { expect, test } from "bun:test";
import { columns, number, order, turn } from "../herdr/mods/kit/sheet.js";
import { fullOf, place, within } from "../herdr/mods/kit/talk.js";

const rows = [["Товар", "Цена", "Скидка"], ["Чай 10", "1 200,50 ₽", ""], ["Чай 9", "90", "5 %"], ["", "(15)", "10%"]];

test("numbers are read the way people write them", () => {
  expect(["1 200,50 ₽", "(15)", "10%", "−3", "1e3", "$7.5"].map(number)).toEqual([1200.5, -15, 10, -3, 1000, 7.5]);
  expect(["", "12 шт", "2026-01-02", "1.2.3"].every(s => Number.isNaN(number(s)))).toBe(true);
});
test("a column knows whether it is numbers and how wide it is", () => {
  const c = columns([...rows, ["x".repeat(200), "1", ""]]);
  expect(c.map(x => x.num)).toEqual([false, true, true]);
  expect([c[0].w, c[1].w > 90]).toEqual([340, true]);
  expect(columns([["a"], ["1", "2"]]).length).toBe(2);
});
test("rows are sorted by numbers or by words, the empty ones last", () => {
  expect(order(rows, null)).toEqual([1, 2, 3]);
  expect(order(rows, { at: 1, down: false })).toEqual([3, 2, 1]);
  expect(order(rows, { at: 0, down: false })).toEqual([2, 1, 3]);
  expect(order(rows, { at: 0, down: true })).toEqual([1, 2, 3]);
  expect(order(rows, { at: 2, down: true })).toEqual([3, 2, 1]);
});
test("words go as in a dictionary, numbers in them by size", () => {
  const l = [["имя"], ["файл 10"], ["Ель"], ["файл 9"], ["ёж"], ["ежи"], ["яма"], ["Арбуз"], ["файл"]];
  expect(order(l, { at: 0, down: false }).map(i => l[i][0])).toEqual(["Арбуз", "ёж", "ежи", "Ель", "файл", "файл 9", "файл 10", "яма"]);
});
test("a press on a column sorts it up, down and not at all", () => {
  const a = turn(null, 1), b = turn(a, 1);
  expect([a, b, turn(b, 1), turn(b, 2)]).toEqual([{ at: 1, down: false }, { at: 1, down: true }, null, { at: 2, down: false }]);
});
test("a file from elsewhere is known by its whole path", () => {
  expect([within("/r", "/r/a/b"), within("/r", "/rest/b"), fullOf("/r", "a/b"), fullOf("/r", "/x/b")]).toEqual(["a/b", "/rest/b", "/r/a/b", "/x/b"]);
  expect([place("a.md#part"), place("a.js:5-12"), place("file://localhost/x%20y")]).toEqual([{ path: "a.md", line: null }, { path: "a.js", line: 5 }, { path: "/x y", line: null }]);
});
