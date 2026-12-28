// One visual in an answer: charts, sliders, tabs, maps. A view of its own, so a pointer over it or a slider redraws only it.
import { div, View } from "gpui-kit";
import { h_flex, Slider, SliderIndicator, SliderState, SliderThumb, SliderTrack, v_flex } from "gpui-base";
import { theme } from "herdr";
import { action } from "./comments.js";
import { T } from "./lang.js";
import { FADE, MOVE } from "./motion.js";
import { area, cells, circles, columns, hue, line, links } from "./plot.js";
import { face } from "./font.js";
import { cell, prose } from "./prose.js";
import { data, dots, fewer, figure, fill, graph, num, read, scale, scope, short, thin, val } from "./spec.js";
import { copyButton, icon, iconButton } from "./ui.js";

/** `BUDGET`: points of all lines of a chart together. Building a path takes time, and Herdr stops a drawing that takes too long. */
const ROWS = 12, AXIS = 20, BUDGET = 640;
/** Milliseconds a drawing may spend on new shapes. */
const TIME = 6;
const STATE = { done: "ansi2", now: "working", bad: "blocked", todo: "dim" };
const sum = l => l.reduce((a, b) => a + b, 0), md = v => String(v ?? "").replaceAll("|", "\\|");
const asTable = (columns, rows) => [columns, columns.map(() => "---"), ...rows].map(r => `| ${r.map(md).join(" | ")} |`).join("\n");

/** props: { key, source, width, host, kept, hold }. `host`: { go(url), say(text), still(), engine }; `kept`: what the person set, it outlives the view; `hold`: gets `free`, for what has to be let go of, and last `made`: by it the turn knows the view is there. */
export class Visual extends View {
  init(props, cx) { this.cx = cx; this.sliders = new Map(); this.made = new Map(); this.firm = new Map(); this.past = new Map(); props.hold.waits = () => this.waits; props.hold.free = () => { for (const s of this.sliders.values()) s.release(); this.sliders.clear(); }; this.take(props); props.hold.made = true; }
  update(props) { this.take(props); }
  take({ key, source, width, host, kept }) {
    Object.assign(this, { key, width, host, kept });
    kept.set ??= {}; kept.on ??= {};
    this.over = null; this.made.clear(); this.firm.clear(); this.past.clear();
    if (this.source === source) return;
    this.source = source; this.spec = read(source).spec;
    for (const s of this.sliders.values()) s.release();
    this.sliders.clear();
    for (const i of this.spec?.inputs ?? []) if (i.kind === "slider") {
      const s = SliderState.new({ min: i.min, max: i.max, step: i.step, value: kept.set[i.id] ?? i.value });
      s.on("change", v => this.put(i.id, v));
      this.sliders.set(i.id, s);
    }
  }
  put(id, v) { this.kept.set[id] = v; this.made.clear(); this.cx.notify(); }
  /** What's folded, chosen, hidden: by the block. A change may change the height, so the feed stops following its end. */
  flip(id, v) { this.kept.on[id] = v; this.host.still(); this.cx.notify(); }
  point(id, i) { if (this.over?.id === id && this.over.i === i) return; this.over = i === null ? null : { id, i }; this.cx.notify(); }
  /** Counted and built once, until the numbers or the room change. */
  once(key, make) { const all = this.store; let v = all.get(key); if (v === undefined) all.set(key, v = make()); return v; }
  /** What was made for the block being drawn; a slider spoils only what depends on it. */
  get store() { return this.block?.fixed ? this.firm : this.made; }

  /** A shape is built if this drawing still has time. If not, the one before stands in, and the next drawing goes on: with many of them a slider still moves smoothly. */
  built(key, make) {
    const all = this.store, v = all.get(key);
    if (v !== undefined) return v;
    if (this.spent > TIME) {
      if (!this.waits) { this.waits = true; this.cx.spawn(async cx => { await cx.sleep(1); this.waits = false; cx.notify(); }); }
      return this.past.get(key) ?? null;
    }
    const at = Date.now(), n = make();
    this.spent += Date.now() - at;
    all.set(key, n); this.past.set(key, n);
    return n;
  }

  render() {
    const m = this.host.engine.meter, draw = () => this.draw(theme(), this.spec);
    return this.spec ? m?.watching ? m.time("visual", draw) : draw() : div();
  }
  draw(t, spec) {
    this.spent = 0; this.block = null;
    // Paths keep no colours, so a new theme needs nothing new.
    let s;
    try { s = this.once("scope", () => scope(spec, this.kept.set)); } catch (e) { return this.fault(t, "all", e.message); }
    return v_flex().w_full().gap(14).py(4).font_family(face()).text_size(13).line_height("19px").text_color(t.foreground).children([
      spec.title && div().w_full().text_size(14.5).line_height("20px").font_semibold().child(fill(spec.title, s)),
      spec.inputs.length > 0 && this.inputs(t, spec.inputs, s),
      ...this.blocks(t, spec.body, s, this.width),
    ].filter(Boolean));
  }
  blocks(t, list, s, w) {
    return list.flatMap(b => {
      try {
        if (b.if !== undefined && !val(typeof b.if === "string" && !b.if.trim().startsWith("=") ? `=${b.if}` : b.if, s)) return [];
        const outer = this.block;
        this.block = b;
        let el;
        try { el = this[`${b.type}_`](t, b, s, w); } finally { this.block = outer; }
        return [b.title && b.type !== "chart" ? v_flex().w_full().gap(7).child(this.head(t, fill(b.title, s))).child(el) : el];
      } catch (e) { return [this.fault(t, b.id, e.message)]; }
    });
  }
  head(t, text) { return div().text_size(12.5).font_medium().text_color(t.muted).child(text); }
  id(b, n = "") { return `${this.key}-${b.id ?? b}-${n}`; }

