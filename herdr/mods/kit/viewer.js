// Files that aren't text to edit, and texts that have a look: tables, pages, pictures, sound. The engine makes them into what the window can draw.
import { div, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Scrollbar } from "gpui-base";
import { appHome } from "herdr";
import { isMarkdown } from "./code.js";
import { action } from "./comments.js";
import { codeFont } from "./font.js";
import { grouped, T, Tn } from "./lang.js";
import { Live } from "./live.js";
import { blocks, pictures } from "./markdown.js";
import { empty, Rows } from "./panel.js";
import { dark } from "./plot.js";
import { prose } from "./prose.js";
import { columns, order, turn } from "./sheet.js";
import { outside, revealed } from "./store.js";
import { resolve, unlinked, wrong } from "./talk.js";
import { blank, copyButton, icon, iconButton, leaf, linked, lost, shown } from "./ui.js";

const PAD = 14, HEAD = 30, ROW = 28, PORTION = 200;
/** What each kind of a file is called on the button that shows it so. */
const VIEWS = {
  md: ["file-text", T("Page")], page: ["file-text", T("Document")], web: ["globe", T("Page")], sheet: ["list", T("Table")], diagram: ["layers", T("Diagram")], image: ["image", T("Picture")],
  pdf: ["file-text", "PDF"], video: ["play", T("Video")], audio: ["file-text", T("Sound")], font: ["file-text", T("Font")], archive: ["archive", T("Contents")], base: ["list", T("Tables")], other: ["file-text", T("Document")], dir: ["folder", T("Folder")],
};
/** How a file can be shown besides its text; null: only as text. */
export const formOf = d => d.kind === "text" ? isMarkdown(d.path) ? "md" : /\.(mmd|mermaid)$/i.test(d.path) ? "diagram" : d.look ?? null : VIEWS[d.kind] ? d.kind : null;
export const viewOf = form => ({ glyph: VIEWS[form][0], label: VIEWS[form][1] });
/** What the button to another program says. */
export const opener = d => d.kind === "dir" ? revealed() : /\.x?html?$/i.test(d.path) ? T("Open in the browser") : T("Open in its app");
export const openOut = d => outside(d.full);

export class Viewer {
  /** `show(path)`: opens a picture of a page; `go(d)`: what a press on a link does there. */
  constructor(cx, engine, { show, go }) {
    this.engine = engine; this.show = show; this.go = go;
    // Only what is near the screen is drawn: a page of a PDF is a picture of its own.
    this.leaves = new Rows(cx, "kit-leaves", 0);
    this.cells = new Rows(cx, "kit-cells", 40, false);
    this.across = ScrollHandle.new();
    // Pages and videos are alive: the engine's browser shows them.
    this.live = new Live(cx, engine, "file", { go: url => { if (this.at) this.go(this.now)(url, cx); } });
  }
  /** Which file is open, `form`: as what; and whether anybody sees it. */
  watch(form, seen) {
    const here = form === "web" || form === "video";
    // One that is being got ready isn't open yet.
    if (this.live.on && !here && Date.now() - this.live.began > 1500) this.live.close(); else if (this.live.on && here && !seen) this.live.hide(true);
  }

  /** What the engine made of the file: { v, error }. The last stays until the next is ready. */
  ask(cx, d, how) {
    const s = d.seen ??= {}, key = `${how} ${d.version}`;
    // What was made for another look is none of this one.
    if (s.how && s.how !== how) Object.assign(s, { key: null, how, v: null, error: null });
    if (s.key === key || s.asked === key || !this.engine.ws) return s;
    s.asked = key;
    this.engine.call("view", { path: d.full, how, dir: `${appHome()}/cache/kit` }, true).then(v => ({ v, error: null }), e => unlinked(e.message) ? null : { v: null, error: wrong(e, T("Can't show the file")).text })
      .then(r => { if (s.asked !== key) return; s.asked = null; if (r) Object.assign(s, r, { key, how, version: d.version, order: null }); if (this.at === d.full || !this.at) cx.notify(); });
    return s;
  }

