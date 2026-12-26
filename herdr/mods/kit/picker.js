// Who answers: the agent, its model, how hard it thinks and how fast. One menu for the message field and for whatever else starts a thread, so the two never drift apart.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { checking, home } from "herdr";
import { absent, agentOf, here, inShell, loginOf } from "./agents.js";
import { action } from "./comments.js";
import { keep, known as kept } from "./known.js";
import { T } from "./lang.js";
import { sift } from "./menus.js";
import { pill } from "./motion.js";
import * as store from "./store.js";
import { EFFORTS, modelName, speedsOf, suits, wrong } from "./talk.js";
import { icon, line, programIcon } from "./ui.js";

export class Picker {
  /** `heard(catalog)`: what the agents offer has been read anew. */
  constructor(engine, menus, heard) {
    Object.assign(this, { engine, menus, heard, catalog: {}, every: false, more: false });
    this.models = InputState.new({ placeholder: T("Find a model") }); this.models.on("change", (_e, cx) => cx.notify());
  }
  /** What `agent` runs with: `set` is chosen here, `actual` is the model that answers, the rest is its own settings. */
  now(agent, set, actual) {
    const now = this.catalog[agent]?.now ?? {}, models = (this.catalog[agent]?.models ?? []).filter(m => m.id !== "default"), id = set.model ?? actual ?? now.model, name = here().length ? modelName(id, models) ?? T("Model") : T("Install an agent");
    const known = models.find(m => m.id === id) ?? models.find(m => modelName(m.id, models) === name), effort = set.effort ?? now.effort, speeds = speedsOf(known), speed = speeds.find(s => s.id === (set.speed ?? now.speed)) ?? speeds[0];
    return { models, name, known, effort, speeds, speed, fast: Boolean(speed) && speed !== speeds[0], was: set.speed ?? now.speed };
  }
  opened(cx, agent, known) { this.every = this.more = false; this.models.set_value(""); this.recount(cx); this.offer(cx, agent); if (known) this.offer(cx, agent, known.id); }
  /** What an agent offers it tells when it's started: that waits for the person to choose it. With a model: how hard that one thinks. */
  offer(cx, agent, model) {
    const a = agentOf(agent), known = model && a.models?.find(m => m.id === model), key = `${agent}:${model ?? ""}`, asked = this.offered ??= new Map();
    if (!a.acp || !a.installed || checking() || model && (!known || known.efforts) || asked.get(key) === "" || Date.now() - (asked.get(`at:${key}`) ?? 0) < 3000) return;
    asked.set(key, ""); asked.set(`at:${key}`, Date.now());
    cx.spawn(async cx => { try { await this.engine.call("catalog.look", { agent, ...(model ? { model } : {}) }); asked.set(key, null); } catch (e) { asked.set(key, wrong(e).text); asked.set(`why:${key}`, e.code); } cx.notify(); });
  }
  /** Something may have been installed since. */
  recount(cx) { cx.spawn(async cx => { try { this.heard(await this.engine.call("catalog")); keep(kept().topics, "catalog", this.catalog); cx.notify(); } catch {} }); }

