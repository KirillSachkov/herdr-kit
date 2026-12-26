// The menu of the message field for another mod that starts a thread: who does the work, and where. docs/architecture.md, "Tabs of other mods", is the side of the one who asks.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, props } from "herdr";
import { agentOf, here } from "./agents.js";
import { action } from "./comments.js";
import { Engine } from "./engine.js";
import { T } from "./lang.js";
import { Menus } from "./menus.js";
import { Picker } from "./picker.js";
import * as store from "./store.js";
import { icon, line } from "./ui.js";

export class Give {
  constructor(cx) {
    this.agent = store.lastAgent();
    // By agent, what is chosen here over what it was last set to.
    this.sets = {};
    this.worktree = false;
    this.focus = cx.focus_handle();
    if (!checking()) this.focus.focus();
    // Nothing closes at a press here: the menu stays until the work is given.
    this.picker = new Picker(new Engine(cx, ["catalog"], (_topic, d) => { this.picker.catalog = d ?? {}; }), new Menus(null, () => {}), d => { this.picker.catalog = d ?? {}; });
    this.engine = this.picker.engine;
    if (!checking()) this.picker.opened(cx, this.agent, null);
  }
  get set() { return { ...store.taste(this.agent), ...this.sets[this.agent] }; }
  go() {
    const { model, effort } = this.set;
    // A new chat begins with whom the last thread was begun with; a menu that was only looked at changes nothing.
    store.setAgent(this.agent);
    if (this.sets[this.agent]) store.setTaste(this.agent, this.sets[this.agent]);
    store.gave.post({ ask: props().ask, agent: this.agent, model: model ?? null, effort: effort ?? null, worktree: this.worktree });
    store.dismiss();
  }
  render(t) {
    const able = Boolean(agentOf(this.agent).installed && here().length);
    const list = this.picker.items(t, {
      agent: this.agent, set: this.set, speed: false, at: () => ({}),
      choose: (_cx, x) => { this.sets[this.agent] = { ...this.sets[this.agent], ...x }; },
      hire: (_cx, id) => { this.agent = id; },
    });
    return v_flex().id("kit-give").track_focus(this.focus).w_full().rounded(12).border_1().border_color(t.border).bg(t.popover).text_size(13).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") store.dismiss(); else if (e.key === "enter" && able) this.go(); else return; cx.stop_propagation(); })
      .child(v_flex().id("kit-give-list").w_full().max_h(400).p(5).overflow_y_scroll().children(list))
      .when(!this.picker.more && able, el => el.child(v_flex().w_full().flex_none().px(5).pb(5).child(line(t))
        .when(Boolean(props().tree), el => el.child(h_flex().id("kit-give-tree").w_full().h(31).px(9).gap(9).flex_none().items_center().rounded(8).cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.worktree = !this.worktree; cx.notify(); })
          .child(icon("worktree", 14).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().child(T("New worktree"))).child(h_flex().w(14).flex_none().justify_center().children(this.worktree ? [icon("check", 13).text_color(t.accent)] : []))))
        .child(h_flex().w_full().px(4).pt(4).pb(3).justify_end().child(action(t, "kit-give-go", T("Start thread"), true, () => this.go())))));
  }
}
