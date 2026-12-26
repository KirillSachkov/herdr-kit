// Leave four clear modules on all sides. Each dark run is a single rectangle.
export function modules(rows) {
  const size = rows.length + 8, runs = [];
  rows.forEach((row, i) => {
    for (const m of row.matchAll(/1+/g)) runs.push({ x: m.index + 4, y: i + 4, w: m[0].length, h: 1 });
  });
  return { size, runs, pixels: size * Math.max(1, Math.floor(222 / size)) };
}

const pad = n => String(n).padStart(2, "0");
export function remaining(expires, now) {
  const seconds = Math.max(0, Math.ceil((expires - now) / 1000));
  return Math.floor(seconds / 60) + ":" + pad(seconds % 60);
}
export function created(at) {
  const d = new Date(at);
  return pad(d.getDate()) + "." + pad(d.getMonth() + 1) + "." + d.getFullYear() + "  " + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

// Request an invitation on a deliberate first visit, never on a background poll.
export function nextStep(state, action, displayed) {
  if (!state.enabled || state.pending) return;
  if (state.offer) return state.offer.id !== displayed ? "show" : undefined;
  if (!state.devices.length && ["open", "on"].includes(action)) return "pair";
}