  /** The lines of the menu. `x`: { agent, set, actual, choose(cx, set), hire(cx, agent), at() }, `at` is where to log in: { project, folder }. `speed: false` leaves the speeds out. */
  items(t, x) {
    if (this.more || !here().length) return this.others(t);
    const { agent, set, choose } = x, { models, known, effort, speeds, speed, was } = this.now(agent, set, x.actual);
    const chips = (title, key, all, on) => [div().px(9).pt(3).pb(5).flex_none().text_size(12).text_color(t.dim).child(title),
      h_flex().px(5).pb(4).gap(3).flex_none().flex_wrap().children(all.map(x => h_flex().id(`kit-${key}-${x.id}`).h(26).px(9).items_center().rounded(7).cursor_pointer().text_size(12.5).text_color(x.id === on ? t.foreground : t.muted).when(x.id === on, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { choose(cx, { [key]: x.id }); this.menus.close(); cx.notify(); }).child(x.name)))];
    const q = this.every ? this.models.value().trim().toLowerCase() : "", fit = models.filter(m => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)), few = this.every ? fit.slice(0, 80) : models.filter((m, i) => i < 5 || m === known), efforts = known?.efforts ?? [], said = this.offered?.get(`${agent}:`);
    return [
      this.team(t, x),
      ...(this.every && models.length > 12 ? [sift(t, this.models), line(t)] : []),
      ...few.map(m => this.menus.item(t, `kit-model-${m.id}`, m === known, modelName(m.id, models), null, cx => choose(cx, suits(m, { effort: set.effort, speed: was })))),
      ...(this.every && fit.length > few.length ? [div().px(9).py(6).flex_none().text_size(12).text_color(t.dim).child(T`And ${fit.length - few.length} more, narrow the search`)] : []),
      ...(!this.every && few.length < models.length ? [h_flex().id("kit-models-all").h(29).px(9).flex_none().items_center().rounded(8).cursor_pointer().text_size(12.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { this.every = true; cx.notify(); }).child(T`${models.length - few.length} more`)] : []),
      ...(!models.length || said ? [v_flex().p(9).gap(8).flex_none().items_start().text_color(t.dim).child(div().line_height("18px").child(said || (said === null ? T("The agent chooses the model itself") : T("Asking for the list of models…"))))
        .children(this.offered?.get(`why:${agent}:`) === "login" ? [action(t, "kit-agent-login", T("Log in"), false, () => { const { project, folder } = x.at(); this.menus.close(); store.start(project ?? null, loginOf(agent), folder ?? home()); })] : [])] : []),
      ...(efforts.length ? [line(t), ...chips(T("Effort"), "effort", efforts.map(e => ({ id: e, name: EFFORTS[e] ?? e })), effort)] : []),
      ...(speeds.length && x.speed !== false ? [line(t), ...chips(T("Speed"), "speed", speeds, speed.id),
        div().px(9).pb(6).flex_none().text_size(12).line_height("16px").text_color(t.dim).child(agent === "claude" ? T("Fast is paid from usage credits, beyond the plan") : T("A faster answer uses up the limits sooner"))] : []),
    ];
  }
  /** The agents to choose from. Two stand side by side, more take as many rows as they need. */
  team(t, { agent, hire }) {
    const all = here(), two = all.length === 2, at = all.findIndex(a => a.id === agent);
    const pick = a => (_e, cx) => { this.every = false; hire(cx, a.id); this.offer(cx, a.id); cx.notify(); };
    return h_flex().relative().flex_none().p(2).mb(5).gap(two ? 0 : 2).rounded(9).bg(t.hover).when(!two, el => el.flex_wrap())
      .children(two && at >= 0 ? [pill(t, "kit-agent", 2 + at * 122, 122, 28, 2, 7)] : [])
      .children(all.map(a => h_flex().id(`kit-agent-${a.id}`).h(28).gap(7).items_center().justify_center().rounded(7).cursor_pointer().when(two, el => el.w(122)).when(!two, el => el.px(9).when(a.id === agent, el => el.bg(t.popover)).hover(s => s.text_color(t.foreground)))
        .text_color(a.id === agent ? t.foreground : t.dim).on_click(pick(a)).child(programIcon(t, { agent: a.id }, 13)).child(a.name)))
      .children(absent().length ? [h_flex().id("kit-agent-more").size(28).flex_none().items_center().justify_center().rounded(7).cursor_pointer().text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip(T("More agents")).accessibility_label(T("More agents")).on_click((_e, cx) => { this.more = true; cx.notify(); }).child(icon("plus", 14))] : []);
  }
  /** Those that aren't here yet. The person's own terminal runs what their makers tell to run. */
  others(t) {
    return [
      !here().length ? div().px(9).pt(6).pb(5).flex_none().line_height("18px").text_color(t.dim).child(T("There are no agents yet. Choose one to install: a terminal will open")) : h_flex().id("kit-agent-back").h(30).px(7).gap(7).flex_none().items_center().rounded(8).cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { this.more = false; cx.notify(); }).child(icon("chevron-left", 13)).child(T("Install in a terminal")),
      line(t),
      ...absent().map(a => this.menus.item(t, `kit-install-${a.id}`, false, a.name, null, () => store.start(null, a.install ? inShell(a.install) : null, home()), programIcon(t, { agent: a.id }, 14)).tooltip(a.install ?? a.name)),
    ];
  }
}
