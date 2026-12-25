// What an agent asks to draw: a ```visual block, checked and turned into numbers and places. Pure: the drawing is in visual.js and plot.js.
import { formula } from "./formula.js";
import { grouped, point, T } from "./lang.js";

/** The first line of such a block. */
export const VISUAL = /^\s*(`{3,}|~{3,})\s*visual\b/;
const SERIES = 8, POINTS = 400;
const SIZE = 100_000, BLOCKS = 80, DEPTH = 5;

// Reading

const list = v => Array.isArray(v) ? v : [], words = v => v === undefined || v === null ? "" : String(v), isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const need = (ok, text) => { if (!ok) throw new Error(text); };
const some = (v, max, name) => { need(list(v).length, T`the list ${name} is empty`); return v.slice(0, max); };
const KINDS = {
  text: b => ({ text: words(b.text) }),
  stats: b => ({ items: some(b.items, 8, "items").filter(isObj) }),
  chart: b => {
    const kind = ["line", "area", "bar", "rows", "scatter"].includes(b.kind) ? b.kind : "line", series = some(b.series, SERIES, "series").map((s, n) => ({ ...s, n, name: words(s.name) }));
    for (const s of series) need(Array.isArray(s.values) || typeof s.values === "string" && s.values.trim().startsWith("="), T("a series has no values"));
    need(kind === "scatter" || list(b.x).length || isObj(b.x), T("the chart has no x"));
    return { kind, series, x: b.x, unit: words(b.unit), stack: Boolean(b.stack), lines: list(b.lines).slice(0, 4).filter(isObj), height: Math.min(360, Math.max(120, Number(b.height) || 200)), names: { x: words(b.xname), y: words(b.yname) } };
  },
  share: b => ({ items: some(b.items, 40, "items").filter(isObj), unit: words(b.unit) }),
  heat: b => ({ x: some(b.x, 60, "x").map(words), y: some(b.y, 40, "y").map(words), values: some(b.values, 40, "values").map(list), unit: words(b.unit) }),
  spans: b => ({ items: some(b.items, 40, "items").filter(isObj), unit: words(b.unit) }),
  table: b => ({ columns: some(b.columns, 12, "columns").map(c => isObj(c) ? { ...c, name: words(c.name) } : { name: words(c) }), rows: list(b.rows).slice(0, 300).map(list) }),
  steps: b => ({ items: some(b.items, 40, "items").map(x => isObj(x) ? x : { title: words(x) }) }),
  flow: b => {
    const nodes = some(b.nodes, 40, "nodes").map(x => isObj(x) ? { ...x, id: words(x.id ?? x.title), title: words(x.title ?? x.id) } : { id: words(x), title: words(x) }), ids = new Set(nodes.map(x => x.id));
    need(ids.size === nodes.length, T("an id repeats in nodes"));
    const edges = list(b.edges).slice(0, 120).map(e => Array.isArray(e) ? { from: words(e[0]), to: words(e[1]), label: words(e[2]) } : { from: words(e?.from), to: words(e?.to), label: words(e?.label) });
    for (const e of edges) need(ids.has(e.from) && ids.has(e.to), T`edges name a node that isn't there: "${ids.has(e.from) ? e.to : e.from}"`);
    return { nodes, edges };
  },
  cards: b => ({ items: some(b.items, 8, "items").filter(isObj).map(x => ({ ...x, title: words(x.title), text: words(x.text), good: list(x.good).map(words), bad: list(x.bad).map(words) })) }),
  ask: b => ({ items: some(b.items, 8, "items").map(x => isObj(x) ? { label: words(x.label ?? x.text), text: words(x.text ?? x.label) } : { label: words(x), text: words(x) }) }),
  tabs: (b, inside) => ({ items: some(b.items, 8, "items").filter(isObj).map((x, n) => ({ title: words(x.title), body: inside(x.body, n) })) }),
  columns: (b, inside) => ({ items: some(b.items, 4, "items").map((x, n) => ({ body: inside(Array.isArray(x) ? x : isObj(x) && x.body ? x.body : [x], n) })) }),
};
/** `fixed`: nothing in the block follows what the person sets. */
function body(v, path, count) {
  need(path.length < DEPTH * 2, T("nested too deep"));
  return list(v).map((b, n) => {
    const id = `${path}${n}`;
    need(++count.n <= BLOCKS, T("too many blocks"));
    try {
      need(isObj(b), T("a block must be an object"));
      need(Object.hasOwn(KINDS, words(b.type)), b.type ? T("there is no such kind of block") : T("the block has no type"));
      return { ...KINDS[b.type](b, (v, m) => body(v, `${id}-${m}.`, count)), id, type: b.type, title: words(b.title), if: b.if, fixed: !/"\s*=|\{[^{}":]+\}/.test(JSON.stringify(b)) };
    } catch (e) { return { id, type: "fault", text: `${isObj(b) ? words(b.type) : T("block")}: ${e.message}` }; }
  });
}
function inputs(v) {
  return list(v).slice(0, 8).filter(x => isObj(x) && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(words(x.id))).map(x => {
    const same = { id: x.id, label: words(x.label ?? x.id), unit: words(x.unit) };
    if (list(x.options).length) { const o = x.options.slice(0, 8).map(words); return { ...same, kind: "choice", options: o, value: o.includes(words(x.value)) ? words(x.value) : o[0] }; }
    if (typeof x.value === "boolean") return { ...same, kind: "switch", value: x.value };
    const min = Number(x.min ?? 0), max = Math.max(min + 1e-9, Number(x.max ?? 100)), step = Number(x.step) > 0 ? Number(x.step) : (max - min) % 1 === 0 && max - min >= 10 ? 1 : (max - min) / 100;
    need([min, max].every(Number.isFinite), T`slider ${x.id}: wrong min and max`);
    return { ...same, kind: "slider", min, max, step, value: Math.min(max, Math.max(min, Number(x.value ?? min) || 0)) };
  });
}

