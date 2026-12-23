// Projects over threads, the plan limits, and the bar above the thread. One mod, one part per copy.
import { View } from "gpui-kit";
import { props, theme } from "herdr";
import { ProjectList, ThreadList } from "./lists.js";
import { Bar, Limits } from "./frame.js";
import { Elsewhere, Menu, Search } from "./dialogs.js";

const PARTS = { projects: ProjectList, threads: ThreadList, limits: Limits, bar: Bar, menu: Menu, elsewhere: Elsewhere, search: Search };

export default class Kit extends View {
  init(_props, cx) {
    // `mod.open kit`, from the command palette, comes without a part.
    this.part = new (PARTS[props()?.view] ?? Search)(cx);
  }
  render(cx) { return this.part.render(theme(), cx); }
  async close() { this.part.engine?.close(); }
}
