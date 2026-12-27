// An image in the panel or over the chat. Distances are in logical window pixels.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const edge = (delta, size, room) => {
  const max = Math.max(0, (size - room) / 2);
  return clamp(delta ?? 0, -max, max);
};

/** No fixed zoom means fit again when the panel changes width. A small picture stays sharp. */
export function viewport(pic, room, state = {}) {
  const w = Math.max(1, pic.w || room.w), h = Math.max(1, pic.h || room.h);
  const fit = Math.min(1, room.w / w, room.h / h);
  const min = Math.min(fit, 0.1), max = 8;
  const k = clamp(state?.k || fit, min, max);
  const width = Math.max(1, Math.round(w * k)), height = Math.max(1, Math.round(h * k));
  const x = edge(state?.x, width, room.w), y = edge(state?.y, height, room.h);
  return { k, x, y, fit, min, max, width, height, left: Math.round((room.w - width) / 2 + x), top: Math.round((room.h - height) / 2 + y), pans: width > room.w || height > room.h };
}

/** Keep the pixel under the pointer still unless an edge reaches the window. */
export function zoomAt(pic, room, current, factor, point) {
  const v = viewport(pic, room, current), k = clamp(v.k * factor, v.min, v.max);
  const x = (point?.x ?? room.w / 2) - room.w / 2, y = (point?.y ?? room.h / 2) - room.h / 2;
  return pan(pic, room, { k, x: x + (v.x - x) * k / v.k, y: y + (v.y - y) * k / v.k });
}

export function pan(pic, room, state) {
  const { k, x, y } = viewport(pic, room, state);
  return { k, x, y };
}
