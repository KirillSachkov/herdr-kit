import { expect, test } from "bun:test";
import { matching, prefix, preview, prompts, snippet } from "../herdr/mods/kit/prompts.js";

test("the rail skips thread cards and previews only the reply to its prompt", () => {
  const items = [
    { id: "1", kind: "user", text: "First\n  request" },
    { id: "2", kind: "text", text: "Progress" },
    { id: "3", kind: "tool" },
    { id: "4", kind: "text", text: "Result" },
    { id: "5", kind: "user", files: [{ name: "test.png" }] },
    { id: "6", kind: "user", text: '<thread kind="report">\nUpdate\n</thread>' },
    { id: "7", kind: "text", text: "Later" },
  ];
  const index = new Map(items.map((i, n) => [i.id, n]));
  const older = prefix({ items: [{ id: "0", text: "First", reply: "Earlier", back: 9 }, { id: "1", back: 5 }], last: "5" }, index);
  expect(older[0].back + items.length).toBe(11);
  const list = prompts(items, older);
  expect(list.map(i => i.text)).toEqual(["First", "First request", "test.png"]);
  expect(list.map(i => preview({ items, index }, i))).toEqual(["Earlier", "Result", ""]);
  expect(matching(list, " FIRST ").length).toBe(2);
  expect(snippet("a".repeat(90) + " Cart", "cart", 40)).toBe("…" + "a".repeat(12) + " Cart");
  expect(prefix({ last: "gone", items: older }, index)).toEqual([]);
});
