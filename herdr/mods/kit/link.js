// A file pressed with ⌘ in a terminal opens on the right, as one from a chat does. Links of the web go on to the browser.
import { openFile } from "./store.js";

/** @type {import("herdr").HandleLink} */
export function handleLink({ link, source }) {
  if (link.kind !== "file" || !link.path || source.machine) return "pass";
  openFile(null, link.path, link.line ? { a: link.line } : {});
  return "handled";
}