  /** Whether everything the first screen of a file needs is here; asks for what isn't. `w`: the room it will have. */
  ready(t, cx, d, form, w, h) {
    const pics = text => {
      const dir = d.full.slice(0, d.full.lastIndexOf("/")) || "/";
      return blocks(text.slice(0, 20_000)).slice(0, 30).filter(b => b.kind !== "code").flatMap(b => pictures(text.slice(b.start, b.end)) ?? []).filter(x => x.pic).map(x => resolve(dir, x.pic)).filter(f => !shown(this.engine, f, d.version) && !lost(f, d.version)).length === 0;
    };
    if (!form || form === "md") return !form || pics(d.text);
    if (form === "dir" || form === "diagram") return true;
    if (form === "image") return Boolean(shown(this.engine, d.full, d.version) || lost(d.full, d.version));
    if (this.lives(d, form)) return this.alive(t, cx, d, form, w, h) || this.live.ready;
    const s = this.ask(cx, d, form), v = s.v;
    if (s.error) return true;
    if (!v) return false;
    if (v.page !== undefined) return pics(v.page);
    return !v.pages || Boolean(leaf(this.engine, d.full, d.version, 0, sharp(w)));
  }
  /** A video the browser can't play, and any where there is none, is shown in pictures. */
  lives(d, form) { return form === "web" || form === "video" && d.pictures !== d.version; }
  /** Brings the page up in the browser; told what went wrong before that. */
  alive(t, cx, d, form, w, h) {
    const s = form === "video" ? this.ask(cx, d, "player") : null, url = s ? s.v?.player : d.full;
    this.now = d;
    if (url) this.live.show(url, d.version, w, h, dark(t));
    if (form === "video" && (s.error || this.live.url === url && (this.live.failed || this.live.error))) { d.pictures = d.version; cx.timer.after(1, cx => { this.live.close(); cx.notify(); }); }
    return s?.error ?? null;
  }

  render(t, cx, d, form, w, h) {
    // Another file starts at its top.
    if (this.at !== d.full) { this.hush(); this.at = d.full; this.leaves.home(); this.cells.home(); }
    if (form === "dir") return this.folder(t, cx, d);
    if (form === "image") return this.picture(t, d, w, h);
    if (form === "diagram") return this.page(t, d, `\`\`\`mermaid\n${d.text.trimEnd()}\n\`\`\``, w);
    if (this.lives(d, form)) { this.alive(t, cx, d, form, w, h); return this.live.ready ? this.live.render(t, w, h, { url: d.full }) : this.wait(t, cx, d, form); }
    const s = this.ask(cx, d, form), v = s.v;
    if (s.error) return v_flex().flex_1().child(empty(t, s.error)).child(h_flex().px(PAD).child(action(t, "kit-open", opener(d), false, () => { openOut(d); })));
    if (!v) return this.wait(t, cx, d, form);
    if (v.tables) return this.table(t, d, s, w);
    if (v.page !== undefined) return this.page(t, d, v.page, w);
    if (v.pages) return this.pdf(t, d, v.pages, w);
    if (v.shots) return this.shots(t, d, v, w);
    return this.sound(t, cx, d, v);
  }
  /** What comes in a moment needs no word about waiting. */
  wait(t, cx, d, form) {
    d.since ??= Date.now();
    if (Date.now() - d.since < 350) { cx.timer.after(360, cx => cx.notify()); return div().flex_1(); }
    return h_flex().flex_1().items_center().justify_center().gap(8).text_color(t.dim).child(icon("comet", 13).spin(1300)).child(T("Opening…"));
  }
  foot(t, ...said) { return h_flex().h(30).flex_none().px(PAD).gap(10).items_center().border_t(1).border_color(t.border).text_size(11.5).text_color(t.dim).children(said.filter(Boolean)); }

  // Pictures: one, or many one under another

