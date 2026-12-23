// The `kit` layout: Herdr's own main one with our sidebar and bar. Made from the installed
// main.json, so what we don't touch stays as Herdr ships it. bun herdr/layout.ts <main.json> <kit.json>
const [from, to] = process.argv.slice(2);
const root = await Bun.file(from).json();
const find = (n: any, id: string): any => (n?.id === id ? n : (n?.children ?? []).map((c: any) => find(c, id)).find(Boolean));
const need = (id: string) => find(root, id) ?? (() => { throw new Error(`main.json has no block "${id}": Herdr changed, look at herdr/layout.ts`); })();
const kit = (view: string) => ({ mod: "kit", props: { view } });

const sidebar = need("sidebar"), lists = need("sidebar-lists");
sidebar.min = 220;
// No rail: a list of names has nothing to show in 44 px.
root.options.sidebar_button.default = "hide";
delete root.options.space_marks;
delete root.options.helpers;
lists.children = [
  { id: "projects", type: "block", size: { weight: 2 }, min: 120, content: kit("projects") },
  { id: "threads", type: "block", size: { weight: 3 }, min: 120, content: kit("threads") },
];
sidebar.children.splice(sidebar.children.indexOf(lists) + 1, 0, { id: "limits", type: "block", size: { px: 70 }, content: kit("limits") });
need("tabs").content = kit("bar");
delete root.preview;

// A second install keeps the sizes and panels the person set.
const old = await Bun.file(to).json().catch(() => null);
for (const id of ["sidebar", "projects", "threads", "panel"]) {
  const was = find(old, id), now = find(root, id);
  if (!was) continue;
  if (was.size) now.size = was.size;
  if (was.hidden !== undefined) now.hidden = was.hidden;
}
await Bun.write(to, JSON.stringify(root, null, 2) + "\n");
