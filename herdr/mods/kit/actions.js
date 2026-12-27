// The same actions in the tree, on a link, on a picture and over an open file.
import { T } from "./lang.js";
import { isPage, leads, within } from "./talk.js";

export const isPicture = path => /\.(?:png|jpe?g|gif|webp|bmp|ico|tiff?|svg|heic|heif|avif)$/i.test(path);
const browserCanRead = path => isPage(path) || isPicture(path) || /\.(?:pdf|mp4|m4v|mov|webm|ogv|mp3|wav|m4a|ogg|opus)$/i.test(path);
export const fileOf = d => ({ path: d.full, root: d.root, kind: d.kind, part: Boolean(d.part), dir: d.kind === "dir", gone: Boolean(d.gone) || d.kind === "gone", current: true, suffix: d.suffix });

/** A file URL keeps the path separate from an HTML query, a fragment or a line. */
export function fileURL(path, suffix = "") {
  const win = /^[A-Za-z]:[\\/]|^\\\\/.test(path);
  const parts = (win ? path.replaceAll("\\", "/") : path).split("/");
  const drive = win && /^[A-Za-z]:$/.test(parts[0]);
  return (drive ? "file:///" : win ? "file:" : "file://") + parts.map((p, i) => drive && !i ? p : encodeURIComponent(p)).join("/") + (suffix ?? "");
}

export const validName = s => Boolean(s.trim()) && !/^(?:\.|\.\.)$|[\\/\u0000-\u001f\u007f]/.test(s);

/** A page can suggest a name for a local download, but cannot change the file type. */
export function downloadName(path, name) {
  const ext = s => /\.[^./\\]+$/.exec(s)?.[0].toLowerCase();
  return name && validName(name) && ext(name) === ext(path) ? name : undefined;
}

/** Prefer the address's last component to the internal cache name. Keep the actual format. */
export function imageName(path, url) {
  if (!url) return;
  let name;
  try { name = decodeURIComponent(url.split(/[?#]/)[0].split("/").at(-1)); } catch { return; }
  if (!validName(name)) return;
  const ext = path.match(/\.[a-z\d]+$/i)?.[0];
  return downloadName(path, name) ?? (ext ? downloadName(path, name.replace(/\.[^./]+$/, "") + ext) : undefined);
}

/** Items keep data, never a handle to the drawing that asked for the menu. */
export function fileActions(f, reveal) {
  const { path, dir, gone, current, root, line, suffix } = f;
  const pic = !dir && isPicture(path), html = !dir && isPage(path), rel = root && within(root, path);
  const list = [], add = (id, glyph, label, value, separated = false) => list.push({ id, glyph, label, value, separated });
  const to = f.link && leads(f.link);
  if (f.selected) add("selected", "copy", T("Copy selected text"), f.selected);
  if (to) {
    add("follow", "open", T("Open link"));
    if (to.page) add("choose-link", "layers", T("Choose browser…"));
    add("linked", "copy", T("Copy the link"), f.link);
  }
  if (!gone) {
    if (!current) add("here", dir ? "folder" : "panel-right", T("Open in Herdr"), null, Boolean(to || f.selected));
    if (!dir && browserCanRead(path)) add("browser", "globe", T("Open in the browser"));
    if (html) add("choose-browser", "layers", T("Choose browser…"));
    add("outside", "open", dir ? T("Open the folder") : T("Open in its app"));
    if (!dir) add("with", "layers", T("Open with…"));
    add("reveal", "folder", reveal);
    if (Number.isFinite(f.frame)) {
      add("copy-frame", "image", T("Copy video frame"), null, true);
      add("save-frame", "download", T("Save video frame"));
    }
    if (pic) add("image", "image", T("Copy image"), null, true);
    add("file", "copy", dir ? T("Copy folder") : T("Copy file"), null, !pic);
    if (f.kind === "text" && !f.part) add("text", "file-text", T("Copy file contents"));
  }
  add("path", "files", T("Copy the path"), path);
  if (rel && rel !== path) add("relative", "tree", T("Copy relative path"), rel);
  if (f.resource) add("resource", "globe", T("Copy image address"), f.resource);
  else if (!to && (line || suffix || html || f.linked)) add("link", "globe", T("Copy the link"), fileURL(path, suffix || (line ? "#L" + line : "")));
  if (!gone && !dir) {
    add("download", "download", T("Save to Downloads"), null, true);
    add("save", "folder-plus", T("Save a copy to…"));
  }
  return list;
}

export function linkActions(url, selected) {
  const to = leads(url);
  if (!to?.page && !to?.out) return [];
  return [
    ...(selected ? [{ id: "selected", glyph: "copy", label: T("Copy selected text"), value: selected }] : []),
    { id: "outside", glyph: to.page ? "globe" : "open", label: to.page ? T("Open in the browser") : T("Open in its app") },
    ...(to.page ? [{ id: "with", glyph: "layers", label: T("Choose browser…") }] : []),
    { id: "link", glyph: "copy", label: T("Copy the link"), value: to.page ?? to.out },
  ];
}

/** Always leave room for the name and the view switch, even with comments and unsaved edits. */
export function quickActions(f, room, live) {
  if (f.gone) return [];
  const first = f.dir ? "reveal" : isPage(f.path) ? "browser" : "outside";
  const wanted = [first, ...(!f.dir ? ["reveal"] : []), isPicture(f.path) && !f.dir ? "image" : "file", ...(!f.dir ? ["download"] : [])];
  return [...(live ? ["reload"] : []), ...wanted.slice(0, Math.max(0, Math.floor(room / 28) - (live ? 2 : 1))), "more"];
}