const seen = new Map();
/** A block with its fences: { spec }, { error } or, while it's still being written, { growing: its title }. */
export function read(source) {
  const l = source.trimEnd().split("\n");
  if (l.length < 2 || !/^\s*(`{3,}|~{3,})\s*$/.test(l.at(-1))) return { growing: /"title"\s*:\s*"([^"\\]*)"/.exec(source)?.[1] ?? "" };
  const was = seen.get(source);
  if (was) return was;
  const made = check(l.slice(1, -1).join("\n"));
  if (seen.size > 60) seen.clear();
  seen.set(source, made);
  return made;
}
function check(text) {
  if (text.length > SIZE) return { error: T("the block is too big") };
  let v;
  try { v = JSON.parse(text); } catch (e) { return { error: T`this isn't JSON: ${e.message}` }; }
  try {
    const whole = Array.isArray(v) ? { body: v } : isObj(v) ? v.type ? { inputs: v.inputs, let: v.let, body: [v] } : v : {}, made = body(whole.body, "", { n: 0 });
    need(made.length, T("there are no blocks in body"));
    return { spec: { title: words(whole.title), inputs: inputs(whole.inputs), let: isObj(whole.let) ? Object.entries(whole.let).slice(0, 60) : [], body: made } };
  } catch (e) { return { error: e.message }; }
}

// Counting

/** "= formula" is counted, everything else is what it is. */
export const val = (v, s) => typeof v === "string" && v.trimStart().startsWith("=") ? formula(v.trimStart().slice(1))(s) : v;
/** The same as a number, or null: a hole in the data. */
export function figure(v, s) { const x = val(v, s); if (x === null || x === undefined || x === "") return null; const n = Number(x); return Number.isFinite(n) ? n : null; }
/** All names: what the person set, then what is counted from it, in the order written. */
export function scope(spec, values) {
  const s = Object.create(null);
  for (const i of spec.inputs) s[i.id] = values[i.id] ?? i.value;
  for (const [k, v] of spec.let) s[k] = val(v, s);
  return s;
}
/** Words with {names} and {formulas} in them. What isn't one stays as written. */
export const fill = (text, s) => text.includes("{") ? text.replace(/\{([^{}\n]{1,200})\}/g, (all, f) => { try { return num(formula(f)(s)); } catch { return all; } }) : text;

const clean = v => Number(v.toPrecision(12));
/** The numbers of a chart: { labels, at: places from 0 to 1, series: [{ name, n, values }] }. */
export function data(b, s) {
  let xs;
  if (Array.isArray(b.x)) xs = b.x.slice(0, POINTS).map(v => val(v, s));
  else {
    const from = figure(b.x.from ?? 0, s) ?? 0, to = figure(b.x.to ?? 10, s) ?? 0, step = Math.max(Math.abs(figure(b.x.step ?? (to - from) / 50, s) ?? 1), Math.abs(to - from) / (POINTS - 1)) || 1;
    xs = Array.from({ length: Math.min(POINTS, Math.floor(Math.abs(to - from) / step + 1e-9) + 1) }, (_, i) => clean(from + Math.sign(to - from) * i * step));
  }
  const own = Object.assign(Object.create(null), s), unit = isObj(b.x) ? words(b.x.unit) : "", even = xs.some(x => typeof x !== "number") || xs.some((x, i) => i && x <= xs[i - 1]), a = xs[0], z = xs.at(-1);
  return {
    labels: xs.map(x => typeof x === "number" && !Array.isArray(b.x) ? num(x, unit) : words(x)),
    at: xs.map((x, i) => xs.length < 2 ? 0.5 : even ? i / (xs.length - 1) : (x - a) / (z - a)),
    series: b.series.map(r => ({ name: r.name, n: r.n, values: xs.map((x, i) => { if (Array.isArray(r.values)) return figure(r.values[i], s); own.x = typeof x === "number" ? x : i; own.i = i; return figure(r.values, own); }) })),
  };
}
/** Points of a scatter: { x, y, label, n: its series }. */
export const dots = (b, s) => b.series.flatMap(r => list(r.values).slice(0, POINTS).flatMap(p => { const x = figure(p?.[0] ?? p?.x, s), y = figure(p?.[1] ?? p?.y, s); return x === null || y === null ? [] : [{ x, y, label: words(p[2] ?? p.label), n: r.n }]; }));

/** A line of many points with fewer of them: of each stretch its lowest and its highest stay, so no peak is lost. A hole stays a hole. */
export function fewer(points, max) {
  if (points.length <= max) return points;
  const size = Math.ceil(points.length / (max / 2)), out = [];
  for (let i = 0; i < points.length; i += size) {
    const part = points.slice(i, i + size), real = part.filter(Boolean);
    if (!real.length) { out.push(null); continue; }
    if (!part[0] && i) out.push(null);
    const lo = real.reduce((a, b) => b.y < a.y ? b : a), hi = real.reduce((a, b) => b.y > a.y ? b : a);
    out.push(...(i === 0 && real[0] !== lo && real[0] !== hi ? [real[0]] : []), ...(lo === hi ? [lo] : lo.x < hi.x ? [lo, hi] : [hi, lo]));
    if (part.at(-1) === null) out.push(null);
  }
  const end = points.at(-1);
  if (end && out.at(-1) !== end) out.push(end);
  return out;
}

/** Round marks around the values. `zero`: things stand on it; lines come down to it only when it's near anyway. */
export function scale(values, { zero = false, marks = 5 } = {}) {
  let lo = Math.min(...values), hi = Math.max(...values);
  if (!values.length) { lo = 0; hi = 1; }
  if (zero || lo > 0 && lo < hi * 0.5) lo = Math.min(0, lo);
  if (zero || hi < 0 && hi > lo * 0.5) hi = Math.max(0, hi);
  if (hi - lo < Math.abs(hi) * 1e-9 || hi === lo) { const d = Math.abs(hi) * 0.1 || 1; hi += d; if (!zero) lo -= d; }
  const raw = (hi - lo) / marks, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find(k => k * p >= raw * 0.999) * p, a = Math.floor(lo / step + 1e-9), z = Math.ceil(hi / step - 1e-9);
  const ticks = Array.from({ length: z - a + 1 }, (_, i) => clean((a + i) * step));
  return { lo: ticks[0], hi: ticks.at(-1), ticks };
}
/** Which of the labels under a chart are written, so that they don't touch. */
export function thin(labels, width) {
  const long = Math.max(...labels.map(l => l.length)) * 6.6 + 14, fit = Math.max(1, Math.floor(width / long)), every = Math.ceil(labels.length / fit);
  return labels.map((_, i) => i).filter(i => i % every === 0);
}

const digits = (v, n) => { const [a, b] = v.toFixed(n).split("."), f = b?.replace(/0+$/, ""); return grouped(a) + (f ? point() + f : ""); };
const withUnit = (text, unit) => !unit ? text : unit === "$" || unit === "€" || unit === "£" ? text.replace(/^−?/, m => m + unit) : `${text} ${unit}`;
/** A value as people read it: 1,234.5. Words stay words. */
export function num(v, unit = "") {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v === "boolean") return v ? T("yes") : T("no");
  if (typeof v !== "number") return String(v);
  if (!Number.isFinite(v)) return "–";
  const a = Math.abs(v);
  return withUnit(signed(v, a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 || a === 0 ? 2 : Math.min(8, 2 - Math.floor(Math.log10(a)))), unit);
}
function signed(v, n) { const text = digits(Math.abs(v), n); return v < 0 && /[1-9]/.test(text) ? `−${text}` : text; }
/** The same, short: for the marks of a scale. */
export function short(v, unit = "") {
  const a = Math.abs(v), k = a >= 1e9 ? [1e9, T("B##billion")] : a >= 1e6 ? [1e6, T("M##million")] : a >= 1e4 ? [1e3, T("K##thousand")] : null;
  return k ? withUnit(signed(v / k[0], 1) + k[1], unit) : num(v, unit);
}

// A map of parts and links

const BOX = 46, THIN = 14;
/** Places in layers along the links: { boxes: [{ id, x, y, w, h }], lines: [{ from, to, label, points }], w, h, across }. */
export function graph(nodes, edges, width) {
  const next = new Map(nodes.map(n => [n.id, []])), level = new Map(), state = new Map();
  for (const e of edges) if (e.from !== e.to) next.get(e.from).push(e);
  // Links that close a circle go backwards; the rest say what comes after what.
  const back = new Set(), order = [];
  const visit = id => { state.set(id, 1); for (const e of next.get(id)) { const s = state.get(e.to); if (s === 1) back.add(e); else if (!s) visit(e.to); } state.set(id, 2); order.unshift(id); };
  for (const n of nodes) if (!state.get(n.id)) visit(n.id);
  for (const id of order) { const l = level.get(id) ?? 0; level.set(id, l); for (const e of next.get(id)) if (!back.has(e)) level.set(e.to, Math.max(level.get(e.to) ?? 0, l + 1)); }
  const depth = Math.max(...level.values()) + 1, layers = Array.from({ length: depth }, () => []);
  for (const n of nodes) layers[level.get(n.id)].push({ id: n.id });
  // A long link holds a narrow place in every layer it passes, so it goes between the boxes.
  const ways = edges.filter(e => e.from !== e.to).map(e => {
    const [a, z] = back.has(e) ? [e.to, e.from] : [e.from, e.to], way = [a];
    for (let l = level.get(a) + 1; l < level.get(z); l++) { const id = `\0${layers[l].length}-${l}`; layers[l].push({ id, thin: true }); way.push(id); }
    way.push(z);
    return { e, way: back.has(e) ? way.reverse() : way };
  });
  const near = new Map();
  for (const { way } of ways) for (let i = 1; i < way.length; i++) for (const [a, b] of [[way[i - 1], way[i]], [way[i], way[i - 1]]]) near.set(a, [...near.get(a) ?? [], b]);
  const place = new Map(), number = l => l.forEach((n, i) => place.set(n.id, (i + 0.5) / l.length));
  layers.forEach(number);
  for (let round = 0; round < 4; round++) for (const l of round % 2 ? [...layers].reverse() : layers) {
    const mid = new Map(l.map(n => { const m = near.get(n.id) ?? []; return [n.id, m.length ? m.reduce((s, x) => s + place.get(x), 0) / m.length : place.get(n.id)]; }));
    l.sort((a, b) => mid.get(a.id) - mid.get(b.id)); number(l);
  }
  // Across when the layers fit side by side, else downwards; a layer too wide for that goes on in the next row.
  const room = Math.min(110, Math.max(44, ...edges.map(e => (e.label?.length ?? 0) * 6.6 + 20))), across = depth === 1 ? false : (width - (depth - 1) * room) / depth >= 118, at = new Map(), boxes = [];
  let h = 0;
  if (across) {
    const w = Math.min(190, (width - (depth - 1) * room) / depth), gap = depth > 1 ? Math.min(Math.max(90, room), (width - w * depth) / (depth - 1)) : 0, tall = layers.map(l => l.reduce((s, n) => s + (n.thin ? THIN : BOX) + 14, -14));
    h = Math.max(...tall);
    layers.forEach((l, i) => { let y = (h - tall[i]) / 2; const x = i * (w + gap); for (const n of l) { const k = n.thin ? THIN : BOX; at.set(n.id, { id: n.id, x, y, w, h: k }); if (!n.thin) boxes.push(at.get(n.id)); y += k + 14; } });
  } else {
    const fit = Math.max(1, Math.floor((width + 14) / (118 + 14)));
    let y = 0;
    for (const l of layers) {
      const real = l.filter(n => !n.thin), thinOnes = l.filter(n => n.thin), rows = real.length <= fit ? [l] : Array.from({ length: Math.ceil(real.length / fit) }, (_, i) => [...real.slice(i * fit, i * fit + fit), ...(i ? [] : thinOnes)]);
      for (const r of rows) {
        const slim = r.filter(n => n.thin).length, k = r.length - slim, slimW = Math.min(THIN, slim ? width * 0.2 / slim : 0), w = k ? Math.min(190, (width - slim * slimW - (r.length - 1) * 14) / k) : 0;
        let x = (width - k * w - slim * slimW - (r.length - 1) * 14) / 2;
        for (const n of r) { const m = n.thin ? slimW : w; at.set(n.id, { id: n.id, x, y, w: m, h: BOX }); if (!n.thin) boxes.push(at.get(n.id)); x += m + 14; }
        y += BOX + (r === rows.at(-1) ? 44 : 14);
      }
    }
    h = y - 44;
  }
  const lines = ways.map(({ e, way }) => {
    const points = way.map(id => at.get(id)), turned = back.has(e);
    const out = (b, end) => across ? { x: end !== turned ? b.x + b.w : b.x, y: b.y + b.h / 2 } : { x: b.x + b.w / 2, y: end !== turned ? b.y + b.h : b.y };
    return { from: e.from, to: e.to, label: e.label, points: points.flatMap((b, i) => i === 0 ? [out(b, true)] : i === points.length - 1 ? [out(b, false)] : across ? [{ x: turned ? b.x + b.w : b.x, y: b.y + b.h / 2 }, { x: turned ? b.x : b.x + b.w, y: b.y + b.h / 2 }] : [{ x: b.x + b.w / 2, y: turned ? b.y + b.h : b.y }, { x: b.x + b.w / 2, y: turned ? b.y : b.y + b.h }]) };
  });
  return { boxes, lines, w: width, h, across };
}
