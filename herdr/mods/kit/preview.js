// Live file previews. No view handles are allocated while a panel is being drawn.
export const SLOTS = 3;

/** A file picked again from the tree has a fresh editor and the same page. */
export const samePage = (a, b) => a === b || Boolean(a?.full && a.full === b?.full);

/** Keep the current document and recent ones for Back. Reuse an idle view, never its browser tab. */
export function roomForPage(pages, doc) {
  const page = pages.find(p => samePage(p.doc, doc)) ?? pages.find(p => !p.doc) ?? pages.find(p => !p.on) ?? pages[0];
  pages.splice(pages.indexOf(page), 1);
  pages.push(page);
  return page;
}

/** A file changing on disk is a reason to offer Reload. Only a new address navigates. */
export const locationOf = (url, suffix) => JSON.stringify([url, suffix || ""]);

/** Blank margins stay in the window. Sending them through Chrome on every frame is costly. */
export function playerBox(kind, movie, w, h) {
  if (kind === "audio") return { w: Math.min(w, 628), h: Math.min(h, 128) };
  if (kind !== "video") return { w, h };
  const [mw, mh] = movie ?? [16, 9], scale = Math.min(w / mw, h / mh);
  // Leave enough room for the browser's own controls even on a very narrow movie.
  return { w: Math.min(w, Math.max(300, Math.round(mw * scale))), h: Math.min(h, Math.max(160, Math.round(mh * scale))) };
}

/** Only the last size in a burst is applied. A pending resize can't reach another page. */
export class Sizing {
  reset(look) { this.applied = this.wanted = JSON.stringify(look); }
  set(look, after, apply) {
    const next = JSON.stringify(look);
    if (this.wanted === next) return;
    this.wanted = next;
    if (next === this.applied) return;
    const token = this.token = {};
    after(() => {
      if (token !== this.token || this.wanted !== next || this.applied === next) return;
      this.applied = next;
      apply(look);
    });
  }
}

/** Of moves only the last counts, turns of the wheel add up. A click stays between them. */
export function put(line, e) {
  const was = line.at(-1);
  if (was?.t === "move" && e.t === "move" && was.button === e.button && was.mods === e.mods) line[line.length - 1] = e;
  else if (was?.t === "wheel" && e.t === "wheel" && was.mods === e.mods) line[line.length - 1] = { ...e, dx: was.dx + e.dx, dy: was.dy + e.dy };
  else line.push(e);
  return line;
}
