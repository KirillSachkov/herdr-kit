// The lists that open on "/" and "@" in a field whose words go to an agent: the message, a comment on the code.
import { div } from "gpui-kit";
import { h_flex, v_flex, Popup, ScrollHandle } from "gpui-base";
import { home, window as shell } from "herdr";
import { known } from "./known.js";
import { T } from "./lang.js";
import { base, only } from "./model.js";
import { zoom } from "./size.js";
import { commandOptions } from "./agents.js";
import { runOnPick, suggestions } from "./commands.js";
import { wanted } from "./talk.js";
import { FADE } from "./motion.js";
import { icon, spinner } from "./ui.js";

/** How tall a list may be, and how far from the edge of the window or the field it ends. */
const TALL = 296, EDGE = 24;
/** How long a list of commands is taken as it is; an older one is shown too, while a new one is on its way. */
const FRESH = 20_000;

export class Hints {
  /** `host`: { engine, agent(), cwd(), inner }. `inner`: the field is a part of what is sent, so nothing in it stands at the start of a message. `y`: where in the window the field is, if not at its bottom. */
  constructor(ta, host) {
    this.ta = ta;
    this.host = host;
    this.list = null;
    this.scroll = ScrollHandle.new();
  }
  /** There is something to choose: the arrows and Enter belong to the list. */
  get open() { return this.list?.items.length > 0; }
  close() { this.list = null; }
  release() { this.list = null; this.scroll.release(); }

  /** One request per folder and agent, however fast the letters come. */
  commands(agent, cwd, key) {
    if (this.asked?.key !== key) {
      const asked = this.asked = { key };
      asked.answer = this.host.engine.call("commands", { agent, cwd }, true).then(list => {
        known().commands.set(key, { at: Date.now(), list });
        return list;
      }).finally(() => { if (this.asked === asked) this.asked = null; });
    }
    return this.asked.answer;
  }

