// File actions, names, live pages and picture geometry need no window.
import { expect, test } from "bun:test";
import { downloadName, fileActions, fileOf, fileURL, imageName, isPicture, linkActions, quickActions, validName } from "../herdr/mods/kit/actions.js";
import { target, pictures } from "../herdr/mods/kit/markdown.js";
import { leads, place } from "../herdr/mods/kit/talk.js";
import { pan, viewport, zoomAt } from "../herdr/mods/kit/viewport.js";
import { locationOf, playerBox, put, roomForPage, Sizing } from "../herdr/mods/kit/preview.js";

const rows = (file: object) => fileActions(file, "Show in folder");
const ids = (file: object) => rows(file).map(x => x.id);
const image = { root: "/shop", path: "/shop/cover #1.png" };

test("the header is always a subset of the menu, with room for More and Reload", () => {
  for (const f of [image, { path: "/shop", dir: true }, { path: "/shop/index.html" }, { path: "/shop/movie.webm" }, { path: "/shop/no.exe", gone: true }]) {
    for (const room of [-30, 0, 40, 100, 500]) for (const live of [true, false]) {
      const buttons = quickActions(f, room, live);
      if (f.gone) { expect(buttons).toEqual([]); continue; }
      expect(buttons.at(-1)).toBe("more");
      expect(buttons.includes("reload")).toBe(live);
      expect(buttons.filter(id => !ids(f).includes(id) && !["reload", "more"].includes(id))).toEqual([]);
      expect(buttons.length).toBeLessThanOrEqual(Math.max(Math.floor(room / 28), live ? 2 : 1));
    }
  }
  expect(quickActions(image, 300, false)).toEqual(["outside", "reveal", "image", "download", "more"]);
  expect(quickActions({ path: "page.html" }, 80, true)).toEqual(["reload", "more"]);
});
test("copying the file, the image, its address and its path are distinct", () => {
  const file = { ...image, link: "https://example.com/item?i=2#sku" };
  expect(ids(file)).toEqual(["follow", "choose-link", "linked", "here", "browser", "outside", "with", "reveal", "image", "file", "path", "relative", "download", "save"]);
  expect(rows(file).find(a => a.id === "relative")?.value).toBe("cover #1.png");
  expect(rows(file).find(a => a.id === "linked")?.value).toBe(file.link);
  expect(ids({ ...image, link: "javascript:alert(1)" })).not.toContain("follow");
  for (const ext of ["PNG", "jpeg", "Gif", "webp", "svg", "avif", "heic", "TIFF", "bmp", "ico"]) expect(isPicture("site." + ext)).toBe(true);
  for (const ext of ["pdf", "txt", "zip", "mp4", "wav", "db", "bin", "psd", "sheet.csv"]) {
    const all = ids({ path: "site." + ext });
    for (const id of ["here", "outside", "with", "reveal", "file", "path", "download", "save"]) expect(all).toContain(id);
    expect(all).not.toContain("image");
  }
  expect(ids({ ...image, dir: true })).toEqual(["here", "outside", "reveal", "file", "path", "relative"]);
  expect(ids({ ...image, gone: true })).toEqual(["path", "relative"]);
  for (const action of ["copy-frame", "save-frame"]) {
    expect(ids({ path: "/shop/demo.webm", frame: 0 })).toContain(action);
    expect(ids({ path: "/shop/demo.webm", frame: null })).not.toContain(action);
  }
  const text = fileOf({ full: "/site/a.txt", kind: "text", root: "/shop" });
  expect(ids(text)).toContain("text");
  for (const forbidden of ["here", "relative", "image"]) expect(ids(text)).not.toContain(forbidden);
  expect(ids({ ...text, part: true })).not.toContain("text");
});
test("the browser choice applies to pages and HTTP, including localhost, not mail or active content", () => {
  const choices = (url: string) => linkActions(url).map(x => x.id);
  for (const s of ["localhost:3000", "www.example.com/a", "https://example.com?a&b#c"]) expect(choices(s)).toEqual(["outside", "with", "link"]);
  expect(choices("mailto:shop@example.com")).toEqual(["outside", "link"]);
  for (const u of ["javascript:alert(1)", "data:image/png;base64,abc", "vbscript:alert(1)", "blob:https://example.com/abc", "file://elsewhere/share/book", "chrome:settings", "https://example.com/\npage", "a%00.md"]) expect(leads(u)).toBeNull();
  expect(ids({ path: "a.HTML" })).toContain("choose-browser");
  expect(rows({ path: "/shop/app.js", line: 42 }).find(x => x.id === "link")?.value).toBe("file:///shop/app.js#L42");
});
test("paths are encoded once, query and fragment of a page survive opening from another document", () => {
  expect(fileURL("/shop/index.html", null)).toBe("file:///shop/index.html");
  const path = "/shop/a %? #2/вещь.html", suffix = "?size=2#my-slide";
  const url = fileURL(path, suffix);
  expect(url).toBe("file:///shop/a%20%25%3F%20%232/%D0%B2%D0%B5%D1%89%D1%8C.html?size=2#my-slide");
  expect(leads(url)).toEqual({ path, suffix, line: null });
  expect(target("/shop", "docs", url)).toEqual({ path: path.slice(6), suffix });
  expect(target("/shop", "docs", "../index.html#item")).toEqual({ path: "index.html", suffix: "#item" });
  expect(place("a.js%23L21")).toEqual({ path: "a.js#L21", line: null });
  expect(leads("file://localhost/shop/a%23b.js?raw=1")).toEqual({ path: "/shop/a#b.js", line: null });
  expect(leads("idea://open?file=/shop/100%.js&line=8")).toEqual({ path: "/shop/100%.js", line: 8 });
  expect(leads("C:/site/app.js:25:1")).toEqual({ path: "C:/site/app.js", line: 25 });
  expect(fileURL("C:\\site\\a #.html", "#item")).toBe("file:///C:/site/a%20%23.html#item");
  expect(target("C:/site", "docs", "file:///C:/site/index.html?day=1")).toEqual({ path: "index.html", suffix: "?day=1" });
  expect(target("/shop", "docs", "cursor://file/shop/view.rs:42")).toEqual({ path: "view.rs", line: 42 });
  expect(pictures("[![Shop](cover%20%231.png)](https://example.com/a_(b))")).toEqual([{ pic: "cover #1.png", alt: "Shop", link: "https://example.com/a_(b)" }]);
});

