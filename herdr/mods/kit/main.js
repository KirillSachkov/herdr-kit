// Projects or threads, the plan limits, and the bar above the thread. One mod, one part per copy.
import { View } from "gpui-kit";
import { props, theme } from "herdr";
import { Sidebar } from "./lists.js";
import { Bar, Foot } from "./frame.js";
import { Changes } from "./changes.js";
import { Files } from "./files.js";
import { Create, Elsewhere, Menu, Search } from "./dialogs.js";

const PARTS = { list: Sidebar, foot: Foot, bar: Bar, new: Create, files: Files, changes: Changes, menu: Menu, elsewhere: Elsewhere, search: Search };

export default class Kit extends View {
  init(_props, cx) {
    // `mod.open kit`, from the command palette, comes without a part.
    this.part = new (PARTS[props()?.view] ?? Search)(cx);
  }
  render(cx) { return this.part.render(theme(), cx); }
  async close() { this.part.engine?.close(); }
}