  /** Filter synchronously so Enter can never pick a match for the previous letter. */
  look(cx) {
    const agent = this.host.agent(), w = wanted(this.ta.value(), this.ta.selected_range().start, agent);
    if (!w) return this.close();
    const workspace = this.host.workspace?.(), scope = JSON.stringify(workspace);
    const file = w.kind === "file", cwd = this.host.cwd(), key = JSON.stringify([agent, cwd ?? home(), workspace]);
    const had = !file && known().commands.get(key), fresh = had && Date.now() - had.at < FRESH;
    const match = list => suggestions(commandOptions(agent), list, w.q, w.first && !this.host.inner);
    const files = file && !workspace && this.list?.scope === scope && this.list?.kind === "file" && this.list.start === w.start ? this.list.items : [];
    const l = this.list = { ...w, agent, cwd, scope, at: 0, items: file ? files : match(had?.list ?? []), waits: !file && !fresh };
    this.scroll.scroll_to_item(0);
    if (fresh) return;
    cx.spawn(async cx => {
      let all;
      try {
        if (file && workspace) {
          await cx.sleep(85);
          if (this.list !== l || scope !== JSON.stringify(this.host.workspace?.())) return;
          all = await this.host.engine.call("workspaces.find", { workspace, q: w.q });
        } else all = !file ? await this.commands(agent, cwd ?? home(), key) : cwd ? await this.host.engine.call("find", { root: cwd, q: w.q }) : [];
      }
      catch { l.fell = !file; if (file) all = []; }
      if (this.list !== l || scope !== JSON.stringify(this.host.workspace?.())) return;
      l.waits = false;
      if (all) {
        const picked = l.items[l.at];
        l.items = file ? all.slice(0, 40).map(name => ({ name })) : match(all);
        if (l.moved && picked) l.at = Math.max(0, l.items.findIndex(x => x.sign === picked.sign && x.name === picked.name));
      }
      if (!l.items.length && !l.fell) this.list = null;
      cx.notify();
    });
  }
  take(cx, i = this.list?.at, tab = false) {
    const l = this.list, x = l?.items[i];
    this.list = null;
    if (!x) return;
    if (l.scope !== JSON.stringify(this.host.workspace?.()) || l.agent !== this.host.agent() || l.cwd !== this.host.cwd()) return this.look(cx);
    const run = runOnPick(x, l.q, tab, l.end === this.ta.value().length);
    // In the middle of a text the space or the comma is there already.
    const apart = /^[\s,.;:!?)\]»”"]/.test(this.ta.value().slice(l.end)) ? "" : " ";
    this.ta.set_selected_range({ start: l.start, end: l.end });
    this.ta.replace(`${l.kind === "file" ? "@" : x.sign}${x.name}${run ? "" : apart}`);
    this.list = null;
    this.ta.focus();
    if (run) this.host.send(cx, false);
    cx.notify();
  }
  move(d) {
    const l = this.list;
    if (!l?.items.length) return;
    l.moved = true;
    l.at = (l.at + d + l.items.length) % l.items.length;
    this.scroll.scroll_to_item(l.at);
  }

  /** The keys of an open list, for the element around the field. `other`: its key context while there is none. */
  keys(el, other) {
    const act = (name, run) => { el = el.on_action(name, (_e, cx) => { run(cx); cx.notify(); }); };
    if (this.open || other) el = el.key_context(this.open ? "KitList" : other);
    act("kit_list_up", () => this.move(-1)); act("kit_list_down", () => this.move(1));
    act("kit_list_enter", cx => this.take(cx)); act("kit_list_tab", cx => this.take(cx, undefined, true)); act("kit_list_escape", () => this.close());
    return el;
  }
  /** Over the field, or under it where there is more room: { up, tall }. */
  get room() {
    const { y } = this.host, under = y == null ? 0 : (shell()?.height ?? 900) / zoom() - y - 3 * EDGE, up = y == null || y - EDGE >= Math.min(TALL, under);
    return { up, tall: y == null ? TALL : Math.max(100, Math.min(TALL, up ? y - EDGE : under)) };
  }
  /** `el` with the list beside it. */
  over(t, id, el, width, motion) {
    const l = this.list, shown = this.open || l?.waits || l?.fell, { up } = this.room;
    return Popup.new(id, el).anchor(up ? "bottom_left" : "top_left").w_full().when(Boolean(shown), el => el.content(motion ? motion.enter("list", this.menu(t, width), { rise: up ? 5 : -5, how: FADE, place: x => x }) : this.menu(t, width)));
  }
  menu(t, width) {
    const l = this.list, { up, tall } = this.room, row = i => h_flex().id(`kit-list-${i}`).h(30).px(9).gap(9).flex_none().items_center().rounded(7);
    const status = l.waits ? [row("wait").text_color(t.dim).child(spinner(13)).child(T("Reading the commands…"))] : l.fell ? [row("fell").text_color(t.dim).child(icon("x", 13)).child(T("Couldn't get the agent's commands"))]
      : [];
    const rows = l.items.map((x, i) => {
      const file = l.kind === "file", dir = file ? x.name.slice(0, -base(x.name).length - 1) : null;
      return row(i).cursor_pointer().when(i === l.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => this.take(cx, i))
        .children(file ? [icon("file-text", 13).text_color(t.dim)] : [])
        .child(div().flex_none().max_w(width * 0.5).when(!file, el => el.min_w(Math.min(118, width * 0.35))).truncate().child(file ? base(x.name) : x.sign + x.name))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(dir ?? only(x.about)));
    });
    return div().w(width).pt(up ? 0 : 7).pb(up ? 7 : 0).child(v_flex().w_full().max_h(tall).p(5).rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_lg().text_size(13).text_color(t.foreground)
      .on_mouse_down_out((_e, cx) => { this.list = null; cx.notify(); })
      .child(v_flex().id("kit-list").w_full().max_h(tall - 12).overflow_y_scroll().track_scroll(this.scroll).children(rows).children(status)));
  }
}