  fault_(t, b) { return this.fault(t, b.id, b.text); }
  fault(t, id, text) {
    return h_flex().w_full().flex_wrap().gap(8).items_center().text_size(12.5).text_color(t.dim).child(div().min_w(0).child(T`Couldn't draw it: ${text}`))
      .child(action(t, this.id(id, "fix"), T("Ask to fix it"), false, () => this.host.say(T`The visual block couldn't be drawn: ${text}. Fix it.`)).h(24));
  }

  // What a person sets

  inputs(t, list, s) {
    const label = Math.min(190, Math.max(...list.map(i => i.label.length)) * 7.6 + 14);
    return v_flex().w_full().gap(5).children(list.map(i => h_flex().w_full().min_h(26).gap(10).items_center().child(div().w(label).flex_none().truncate().text_color(t.muted).tooltip(i.label).child(i.label)).children(
      i.kind === "slider" ? [this.slider(t, i), div().w(96).flex_none().text_right().whitespace_nowrap().font_medium().child(num(s[i.id], i.unit))]
        : i.kind === "choice" ? [this.choice(t, `in-${i.id}`, i.options, s[i.id], v => { this.put(i.id, v); this.host.still(); })]
          : [this.toggle(t, i, s[i.id])])));
  }
  slider(t, i) {
    const s = this.sliders.get(i.id);
    return Slider.new(s).flex_1().min_w(60).child(SliderTrack.new(s).flex().items_center().h(24).w_full().cursor_pointer().child(
      SliderIndicator.new(s).relative().w_full().h(4).rounded(2).bg(t.selected).range_style(f => f.rounded(2).bg(hue(t, 0))).child(SliderThumb.new(s).size(14).rounded(7).bg(t.foreground).border_2().border_color(t.background).ml(-7).top(-5))));
  }
  choice(t, id, options, now, run) {
    return h_flex().flex_wrap().gap(2).p(2).rounded(8).bg(t.hover).children(options.map((o, n) => h_flex().id(this.id(id, n)).h(23).px(9).items_center().rounded(6).cursor_pointer().text_size(12.5).whitespace_nowrap()
      .when(o === now, el => el.bg(t.selected)).when(o !== now, el => el.text_color(t.dim).hover(s => s.text_color(t.foreground))).on_click(() => run(o)).child(o)));
  }
  toggle(t, i, on) {
    return div().id(this.id("in", i.id)).w(32).h(18).p(2).flex_none().rounded(9).cursor_pointer().bg(on ? hue(t, 0) : t.selected).accessibility_label(i.label).on_click(() => this.put(i.id, !on))
      .child(div().id("dot").relative().left(on ? 14 : 0).size(14).rounded(7).bg("#ffffff").transition("left", MOVE));
  }

  // Words and numbers

