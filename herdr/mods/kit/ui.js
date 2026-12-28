import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, home } from "herdr";
import { T } from "./lang.js";
import { linkPaths, literalPath } from "./markdown.js";
import { HUES, hueOf, initials } from "./model.js";
import { pill } from "./motion.js";
import { resolve, unlinked } from "./talk.js";

const OURS = new Set(["download", "more", "fit", "phone", "code", "list", "tree", "comment", "arrow-up", "arrow-down", "chevron-up", "open", "shield", "copy", "globe", "tool", "agent", "think", "bolt", "stop", "play", "image", "worktree", "comet", "undo", "reload", "sliders", "unread", "handoff", "is-done", "is-blocked", "is-failed", "is-waiting"]);
export const icon = (name, size = 14) => svg(`mods/${OURS.has(name) ? "kit" : "workspace-chrome"}/${name}.svg`).size(size).flex_none();

export const iconButton = (t, id, glyph, label, action, size = 14) => h_flex().id(id).size(24).flex_none().items_center().justify_center().rounded(6)
  .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).active(s => s.opacity(0.6)).cursor_pointer().tooltip(label).accessibility_label(label)
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .on_click((e, cx) => { cx.stop_propagation(); action(e, cx); }).child(icon(glyph, size));

/** A thin line between parts of a list. */
export const line = t => div().mx(8).my(4).h(1).flex_none().bg(t.border);

/** Something goes on. Herdr turns a picture 30 times a second: the fading tail hides the steps a plain arc shows. */
export const spinner = (size = 13) => icon("comet", size).spin(1300);

/** Copies, and says so with a tick for a moment. */
let copied = null;
export const copyButton = (t, id, label, text, size = 13) => copied === id ? iconButton(t, id, "check", T("Copied"), () => {}, size).text_color(t.done)
  : iconButton(t, id, "copy", label, (_e, cx) => { cx.write_to_clipboard(text); copied = id; cx.notify(); cx.timer.after(1400, cx => { if (copied === id) copied = null; cx.notify(); }); }, size);

/** A few views of one thing, one of them on: [{ id, glyph, label, run }]. */
export const segments = (t, id, now, items) => h_flex().relative().flex_none().p(2).gap(1).rounded(7).bg(t.hover).child(pill(t, id, 2 + 27 * items.findIndex(x => x.id === now), 26, 20, 2, 5)).children(items.map(x => h_flex().id(`${id}-${x.id}`).w(26).h(20).items_center().justify_center().rounded(5).cursor_pointer()
  .text_color(x.id === now ? t.foreground : t.dim).hover(s => s.text_color(t.foreground)).tooltip(x.label).accessibility_label(x.label)
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { cx.stop_propagation(); x.run(cx); cx.notify(); }).child(icon(x.glyph, 13))));

/** On or off. Without `run` it can't be pressed now. */
export const toggle = (t, id, on, label, run) => h_flex().id(id).w(36).h(21).p(3).flex_none().rounded(11).items_center().bg(on ? t.accent : t.selected).when(on, el => el.justify_end())
  .when(Boolean(run), el => el.cursor_pointer().hover(s => s.opacity(0.86)).on_click((_e, cx) => { run(cx); cx.notify(); })).accessibility_label(label).tooltip(label)
  .child(div().size(15).rounded(8).bg(on ? t.accent_foreground : t.muted));

/** The "+" at the start of a line. Its place is up to whoever draws it. */
export const plus = (t, id, run) => h_flex().id(id).size(18).flex_none().items_center().justify_center().rounded(5).bg(t.accent).text_color(t.accent_foreground).cursor_pointer()
  .hover(s => s.opacity(0.85)).tooltip(T("Comment on the line")).accessibility_label(T("Comment on the line")).on_click((_e, cx) => { cx.stop_propagation(); run(cx); cx.notify(); }).child(icon("plus", 12));

/** A project's folder, or its two letters, in its colour. `badge`: { text, hue } of model.js, where projects stand side by side. */
export const folder = (t, path, size = 14, letters = false, badge = { text: initials(path), hue: hueOf(path) % HUES }) => {
  const c = [t.ansi4, t.ansi5, t.ansi2, t.ansi3, t.ansi6, t.ansi1, "#e3814f", "#d9649a"][badge.hue];
  return letters ? h_flex().size(size + 4).ml(-2).mr(-2).flex_none().items_center().justify_center().rounded(5).bg(`${c.slice(0, 7)}24`).text_color(c).text_size(Math.round(size * 0.66)).font_semibold().child(badge.text) : icon("folder", size).text_color(c);
};

/** One colour for each status, wherever it's shown. Orange is no colour of Herdr's themes: this one stands apart from the yellow and the red of both, dark and light. */
export const tone = (t, status) => ({ working: t.done, waiting: "#e8833a", blocked: t.working, failed: t.blocked, done: t.ansi2 })[status];
/** What a thread is, without a word: a ring that runs, or stands with a dot while only the background is at work, a question, a tick, an exclamation mark. A quiet one has none.
 *  All are lines as thin as the ring, with nothing filled, and only what goes on has a ring: a mark is seen, not looked at. */
export function mark(t, status, size = 14) {
  const cell = h_flex().size(size).flex_none().items_center().justify_center().accessibility_label({ working: T("Working"), waiting: T("At work in the background"), blocked: T("Needs you"), failed: T("Error"), done: T("Done") }[status] ?? "");
  if (status === "working") return cell.child(spinner(size).text_color(tone(t, status)));
  return tone(t, status) ? cell.child(icon(`is-${status}`, size).text_color(tone(t, status))) : cell;
}

