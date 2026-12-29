import { expect, test } from "bun:test";
import { number, order } from "../herdr/mods/kit/sheet.js";

const rows = [["Товар", "Цена", "Скидка"], ["Чай 10", "1 200,50 ₽", ""], ["Чай 9", "90", "5 %"], ["", "(15)", "10%"]];

test("numbers are read the way people write them", () => {
  expect(["1 200,50 ₽", "(15)", "10%", "−3", "1e3", "$7.5"].map(number)).toEqual([1200.5, -15, 10, -3, 1000, 7.5]);
  expect(["", "12 шт", "2026-01-02", "1.2.3"].every(s => Number.isNaN(number(s)))).toBe(true);
});
test("rows are sorted by numbers or by words, the empty ones last", () => {
  expect(order(rows, null)).toEqual([1, 2, 3]);
  expect(order(rows, { at: 1, down: false })).toEqual([3, 2, 1]);
  expect(order(rows, { at: 0, down: false })).toEqual([2, 1, 3]);
  expect(order(rows, { at: 0, down: true })).toEqual([1, 2, 3]);
  expect(order(rows, { at: 2, down: true })).toEqual([3, 2, 1]);
});