  text_(t, b, s, w) { return prose(t, this.id(b), fill(b.text, s), this.host.go, w); }
  stats_(t, b, s, w) {
    const per = Math.max(1, Math.min(b.items.length, Math.floor(w / 150)));
    return h_flex().w_full().flex_wrap().gap(16).items_start().children(b.items.map(x => {
      const v = val(x.value, s), d = x.delta === undefined ? null : val(x.delta, s), up = typeof d === "number" ? d > 0 : !/^\s*[-−]/.test(String(d)), good = x.good === "down" ? !up : up;
      return v_flex().w(Math.floor((w - (per - 1) * 16) / per)).flex_none().gap(2).child(div().id(this.id(b, `l${b.items.indexOf(x)}`)).w_full().truncate().text_size(12).text_color(t.dim).tooltip(fill(String(x.label ?? ""), s)).child(fill(String(x.label ?? ""), s)))
        .child(h_flex().gap(7).items_baseline().child(div().text_size(23).line_height("30px").font_semibold().whitespace_nowrap().child(num(typeof v === "string" ? fill(v, s) : v, x.unit)))
          .children(d === null || d === 0 ? [] : [div().text_size(12).whitespace_nowrap().text_color(x.good === undefined ? t.muted : good ? t.ansi2 : t.blocked).child(`${up ? "↑" : "↓"} ${typeof d === "number" ? num(Math.abs(d), x.delta_unit ?? x.unit) : String(d).replace(/^\s*[-−+]/, "")}`)]))
        .children(x.note ? [div().w_full().text_size(12).line_height("16px").text_color(t.dim).child(fill(String(x.note), s))] : []);
    }));
  }
  table_(t, b, s) {
    const id = b.id, sort = this.kept.on[`sort-${id}`], all = this.kept.on[`all-${id}`];
    const rows = this.once(`rows-${id}-${sort?.n}-${sort?.d}`, () => {
      const l = b.rows.map(r => b.columns.map((_, n) => val(r[n], s)));
      return sort ? l.sort((p, q) => { const a = p[sort.n], b = q[sort.n]; return (typeof a === "number" && typeof b === "number" ? a - b : a == null ? 1 : b == null ? -1 : String(a).localeCompare(String(b))) * sort.d; }) : l;
    });
    const right = b.columns.map((_, n) => rows.some(r => typeof r[n] === "number") && rows.every(r => typeof r[n] === "number" || r[n] == null));
    const wide = b.columns.map((c, n) => Math.min(40, Math.max(6, c.name.length + 2, ...rows.slice(0, 60).map(r => num(r[n], c.unit).length)))), shown = all ? rows : rows.slice(0, ROWS), tops = b.columns.map((c, n) => c.bar && right[n] ? Math.max(1e-9, ...rows.map(r => Math.abs(r[n] ?? 0))) : 0);
    const at = (n, el) => el.flex_grow(wide[n]).flex_basis(0).min_w(0).px(9).py(6).when(right[n], el => el.text_right());
    return v_flex().w_full().child(v_flex().w_full().border_1().border_color(t.border).rounded(9)
      .child(h_flex().w_full().text_size(12).text_color(t.dim).children(b.columns.map((c, n) => at(n, div()).id(this.id(b, `h${n}`)).cursor_pointer().hover(s => s.text_color(t.foreground)).when(sort?.n === n, el => el.text_color(t.foreground))
        .on_click(() => { this.kept.on[`sort-${id}`] = sort?.n !== n ? { n, d: right[n] ? -1 : 1 } : sort.d === (right[n] ? -1 : 1) ? { n, d: -sort.d } : null; this.cx.notify(); }).child(`${c.name}${sort?.n === n ? sort.d > 0 ? " ↑" : " ↓" : ""}`))))
      .children(shown.map((r, y) => h_flex().w_full().items_stretch().border_t(1).border_color(t.border).children(r.map((v, n) => at(n, div()).children([
        typeof v === "string" ? cell(this.id(b, `${y}-${n}`), fill(v, s), this.host.go) : div().w_full().child(num(v, b.columns[n].unit)),
        tops[n] > 0 && div().w_full().h(3).mt(3).rounded(2).bg(t.hover).child(div().h(3).rounded(2).bg(hue(t, 0)).w(`${Math.round(Math.abs(v ?? 0) / tops[n] * 100)}%`)),
      ].filter(Boolean)))))))
      .children(rows.length > ROWS ? [h_flex().pt(4).child(action(t, this.id(b, "all"), all ? T("Collapse") : T`Show all: ${rows.length}`, false, () => this.flip(`all-${id}`, !all)).h(26))] : []);
  }

  // Charts

  chart_(t, b, s, w) {
    const flat = this.kept.on[`flat-${b.id}`], off = this.kept.on[`off-${b.id}`] ?? [], many = b.series.length > 1, lit = this.hot === b.id;
    const legend = many && !flat ? b.series.map(r => h_flex().id(this.id(b, `s${r.n}`)).h(22).px(6).ml(-6).mr(6).gap(6).items_center().rounded(6).cursor_pointer().hover(s => s.bg(t.hover)).when(off.includes(r.n), el => el.opacity(0.4))
      .on_click(() => { const next = off.includes(r.n) ? off.filter(n => n !== r.n) : [...off, r.n]; if (next.length === b.series.length) return; this.kept.on[`off-${b.id}`] = next; this.over = null; this.cx.notify(); })
      .child(b.kind === "line" ? div().w(12).h(3).rounded(2).bg(hue(t, r.n)) : div().size(9).rounded(b.kind === "scatter" ? 5 : 2.5).bg(hue(t, r.n))).child(div().text_size(12).text_color(t.muted).child(r.name || T`Series ${r.n + 1}`))) : [];
    const table = () => {
      if (b.kind === "scatter") return { columns: [b.names.x || "x", b.names.y || "y", T("Point")], rows: dots(b, s).map(p => [p.x, p.y, p.label || b.series[p.n].name]) };
      const d = data(b, s);
      return { columns: [b.names.x || " ", ...d.series.map(r => r.name || b.names.y || T("Value"))], rows: d.labels.map((l, i) => [l, ...d.series.map(r => r.values[i])]) };
    };
    const caption = [b.title && fill(b.title, s), !b.title && !many && b.series[0].name, b.unit.length > 1 && b.unit].filter(Boolean).join(", ");
    const tools = h_flex().id(this.id(b, "tools")).flex_none().ml_auto().gap(1).opacity(lit ? 1 : 0).transition("opacity", FADE).child(iconButton(t, this.id(b, "flat"), flat ? "undo" : "list", flat ? T("Show the chart") : T("Show as a table"), () => this.flip(`flat-${b.id}`, !flat), 13))
      .children(lit ? [this.copy(t, b, table)] : []);
    return v_flex().id(this.id(b)).w_full().gap(6).on_hover(on => { if (on ? this.hot === b.id : this.hot !== b.id) return; this.hot = on ? b.id : null; if (!on) this.over = null; this.cx.notify(); })
      .child(h_flex().w_full().min_h(24).gap(12).items_center().children([caption && this.head(t, caption), legend.length > 0 && h_flex().flex_wrap().min_w(0).children(legend), tools].filter(Boolean)))
      .child(flat ? (() => { const x = table(); return this.table_(t, { id: `${b.id}t`, columns: x.columns.map((name, n) => ({ name, unit: n && b.kind !== "scatter" ? b.unit : "" })), rows: x.rows }, s); })()
        : b.kind === "rows" ? this.lying(t, b, s, w, off) : this.plot(t, b, s, w, off));
  }
  /** The table is made only when it's copied: a chart may count hundreds of points. */
  copy(t, b, table) { const v = this.once(`copy-${b.id}`, () => { const x = table(); return asTable(x.columns, x.rows); }); return copyButton(t, this.id(b, "copy"), T("Copy as a table"), v); }