  picture(t, d, w, h) {
    const p = shown(this.engine, d.full, d.version), why = lost(d.full, d.version);
    if (!p) return why ? v_flex().flex_1().child(empty(t, why)) : h_flex().flex_1().p(PAD).child(blank(t, "kit-picture-wait", Math.max(40, w - PAD * 2), Math.min(320, h * 0.6)));
    const fit = Math.min(1, (w - PAD * 2) / (p.w || 1), (h - PAD * 2 - 30) / (p.h || 1)), k = d.whole ? 1 : fit, big = fit < 1;
    const el = div().id("kit-picture").flex_none().when(big, x => x.cursor_pointer().on_click((_e, cx) => { d.whole = !d.whole; cx.notify(); }).tooltip(d.whole ? T("Fit") : T("Show at full size")))
      .child(p.w ? image(`cache/kit/${p.name}`).w(Math.round(p.w * k)).h(Math.round(p.h * k)) : image(`cache/kit/${p.name}`).max_w_full().max_h_full());
    return v_flex().flex_1().min_h(0).child(d.whole && big ? div().flex_1().min_h(0).relative().child(div().id("kit-picture-all").absolute().inset_0().overflow_scroll().child(el)).child(Scrollbar.new("kit-picture-all").absolute().inset_0())
      : h_flex().flex_1().min_h(0).p(PAD).items_center().justify_center().child(el)).children(p.w ? [this.foot(t, `${p.w} × ${p.h}`)] : []);
  }
  pdf(t, d, pages, w) {
    const wide = paper(w), tall = pages.map(([pw, ph]) => Math.round(ph * wide / pw));
    return v_flex().flex_1().min_h(0).child(this.leaves.render(tall.map(h => h + 12), i => h_flex().w_full().h(tall[i] + 12).flex_none().justify_center().items_start().child(this.sheet(t, `kit-leaf-${i}`, leaf(this.engine, d.full, d.version, i, sharp(w)), wide, tall[i]))))
      .child(this.foot(t, count(pages.length, "{} page", "{} pages")));
  }
  sheet(t, id, p, w, h) { return p ? div().id(id).w(w).h(h).flex_none().rounded(4).border_1().border_color(t.border).overflow_hidden().child(image(`cache/kit/${p.name}`).size_full()) : blank(t, id, w, h); }
  shots(t, d, v, w) {
    const room = w - PAD * 2, gap = 12, all = v.shots.map(s => { const k = Math.min(1, room / s.w); return { ...s, w: Math.round(s.w * k), h: Math.round(s.h * k) }; });
    return v_flex().flex_1().min_h(0).child(this.leaves.render(all.map(s => s.h + gap), i => h_flex().w_full().h(all[i].h + gap).flex_none().justify_center().items_start().child(image(`cache/kit/${all[i].name}`).w(all[i].w).h(all[i].h))))
      .child(this.foot(t, v.seconds != null && clock(v.seconds), div().flex_1().child(T("Frames of the video")), action(t, "kit-watch", T("Watch in an app"), true, () => { openOut(d); }).h(22)));
  }

  /** A folder from elsewhere: what is in it, to press on. */
  folder(t, cx, d) {
    const s = d.seen ??= {};
    if (!s.v && !s.asked && this.engine.ws) { s.asked = true; this.engine.call("tree", { root: d.full, dirs: [""] }).then(r => { s.v = r[""] ?? []; }, () => { s.asked = false; }); }
    if (!s.v) return this.wait(t, cx, d);
    return s.v.length ? this.leaves.render(s.v.map(() => 27), i => { const [name, dir] = s.v[i]; return div().px(6).w_full().flex_none().child(h_flex().id(`kit-in-${i}`).h(27).w_full().px(8).gap(7).items_center().rounded(6).cursor_pointer().hover(x => x.bg(t.hover))
      .on_click((_e, cx) => { this.show(`${d.full}/${name}`); cx.notify(); }).child(icon(dir ? "folder" : "file-text", 13).text_color(t.dim)).child(div().min_w(0).truncate().child(name))); }) : empty(t, T("The folder is empty"));
  }

  // Sound

