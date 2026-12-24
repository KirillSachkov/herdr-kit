// Shapes of charts and maps. Many marks of one colour are one path: Herdr lays out every element on every frame.
import { PathBuilder } from "gpui-kit";

// Eight colours in the order they are handed out: neighbours differ for every kind of sight, on dark and on light.
const DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"], LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
/** Light words mean a dark page. */
export const dark = t => [1, 3, 5].reduce((s, i, n) => s + parseInt(t.foreground.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][n], 0) > 120;
export const hues = t => dark(t) ? DARK : LIGHT;
export const hue = (t, n) => hues(t)[n % 8];

/** Places in points of a box `w` × `h`, told to Herdr as shares of it: so they follow its zoom. */
function pen(path, w, h) {
  const x = v => `${Math.round(v / w * 1e5) / 1e3}%`, y = v => `${Math.round(v / h * 1e5) / 1e3}%`;
  return {
    path, move: (a, b) => path.move_to(x(a), y(b)), line: (a, b) => path.line_to(x(a), y(b)), curve: (a, b, c, d) => path.curve_to(x(a), y(b), x(c), y(d)),
    shape: l => path.add_polygon(l.map(([a, b]) => [x(a), y(b)]), true),
    cubic: (a, b, c, d, e, f) => path.cubic_bezier_to(x(a), y(b), x(c), y(d), x(e), y(f)),
  };
}
/** A path that is built once and painted with every drawing: colour => element. */
const ready = p => { const made = p.path.build(); return color => window.paint_path(made, color).absolute().top(0).left(0).w_full().h_full(); };

/** Stretches of neighbours without holes. */
function runs(points) {
  const all = [[]];
  for (const p of points) if (p) all.at(-1).push(p); else if (all.at(-1).length) all.push([]);
  return all.filter(r => r.length);
}
/** A line through { x, y }, broken where a point is null. */
export function line(points, w, h, width = 2, dash) {
  const p = pen(PathBuilder.stroke(width), w, h), r = runs(points).filter(r => r.length > 1);
  if (!r.length) return null;
  if (dash) p.path.dash_array(dash);
  for (const run of r) run.forEach((q, i) => i ? p.line(q.x, q.y) : p.move(q.x, q.y));
  return ready(p);
}
/** What's between { x, y } and { x, y: low }. */
export function area(points, w, h) {
  const p = pen(PathBuilder.fill(), w, h), r = runs(points).filter(r => r.length > 1);
  if (!r.length) return null;
  for (const run of r) {
    run.forEach((q, i) => i ? p.line(q.x, q.y) : p.move(q.x, q.y));
    for (const q of [...run].reverse()) p.line(q.x, q.low);
    p.path.close();
  }
  return ready(p);
}
/** Columns { x, y, w, h, up, end }: round at the end that tells the value, straight where they stand. */
export function columns(list, w, h) {
  const p = pen(PathBuilder.fill(), w, h), some = list.filter(b => b.h > 0.2 && b.w > 0);
  if (!some.length) return null;
  for (const b of some) {
    const r = b.end ? Math.min(4, b.w / 2, b.h) : 0, x = b.x, z = b.x + b.w, far = b.up ? b.y : b.y + b.h, near = b.up ? b.y + b.h : b.y, k = b.up ? r : -r;
    p.move(x, near); p.line(x, far + k); if (r) p.curve(x + r, far, x, far);
    p.line(z - r, far); if (r) p.curve(z, far + k, z, far);
    p.line(z, near); p.path.close();
  }
  return ready(p);
}
export function circles(list, r, w, h) {
  if (!list.length) return null;
  const p = pen(PathBuilder.fill(), w, h), k = r * 0.5523;
  // Every coordinate costs: among many points nobody sees that a dot has six corners.
  if (list.length > 60) { const c = [0, 1, 2, 3, 4, 5].map(i => [Math.cos(i * Math.PI / 3) * r, Math.sin(i * Math.PI / 3) * r]); for (const { x, y } of list) p.shape(c.map(([a, b]) => [x + a, y + b])); return ready(p); }
  for (const { x, y } of list) {
    p.move(x - r, y); p.cubic(x, y - r, x - r, y - k, x - k, y - r); p.cubic(x + r, y, x + k, y - r, x + r, y - k);
    p.cubic(x, y + r, x + r, y + k, x + k, y + r); p.cubic(x - r, y, x - k, y + r, x - r, y + k); p.path.close();
  }
  return ready(p);
}
export function cells(list, w, h) {
  if (!list.length) return null;
  const p = pen(PathBuilder.fill(), w, h);
  for (const c of list) p.shape([[c.x, c.y], [c.x + c.w, c.y], [c.x + c.w, c.y + c.h], [c.x, c.y + c.h]]);
  return ready(p);
}
/** Links of a map: smooth ways and their arrows. */
export function links(lines, w, h, across, width = 1.5) {
  if (!lines.length) return null;
  const p = pen(PathBuilder.stroke(width), w, h), tips = pen(PathBuilder.fill(), w, h);
  for (const { points: l } of lines) {
    p.move(l[0].x, l[0].y);
    for (let i = 1; i < l.length; i++) {
      const a = l[i - 1], b = l[i];
      if (i % 2 === 0) p.line(b.x, b.y);
      else if (across) p.cubic(b.x, b.y, (a.x + b.x) / 2, a.y, (a.x + b.x) / 2, b.y);
      else p.cubic(b.x, b.y, a.x, (a.y + b.y) / 2, b.x, (a.y + b.y) / 2);
    }
    const z = l.at(-1), a = l.at(-2), d = across ? Math.sign(z.x - a.x) || 1 : Math.sign(z.y - a.y) || 1;
    tips.move(z.x, z.y);
    if (across) { tips.line(z.x - 7 * d, z.y - 4); tips.line(z.x - 7 * d, z.y + 4); } else { tips.line(z.x - 4, z.y - 7 * d); tips.line(z.x + 4, z.y - 7 * d); }
    tips.path.close();
  }
  const ways = ready(p), ends = ready(tips);
  return color => [ways(color), ends(color)];
}