test("a chosen name stays in the destination folder", () => {
  expect(imageName("/cache/image-1.png", "https://example.com/cover%20%231.png?x=3#item")).toBe("cover #1.png");
  expect(imageName("/cache/image-1.png", "https://example.com/shop.jpg")).toBe("shop.png");
  expect(imageName("/cache/image-1.png", "https://example.com/a%2Fb.png")).toBeUndefined();
  expect(linkActions("https://example.com/item", "Tea")[0].value).toBe("Tea");
  expect(downloadName("/shop/a.png", "Cover #1.PNG")).toBe("Cover #1.PNG");
  for (const unsafe of ["", "../a.png", "a.exe", "none"]) expect(downloadName("/shop/a.png", unsafe)).toBeUndefined();
  for (const bad of ["", " ", ".", "..", "/site", "a/b", "a\\b", "site\nfile", "abc\0"]) expect(validName(bad)).toBe(false);
  for (const name of ["cover #1.png", ".env", "сайт.html", "shop.txt"]) expect(validName(name)).toBe(true);
});

test("Fit preserves aspect ratio, doesn't enlarge tiny pictures, and follows a resize", () => {
  const room = { w: 600, h: 400 };
  expect(viewport({ w: 60, h: 40 }, room, null)).toMatchObject({ k: 1, left: 270, top: 180, pans: false });
  expect(viewport({ w: 300, h: 800 }, room)).toMatchObject({ k: 0.5, width: 150, height: 400, left: 225 });
  expect(viewport({ w: 300, h: 800 }, { w: 300, h: 800 })).toMatchObject({ k: 1, width: 300, height: 800 });
});
test("zoom stays under the pointer, panning cannot lose a picture, and scale is bounded", () => {
  const pic = { w: 1200, h: 800 }, room = { w: 600, h: 400 };
  const zoom = zoomAt(pic, room, null, 2, { x: 120, y: 80 });
  expect(zoom).toEqual({ k: 1, x: 180, y: 120 });
  expect(viewport(pic, room, zoom)).toMatchObject({ left: -120, top: -80, pans: true });
  expect(pan(pic, room, { k: 1, x: 900, y: -400 })).toEqual({ k: 1, x: 300, y: -200 });
  expect(zoomAt(pic, room, zoom, 800).k).toBe(8);
  expect(zoomAt(pic, room, zoom, 0.001)).toEqual({ k: 0.1, x: 0, y: 0 });
});