  sound(t, cx, d, v) {
    const on = this.playing?.full === d.full, w = 260, left = on && v.seconds ? v.seconds * 1000 : 0;
    if (on && !this.playing.runs) { const p = this.playing; cx.timer.after(30, cx => { p.runs = true; cx.notify(); }); }
    return v_flex().flex_1().items_center().justify_center().gap(14)
      .child(h_flex().id("kit-play").size(52).items_center().justify_center().rounded(26).bg(t.solid).text_color(t.solid_foreground).cursor_pointer().hover(s => s.opacity(0.85)).accessibility_label(on ? T("Stop") : T("Play"))
        .on_click((_e, cx) => { if (on) this.hush(); else this.play(d); cx.notify(); }).child(icon(on ? "stop" : "play", 20)))
      .child(div().w(w).h(3).rounded(2).bg(t.hover).child(div().h_full().rounded(2).bg(t.accent).w(on && this.playing.runs ? w : 0).when(left > 0, el => el.transition("width", { duration: Math.round(left), easing: "linear" }))))
      .children([v.seconds != null && div().text_size(12).text_color(t.dim).child(clock(v.seconds)), this.deaf?.full === d.full && div().text_size(12.5).text_color(t.blocked).child(this.deaf.why)].filter(Boolean));
  }
  play(d) {
    const mine = this.playing = { full: d.full }; this.deaf = null;
    this.engine.call("play", { path: d.full }).catch(e => { if (!unlinked(e.message)) this.deaf = { full: d.full, why: wrong(e, T("Couldn't play the sound")).text }; }).then(() => { if (this.playing === mine) this.playing = null; });
  }
  /** Called when the file is left, too. */
  hush() { if (this.playing) { this.playing = null; this.engine.call("hush").catch(() => {}); } }

  // Documents told in Markdown

  page(t, d, text, w) {
    if (d.told?.text !== text) { const l = blocks(text); d.told = { text, list: l, limit: PORTION }; }
    const { list, limit } = d.told, more = list.length - limit, part = more > 0 ? text.slice(0, list[limit - 1].end) : text;
    const look = { engine: this.engine, cwd: d.full.slice(0, d.full.lastIndexOf("/")) || "/", at: d.version, show: p => this.show(p.path), link: s => linked(this.engine, [d.full.slice(0, d.full.lastIndexOf("/")) || "/"], s) };
    return div().flex_1().min_h(0).w_full().relative()
      .child(v_flex().id(`kit-told-${d.full}`).absolute().inset_0().overflow_y_scroll().track_scroll(d.scroll).px(20).pt(6).pb(40).gap(12)
        .child(prose(t, `kit-told-${d.full}`, part, this.go(d), Math.max(100, w - 40), look))
        .children(more > 0 ? [h_flex().child(action(t, "kit-told-more", T`Show ${Math.min(PORTION, more)} more of ${more}`, false, () => { d.told.limit += PORTION; }))] : [])
        .children(text.trim() ? [] : [empty(t, T("The document is empty"))]))
      .child(Scrollbar.vertical(`kit-told-${d.full}`).absolute().inset_0());
  }

  // Tables

