// One rail per chat view. The feed keeps its scroll position while the reader browses.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { PAD, HEAD, span } from "./feed.js";
import { tip } from "./keys.js";
import { T } from "./lang.js";
import { ago } from "./model.js";
import { arc, matching, prefix, preview, prompts, snippet, ticks } from "./prompts.js";
import { zoom } from "./size.js";
import * as store from "./store.js";
import { ms } from "./talk.js";
import { icon, iconButton } from "./ui.js";

export class Rail {
  constructor(chat) {
    this.chat = chat;
    this.field = InputState.new({ placeholder: T("Find your messages") });
    this.field.on("change", (_e, cx) => {
      if (!this.search) return;
      this.filter(this.chat.now);
      cx.notify();
    });
    this.field.on("focus", () => { store.keyboard.find = true; });
    this.field.on("blur", (_e, cx) => {
      store.keyboard.find = false;
      const was = this.search;
      cx.timer.after(120, cx => { if (was && this.search === was) { this.close(); cx.notify(); } });
    });
  }
  update(p, d) {
    if (d.snapshot) {
      p.prompts = prompts(p.items);
      const token = p.outline = {};
      if (!p.older) return;
      // Do not read a whole session for a thread passed on the way to another.
      this.chat.cx.timer.after(220, async cx => {
        if (p.outline !== token || p !== this.chat.now && p.id !== this.chat.next) return;
        try {
          const result = await this.chat.engine.call("chat.outline", { chat: p.id });
          if (p.outline !== token) return;
          p.prompts = prompts(p.items, prefix(result, p.index));
          if (p === this.chat.now && this.search) this.filter(p);
          cx.notify();
        } catch { /* Older hosts can still navigate the loaded page. */ }
      });
    } else if (d.item?.kind === "user" && p.prompts) {
      const was = p.prompts.findIndex(i => i.id === d.item.id);
      if (was < 0) p.prompts.push(...prompts([d.item]));
      else p.prompts.splice(was, 1, ...prompts([d.item]));
    } else return;
    if (this.search && p === this.chat.now) this.filter(p);
  }
  // Scroll offsets arrive a frame after the wheel event, including scrollbar drags.
  moved(p) {
    if (!p.prompts?.length || p.stick || this.chat.width < 512) return false;
    const y = p.scroll.offset().y;
    if (y === p.railOffset) return false;
    p.railOffset = y;
    return p.activePrompt !== this.active(p);
  }
  active(p) {
    const last = p.prompts?.at(-1)?.id;
    if (p.stick) return last;
    const { from, to } = span(p.turns.length, p);
    let y = (p.lid ?? 0) + (from || p.older ? HEAD : PAD.top), id;
    const line = p.scroll.offset().y + this.chat.cut(p) + 108;
    for (let n = from; n < to; n++) {
      const x = p.turns[n];
      if (y > line && id) break;
      if (x.user) id = x.id;
      y += (p.seats.get(x.id)?.h ?? 0) + PAD.gap;
      const after = p.seats.get(x.id + "/after");
      if (after) y += (after.h ?? 0) + PAD.cut;
    }
    return id ?? last;
  }
  close() { this.over = this.search = null; this.rail = this.panel = false; this.delta = 0; }
  find(cx, p) {
    if (!p || p.id === "new") return;
    if (this.chat.found) this.chat.unfind(p);
    const id = this.over?.id ?? this.active(p);
    this.close();
    this.field.set_value("");
    const search = this.search = { id };
    this.filter(p);
    cx.timer.after(35, () => { if (this.search === search) this.field.focus(); });
    cx.notify();
  }
  filter(p) {
    const s = this.search, list = p.prompts ?? [], at = list.findIndex(i => i.id === s.id);
    s.query = this.field.value();
    s.rows = matching(list, s.query);
    const next = new Set(s.rows);
    s.item = list.slice(Math.max(0, at)).find(i => next.has(i)) ?? s.rows.at(-1);
  }
  pick(cx, p, item) {
    if (!item || p !== this.chat.now) return;
    this.close();
    p.composer.focus();
    this.chat.jump(cx, p, item.id, item.back ? item.back + p.items.length : 0);
    cx.notify();
  }
  render(t, p, height, width) {
    const search = this.search, rows = search?.rows ?? p.prompts ?? [];
    if (!search && (width < 512 || !rows.length || height < 90)) return [];
    const active = p.activePrompt = this.active(p), over = this.over, id = search ? search.item?.id : over?.id;
    const index = id ? rows.findIndex(i => i.id === id) : -1;
    const open = index >= 0 && !search, item = rows[index];
    const marks = open && !over.travel ? over.marks : ticks(rows, height, id ?? active, open ? over.slot : null);
    const move = (cx, n) => {
      const next = rows[Math.max(0, Math.min(n, rows.length - 1))];
      if (!next) return;
      if (search) search.item = next;
      else if (over) this.over = { ...over, id: next.id, travel: true };
      cx.notify();
    };
    const wheel = (e, cx) => {
      cx.stop_propagation();
      const d = -e.delta.y / zoom();
      if (!d) return;
      this.delta = (this.delta * d > 0 ? this.delta : 0) + d;
      if (Math.abs(this.delta) < 14) return;
      this.delta = 0;
      move(cx, index + Math.sign(d));
    };
    const rail = v_flex().id("kit-rail").absolute().right(9).top(Math.round((height - marks.length * 11) / 2)).w(24)
      .on_hover((on, cx) => this.hover("rail", on, cx)).on_scroll_wheel(wheel)
      .children(marks.map((row, slot) => {
        const { height, depth } = arc(slot, marks.length), lit = row && row.id === (id ?? active);
        const box = h_flex().id("kit-tick-" + slot).w(24).h(height).flex_none().items_center().justify_center();
        if (!row) return box;
        return box.cursor_pointer().accessibility_label(row.text || T("Files"))
          .on_mouse_move((_e, cx) => {
            if (search || this.over?.id === row.id) return;
            this.over = { id: row.id, slot, marks };
            this.delta = 0;
            cx.notify();
          })
          .on_click((_e, cx) => this.pick(cx, p, row))
          .child(div().rounded(1).h(2).w(lit ? open || search ? 19 : 12 : 5 + 4 * depth)
            .bg(lit && (search || open) ? t.accent : t.foreground).opacity(lit ? open || search ? 1 : 0.55 : depth * (open || search ? 0.45 : 0.23)));
      }));
    if (!open && !search) return [rail];
    const count = rows.length, radius = Math.max(0, Math.min(3, Math.floor((height - 150) / 60)));
    const from = Math.max(0, Math.min(index - radius, count - 2 * radius - 1)), list = rows.slice(from, from + 2 * radius + 1);
    const tall = 44 + (list.length ? Math.max(0, list.length - 1) * 30 + 94 : 40);
    const middle = height / 2 + (open ? (over.slot + 0.5 - marks.length / 2) * 11 : 0);
    const top = Math.max(4, Math.min(height - tall - 6, middle - (index - from) * 30 - 85));
    const panel = v_flex().id("kit-prompts").absolute().right(32).top(top).pr(6).w(Math.max(150, Math.min(366, width - 48)))
      .on_hover((on, cx) => this.hover("panel", on, cx)).on_scroll_wheel(wheel);
    const head = h_flex().h(32).w_full().items_center().gap(6).px(6).text_color(t.muted).text_size(12);
    if (search) {
      head.key_context("KitList").child(icon("search", 13)).child(Input.new(this.field).flex_1().min_w(0).h(26).text_size(13).text_color(t.foreground))
        .on_action("kit_list_up", (_e, cx) => move(cx, index - 1)).on_action("kit_list_down", (_e, cx) => move(cx, index + 1))
        .on_action("kit_list_enter", (_e, cx) => this.pick(cx, p, item))
        .on_action("kit_list_escape", (_e, cx) => { this.close(); p.composer.focus(); cx.notify(); });
    } else head.child(div().flex_1().truncate().font_semibold().child(T("Your messages")));
    if (item) head.child(iconButton(t, "kit-prompt-continue", "handoff", T("Continue from this message…"), (_e, cx) => {
      const row = this.chat.threads().find(r => r.kind === "past" && r.chat === p.id && r.active);
      if (!row || row.elsewhere) return;
      this.close();
      store.openHandoff({ ...row, through: item.id, excerpt: item.text || T("Files") });
      cx.notify();
    }));
    if (count) head.child(div().flex_none().child(T`${index + 1} of ${count}`));
    head.child(search ? iconButton(t, "kit-rail-close", "x", T("Close Esc"), (_e, cx) => { this.close(); p.composer.focus(); cx.notify(); })
      : iconButton(t, "kit-rail-find", "search", tip(T("Find your messages"), "prompts"), (_e, cx) => this.find(cx, p)));
    const box = v_flex().w_full().p(5).rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_lg().child(head);
    if (!count) box.child(div().h(40).p(8).text_color(t.dim).child(T("None found")));
    for (const row of list) {
      const selected = row === item, reply = selected && preview(p, row);
      const line = v_flex().id("kit-prompt-" + row.id).w_full().h(selected ? 94 : 30).justify_center().px(10).gap(4).rounded(7)
        .cursor_pointer().text_color(selected ? t.foreground : t.muted).text_size(selected ? 13 : 12).hover(s => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => this.pick(cx, p, row));
      if (selected) line.bg(t.selected);
      line.child(div().when(selected, el => el.font_semibold().line_height("17px").max_h(34).overflow_hidden()).when(!selected, el => el.truncate()).child(snippet(row.text, search?.query, Math.min(42, width / 10)) || T("Files")));
      if (selected) line.child(h_flex().w_full().items_end().gap(8).text_color(t.muted).text_size(12)
        .child(div().flex_1().min_w(0).line_height("16px").max_h(32).overflow_hidden().child(reply || ""))
        .child(div().flex_none().child(ago(ms(row.ts), Date.now()))));
      box.child(line);
    }
    return [rail, panel.child(box)];
  }
  hover(area, on, cx) {
    this[area] = on;
    if (!on) cx.timer.after(100, cx => {
      if (!this.rail && !this.panel && this.over && !this.search) { this.close(); cx.notify(); }
    });
  }
}
