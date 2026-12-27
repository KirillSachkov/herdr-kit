import { expect, test } from "bun:test";
import { arc, matching, prefix, preview, prompts, snippet, ticks } from "../herdr/mods/kit/prompts.js";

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

test("bounded ticks keep both ends and the reader, then travel one by one", () => {
  const all = Array.from({ length: 300 }, (_, id) => ({ id }));
  const shown = ticks(all, 800, 115);
  expect(shown.length).toBe(20);
  expect(shown[0].id).toBe(0);
  expect(shown.at(-1).id).toBe(299);
  expect(shown).toContain(all[115]);
  expect(ticks(all, 800, 116, 5)[4]).toBe(all[115]);
  expect(ticks(all, 800, 0, 5)[4]).toBeUndefined();
  expect(ticks(all, 100, 8).length).toBe(6);
  expect(shown.reduce((sum, _, n) => sum + arc(n, shown.length).height, 0)).toBeCloseTo(220);
});
