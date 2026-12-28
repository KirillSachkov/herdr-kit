// Projects or threads, the plan limits, the bar above the thread, the chat, files and changes. One mod, one part per copy.
import { View } from "gpui-kit";
import { checking, props, run, theme } from "herdr";
import { Sidebar, Top } from "./lists.js";
import { Arrival, askStill } from "./motion.js";
import { Bar, Foot } from "./frame.js";
import { Limits } from "./limits.js";
import { Changes } from "./changes.js";
import { Files } from "./files.js";
import { Look } from "./look.js";
import { Chat } from "./chat.js";
import { face } from "./font.js";
import { Bare, Side } from "./side.js";
import * as store from "./store.js";
import { measuring, Meter } from "./perf.js";
import { Transfer } from "./transfer.js";
import { Keys, Menu, Rename, SaveCopy, Search } from "./dialogs.js";
import { heldKeys, watchHold } from "./keys.js";
import { Give } from "./give.js";

import { Mobile } from "./mobile.js";
import { Updates } from "./updates.js";
const PARTS = { mobile: Mobile, updates: Updates, top: Top, list: Sidebar, foot: Foot, limits: Limits, bar: Bar, chat: Chat, files: Files, changes: Changes, side: Side, "side-none": Bare, menu: Menu, transfer: Transfer, give: Give, look: Look, rename: Rename, save: SaveCopy, search: Search, keys: Keys };
/** Whose side of the window a part is in, and where from it comes in with it. */
const SIDES = { top: ["sidebar", -18], list: ["sidebar", -18], foot: ["sidebar", -18], files: ["panel", 18], changes: ["panel", 18] };

export default class Kit extends View {
  init(_props, cx) {
    // `mod.open kit`, from the command palette, comes without a part.
    askStill();
    // A check opens it so, too: the chat has the most to draw, and a sample for that.
    this.name = props()?.view ?? (checking() ? "chat" : "search");
    if (this.overlay = props()?.overlay) store.came(this.overlay);
    this.part = new (PARTS[this.name] ?? Search)(cx);
    this.part.engine?.recall();
    this.held = [...new Set(heldKeys().map(k => k.name))];
    this.meter = new Meter(this.name);
    this.arrival = new Arrival();
  }
  render(cx) {
    this.part.engine?.drawn(cx);
    if (!measuring()) return this.draw(cx);
    if (!this.meter.watching) this.meter.watch(cx);
    if (this.part.engine) this.part.engine.meter = this.meter;
    return this.meter.time("draw", () => this.draw(cx));
  }
  draw(cx) {
    let el = this.part.render(theme(), cx).font_family(face()).on_modifiers_changed(watchHold);
    // The chat has a context of its own.
    if (this.name !== "chat") el = el.key_context("KitPart");
    for (const k of this.held) el = el.on_action(`kit_key_${k}`, () => run(`kit.${k}`));
    const side = SIDES[this.name];
    return side ? this.arrival.put(el, cx, store.cameAt(side[0]), side[1]) : el;
  }
  async close() {
    if (this.overlay) store.went(this.overlay);
    // What a timer was still going to write down.
    this.part.flush?.();
    this.part.engine?.close();
  }
}
