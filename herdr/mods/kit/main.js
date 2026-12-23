// Projects or threads, the plan limits, the bar above the thread, the chat, files and changes. One mod, one part per copy.
import { View } from "gpui-kit";
import { props, theme } from "herdr";
import { Sidebar } from "./lists.js";
import { Bar, Foot } from "./frame.js";
import { Changes } from "./changes.js";
import { Files } from "./files.js";
import { Chat } from "./chat.js";
import { Menu, Rename, Search } from "./dialogs.js";

const PARTS = { list: Sidebar, foot: Foot, bar: Bar, chat: Chat, files: Files, changes: Changes, menu: Menu, rename: Rename, search: Search };

export default class Kit extends View {
  init(_props, cx) {
    // `mod.open kit`, from the command palette, comes without a part.
    this.part = new (PARTS[props()?.view] ?? Search)(cx);
  }
  render(cx) { return this.part.render(theme(), cx); }
  async close() { this.part.engine?.close(); }
}