  table(t, d, s, w) {
    const all = s.v.tables, look = d.table ??= { n: 0, sort: null, cell: null }, n = Math.min(look.n, all.length - 1), { rows, total } = all[n];
    if (s.order?.n !== n || s.order.sort !== look.sort) s.order = { n, sort: look.sort, cols: s.order?.n === n ? s.order.cols : columns(rows), list: order(rows, look.sort) };
    const { cols, list } = s.order, sum = cols.reduce((a, c) => a + c.w, 0), wide = Math.max(sum, w), font = codeFont().family;
    // Words in the last column may take what is left of the panel.
    const width = i => i === cols.length - 1 && !cols[i].num ? cols[i].w + wide - sum : cols[i].w;
    const cell = (c, i) => div().w(width(i)).flex_none().px(10).truncate().when(c.num, el => el.text_right());
    const row = k => { const r = rows[list[k]]; return h_flex().id(`kit-row-${list[k]}`).h(ROW).w_full().flex_none().items_center().border_b(1).border_color(t.border).hover(x => x.bg(t.hover))
      .children(cols.map((c, i) => cell(c, i).id(`kit-cell-${list[k]}-${i}`).h_full().flex().items_center().when(c.num, el => el.justify_end()).when(look.cell?.r === list[k] && look.cell.c === i, el => el.bg(t.selected)).when(Boolean(r[i]), el => el.on_click((_e, cx) => { look.cell = look.cell?.r === list[k] && look.cell.c === i ? null : { r: list[k], c: i }; cx.notify(); }))
        .child(div().min_w(0).truncate().child((r[i] ?? "").replace(/\s*\n\s*/g, " ↵ "))))); };
    const at = look.cell && rows[look.cell.r]?.[look.cell.c] !== undefined ? look.cell : null, said = at && rows[at.r][at.c];
    return v_flex().flex_1().min_h(0).children([
      all.length > 1 && h_flex().id("kit-sheets").flex_none().px(10).pb(6).gap(4).flex_wrap().children(all.map((x, i) => h_flex().id(`kit-sheet-${i}`).h(24).px(9).items_center().rounded(6).text_size(12).cursor_pointer().bg(i === n ? t.selected : "#00000000").text_color(i === n ? t.foreground : t.muted).hover(x => x.bg(t.hover))
        .on_click((_e, cx) => { Object.assign(look, { n: i, sort: null, cell: null }); this.cells.home(); cx.notify(); }).child(x.name || T`Sheet ${i + 1}`))),
      div().flex_1().min_h(0).relative().text_size(12).child(div().id("kit-across").absolute().inset_0().overflow_scroll().track_scroll(this.across).child(v_flex().w(wide).h_full()
        .child(h_flex().h(HEAD).w_full().flex_none().items_center().border_b(1).border_t(1).border_color(t.border).bg(t.surface).children(cols.map((c, i) => cell(c, i).id(`kit-head-${i}`).h_full().flex().items_center().gap(4).when(c.num, el => el.justify_end()).font_semibold().cursor_pointer().hover(x => x.bg(t.hover))
          .on_click((_e, cx) => { look.sort = turn(look.sort, i); this.cells.home(); cx.notify(); }).child(div().min_w(0).truncate().child(c.name || " ")).children(look.sort?.at === i ? [icon(look.sort.down ? "arrow-down" : "arrow-up", 11).text_color(t.dim)] : []))))
        .child(v_flex().flex_1().min_h(0).font_family(font).text_size(11.5).child(this.cells.render(list.map(() => ROW), row)))))
        .child(Scrollbar.horizontal("kit-across").absolute().inset_0()).child(Scrollbar.vertical("kit-cells").absolute().left(0).right(0).bottom(0).top(HEAD)),
      at && h_flex().flex_none().items_start().gap(8).pl(PAD).pr(8).py(8).border_t(1).border_color(t.border).child(v_flex().id("kit-cell-all").flex_1().min_w(0).max_h(160).overflow_y_scroll().gap(2).child(div().text_size(11.5).text_color(t.dim).child(cols[at.c].name || T`Column ${at.c + 1}`)).child(div().w_full().text_size(12.5).line_height("19px").child(said)))
        .child(copyButton(t, "kit-cell-copy", T("Copy"), said)).child(iconButton(t, "kit-cell-close", "x", T("Close"), (_e, cx) => { look.cell = null; cx.notify(); }, 13)),
      this.foot(t, `${count(Math.max(0, total - 1), "{} row", "{} rows")}${total > rows.length ? T`, the first ${grouped(rows.length - 1)} are shown` : ""}`),
    ].filter(Boolean));
  }
}

/** How wide a page of a PDF is in a panel, and how wide it's drawn: to a step, so a panel that is pulled doesn't ask for all of them again. */
const paper = w => Math.min(1100, w - PAD * 2), sharp = w => Math.ceil(paper(w) / 200) * 200;
const clock = s => { const n = Math.round(s); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`; };
const count = (n, one, many) => Tn(n, one, many, grouped(n));
