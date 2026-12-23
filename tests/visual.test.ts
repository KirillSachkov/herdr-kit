import { expect, test } from "bun:test";
import { formula } from "../herdr/mods/kit/formula.js";
import { data, fewer, fill, graph, num, read, scale, scope, short, thin, val } from "../herdr/mods/kit/spec.js";
const calc = (s: string, v = {}) => formula(s)(Object.assign(Object.create(null), v));
const fence = (v: any) => "```visual\n" + (typeof v === "string" ? v : JSON.stringify(v)) + "\n```";

test("formulas count as people write them", () => {
  expect(calc("2 + 3 * 4 ^ 2 / 2")).toBe(26);
  expect(calc("-2 ^ 2")).toBe(-4);
  expect(calc("2 ^ 3 ^ 2")).toBe(512);
  expect(calc("a > 1 && !b ? max(a, 5) : 0", { a: 3, b: false })).toBe(5);
  expect(calc("plan == 'Про' ? 20 : 10", { plan: "Про" })).toBe(20);
  expect(calc("цена * 2", { цена: 4 })).toBe(8);
  expect(calc("1.5e3 % 7")).toBe(2);
});
test("a formula reaches nothing but its own names", () => {
  for (const s of ["constructor", "a.b", "toString()", "a[0]", "1 +", "alert(1)", "(1", "'x", "a = 1", "__proto__"]) expect(() => calc(s, { a: 1 })).toThrow();
  expect(() => formula("(".repeat(5000))).toThrow();
});
test("a block being written waits, a broken one says why", () => {
  expect(read("```visual\n{\"title\": \"Скорость\", \"body\": [").growing).toBe("Скорость");
  expect(read("```visual").growing).toBe("");
  expect(read(fence("{oops")).error).toContain("JSON");
  expect(read(fence({ body: [] })).error).toBeTruthy();
  expect(read(fence("[1, null]")).spec.body.every((b: any) => b.type === "fault")).toBe(true);
});
test("one block alone and a list are visuals too; a bad block doesn't spoil the rest", () => {
  expect(read(fence({ type: "chart", x: ["a"], series: [{ name: "s", values: [1] }] })).spec.body[0].type).toBe("chart");
  const { spec } = read(fence([{ type: "text", text: "ok" }, { type: "hologram" }, { type: "tabs", items: [{ title: "A", body: [{ type: "chart" }] }] }]));
  expect(spec.body.map((b: any) => b.type)).toEqual(["text", "fault", "tabs"]);
  expect(spec.body[2].items[0].body[0].type).toBe("fault");
  expect(new Set(spec.body.map((b: any) => b.id)).size).toBe(3);
});
test("inputs feed the names, names feed the values and the words", () => {
  const { spec } = read(fence({ inputs: [{ id: "n", label: "N", min: 0, max: 10, value: 4 }, { id: "k", options: ["a", "b"] }, { id: "on", value: true }], let: { twice: "= n * 2", more: "= twice + (on ? 1 : 0)" }, body: [{ type: "text", text: "x" }] }));
  const s = scope(spec, { n: 5 });
  expect([s.twice, s.more, s.k]).toEqual([10, 11, "a"]);
  expect(val("= more / 2", s)).toBe(5.5);
  expect(val("more", s)).toBe("more");
  expect(fill("Всего {more} и {twice * 1000}, но {unknown} и { a: 1 }", s)).toBe("Всего 11 и 10 000, но {unknown} и { a: 1 }");
});
test("a chart takes lists and formulas, holes stay holes", () => {
  const b = (v: any) => read(fence({ type: "chart", ...v })).spec.body[0], s = Object.assign(Object.create(null), { k: 3 });
  const d = data(b({ x: { from: 0, to: 4, step: 2 }, series: [{ name: "a", values: "= x * k + i" }, { name: "b", values: [1, null, "3"] }] }), s);
  expect(d.labels).toEqual(["0", "2", "4"]);
  expect(d.series.map((r: any) => r.values)).toEqual([[0, 7, 14], [1, null, 3]]);
  expect(data(b({ x: { from: 0, to: 1e9, step: 1 }, series: [{ values: "= x" }] }), s).labels.length).toBeLessThanOrEqual(400);
  expect(data(b({ x: { from: 0, to: 0.3, step: 0.1 }, series: [{ values: "= x" }] }), s).labels).toEqual(["0", "0,1", "0,2", "0,3"]);
  expect(b({ x: ["a"], series: [] }).type).toBe("fault");
});
test("a scale has round steps, and zero where bars stand on it", () => {
  expect(scale([3, 97]).ticks).toEqual([0, 20, 40, 60, 80, 100]);
  expect(scale([-4, 8], { zero: true }).lo).toBeLessThanOrEqual(-4);
  const near = scale([1001, 1009]);
  expect(near.lo).toBeGreaterThan(900);
  expect(scale([]).ticks.length).toBeGreaterThan(1);
  const flat = scale([5, 5]);
  expect(flat.hi).toBeGreaterThan(flat.lo);
  expect(scale([0.1, 0.3], { zero: true }).ticks.every((v: number) => String(v).length < 6)).toBe(true);
});
test("numbers read as numbers", () => {
  expect(num(1234567.8)).toBe("1 234 568");
  expect(num(12.345)).toBe("12,35");
  expect(num(0.01234)).toBe("0,0123");
  expect(num(-3, "%")).toBe("−3 %");
  expect(num(20, "$")).toBe("$20");
  expect(num(null)).toBe("–");
  expect(num("да")).toBe("да");
  expect([short(950), short(12_500), short(3_400_000)]).toEqual(["950", "12,5 тыс.", "3,4 млн"]);
});
test("labels that don't fit give way evenly", () => {
  expect(thin(["a", "b", "c"], 300)).toEqual([0, 1, 2]);
  const l = thin(Array.from({ length: 30 }, (_, i) => `день ${i}`), 300);
  expect(l.length).toBeLessThan(8);
  expect(l[0]).toBe(0);
});
test("a map goes in layers, circles don't stop it, nothing overlaps or sticks out", () => {
  const nodes = ["a", "b", "c", "d", "e"].map(id => ({ id, title: id })), g = graph(nodes, [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "a", to: "d" }, { from: "d", to: "e" }, { from: "a", to: "e" }], 700);
  const at = Object.fromEntries(g.boxes.map((b: any) => [b.id, b]));
  expect(at.a.x < at.b.x && at.b.x < at.c.x).toBe(true);
  expect(g.lines.length).toBe(6);
  for (const width of [320, 700]) for (const n of [1, 6, 24]) {
    const many = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, title: "x" })), g = graph(many, many.slice(1).map((m, i) => ({ from: `n${i >> 2}`, to: m.id })), width);
    for (const [i, p] of g.boxes.entries()) {
      expect(p.x >= -0.5 && p.x + p.w <= width + 0.5 && p.y >= 0 && p.y + p.h <= g.h + 0.5).toBe(true);
      for (const q of g.boxes.slice(i + 1)) expect(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y).toBe(true);
    }
  }
});
test("a long line gets shorter and keeps its peaks, ends and holes", () => {
  const l = Array.from({ length: 400 }, (_, x) => x >= 200 && x < 220 ? null : { x, y: x === 137 ? 99 : x % 7 }), f = fewer(l, 100);
  expect(f.length).toBeLessThan(125);
  expect(f.some((p: any) => p?.y === 99) && f.includes(null)).toBe(true);
  expect([f[0].x, f.at(-1).x]).toEqual([0, 399]);
  const xs = f.filter(Boolean).map((p: any) => p.x);
  expect(xs).toEqual([...xs].sort((a, b) => a - b));
  expect(fewer(l.slice(0, 50), 100).length).toBe(50);
});
test("a block without formulas is known to stay the same", () => {
  const { spec } = read(fence([{ type: "share", items: [{ label: "a", value: 1 }] }, { type: "share", items: [{ label: "a", value: "= n" }] }, { type: "text", text: "всего {n}" }, { type: "tabs", items: [{ title: "A", body: [{ type: "text", text: "{n + 1}" }] }] }]));
  expect(spec.body.map((b: any) => b.fixed)).toEqual([true, false, false, false]);
});
