import { expect, test } from "bun:test";

test("what an older build kept is taken over, with a place for all that is new", async () => {
  const topics = new Map([["chats", []]]);
  (globalThis as any)[Symbol.for("herdr-kit.known")] = { topics, chats: null };
  const { known } = await import("../herdr/mods/kit/known.js?older" as string);
  expect(known().topics).toBe(topics);
  expect(known().ended.has("x")).toBe(false);
  expect(known().diffs.size).toBe(0);
});