test("a live view belongs to its document, not its timestamp, and the oldest hidden one can be reused", () => {
  const doc = { path: "/shop/a.html", full: "/shop/a.html", version: 1 };
  const a = { doc, on: true }, b = { doc: { path: "/shop/b.html" }, on: false }, spare: { doc: object | null } = { doc: null };
  const slots = [b, a, spare], before = locationOf(doc.path, "#here");
  doc.version++;
  expect(locationOf(doc.path, "#here")).toBe(before);
  expect(locationOf(doc.path, "#there")).not.toBe(before);
  expect(roomForPage(slots, doc)).toBe(a);
  expect(roomForPage(slots, {})).toBe(spare);
  spare.doc = {};
  expect(roomForPage(slots, { ...doc, version: 3 })).toBe(a);
  expect(roomForPage(slots, {})).toBe(b);
  expect(slots.length).toBe(3);
});
test("media casts the player area, HTML keeps the whole panel", () => {
  expect(playerBox("video", [480, 270], 560, 900)).toEqual({ w: 560, h: 315 });
  expect(playerBox("video", [270, 480], 720, 800)).toEqual({ w: 450, h: 800 });
  expect(playerBox("video", null, 200, 400)).toEqual({ w: 200, h: 160 });
  expect(playerBox("audio", null, 900, 600)).toEqual({ w: 628, h: 128 });
  expect(playerBox("text", null, 800, 900)).toEqual({ w: 800, h: 900 });
});

test("only the last resize is sent, and a pending one cannot reach the next page", () => {
  const size = new Sizing(), pending: (() => void)[] = [], applied: number[] = [];
  const resize = (width: number) => size.set({ width }, (run: () => void) => pending.push(run), (look: { width: number }) => applied.push(look.width));
  size.reset({ width: 400 });
  for (const w of [400, 450, 470, 450, 450]) resize(w);
  pending.splice(0).forEach(f => f());
  expect(applied).toEqual([450]);
  resize(100); resize(450);
  pending.splice(0).forEach(f => f());
  resize(550); size.reset({ width: 600 });
  pending.splice(0).forEach(f => f());
  expect(applied).toEqual([450]);
});
test("a busy preview merges moves and scrolls, preserving click order, held buttons and modifiers", () => {
  const line: object[] = [];
  const wheel = (dy: number, mods = 0) => ({ t: "wheel", dx: 0, dy, mods });
  const move = (x: number, button = "none") => ({ t: "move", x, button });
  const click = { t: "down", button: "left", n: 1 };
  for (const e of [move(2), move(3), wheel(3), wheel(-1), wheel(4, 1), click, move(6, "left"), move(8, "left"), move(9)]) put(line, e);
  expect(line).toEqual([move(3), wheel(2), wheel(4, 1), click, move(8, "left"), move(9)]);
});
