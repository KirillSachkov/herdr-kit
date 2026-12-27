// Buttons stay within the space left by the name, view switch and edit controls.
import { h_flex } from "gpui-base";
import { appHome } from "herdr";
import { fileActions, quickActions } from "./actions.js";
import { tip } from "./keys.js";
import { T } from "./lang.js";
import * as store from "./store.js";
import { iconButton, shot } from "./ui.js";

export const pictureFile = pic => ({ path: pic.path ?? `${appHome()}/cache/kit/${pic.name}`, kind: "image" });
export const menuFor = f => (_e, cx) => { cx.stop_propagation(); store.fileMenu(f); };

/** A thumbnail stays clear until pointed at. A right click works even on a very small one. */
let over;
export function thumbnail(t, id, pic, w, h, open, file) {
  const el = shot(t, id, pic, w, h, open).on_mouse_up("right", menuFor(file));
  const k = Math.min(1, w / (pic.w || w), h / (pic.h || h));
  if ((pic.w || w) * k < 100 || (pic.h || h) * k < 58) return el;
  el.on_hover((on, cx) => { if (on) over = id; else if (over === id) over = null; else return; cx.notify(); });
  if (over !== id) return el;
  return el.child(h_flex().absolute().bottom(6).right(6).p(2).gap(1).rounded(8).bg(t.popover).border_1().border_color(t.border)
    .child(iconButton(t, `${id}-copy`, "copy", T("Copy image"), () => store.fileAction("image", file)))
    .child(iconButton(t, `${id}-download`, "download", T("Save to Downloads"), () => store.fileAction("download", file))));
}

export function fileTools(t, id, f, room, reload, changed) {
  const actions = fileActions(f, store.revealed());
  const button = (key, glyph, hint, run) => iconButton(t, `${id}-${key}`, glyph, hint, run, 15);
  return h_flex().flex_none().items_center().gap(3).children(quickActions(f, room, reload).map(key => {
    if (key === "more") return button(key, "more", T("File actions"), menuFor(f));
    if (key === "reload") return button(key, "reload", tip(changed ? T("File changed – reload preview") : T("Reload preview"), "reload"), reload).when(changed, el => el.bg(t.selected).text_color(t.accent));
    const a = actions.find(x => x.id === key);
    return button(key, a.glyph, a.label, () => store.fileAction(key, f));
  }));
}
