// A file pressed with ⌘ in a terminal opens on the right, as one from a chat does. Links of the web go on to the browser.
import { home, terminals } from "herdr";
import { sides } from "./slots.js";
import { openFile } from "./store.js";
import { resolve } from "./talk.js";

/** Herdr doesn't know the folder of a terminal of the panel, and leaves its short paths as they are. */
function inSide({ raw }, name) {
  const cwd = sides(terminals()).find(x => [x.name, x.address].includes(name))?.cwd;
  const path = raw.replace(/(:\d+){1,2}$/, "");
  return path.startsWith("~/") ? home() + path.slice(1) : cwd ? resolve(cwd, path) : null;
}

/** @type {import("herdr").HandleLink} */
export function handleLink({ link, source }) {
  if (link.kind !== "file" || source.machine) return "pass";
  const path = link.path ?? inSide(link, source.terminal);
  if (!path) return "pass";
  openFile(null, path, link.line ? { a: link.line } : {});
  return "handled";
}
