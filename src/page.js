// Runs in every HTML file the panel shows, before the page's own scripts: what a browser with a window does around a page, and one without can't.
(() => {
  const say = window.__kit;
  // The page itself has nothing to say to the panel.
  delete window.__kit;
  if (!say) return;
  const tell = m => say(JSON.stringify(m));

  // Its name, also one that changes: the browser tells only of the first.
  if (top === self) {
    // The first animation callback still runs before the document's first paint.
    // Never start the screencast on the blank target that precedes the file.
    if (location.protocol === "file:") {
      const next = requestAnimationFrame.bind(window);
      next(() => next(() => tell({ painted: true })));
    }
    let was = "";
    const name = () => { if (document.title !== was) tell({ title: was = document.title }); };
    addEventListener("DOMContentLoaded", () => { name(); new MutationObserver(name).observe(document.head ?? document, { subtree: true, childList: true, characterData: true }); });
  }

  // What is copied goes to the clipboard of the person: the browser without a window has one of its own.
  addEventListener("copy", e => setTimeout(() => copied(e)), true);
  addEventListener("cut", e => copied(e), true);
  const copied = e => {
    const el = document.activeElement, own = e.defaultPrevented && e.clipboardData?.getData("text/plain");
    const text = own || (el && /^(input|textarea)$/i.test(el.tagName) && el.selectionStart != null ? el.value.slice(el.selectionStart, el.selectionEnd) : String(getSelection()));
    if (text) tell({ copied: text });
  };
  const board = navigator.clipboard;
  if (board) {
    board.writeText = async text => { tell({ copied: String(text) }); };
    board.write = async items => { for (const i of items) if (i.types.includes("text/plain")) tell({ copied: await (await i.getType("text/plain")).text() }); };
  }

  // The arrow of the mouse.
  let cursor = "";
  addEventListener("mousemove", e => {
    const el = e.composedPath()[0];
    if (!(el instanceof Element)) return;
    const c = getComputedStyle(el).cursor, now = c !== "auto" ? c : el.isContentEditable || /^(textarea|input)$/i.test(el.tagName) && !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/.test(el.type) ? "text" : "default";
    if (now !== cursor) tell({ cursor: cursor = now });
  }, { capture: true, passive: true });

  // Anchors on this page keep normal browser behaviour. All other destinations go through the panel.
  const presented = new WeakMap();
  const link = e => e.composedPath().find(x => x instanceof HTMLAnchorElement && x.href);
  const external = u => u && !/^(?:blob|data|about|javascript|chrome|view-source):/i.test(u);
  addEventListener("click", e => {
    const a = link(e);
    if (!a || e.button || e.defaultPrevented || !external(a.href)) return;
    const url = a.href;
    if ((e.ctrlKey || e.metaKey || e.shiftKey) && e.isTrusted) {
      e.preventDefault();
      return tell({ menu: { url } });
    }
    if (a.hasAttribute("download") && url.startsWith("file:")) {
      e.preventDefault();
      tell({ download: url, suggested: a.download });
      return;
    }
    if (url.split("#")[0] === location.href.split("#")[0]) return;
    e.preventDefault();
    tell({ link: url });
  });
  addEventListener("auxclick", e => {
    const url = link(e)?.href;
    if (e.isTrusted && !e.defaultPrevented && e.button === 1 && external(url)) { e.preventDefault(); tell({ menu: { url } }); }
  });
  addEventListener("contextmenu", async e => {
    if (!e.isTrusted || e.defaultPrevented) return;
    e.preventDefault();
    const href = link(e)?.href, url = external(href) ? href : undefined;
    const media = e.composedPath().find(x => x instanceof HTMLImageElement || x instanceof HTMLMediaElement);
    const src = media?.currentSrc || media?.src;
    if (src?.startsWith("file:")) {
      const frame = media instanceof HTMLVideoElement && media.videoWidth && Number.isFinite(media.currentTime) ? presented.get(media) ?? media.currentTime : undefined;
      return tell({ menu: { url: src, link: url, frame } });
    }
    if (src && media instanceof HTMLImageElement) {
      // A loaded image, including a blob with no path. Never fetch the URL a second time.
      const resource = /^https?:/i.test(src) ? src : undefined;
      try {
        let data;
        if (/^data:image\/(?:png|jpeg|webp|gif|bmp|avif);base64,/i.test(src)) data = src.slice(src.indexOf(",") + 1);
        else if (src.startsWith("blob:")) {
          const blob = await (await fetch(src)).blob();
          if (blob.size <= 24 * 1024 * 1024 && /^image\/(?:png|jpeg|webp|gif|bmp|avif)$/i.test(blob.type)) {
            const reader = new FileReader();
            data = await new Promise((ok, no) => { reader.onload = () => ok(reader.result.split(",")[1]); reader.onerror = no; reader.readAsDataURL(blob); });
          }
        }
        if (!data && !resource && media.naturalWidth * media.naturalHeight <= 16_000_000) {
          const c = document.createElement("canvas");
          c.width = media.naturalWidth; c.height = media.naturalHeight;
          c.getContext("2d").drawImage(media, 0, 0);
          data = c.toDataURL("image/png").split(",")[1];
        }
        if (resource || data && data.length <= 32 * 1024 * 1024) return tell({ picture: { data, resource, link: url } });
      } catch {}
      return tell({ unavailable: true });
    }
    const selected = String(getSelection()).trim();
    tell({ menu: { url: url || (external(src) ? src : undefined), selected: selected || undefined } });
  });
  window.open = url => { if (url) { const dest = new URL(url, location.href).href; if (external(dest)) tell({ link: dest }); } return null; };
  // Send only the player area, not the empty part of the panel above and below it.
  addEventListener("loadedmetadata", ({ target }) => {
    if (!(target instanceof HTMLVideoElement && target.videoWidth && target.videoHeight)) return;
    if (target.dataset.kit !== undefined) tell({ movie: [target.videoWidth, target.videoHeight] });
    // currentTime can be between frames, or past the last frame at the end of playback.
    const shown = (_now, info) => {
      presented.set(target, info.mediaTime);
      target.requestVideoFrameCallback(shown);
    };
    target.requestVideoFrameCallback?.(shown);
  }, true);
  // A video this browser can't play.
  addEventListener("error", e => { if (e.target?.dataset?.kit !== undefined) tell({ failed: true }); }, true);

  // The list of a <select> is a window of the system, which isn't there: the same list, drawn in the page.
  let list = null;
  const shut = () => { list?.host.remove(); list = null; };
  const drop = el => {
    shut();
    const host = document.createElement("div"), root = host.attachShadow({ mode: "closed" }), box = el.getBoundingClientRect(), look = getComputedStyle(el);
    host.style.cssText = "all:initial;position:fixed;inset:auto;margin:0;border:0;padding:0;background:none;overflow:visible;z-index:2147483647";
    root.innerHTML = `<style>div{box-sizing:border-box}.l{position:fixed;overflow:auto;padding:4px;border-radius:8px;border:1px solid #8884;background:Canvas;color:CanvasText;box-shadow:0 8px 28px #0004;font:13px system-ui}.o{padding:5px 10px;border-radius:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:default}.o.g{font-weight:600;opacity:.6}.o.x{opacity:.4}.o.n{background:#3b82f6;color:#fff}.i{padding-left:22px}</style>`;
    const l = document.createElement("div");
    l.className = "l";
    l.style.colorScheme = look.colorScheme === "normal" ? "light" : look.colorScheme;
    const rows = [];
    for (const o of el.querySelectorAll("optgroup,option")) {
      if (o.hidden || getComputedStyle(o).display === "none") continue;
      const group = o.tagName === "OPTGROUP", off = o.disabled || o.parentElement.disabled, r = document.createElement("div");
      r.className = `o${group ? " g" : off ? " x" : ""}${o.parentElement !== el ? " i" : ""}`;
      r.textContent = (group ? o.label : o.label || o.text) || " ";
      l.append(r);
      if (group || off) continue;
      rows.push({ r, o });
      r.addEventListener("mousemove", () => list && mark(rows.findIndex(x => x.r === r), false));
      r.addEventListener("mouseup", () => pick(o));
    }
    root.append(l); document.documentElement.append(host);
    host.popover = "manual"; host.showPopover?.();
    list = { host, el, rows, at: -1 };
    const under = innerHeight - box.bottom - 8, tall = Math.min(l.offsetHeight, 420), up = under < tall && box.top > under;
    Object.assign(l.style, { minWidth: `${Math.min(box.width, innerWidth - 8)}px`, maxWidth: `${innerWidth - 8}px`, maxHeight: `${Math.min(tall, up ? box.top - 8 : under)}px` });
    Object.assign(l.style, { left: `${Math.max(4, Math.min(box.left, innerWidth - l.offsetWidth - 4))}px`, ...(up ? { bottom: `${innerHeight - box.top + 4}px` } : { top: `${box.bottom + 4}px` }) });
    mark(rows.findIndex(x => x.o.selected), true);
  };
  const mark = (i, show) => { list.rows[list.at]?.r.classList.remove("n"); list.at = i; const r = list.rows[i]?.r; r?.classList.add("n"); if (show) r?.scrollIntoView({ block: "nearest" }); };
  const pick = o => {
    const { el } = list;
    shut();
    if (o.selected) return;
    o.selected = true;
    for (const type of ["input", "change"]) el.dispatchEvent(new Event(type, { bubbles: true }));
  };
  const single = e => { const el = e.composedPath()[0]?.closest?.("select"); return el && !el.multiple && el.size < 2 && !el.disabled ? el : null; };
  addEventListener("mousedown", e => {
    if (list && e.composedPath().includes(list.host)) return e.preventDefault();
    const el = single(e), was = list?.el;
    shut();
    if (!el || e.button) return;
    e.preventDefault(); el.focus();
    if (el !== was) drop(el);
  }, true);
  addEventListener("keydown", e => {
    const el = single(e);
    if (!list) { if (el && [" ", "Enter", "ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); drop(el); } return; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], { rows, at } = list;
    if (step) mark(Math.max(0, Math.min(rows.length - 1, at + step)), true);
    else if (e.key === "Enter" || e.key === " ") rows[at] ? pick(rows[at].o) : shut();
    else if (e.key === "Escape" || e.key === "Tab") shut();
    else if (e.key.length === 1) { const k = e.key.toLowerCase(), n = rows.length, i = [...Array(n).keys()].map(i => (at + 1 + i) % n).find(i => rows[i].r.textContent.trim().toLowerCase().startsWith(k)); if (i !== undefined) mark(i, true); }
    if (e.key !== "Tab") { e.preventDefault(); e.stopPropagation(); }
  }, true);
  for (const type of ["resize", "blur"]) addEventListener(type, shut);
  addEventListener("scroll", e => { if (list && e.target !== list.host) shut(); }, { capture: true, passive: true });
})();
