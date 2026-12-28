import { expect, test } from "bun:test";
import { again, born, letGo, sweep, tell } from "../herdr/mods/kit/seats.js";
import { Whole } from "../herdr/mods/kit/whole.js";

/** Herdr as far as views go: `new` only puts a view in a queue, a call cut short takes the queue with it, and a handle of a view that isn't there throws. */
function herdr() {
  const queue: any[] = [], live = new Set();
  const refuse = (v: any) => { if (!live.has(v) && !queue.includes(v)) throw new Error("this Entity has been released"); };
  return {
    live,
    make(seat: any) { const v = { seat, set_props() { refuse(v); }, release() { refuse(v); live.delete(v); } }; queue.push(v); return v; },
    done() { for (const v of queue.splice(0)) { live.add(v); v.seat.visuals = new Map(); } },
    cut() { queue.length = 0; },
  };
}
const row = (seats: Map<string, any>, h: ReturnType<typeof herdr>, key: string) => { const s: any = { key }; s.view = h.make(s); seats.set(key, s); return s; };

test("a turn whose view Herdr never made gives up its seat, the others keep theirs", () => {
  const h = herdr(), seats = new Map();
  const there = row(seats, h, "a"); h.done();
  const lost = row(seats, h, "b"); h.cut();
  expect(born(there)).toBe(true);
  expect(born(lost)).toBe(false);
  expect(sweep(seats)).toBe(1);
  expect([...seats.keys()]).toEqual(["a"]);
  // What a turn put off must not draw for a view that isn't there.
  expect(lost.over).toBe(true);
  const back = row(seats, h, "b"); h.done();
  expect(born(back)).toBe(true);
  expect(sweep(seats)).toBe(0);
});

test("a view still in the queue is not lost: two passes in one call make it once", () => {
  const h = herdr(), seats = new Map();
  const s = row(seats, h, "a");
  expect(sweep(seats)).toBe(0);
  expect(seats.get("a")).toBe(s);
  h.done();
  expect(h.live.size).toBe(1);
});

test("news for a view that is gone frees the seat instead of stopping the chat", () => {
  const h = herdr(), seats = new Map();
  const s = row(seats, h, "a"); h.done();
  expect(tell(seats, s)).toBe(true);
  h.live.clear();
  expect(tell(seats, s)).toBe(false);
  expect(seats.size).toBe(0);
});

test("letting go of a view that isn't there is no error: another chat still opens", () => {
  const h = herdr(), seats = new Map();
  const s = row(seats, h, "a"); h.cut();
  expect(() => letGo(s.view)).not.toThrow();
});

test("a view that never gets made is asked for ever more rarely", () => {
  expect(again(0)).toBe(1);
  const waits = [1, 2, 3, 4].map(again);
  expect(waits).toEqual([...waits].sort((a, b) => a - b));
  expect(again(1)).toBeLessThan(100);
  expect(again(500)).toBe(1000);
});

test("work that was cut is undone from the next call, the inner first, and once", () => {
  const w = new Whole(), said: string[] = [];
  // What the next call would do, done while the work still stands in the middle: that is where a cut leaves it.
  w.run(() => w.run(() => { expect(w.mend()).toBe(true); }, () => said.push("inner")), () => said.push("outer"));
  expect(said).toEqual(["inner", "outer"]);
  expect(w.mend()).toBe(false);
});

test("work that ended is left alone, also when it failed", () => {
  const w = new Whole(), said: string[] = [];
  expect(w.run(() => 7, () => said.push("a"))).toBe(7);
  expect(() => w.run(() => { throw new Error("no"); }, () => said.push("b"))).toThrow("no");
  expect(w.mend()).toBe(false);
  expect(said).toEqual([]);
});
