// What moves and what stays, without a window: elements are stubs that remember what was put on them.
import { expect, mock, test } from "bun:test";

const el = () => { const set: any = {}, kids: any[] = []; const p: any = new Proxy({}, { get: (_t, k) => k === "set" ? set : k === "kids" ? kids : k === "when" ? (on: boolean, f: any) => { if (on) f(p); return p; } : k === "child" ? (x: any) => { kids.push(x); return p; } : (...a: any[]) => { set[k as string] = a[0]; return p; } }); return p; };
mock.module("gpui-kit", () => ({ div: el }));
mock.module("gpui-base", () => ({ h_flex: el, v_flex: el }));
mock.module("herdr", () => ({ keys: () => [], exec: async () => "", window: () => null, settings: () => ({}) }));
const { Motion } = await import("../herdr/mods/kit/motion.js");

/** Runs what was put off, up to `ms` later. */
function stage() {
  let now = 0; const waits: { at: number; go: () => void }[] = [];
  const cx = { sleep: (ms: number) => new Promise<void>(go => waits.push({ at: now + ms, go })), spawn: (f: any) => { f(cx); }, notify() {} };
  const m: any = new Motion();
  return { m, draw: (f: () => any) => { m.begin(cx, false); return f(); }, async pass(ms: number) { now += ms; for (const w of waits.splice(0)) w.at <= now ? w.go() : waits.push(w); for (let i = 0; i < 5; i++) await Promise.resolve(); } };
}
const settle = async (s: any, f: () => any) => { for (let i = 0; i < 4; i++) { s.draw(f); await s.pass(400); } };

test("a place folds away with what stood there last, then it's empty", async () => {
  const s = stage(), seen: string[] = [], slot = (x: any) => () => s.m.slot("ask", x, (v: any) => { seen.push(v); return el(); });
  expect(s.draw(slot(null))).toBeNull();
  await settle(s, slot("first"));
  s.m.sizes.set("ask", 100); seen.length = 0;
  expect(s.draw(slot(null))).not.toBeNull();
  expect(seen).toEqual(["first"]);
  await settle(s, slot(null));
  expect(s.draw(slot(null))).toBeNull();
});

test("a row that left folds away where it stood", async () => {
  const s = stage(), drawn: string[] = [], rows = (...ids: string[]) => () => { drawn.length = 0; return s.m.rows("tray", ids.map(id => [id, () => { drawn.push(id); return el(); }])); };
  await settle(s, rows("a", "b", "c"));
  for (const id of ["a", "b", "c"]) s.m.sizes.set(`tray-${id}`, 34);
  expect(s.draw(rows("a", "c")).length).toBe(3);
  expect(drawn).toEqual(["a", "b", "c"]);
  await settle(s, rows("a", "c"));
  expect(s.draw(rows("a", "c")).length).toBe(2);
});
