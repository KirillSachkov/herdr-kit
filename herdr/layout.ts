// The `kit` layout: Herdr's own main one with our sidebar and bar. Made from the installed
// main.json, so what we don't touch stays as Herdr ships it. bun herdr/layout.ts <main.json> <kit.json>
import { blockOf, nameOf, SLOTS } from "./mods/kit/slots.js";

const [from, to] = process.argv.slice(2);
const root = await Bun.file(from).json();
const find = (n: any, id: string): any => (n?.id === id ? n : (n?.children ?? []).map((c: any) => find(c, id)).find(Boolean));
const need = (id: string) => find(root, id) ?? (() => { throw new Error(`main.json has no block "${id}": Herdr changed, look at herdr/layout.ts`); })();
const kit = (view: string) => ({ mod: "kit", props: { view } });

const sidebar = need("sidebar"), lists = need("sidebar-lists");
sidebar.min = 220;
// No rail: a list of names has nothing to show in 44 px.
root.options.sidebar_button.default = "hide";
// Rounded islands with air between them; Settings > Look still has the other choices.
root.options.pane_gaps.default = "4";
delete root.options.space_marks;
delete root.options.helpers;
sidebar.children.splice(sidebar.children.indexOf(lists), 1, { id: "list", type: "block", content: kit("list") });
need("sidebar-top").content = kit("top");
Object.assign(need("sidebar-footer"), { size: { px: 36 }, content: kit("foot") });
need("tabs").content = kit("bar");
need("files").content = kit("files");
need("changes").content = kit("changes");
// Our terminals stand below their tabs. Changing the layout redraws the window, so there is a block for each from the start (slots.js).
need("panel-body").children.push({ id: "side", type: "column", children: [
  { id: "side-top", type: "block", size: { px: 42 }, content: kit("side") },
  { id: "side-view", type: "stack", active: "side-none", terminal_padding: [6, 12], children: [{ id: "side-none", type: "block", content: kit("side-none") },
    ...Array.from({ length: SLOTS }, (_, i) => ({ id: blockOf(i + 1), type: "block", content: { terminal: nameOf(i + 1) } }))] },
] });
// A page of the web, see web.js. Its button is there only while one is open.
need("panel-body").children.push({ id: "web", type: "block", content: kit("web") });
// The chat is an island like the panel beside it, and takes the terminals' place in the middle; which of them is up is a click like any other.
const sheet = need("sheet"), main = need("main");
sheet.children.splice(sheet.children.indexOf(main), 1, { id: "center", type: "stack", active: "main", children: [main, { id: "chat", type: "column", corners: { radii: [11, 11, 11, 11], outside: "chrome" }, children: [{ id: "chat-view", type: "block", content: kit("chat") }] }] });
delete root.preview;
// What is pressed in a terminal opens in our panel.
root.link_handlers = ["kit", ...(root.link_handlers ?? []).filter((m: string) => m !== "kit")];

// A second install keeps the sizes and panels the person set.
const old = await Bun.file(to).json().catch(() => null);
for (const id of ["sidebar", "panel"]) {
  const was = find(old, id), now = find(root, id);
  if (!was) continue;
  if (was.size) now.size = was.size;
  if (was.hidden !== undefined) now.hidden = was.hidden;
}
await Bun.write(to, JSON.stringify(root, null, 2) + "\n");
