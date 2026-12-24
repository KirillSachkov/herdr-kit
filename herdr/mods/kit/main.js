// Projects or threads, the plan limits, the bar above the thread, the chat, files and changes. One mod, one part per copy.
import { View } from "gpui-kit";
import { props, theme } from "herdr";
import { Sidebar, Top } from "./lists.js";
import { askStill } from "./motion.js";
import { Bar, Foot } from "./frame.js";
import { Changes } from "./changes.js";
import { Files } from "./files.js";
import { Look } from "./look.js";
import { Chat } from "./chat.js";
import { face } from "./font.js";
import * as store from "./store.js";
import { measuring, Meter } from "./perf.js";
import { Menu, Rename, Search } from "./dialogs.js";

const PARTS = { top: Top, list: Sidebar, foot: Foot, bar: Bar, chat: Chat, files: Files, changes: Changes, menu: Menu, look: Look, rename: Rename, search: Search };

export default class Kit extends View {
  init(_props, cx) {
    // `mod.open kit`, from the command palette, comes without a part.
    askStill();
    this.name = props()?.view ?? "search";
    if (this.overlay = props()?.overlay) store.came(this.overlay);
    this.part = new (PARTS[this.name] ?? Search)(cx);
    this.part.engine?.recall();
    this.meter = new Meter(this.name);
  }
  render(cx) {
    this.part.engine?.drawn(cx);
    if (!measuring()) return this.draw(cx);
    if (!this.meter.watching) this.meter.watch(cx);
    if (this.part.engine) this.part.engine.meter = this.meter;
    return this.meter.time("draw", () => this.draw(cx));
  }
  draw(cx) { return this.part.render(theme(), cx).font_family(face()); }
  async close() {
    if (this.overlay) store.went(this.overlay);
    // What a timer was still going to write down.
    this.part.flush?.();
    this.part.engine?.close();
  }
}
