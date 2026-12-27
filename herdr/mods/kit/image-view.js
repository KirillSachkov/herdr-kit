// The same fit, magnification and panning for an attachment and an image in Files.
import { div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { T } from "./lang.js";
import { inside, pointer, zoom } from "./size.js";
import { iconButton } from "./ui.js";
import { pan, viewport, zoomAt } from "./viewport.js";

const STEP = 1.25;

export function imageView(t, id, pic, room, owner, menu) {
  const v = viewport(pic, room, owner.zoom);
  const set = (cx, next) => { owner.zoom = next; cx.stop_propagation(); cx.notify(); };
  const zoomBy = (cx, factor, point) => set(cx, zoomAt(pic, room, owner.zoom, factor, point));
  const controls = h_flex().flex_none().items_center().gap(2)
    .child(iconButton(t, `${id}-minus`, "minus", T("Zoom out"), (_e, cx) => zoomBy(cx, 1 / STEP)))
    .child(div().id(`${id}-actual`).w(49).h(24).flex().items_center().justify_center().text_color(t.muted).text_size(12).rounded(6).hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip(T("Show at full size")).accessibility_label(T("Show at full size"))
      .on_click((_e, cx) => set(cx, { k: 1 })).child(`${Math.round(v.k * 100)}%`))
    .child(iconButton(t, `${id}-plus`, "plus", T("Zoom in"), (_e, cx) => zoomBy(cx, STEP)))
    .child(iconButton(t, `${id}-fit`, "fit", T("Fit"), (_e, cx) => set(cx, null)));
  const body = div().id(id).w(room.w).h(room.h).flex_none().relative().overflow_hidden()
    .on_mouse_up("right", menu)
    .on_pinch((e, cx) => zoomBy(cx, 1 + e.delta, inside(e)))
    .on_scroll_wheel((e, cx) => {
      if (e.modifiers.control || e.modifiers.platform) zoomBy(cx, Math.exp(Math.max(-1, Math.min(1, e.delta.y / 180))), inside(e));
      else if (v.pans) set(cx, pan(pic, room, { k: v.k, x: v.x + e.delta.x / zoom(), y: v.y + e.delta.y / zoom() }));
    })
    .on_window_mouse_move((e, cx) => {
      const drag = owner.drag;
      if (!drag || e.pressed_button !== "left") return;
      const p = pointer(e), dx = p.x - drag.start.x, dy = p.y - drag.start.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true;
      if (v.pans) { owner.zoom = pan(pic, room, { k: v.k, x: drag.x + dx, y: drag.y + dy }); cx.notify(); }
    })
    .on_window_mouse_up("left", () => { if (owner.drag) { owner.moved = owner.drag.moved; owner.drag = null; } })
    .child(div().id(`${id}-image`).absolute().top(v.top).left(v.left).w(v.width).h(v.height)
      .when(v.pans, s => s.cursor_grab()).when(!v.pans, s => s.cursor_pointer())
      .on_mouse_down("left", (e, cx) => { owner.moved = false; owner.drag = { start: pointer(e), x: v.x, y: v.y }; cx.stop_propagation(); })
      .on_click((e, cx) => {
        cx.stop_propagation();
        if (owner.moved) return;
        const p = inside(e);
        if (owner.zoom) set(cx, null);
        else zoomBy(cx, v.fit < 1 ? 1 / v.fit : 2, p && { x: v.left + p.x, y: v.top + p.y });
      })
      .tooltip(owner.zoom ? T("Fit") : v.fit < 1 ? T("Show at full size") : T("Zoom in"))
      .child(image(`cache/kit/${pic.name}`).size_full()));
  return { body, controls };
}