  /** The numbers and shapes of a chart in its room. */
  shape(b, s, w, off) {
    return this.once(`plot-${b.id}-${off.join()}`, () => {
      const h = b.height, on = r => !off.includes(r.n), marks = b.lines.map(l => ({ at: figure(l.at, s), label: fill(String(l.label ?? ""), s) })).filter(l => l.at !== null), unit = b.unit.length === 1 ? b.unit : "";
      const stands = b.kind === "bar" || b.kind === "area";
      if (b.kind === "scatter") {
        const all = dots(b, s).filter(on), y = scale([...all.map(p => p.y), ...marks.map(m => m.at)]), x = scale(all.map(p => p.x), { marks: Math.max(2, Math.floor(w / 110)) }), left = this.gutter(y, unit), pw = w - left - 8;
        const X = v => (v - x.lo) / (x.hi - x.lo) * pw, Y = v => h - (v - y.lo) / (y.hi - y.lo) * h;
        const points = all.map(p => ({ ...p, x: X(p.x), y: Y(p.y), vx: p.x, vy: p.y }));
        return { h, pw, left, y, Y, unit, marks, points, foot: x.ticks.map(v => ({ x: X(v), text: short(v) })), paths: b.series.filter(on).map(r => ({ n: r.n, fill: () => circles(points.filter(p => p.n === r.n), 4, pw, h) })) };
      }
      const d = this.once(`data-${b.id}`, () => data(b, s)), rows = d.series.filter(on), n = d.labels.length, up = d.labels.map(() => 0), down = d.labels.map(() => 0);
      // One on another: what is above zero goes up from it, what is below goes down.
      const spans = rows.map(r => ({ ...r, spans: r.values.map((v, i) => { if (v === null) return null; if (!b.stack) return [0, v]; const pile = v < 0 ? down : up, from = pile[i]; pile[i] += v; return [from, pile[i]]; }) }));
      const y = scale([...spans.flatMap(r => r.spans.filter(Boolean).flatMap(p => stands ? p : [p[1]])), ...marks.map(m => m.at)].filter(Number.isFinite), { zero: stands }), left = this.gutter(y, unit), pw = Math.max(40, w - left), Y = v => h - (v - y.lo) / (y.hi - y.lo) * h;
      const band = pw / n, X = i => b.kind === "bar" ? (i + 0.5) * band : d.at[i] * pw, paths = [];
      if (b.kind === "bar") {
        const k = b.stack ? 1 : rows.length, gap = band / k > 6 ? 2 : 0, bw = Math.max(1, Math.min(32, (band * 0.74 - (k - 1) * gap) / k)), all = k * bw + (k - 1) * gap;
        spans.forEach((r, m) => { const last = i => !b.stack || !spans.slice(m + 1).some(q => q.spans[i] && q.values[i] && q.values[i] < 0 === r.values[i] < 0);
          paths.push({ n: r.n, fill: () => columns(r.spans.map((p, i) => { if (!p) return { h: 0 }; const a = Y(Math.max(...p)), z = Y(Math.min(...p)), cut = b.stack && p[0] !== 0 && z - a > 3 ? 1.5 : 0, plus = p[1] >= p[0]; return { x: X(i) - all / 2 + (b.stack ? 0 : m * (bw + gap)), y: plus ? a : a + cut, w: bw, h: z - a - cut, up: plus, end: last(i) }; }), pw, h) }); });
      } else for (const r of spans) {
        const all = r.spans.map((p, i) => p && { x: X(i), y: Y(p[1]), low: Y(p[0]) }), points = fewer(all, Math.max(80, Math.floor(BUDGET / spans.length))), alone = points.filter((p, i) => p && !points[i - 1] && !points[i + 1]);
        paths.push({ n: r.n, wash: b.kind === "area" ? () => area(points, pw, h) : null, line: () => line(points, pw, h), dots: alone.length ? () => circles(alone, 3.5, pw, h) : null });
      }
      const texts = thin(d.labels, pw).map(i => ({ x: X(i), text: d.labels[i] }));
      return { h, pw, left, y, Y, X, unit, marks, band, n, d, spans, paths, foot: texts };
    });
  }
  gutter(y, unit) { return Math.max(...y.ticks.map(v => short(v, unit).length)) * 6.7 + 10; }
  plot(t, b, s, w, off) {
    const g = this.shape(b, s, w, off), { h, pw, left, y, Y } = g, i = this.over?.id === b.id ? this.over.i : null, wash = b.stack ? "66" : "26";
    const near = e => {
      const x = e.local_position.x / e.bounds.width * pw, v = e.local_position.y / e.bounds.height * h;
      if (b.kind === "bar") return Math.min(g.n - 1, Math.max(0, Math.floor(x / g.band)));
      let best = null, far = b.kind === "scatter" ? 26 ** 2 : Infinity;
      if (b.kind === "scatter") g.points.forEach((p, n) => { const d = (p.x - x) ** 2 + (p.y - v) ** 2; if (d < far) { far = d; best = n; } });
      else for (let n = 0; n < g.n; n++) { const d = Math.abs(g.X(n) - x); if (d < far) { far = d; best = n; } }
      return best;
    };
    const tip = i !== null && (b.kind === "scatter" ? this.tip(t, pw, g.points[i].x, g.points[i].label || b.series[g.points[i].n].name, [[null, b.names.x || "x", num(g.points[i].vx)], [null, b.names.y || "y", num(g.points[i].vy, b.unit)]])
      : this.tip(t, pw, g.X(i), g.d.labels[i], [...g.spans.map(r => [hue(t, r.n), r.name, num(r.values[i], b.unit)]), ...(b.stack && g.spans.length > 1 ? [[null, T("Total"), num(sum(g.spans.map(r => r.values[i] ?? 0)), b.unit)]] : [])]));
    const room = div().id(this.id(b, "plot")).absolute().left(left).top(8).w(pw).h(h)
      .on_mouse_move(e => { if (e.bounds.width) this.point(b.id, near(e)); }).on_hover(on => { if (!on) this.point(b.id, null); })
      .children([
        ...y.ticks.map(v => div().absolute().left(0).top(Y(v) - (v === y.lo ? 1 : 0.5)).w_full().h(1).bg(v === 0 || v === y.lo && y.lo > 0 ? t.input : t.border)),
        i !== null && b.kind === "bar" && div().absolute().top(0).left(i * g.band).w(g.band).h_full().rounded(4).bg(t.hover),
        ...g.paths.flatMap(p => { const c = hue(t, p.n), one = (k, color) => p[k] && this.built(`${b.id}-${off.join()}-${p.n}-${k}`, p[k])?.(color); return [one("wash", `${c}${wash}`), one("fill", c), one("line", c), one("dots", c)]; }),
        ...g.marks.flatMap((m, n) => [this.once(`mark-${b.id}-${n}-${off.join()}`, () => line([{ x: 0, y: Y(m.at) }, { x: pw, y: Y(m.at) }], pw, h, 1.5, [6, 4]))?.(t.muted),
          m.label && div().absolute().right(0).top(Y(m.at) < 22 ? Y(m.at) + 3 : Y(m.at) - 18).px(4).rounded(4).bg(`${t.background.slice(0, 7)}cc`).text_size(11).line_height("15px").text_color(t.muted).whitespace_nowrap().child(`${m.label} ${num(m.at, b.unit)}`)]),
        i !== null && (b.kind === "line" || b.kind === "area") && div().absolute().top(0).left(g.X(i) - 0.5).w(1).h_full().bg(t.dim),
        ...(i === null ? [] : b.kind === "scatter" ? [this.dot(t, g.points[i].x, g.points[i].y, g.points[i].n, 11)] : b.kind === "bar" ? [] : g.spans.filter(r => r.spans[i]).map(r => this.dot(t, g.X(i), Y(r.spans[i][1]), r.n, 9))),
        tip,
      ].filter(Boolean));
    // A label at an edge moves inside; if it then meets its neighbour, it gives way.
    let end = -Infinity;
    const foot = g.foot.flatMap(f => {
      const half = f.text.length * 3.4 + 4, x = Math.min(pw - half + 4, Math.max(half - left, f.x));
      if (x - half < end) return [];
      end = x + half;
      return [div().absolute().top(h + 14).left(left + x - half - 10).w(half * 2 + 20).text_center().whitespace_nowrap().child(f.text)];
    });
    return div().w_full().relative().h(h + 14 + AXIS).text_size(11).line_height("15px").text_color(t.dim)
      .children(y.ticks.map(v => div().absolute().left(0).top(8 + Y(v) - 8).w(left - 8).text_right().whitespace_nowrap().child(short(v, g.unit)))).children(foot).child(room);
  }
  dot(t, x, y, n, d) { return div().absolute().left(x - d / 2 - 2).top(y - d / 2 - 2).size(d + 4).rounded((d + 4) / 2).bg(t.background).p(2).child(div().size(d).rounded(d / 2).bg(hue(t, n))); }
  /** Values first, names after them; on the side where there's more room. */
  tip(t, w, x, title, rows) {
    const box = v_flex().absolute().top(4).max_w(260).px(10).py(7).gap(2).rounded(9).border_1().border_color(t.border).bg(t.popover).shadow_lg().text_size(12).line_height("17px").text_color(t.foreground);
    return (x < w / 2 ? box.left(x + 14) : box.right(w - x + 14)).child(div().text_color(t.dim).whitespace_nowrap().truncate().child(title || "–"))
      .children(rows.map(([c, name, v]) => h_flex().gap(7).items_center().children([c && div().w(10).h(3).flex_none().rounded(2).bg(c), div().font_medium().whitespace_nowrap().child(v), name && div().min_w(0).truncate().text_color(t.muted).child(name)].filter(Boolean))));
  }
  /** Bars that lie: for long names and for places in a row. */
  lying(t, b, s, w, off) {
    const d = this.once(`rows-${b.id}`, () => data(b, s)), rows = d.series.filter(r => !off.includes(r.n)), all = this.kept.on[`all-${b.id}`], most = all ? d.labels.length : Math.min(ROWS, d.labels.length);
    const whole = i => b.stack ? sum(rows.map(r => Math.max(0, r.values[i] ?? 0))) : Math.max(0, ...rows.map(r => r.values[i] ?? 0)), top = Math.max(1e-9, ...d.labels.map((_, i) => whole(i))), label = Math.min(w * 0.36, Math.max(...d.labels.map(l => l.length)) * 7.2 + 6);
    const wide = Math.max(...d.labels.map((_, i) => num(whole(i), b.unit).length)) * 7.4 + 10, room = w - label - wide - 10, say = i => rows.map(r => `${r.name ? `${r.name}: ` : ""}${num(r.values[i], b.unit)}`).join("\n");
    const bar = (r, i, last) => div().h(b.stack || rows.length === 1 ? 14 : 9).w(Math.max(r.values[i] > 0 ? 2 : 0, (r.values[i] ?? 0) / top * room)).flex_none().bg(hue(t, r.n)).when(last, el => el.rounded_r(4));
    return v_flex().w_full().gap(1).children(d.labels.slice(0, most).map((l, i) => h_flex().id(this.id(b, `r${i}`)).w_full().min_h(24).py(3).gap(10).items_center().rounded(6).hover(s => s.bg(t.hover)).tooltip(`${l}\n${say(i)}`)
      .child(div().w(label).flex_none().truncate().text_size(12.5).text_color(t.muted).child(l))
      .child(b.stack ? h_flex().gap(1.5).children(rows.filter(r => r.values[i] > 0).map((r, n, l) => bar(r, i, n === l.length - 1))) : v_flex().gap(2).children(rows.map(r => bar(r, i, true))))
      .children(b.stack || rows.length === 1 ? [div().ml(-3).whitespace_nowrap().text_size(12.5).child(num(b.stack ? whole(i) : rows[0].values[i], b.unit))] : [])))
      .children(d.labels.length > ROWS ? [h_flex().pt(4).child(action(t, this.id(b, "all"), all ? T("Collapse") : T`Show all: ${d.labels.length}`, false, () => this.flip(`all-${b.id}`, !all)).h(26))] : []);
  }
  /** One whole in parts. */
  share_(t, b, s, w) {
    const list = this.once(`share-${b.id}`, () => {
      const l = b.items.map(x => ({ name: fill(String(x.label ?? ""), s), v: Math.max(0, figure(x.value, s) ?? 0) }));
      return l.length > 8 ? [...l.slice(0, 7), { name: T("The rest"), v: sum(l.slice(7).map(x => x.v)) }] : l;
    }), all = sum(list.map(x => x.v)) || 1, i = this.over?.id === b.id ? this.over.i : null, on = n => over => { if (over) this.point(b.id, n); else if (this.over?.id === b.id && this.over.i === n) this.point(b.id, null); };
    const dim = n => i !== null && i !== n;
    return v_flex().w_full().gap(9).child(h_flex().w_full().gap(2).children(list.map((x, n) => x.v > 0 && div().id(this.id(b, `p${n}`)).h(14).w(Math.max(2, x.v / all * (w - 2 * (list.length - 1)))).rounded(4).bg(hue(t, n)).when(dim(n), el => el.opacity(0.35)).on_hover(on(n))).filter(Boolean)))
      .child(h_flex().w_full().flex_wrap().children(list.map((x, n) => h_flex().id(this.id(b, `l${n}`)).h(24).pr(18).gap(7).items_center().when(dim(n), el => el.opacity(0.45)).on_hover(on(n))
        .child(div().size(9).rounded(2.5).bg(hue(t, n))).child(div().text_color(t.muted).child(x.name)).child(div().font_medium().child(`${num(Math.round(x.v / all * 1000) / 10)} %`)).child(div().text_color(t.dim).child(num(x.v, b.unit))))));
  }
  heat_(t, b, s, w) {
    const g = this.once(`heat-${b.id}`, () => {
      const v = b.y.map((_, y) => b.x.map((_, x) => figure(b.values[y]?.[x], s))), all = v.flat().filter(q => q !== null), lo = Math.min(0, ...all), hi = Math.max(...all, lo + 1e-9), left = Math.min(w * 0.3, Math.max(...b.y.map(l => l.length)) * 6.6 + 10), pw = Math.min(w - left, b.x.length * 64), cw = pw / b.x.length, ch = Math.min(28, Math.max(16, cw)), h = ch * b.y.length;
      const level = q => Math.min(6, Math.floor((q - lo) / (hi - lo) * 7)), paths = Array.from({ length: 7 }, (_, k) => () => cells(v.flatMap((r, y) => r.flatMap((q, x) => q !== null && level(q) === k ? [{ x: x * cw + 1, y: y * ch + 1, w: cw - 2, h: ch - 2 }] : [])), pw, h));
      return { v, left, pw, cw, ch, h, paths, foot: thin(b.x, pw) };
    }), i = this.over?.id === b.id ? this.over.i : null, nx = b.x.length, x = i === null ? 0 : i % nx, y = i === null ? 0 : Math.floor(i / nx);
    const room = div().id(this.id(b, "plot")).absolute().left(g.left).top(0).w(g.pw).h(g.h).on_hover(on => { if (!on) this.point(b.id, null); })
      .on_mouse_move(e => { if (!e.bounds.width) return; const at = (v, n) => Math.min(n - 1, Math.max(0, Math.floor(v * n))); this.point(b.id, at(e.local_position.y / e.bounds.height, b.y.length) * nx + at(e.local_position.x / e.bounds.width, nx)); })
      .children(g.paths.map((p, k) => this.built(`${b.id}-${k}`, p)?.(`${hue(t, 0)}${["14", "30", "50", "74", "9c", "c8", "ff"][k]}`)).filter(Boolean))
      .children(i === null ? [] : [div().absolute().left(x * g.cw).top(y * g.ch).w(g.cw).h(g.ch).rounded(3).border_1().border_color(t.foreground), this.tip(t, g.pw, x * g.cw + g.cw / 2, `${b.y[y]}, ${b.x[x]}`, [[null, "", num(g.v[y][x], b.unit)]]).top(Math.min(g.h - 50, (y + 1) * g.ch + 4))]);
    return div().w_full().relative().h(g.h + AXIS).text_size(11).line_height("15px").text_color(t.dim).children(b.y.map((l, n) => div().absolute().left(0).top(n * g.ch + g.ch / 2 - 8).w(g.left - 8).text_right().truncate().child(l)))
      .children(g.foot.map(n => div().absolute().top(g.h + 4).left(g.left + (n + 0.5) * g.cw - 45).w(90).text_center().truncate().child(b.x[n]))).child(room);
  }
  /** What goes on when: bars on one line of time. */
  spans_(t, b, s, w) {
    const g = this.once(`spans-${b.id}`, () => {
      const l = b.items.map(x => { const from = figure(x.from, s) ?? 0, to = figure(x.to, s) ?? from; return { name: fill(String(x.label ?? ""), s), from: Math.min(from, to), to: Math.max(from, to), state: STATE[x.status], note: fill(String(x.note ?? ""), s), group: String(x.group ?? "") }; });
      const left = Math.min(w * 0.36, Math.max(...l.map(x => x.name.length)) * 7.4 + 14), pw = w - left - 6, y = scale(l.flatMap(x => [x.from, x.to]), { marks: Math.max(2, Math.floor(pw / 90)) }), groups = [...new Set(l.map(x => x.group))];
      return { l, left, pw, y, X: v => (v - y.lo) / (y.hi - y.lo) * pw, groups };
    });
    return div().w_full().relative().pb(AXIS).children(g.y.ticks.map(v => div().absolute().left(g.left + g.X(v)).top(0).bottom(AXIS).w(1).bg(t.border)))
      .children(g.l.map((x, n) => h_flex().id(this.id(b, `r${n}`)).relative().w_full().h(26).items_center().rounded(6).hover(s => s.bg(t.hover)).tooltip([x.name, T`${num(x.from)} – ${num(x.to)}${b.unit ? ` ${b.unit}` : ""}, ${num(x.to - x.from, b.unit)} in total`, x.note].filter(Boolean).join("\n"))
        .child(div().w(g.left).pr(8).flex_none().truncate().text_size(12.5).text_color(t.muted).child(x.name)).child(div().absolute().left(g.left + g.X(x.from)).top(6).h(14).w(Math.max(3, g.X(x.to) - g.X(x.from))).rounded(4).bg(x.state ? t[x.state] : hue(t, Math.max(0, g.groups.indexOf(x.group)))))))
      .children(g.y.ticks.map(v => div().absolute().bottom(0).left(Math.min(w - 60, g.left + g.X(v) - 30)).w(60).text_center().text_size(11).line_height("15px").text_color(t.dim).child(short(v, v === g.y.hi ? b.unit : ""))));
  }