/** Herdr's own pictures of the agents: under another name, one-coloured ones drawn in the colour of the text, and those it has none of. */
const ICON = { dsh: "dsh-tui" }, TINT = new Set(["opencode", "dsh", "gemini", "cursor", "grok", "copilot", "goose", "omp", "kimi"]), BARE = new Set(["qwen", "kilo", "droid", "auggie", "cline"]);
export function programIcon(t, r, size = 14) {
  if (!r.program && BARE.has(r.agent)) return h_flex().size(size).flex_none().items_center().justify_center().rounded(Math.round(size / 3.5)).bg(t.muted).text_color(t.background).text_size(Math.round(size * 0.68)).line_height(`${size}px`).font_semibold().child(r.agent[0].toUpperCase());
  const p = r.program ?? { icon: `icons/${ICON[r.agent] ?? r.agent}.svg`, tint: TINT.has(r.agent) };
  if (!p.icon) return icon("terminal", size).text_color(t.muted);
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(t.muted) : image(p.icon).size(size).flex_none();
}

/** Pictures of the engine, by what was asked for: Herdr draws only what lies in its own folder. null: on its way. */
const made = new Map();
let arrived = 0;
/** Grows with every picture that is ready: what waits for one draws again. `relinked`: there is a new link, so what the old one took with it can be asked for. */
export const pictures = () => arrived;
export const relinked = () => { arrived++; };
function make(engine, key, op, args, again) {
  const v = made.get(key);
  // A file that wasn't there may have come since; what took too long may be faster next time.
  if (v !== undefined && !(v?.failed && (again || v.slow && v.tries < 3) && Date.now() - v.at > 5000) || !engine?.ws) return v ?? null;
  if (made.size > 600) made.clear();
  made.set(key, null);
  engine.call(op, { ...args, dir: `${appHome()}/cache/kit` }).then(v => made.set(key, v), e => {
    const failed = String(e.message ?? e);
    // The link went, not the picture.
    if (unlinked(failed)) made.delete(key); else made.set(key, { failed, at: Date.now(), slow: e.code === "slow", tries: (v?.tries ?? 0) + 1 });
  }).then(() => { arrived++; });
  return null;
}
/** Pictures by their file alone: while the newer one is on its way, the last one stands. */
const last = new Map();
/** { name, w, h } of a picture from anywhere on the disk; null until it's there. */
export function shown(engine, path, version = "") {
  const p = make(engine, `${path}\0${version}`, "picture", { path }, true);
  if (last.size > 600) last.clear();
  if (p?.name) last.set(path, p); else if (p?.failed) last.delete(path);
  return last.get(path) ?? null;
}
/** Why there is none. */
export const lost = (path, version = "") => made.get(`${path}\0${version}`)?.failed ?? null;
/** One page of a PDF. */
export const leaf = (engine, path, version, n, width) => { const p = make(engine, `leaf\0${path}\0${version}\0${n}\0${width}`, "leaf", { path, n, width }); return p?.name ? p : null; };

/** What stands at a path: "file", "dir", or nothing. Asked in one letter for all that a drawing needs; what wasn't there may have come since. */
const stands = new Map();
let wanted = null;
export function standsAt(engine, path) {
  const v = stands.get(path);
  if (v !== undefined && !(v.is === null && Date.now() - v.at > 15_000) || !engine?.ws) return v?.is ?? null;
  if (stands.size > 4000) stands.clear();
  stands.set(path, { is: null, at: Date.now() });
  if (!wanted) {
    wanted = [];
    Promise.resolve().then(async () => {
      const l = wanted; wanted = null;
      const got = await engine.call("exists", { paths: l }).catch(() => null);
      l.forEach((p, i) => { if (got) stands.set(p, { is: got[i], at: Date.now() }); else stands.delete(p); });
      if (got?.some(Boolean)) arrived++;
    });
  }
  wanted.push(path);
  return null;
}
/** Paths an agent wrote as code, made links to what stands there: looked for from each of `dirs`. */
export const linked = (engine, dirs, text) => linkPaths(text, s => stood(engine, dirs, s));
/** Where a path written there stands, looked for from each of `dirs`. */
export function stood(engine, dirs, s) {
  const path = literalPath(s);
  return (path.startsWith("~/") ? [home() + path.slice(1)] : dirs.map(d => resolve(d, path))).find(p => standsAt(engine, p));
}
/** Whether it's still being made ready. */
export const coming = (path, version = "") => made.get(`${path}\0${version}`) === null;
export function picture(engine, path, version) { const p = shown(engine, path, version); return p && image(`cache/kit/${p.name}`); }
/** The same of a Mermaid source, or { failed }. */
export const drawn = (engine, source, look) => make(engine, `mermaid\0${look.text}${look.fill}\0${source}`, "diagram", { source, look });

/** A picture no larger than the room for it; a press shows it large. */
export function shot(t, id, p, maxW, maxH, open) {
  const k = Math.min(1, maxW / (p.w || maxW), maxH / (p.h || maxH)), w = Math.round((p.w || maxW) * k), h = Math.round((p.h || maxH) * k);
  return div().id(id).relative().w(w).h(h).flex_none().when(Boolean(open), el => el.cursor_pointer().tooltip(T("Show large")).on_click((_e, cx) => { cx.stop_propagation(); open(cx); cx.notify(); })).child(image(`cache/kit/${p.name}`).w(w).h(h).rounded(10))
    // Dark pictures would have no edge on a dark page.
    .child(div().absolute().inset_0().rounded(10).border_1().border_color(t.border));
}
/** Its place while it's made ready. */
export const blank = (t, id, w, h) => div().id(id).w(w).h(h).flex_none().rounded(10).bg(t.hover).loop("opacity", { from: 1, to: 0.45, period: 900 });
