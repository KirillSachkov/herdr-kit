// What is left of each plan, when it comes back, and the resets the person may use.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { Engine } from "./engine.js";
import { T, Tn, day, grouped } from "./lang.js";
import { ago, limitsOf, resetTime, resetWords, weekOf } from "./model.js";
import { GLIDE } from "./motion.js";
import { short } from "./spec.js";
import * as store from "./store.js";
import { wrong } from "./talk.js";
import { nameOf } from "./agents.js";
import { icon, iconButton, programIcon, spinner, toggle } from "./ui.js";

/** Claude Code neither counts nor uses resets outside its own terminal: https://support.claude.com/en/articles/17007452-limit-resets */
const CLAUDE = "https://claude.ai/settings/usage";
/** How a reset of Codex ended, in the words of its protocol. */
const ENDS = {
  reset: T("Done, the limit is full again"),
  nothingToReset: T("The limit is already full, so the reset is still yours"),
  noCredit: T("There are no resets left"),
  alreadyRedeemed: T("The reset has gone through, the limit is full again"),
};

/** How soon to worry about what is left, in percent; `calm` while there's enough. */
export const alarm = (t, left, calm) => left <= 10 ? t.blocked : left <= 25 ? t.working : calm;

export class Limits {
  constructor(cx) {
    this.days = weekOf(Date.now());
    this.engine = new Engine(cx, ["usage"], (_, data) => { this.data = data; });
  }
  count(cx) {
    this.asked = true;
    cx.spawn(async cx => {
      const days = this.days.map(d => d.toISOString().slice(0, 19));
      try { this.week = await this.engine.call("usage.week", { days, since: +this.days[0] }); }
      catch { this.failed = true; }
      cx.notify();
    });
  }
  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async cx => {
      try { this.data = await this.engine.call("usage"); } catch {}
      this.busy = false;
      cx.notify();
    });
  }
  /** `use`: { ask }, { busy }, { end } or { error }, what goes on with a reset. */
  spend(cx) {
    if (this.use?.busy) return;
    this.use = { busy: true };
    cx.spawn(async cx => {
      try { this.use = { end: await this.engine.call("usage.reset") }; }
      catch (e) { this.use = { error: wrong(e).why }; }
      cx.notify();
    });
  }

  render(t, cx) {
    if (this.engine.ws && !this.asked) this.count(cx);
    const now = Date.now(), auto = store.autoLimits(), line = () => div().h(1).flex_none().bg(t.border);
    return v_flex().w_full().p(14).gap(14).rounded(10).bg(t.popover).text_color(t.dim).text_size(12)
      .child(h_flex().h(20).mb(-2).flex_none().items_center().gap(7)
        .child(div().text_size(13).font_semibold().text_color(t.foreground).child(T("Left")))
        .child(div().flex_1())
        .child(this.busy ? h_flex().size(24).items_center().justify_center().child(spinner(13)) : iconButton(t, "kit-limits-refresh", "reload", this.data?.at ? T`Refresh. Updated: ${ago(this.data.at, now)}` : T("Refresh"), (_e, cx) => { this.refresh(cx); cx.notify(); }, 13)))
      .child(this.plan(t, "claude", now)).child(line()).child(this.plan(t, "codex", now)).child(line())
      .child(h_flex().flex_none().items_center().gap(10).child(div().flex_1().min_w(0).child(T("At 0%, refresh when the limit resets")))
        .child(toggle(t, "kit-auto-limits", auto, T("At 0%, refresh when the limit resets"), () => store.toggleLimits())));
  }

  plan(t, id, now) {
    const data = this.data?.[id], { all, error, left } = limitsOf(data);
    return v_flex().gap(11).flex_none()
      .child(h_flex().h(24).flex_none().items_center().gap(8).child(programIcon(t, { agent: id }, 16))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(t.foreground).child(nameOf(id)))
        .children(id === "claude" ? [this.pill(t, "claude-resets", T("Resets"), T("Claude shows and uses its resets on claude.ai only"), () => { store.outside({ url: CLAUDE }); store.dismiss(); }, "open")] : this.resets(t, data?.resets)))
      .when(id === "codex" && Boolean(this.use), el => el.child(this.using(t, data?.resets, left)))
      .children(all.map((w, i) => this.window(t, `${id}-${i}`, w, now)))
      .when(Boolean(error), el => el.child(div().id(`problem-${id}`).tooltip(error).text_color(t.blocked).child(T("Limits unavailable"))))
      .child(this.tokens(t, id));
  }
  window(t, id, w, now) {
    const left = Math.max(0, Math.round(100 - w.percent)), { near, exact } = resetWords(resetTime(w.resets), now), color = alarm(t, left, t.foreground);
    return v_flex().gap(6).flex_none()
      .child(h_flex().items_center().gap(7).child(div().flex_none().text_color(t.foreground).child(w.name))
        .child(div().id(`resets-${id}`).flex_1().min_w(0).truncate().when(Boolean(exact), el => el.tooltip(T`Resets ${exact}`)).child(near && T`resets ${near}`))
        .child(div().flex_none().font_medium().text_color(color).child(`${left}%`)))
      .child(div().w_full().h(4).rounded(2).bg(t.selected).overflow_hidden()
        .child(div().id(`left-${id}`).h(4).rounded(2).w(`${left}%`).bg(alarm(t, left, t.ansi2)).transition("width", GLIDE)));
  }
  /** Seven days in a line, the highest one as tall as the row. */
  tokens(t, id) {
    const counts = this.week?.[id], sum = counts?.reduce((a, b) => a + b, 0), peak = Math.max(1, ...counts ?? []);
    return h_flex().h(18).flex_none().items_center().gap(10).child(div().flex_1().min_w(0).truncate().child(T("Tokens · 7 days")))
      .when(Boolean(counts), el => el.child(h_flex().h(18).flex_none().items_end().children(counts.map((n, i) => {
        const label = T`${day(this.days[i])} · Tokens: ${grouped(n)}`;
        return h_flex().id(`tokens-${id}-${i}`).w(8).h(18).justify_center().items_end().tooltip(label).accessibility_label(label)
          .child(div().w(5).h(n ? Math.max(3, Math.round(16 * n / peak)) : 2).rounded(1.5).bg(n ? t.muted : t.selected));
      }))))
      .child(div().id(`tokens-${id}`).flex_none().when(Boolean(sum), el => el.tooltip(grouped(sum))).text_color(t.foreground).child(counts ? short(sum) : this.failed ? T("Unavailable##tokens") : "…"));
  }

  pill(t, id, text, about, run, glyph) {
    return h_flex().id(`kit-${id}`).h(24).px(9).gap(5).flex_none().items_center().rounded(12).border_1().border_color(t.border).text_color(t.muted).tooltip(about)
      .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { run(cx); cx.notify(); })
      .child(icon(glyph, 11)).child(text);
  }
  /** How many there are; a press asks before it uses one. An older Codex doesn't tell: then there's nothing here. */
  resets(t, r) {
    if (!r) return [];
    if (!r.count) return [div().flex_none().child(T("No resets"))];
    const till = r.until ? T`The first one is good until ${day(new Date(r.until))}` : T("Fills the limit up at once");
    return [this.pill(t, "codex-resets", Tn(r.count, "{} reset", "{} resets"), till, () => { if (!this.use?.busy) this.use = this.use?.ask ? null : { ask: true }; }, "undo")];
  }
  using(t, r, left) {
    const { ask, busy, end, error } = this.use;
    const button = (id, text, run, main) => h_flex().id(`kit-reset-${id}`).h(26).px(11).flex_none().items_center().rounded(7).cursor_pointer().bg(main ? t.accent : t.selected).text_color(main ? t.accent_foreground : t.foreground).hover(s => s.opacity(0.86))
      .on_click((_e, cx) => { run(cx); cx.notify(); }).child(text);
    const title = ask ? T("Use one reset now?") : busy ? T("Resetting the limit…") : error ? T("Couldn't confirm the reset") : ENDS[end] ?? T("There is no word on how the reset ended");
    const about = ask ? [left ? T`${left}% is still left.` : "", r?.until ? T`The reset is good until ${day(new Date(r.until))}.` : ""].filter(Boolean).join(" ") : error ? T`${error}. Trying again won't use up a second one.` : "";
    return v_flex().w_full().flex_none().p(11).gap(5).rounded(9).bg(t.hover)
      .child(h_flex().items_center().gap(7).when(Boolean(busy), el => el.child(spinner(13))).when(end === "reset" || end === "alreadyRedeemed", el => el.child(icon("check", 13).text_color(t.ansi2)))
        .child(div().flex_1().min_w(0).text_color(t.foreground).child(title)))
      .when(Boolean(about), el => el.child(div().child(about)))
      .when(Boolean(ask || error), el => el.child(h_flex().pt(5).gap(7).justify_end().child(button("no", T("Cancel"), () => { this.use = null; })).child(button("yes", error ? T("Try again") : T("Use##reset"), cx => this.spend(cx), true))));
  }
}
