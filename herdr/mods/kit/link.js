// What is pressed with ⌘ (Ctrl) in a terminal opens on the right, as from a chat: a file. A site is for the browser of the person, Herdr sends it there.
import { home, terminals } from "herdr";
import { sides } from "./slots.js";
import { openFile, openLink } from "./store.js";
import { leads, resolve } from "./talk.js";

/** Herdr doesn't know the folder of a terminal of the panel, and leaves its short paths as they are. */
function inSide({ raw }, name) {
  const cwd = sides(terminals()).find(x => [x.name, x.address].includes(name))?.cwd;
  const path = raw.replace(/(:\d+){1,2}$/, "");
  return path.startsWith("~/") ? home() + path.slice(1) : cwd ? resolve(cwd, path) : null;
}

/** @type {import("herdr").HandleLink} */
export function handleLink({ link, source }) {
  if (link.kind === "url") {
    const to = leads(link.url);
    if (!to?.path) return "pass";
    openLink(link.url);
    return "handled";
  }
  if (link.kind !== "file" || source.machine) return "pass";
  const path = link.path ?? inSide(link, source.terminal);
  if (!path) return "pass";
  openFile(null, path, link.line ? { a: link.line } : {});
  return "handled";
}
