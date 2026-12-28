// Sizes as they are written here. Herdr tells them zoomed in events and as written in scroll handles: whoever takes one from an event takes it through this file.
import { settings } from "herdr";

export const zoom = () => settings().zoom || 1;
/** Tells an element's width and height when they change. Herdr tells such elements of one view apart by their id alone: each needs its own. */
export const measured = (el, run) => el.on_size_change((s, cx) => run({ w: s.width / zoom(), h: s.height / zoom() }, cx));
/** Where the pointer is, in the window and in the element that heard of it. */
export const pointer = e => ({ x: e.position.x / zoom(), y: e.position.y / zoom() });
export const inside = e => e.local_position && { x: e.local_position.x / zoom(), y: e.local_position.y / zoom() };

/** A text tells of a press on its link by any button, but not by which. The window hears a release before the text does: `hearRight` goes on the root of a view, `byRight` is asked where a link leads. */
let right = 0;
export const hearRight = el => el.on_window_mouse_up("right", () => { right = Date.now(); })
  .on_window_mouse_up("middle", () => { right = Date.now(); })
  .on_window_mouse_up("left", e => { right = e.modifiers.platform || e.modifiers.control || e.modifiers.shift ? Date.now() : 0; });
export const byRight = () => Date.now() - right < 50;
