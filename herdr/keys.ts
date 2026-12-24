// Adds the kit layout's own keys to keys.json. Keys the person has set stay. bun herdr/keys.ts <keys.json>
const file = process.argv[2], was = await Bun.file(file).text(), all = JSON.parse(was);
const ours = {
  "layout:kit": { "cmd-n": "kit.new", "cmd-t": "kit.terminal", "cmd-p": "kit.file", "cmd-shift-e": "kit.files", "cmd-shift-g": "kit.changes", "cmd-j": "kit.side", "cmd-shift-backspace": "kit.archive", "cmd-shift-t": "kit.reopen", "cmd-shift-u": "kit.next",
    // Herdr's own ones ask before the last terminal of a project goes; the session stays on disk, so there is nothing to ask about.
    "cmd-w": "kit.end-tab", "cmd-shift-w": "kit.end-pane" },
  // In the file panel ⌘W closes the file. Without this it would end the thread next to it.
  "mod:kit": { "cmd-w": "kit.close" },
};
for (const [section, keys] of Object.entries(ours)) all[section] = { ...keys, ...all[section] };
const now = JSON.stringify(all, null, 2) + "\n";
if (now !== was) await Bun.write(file, now);
