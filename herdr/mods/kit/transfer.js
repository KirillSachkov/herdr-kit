// A new thread from the one in the menu. The source stays fixed even if the list changes.
import { div } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import { checking, props } from "herdr";
import { here, nameOf, other, ready } from "./agents.js";
import { action } from "./comments.js";
import { Engine } from "./engine.js";
import { T } from "./lang.js";
import { only, transfers } from "./model.js";
import * as store from "./store.js";
import { EFFORTS, unlinked, wrong } from "./talk.js";
import { Menus } from "./menus.js";
import { Picker } from "./picker.js";
import { icon, iconButton, programIcon } from "./ui.js";

export class Transfer {
  constructor(cx) {
    this.row = props().row;
    this.kinds = this.row.through ? ["branch"] : transfers(this.row);
    this.kind = this.kinds[0];
    this.agent = this.row.limit ? other(this.row.agent) ?? ready(this.row.agent) : ready(this.row.agent);
    this.context = "latest";
    this.worktree = false;
    this.sets = { [this.row.agent]: { model: this.row.model, effort: this.row.effort } };
    this.engine = new Engine(cx, ["catalog"], (_topic, d) => { this.picker.catalog = d ?? {}; });
    this.picker = new Picker(this.engine, new Menus(null, () => this.back()), d => { this.picker.catalog = d; });
    this.input = TextareaState.new({ placeholder: T("Task or next step (optional for handoff)") });
    this.input.set_auto_grow(2, 2);
    this.input.on("change", (_e, cx) => { this.error = ""; cx.notify(); });
    this.focus = cx.focus_handle();
    if (!checking()) this.focus.focus();
  }
  back() { this.picking = false; this.focus.focus(); }
  models(t, set) {
    const list = this.context === "brief" ? here().map(a => this.picker.menus.item(t, "give-to-" + a.id, this.agent === a.id, a.name, null, () => { this.agent = a.id; }, programIcon(t, { agent: a.id }))) : this.picker.items(t, {
      agent: this.agent, set, at: () => ({ project: this.row.project, folder: this.row.cwd }),
      hire: (_cx, id) => { this.agent = id; },
      choose: (_cx, change) => { this.sets[this.agent] = { ...this.sets[this.agent], ...change }; },
    });
    return v_flex().id("kit-transfer-model").track_focus(this.focus).size_full().p(10).gap(6).rounded(10).bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => { if (e.key === "escape") { this.back(); cx.notify(); cx.stop_propagation(); } })
      .child(h_flex().items_center().gap(8).child(iconButton(t, "give-back", "chevron-left", T("Back"), (_e, cx) => { this.back(); cx.notify(); })).child(this.context === "brief" ? T("Agent") : T("Agent and model")))
      .child(v_flex().id("give-models").flex_1().min_h(0).overflow_y_scrollbar().mode("hover").children(list));
  }
  run(cx, preview = false) {
    if (this.pending) return;
    const { row, kind, agent, context, worktree } = this, text = this.input.value().trim();
    if (!here().some(a => a.id === agent)) { this.error = T("No agents installed"); return; }
    if (kind !== "handoff" && kind !== "branch" && !text) { this.error = T("Enter a task"); this.input.focus(); return; }
    if (kind === "handoff" && context === "brief") {
      store.dismiss();
      store.please("handoff", { ...row, to: agent });
      return;
    }
    this.pending = true;
    this.error = "";
    cx.spawn(async cx => {
      try {
        // An agent in a terminal can have a session on disk without a Kit thread.
        const { chat } = row.chat ? row : await this.engine.call("chat.new", { agent: row.agent, session: row.session, cwd: row.cwd, title: row.title, open: false, mode: "ask" });
        const result = await this.engine.call("chat.transfer", {
          chat, workspace: row.workspace, kind, agent, text, through: row.through, ...this.sets[agent], full: context === "full", worktree, preview,
        });
        if (preview) { cx.write_to_clipboard(result.text); store.say(T("Copied"), row.title, "info"); }
        else { store.goTo(result); store.dismiss(); return; }
      } catch (e) {
        this.error = unlinked(wrong(e).why) && !preview ? T("Check the thread list before trying again.") : wrong(e).why;
      }
      this.pending = false;
      cx.notify();
    });
  }
  render(t) {
    const { row, kind, context } = this, branch = kind === "branch", hand = kind === "handoff" || branch, ask = hand && context === "brief";
    const labels = { branch: T("Continue in a new session"), handoff: T("Hand off"), report: T("Get a reply"), start: T("Independent") };
    const about = { branch: T("Includes this message. Later messages and tasks stay here."), handoff: T("The new thread takes over. The original stays in the list."), report: T("The answer comes back here and wakes this agent."), start: T("The new thread works on its own. No reply comes back.") };
    const choice = (field, value, label, glyph, disabled = false) => {
      const on = this[field] === value;
      return h_flex().id(`give-${field}-${value}`).flex_1().min_w(0).h(30).items_center().justify_center().gap(7).rounded(7).cursor_pointer()
        .bg(on ? t.selected : t.hover).text_color(on ? t.foreground : t.muted).border_1().border_color(on ? t.accent : t.hover)
        .when(disabled, el => el.opacity(0.5).tooltip(T("Clear the next step to let the agent write the brief")))
        .when(!disabled, el => el.hover(s => s.text_color(t.foreground)).on_click((_e, cx) => {
          if (this.pending || on) return;
          this[field] = value;
          if (field === "kind") this.context = "latest";
          this.error = "";
          cx.notify();
        }))
        .when(Boolean(glyph), el => el.child(glyph)).child(div().min_w(0).truncate().child(label));
    };
    const group = items => h_flex().w_full().flex_none().gap(6).children(items);
    const hint = text => div().h(20).flex_none().text_size(12).text_color(t.muted).truncate().child(text);
    const agents = here();
    if (!agents.some(a => a.id === this.agent)) this.agent = agents[0]?.id;
    const set = this.sets[this.agent] ?? {};
    if (this.picking) return this.models(t, set);
    const { name, known, effort } = this.picker.now(this.agent, set);
    const modes = [choice("context", "latest", T("Latest status")), choice("context", "full", T("Read full history"))];
    if (!branch && row.kind === "past") modes.push(choice("context", "brief", T("Ask for a brief"), null, Boolean(this.input.value().trim())));
    return v_flex().id("kit-transfer").track_focus(this.focus).size_full().p(18).gap(7).rounded(10).bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => { if (e.key === "escape") { store.dismiss(); cx.stop_propagation(); } else if (e.key === "enter" && this.focus.is_focused()) { this.run(cx); cx.stop_propagation(); cx.notify(); } })
      .child(h_flex().items_center().gap(8).flex_none().child(div().text_size(16).font_semibold().child(branch ? labels.branch : T("New thread")))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${nameOf(row.agent)} · ${only(row.title)}`))
        .child(iconButton(t, "give-close", "x", T("Close"), store.dismiss)))
      .when(!branch, el => el.child(group(this.kinds.map(id => choice("kind", id, labels[id])))))
      .when(branch, el => el.child(div().flex_none().px(9).py(7).rounded(7).bg(t.hover).truncate().child(only(row.excerpt))))
      .child(hint(about[kind]))
      .child(div().flex_none().font_semibold().child(T("Agent")))
      .child(h_flex().id("give-agents").h(38).flex_none().px(10).gap(8).items_center().rounded(8).bg(t.hover).cursor_pointer().hover(s => s.bg(t.selected))
        .on_click((_e, cx) => { if (!this.pending) { this.picking = true; if (!ask) this.picker.opened(cx, this.agent, known); this.focus.focus(); cx.notify(); } })
        .when(Boolean(agents.length), el => el.child(programIcon(t, { agent: this.agent })).child(nameOf(this.agent)))
        .child(div().min_w(0).flex_1().truncate().text_color(t.muted).child(!agents.length ? T("No agents installed") : ask || name === T("Model") ? "" : [name, EFFORTS[effort] ?? effort].filter(Boolean).join(" · ")))
        .child(icon("chevron-down", 12)))
      .child(div().flex_none().font_semibold().child(hand ? T("Context") : T("Folder")))
      .child(group(hand ? modes : [choice("worktree", false, T("Current folder")), choice("worktree", true, T("New worktree"))]))
      .child(hint(hand ? ask ? T("The current agent writes the brief and starts the next thread.") : context === "full" ? T("Reading the whole conversation uses more of your limit.") : T("First request, latest exchange and recent steps.") : this.worktree ? T("Starts from the current commit without uncommitted changes.") : T("Both agents will see the same files.")))
      .child(div().flex_1().min_h(0).when(!ask, el => el.p(9).bg(t.background).border_1().border_color(t.input).rounded(8).child(Textarea.new(this.input).w_full().text_size(13).line_height("18px").text_color(t.foreground))))
      .child(div().h(17).flex_none().text_size(12).text_color(t.blocked).truncate().when(Boolean(this.error), el => el.tooltip(this.error).child(this.error)))
      .child(h_flex().flex_none().items_center().gap(8)
        .when(hand && !ask, el => el.child(action(t, "give-copy", T("Copy brief"), false, cx => this.run(cx, true))))
        .child(div().flex_1()).child(action(t, "give-cancel", T("Cancel"), false, store.dismiss))
        .child(action(t, "give-go", this.pending ? T("Starting…") : hand ? T("Start session") : T("Start thread"), true, cx => this.run(cx))));
  }
}
