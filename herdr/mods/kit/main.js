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
import { FACE } from "./prose.js";
import { Menu, Rename, Search } from "./dialogs.js";

const PARTS = { top: Top, list: Sidebar, foot: Foot, bar: Bar, chat: Chat, files: Files, changes: Changes, menu: Menu, look: Look, rename: Rename, search: Search };

export default class Kit extends View {
  init(_props, cx) {
    // `mod.open kit`, from the command palette, comes without a part.
    askStill();
    this.part = new (PARTS[props()?.view] ?? Search)(cx);
  }
  // One typeface for all of it: the system's own, drawn by macOS for exactly these sizes, with every weight and Cyrillic.
  render(cx) { return this.part.render(theme(), cx).font_family(FACE); }
  async close() { this.part.engine?.close(); }
}