  // Steps, parts and choices

  steps_(t, b, s, w) {
    return v_flex().w_full().children(b.items.map((x, n) => {
      const key = `step-${b.id}-${n}`, more = Boolean(x.text), open = this.kept.on[key] ?? x.open === true, c = t[STATE[x.status]] ?? t.muted, last = n === b.items.length - 1;
      const row = h_flex().id(this.id(b, n)).w_full().min_h(28).gap(8).items_center().children([div().min_w(0).font_medium().when(x.status === "todo", el => el.text_color(t.muted)).child(fill(String(x.title ?? ""), s)), x.time && div().flex_none().text_size(12).text_color(t.dim).child(String(x.time)), more && icon(open ? "chevron-down" : "chevron-right", 12).text_color(t.dim)].filter(Boolean));
      return h_flex().w_full().items_stretch().gap(11)
        .child(v_flex().w(20).flex_none().items_center().child(h_flex().size(20).mt(4).flex_none().items_center().justify_center().rounded(10).text_size(11).when(x.status === "done", el => el.text_color(c).child(icon("check", 13))).when(x.status === "bad", el => el.text_color(c).child(icon("x", 13)))
          .when(x.status !== "done" && x.status !== "bad", el => el.border_1().border_color(x.status === "now" ? c : t.input).text_color(x.status === "now" ? c : t.dim).child(String(n + 1)))).children(last ? [] : [div().w(1).flex_1().min_h(6).mt(2).bg(t.border)]))
        .child(v_flex().flex_1().min_w(0).pb(last ? 0 : 8).child(more ? row.cursor_pointer().on_click(() => this.flip(key, !open)) : row).children(more && open ? [prose(t, this.id(b, `t${n}`), fill(String(x.text), s), this.host.go, w - 31).text_size(13).line_height("20px").text_color(t.muted)] : []));
    }));
  }
  flow_(t, b, s, w) {
    const g = this.once(`flow-${b.id}`, () => { const g = graph(b.nodes, b.edges, w - 2); return { ...g, by: new Map(b.nodes.map(n => [n.id, n])), all: links(g.lines, g.w, g.h, g.across) }; }), key = `node-${b.id}`, now = this.kept.on[key] ?? null, node = now && g.by.get(now);
    const mine = l => l.from === now || l.to === now, close = new Set(now ? [now, ...g.lines.filter(mine).flatMap(l => [l.from, l.to])] : []);
    const strong = now ? this.once(`flow-${b.id}-${now}`, () => links(g.lines.filter(mine), g.w, g.h, g.across, 2)) : null;
    const words = g.lines.filter(l => l.label && (!now || mine(l))).map((l, n) => { const p = l.points, k = p.length / 2 - 1 | 0, a = p[k % 2 ? k - 1 : k], z = p[(k % 2 ? k - 1 : k) + 1]; return h_flex().absolute().left((a.x + z.x) / 2 - 60).top((a.y + z.y) / 2 - 8).w(120).justify_center().child(div().max_w(118).px(4).rounded(4).bg(t.background).text_size(11).line_height("15px").text_color(now ? t.foreground : t.dim).truncate().child(l.label)); });
    return v_flex().w_full().gap(10).child(div().relative().w(g.w).h(g.h).children((g.all?.(now ? t.border : t.dim) ?? [])).children(strong?.(hue(t, 0)) ?? [])
      .children(g.boxes.map((p, n) => { const x = g.by.get(p.id), c = t[STATE[x.status]]; return h_flex().id(this.id(b, `n${n}`)).absolute().left(p.x).top(p.y).w(p.w).h(p.h).px(9).gap(7).items_center().justify_center().rounded(10).border_1().border_color(p.id === now ? hue(t, 0) : t.input).bg(t.raised)
        .when(now && !close.has(p.id), el => el.opacity(0.45)).cursor_pointer().hover(s => s.border_color(p.id === now ? hue(t, 0) : t.dim)).tooltip(x.title).on_click(() => this.flip(key, p.id === now ? null : p.id))
        .children([c && div().size(7).flex_none().rounded(4).bg(c), v_flex().min_w(0).child(div().truncate().text_size(12.5).line_height("17px").font_medium().child(x.title)).children(x.note ? [div().truncate().text_size(11).line_height("14px").text_color(t.dim).child(String(x.note))] : [])].filter(Boolean)); })).children(words))
      .children(node?.text ? [v_flex().w_full().pl(11).border_l(2).border_color(hue(t, 0)).gap(3).child(div().font_medium().child(node.title)).child(prose(t, this.id(b, `about-${now}`), fill(String(node.text), s), this.host.go, w - 13).text_size(13).line_height("20px").text_color(t.muted))] : []);
  }
  cards_(t, b, s, w) {
    const per = Math.max(1, Math.min(b.items.length, Math.floor((w + 10) / 220))), cw = Math.floor((w - (per - 1) * 10) / per), mark = (sign, text, c) => h_flex().w_full().gap(7).items_start().text_size(12.5).line_height("18px").child(div().w(9).flex_none().text_color(c).child(sign)).child(div().flex_1().min_w(0).text_color(t.muted).child(fill(text, s)));
    return h_flex().w_full().flex_wrap().gap(10).items_stretch().children(b.items.map((x, n) => v_flex().id(this.id(b, n)).w(cw).flex_none().p(13).gap(7).rounded(12).border_1().border_color(x.pick ? hue(t, 0) : t.border)
      .child(h_flex().w_full().gap(8).items_center().child(div().flex_1().min_w(0).font_semibold().child(fill(x.title, s))).children(x.badge ? [div().flex_none().text_size(11.5).text_color(t.muted).child(fill(String(x.badge), s))] : []))
      .children([x.text && div().w_full().text_size(12.5).line_height("18px").text_color(t.muted).child(fill(x.text, s)), ...x.good.map(l => mark("+", l, t.ansi2)), ...x.bad.map(l => mark("−", l, t.blocked)),
        x.ask && h_flex().mt_auto().pt(4).child(action(t, this.id(b, `ask${n}`), T("Choose"), false, () => this.host.say(fill(String(x.ask), s))).h(26))].filter(Boolean))));
  }
  ask_(t, b, s) {
    return h_flex().w_full().flex_wrap().gap(7).children(b.items.map((x, n) => h_flex().id(this.id(b, n)).h(28).px(11).gap(6).items_center().rounded(14).border_1().border_color(t.input).cursor_pointer().text_size(12.5).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(T("Into the message field")).on_click(() => this.host.say(fill(x.text, s))).child(fill(x.label, s))));
  }
  tabs_(t, b, s, w) {
    const key = `tab-${b.id}`, now = Math.min(b.items.length - 1, this.kept.on[key] ?? 0);
    return v_flex().w_full().gap(12).child(h_flex().w_full().child(this.choice(t, `tab-${b.id}`, b.items.map(x => x.title), b.items[now].title, v => this.flip(key, b.items.findIndex(x => x.title === v))))).children(this.blocks(t, b.items[now].body, s, w));
  }
  columns_(t, b, s, w) {
    const n = b.items.length, side = (w - (n - 1) * 24) / n >= 210, cw = side ? Math.floor((w - (n - 1) * 24) / n) : w;
    return (side ? h_flex().items_start() : v_flex()).w_full().gap(24).children(b.items.map(x => v_flex().w(cw).flex_none().gap(12).children(this.blocks(t, x.body, s, cw))));
  }
}
