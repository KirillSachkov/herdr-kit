// The keys of the kit, one table for both sides: herdr-kitd setup puts them into keys.json (src/setup.rs reads this file as JSON after "export default"), and the window falls back to them.
// `mac` and `other`: by section of keys.json; "layout:kit" works everywhere in the window, "mod:kit" while the kit itself has the keyboard, not a terminal. `local`: known to the window only; "secondary" is ⌘ on a Mac, Ctrl elsewhere.
// Beside the terminals a plain Ctrl with a letter belongs to the program in them, Ctrl+Alt types letters on Windows, and Option does on a Mac.
export default {
  "mac": {
    "layout:kit": {
      "cmd-1": "kit.go-1", "cmd-2": "kit.go-2", "cmd-3": "kit.go-3", "cmd-4": "kit.go-4", "cmd-5": "kit.go-5", "cmd-6": "kit.go-6", "cmd-7": "kit.go-7", "cmd-8": "kit.go-8", "cmd-9": "kit.go-9",
      "cmd-alt-down": "kit.below", "ctrl-tab": "kit.down", "cmd-]": "kit.down", "cmd-shift-]": "kit.down", "cmd-}": "kit.down",
      "cmd-alt-up": "kit.above", "ctrl-shift-tab": "kit.up", "cmd-[": "kit.up", "cmd-shift-[": "kit.up", "cmd-{": "kit.up",
      "cmd-shift-u": "kit.next", "cmd-k": "kit.search", "cmd-n": "kit.new", "cmd-w": "kit.end-tab", "cmd-shift-backspace": "kit.archive", "cmd-shift-t": "kit.reopen", "f2": "kit.rename",
      "cmd-l": "kit.write", "cmd-t": "kit.terminal", "cmd-j": "kit.side", "cmd-shift-e": "kit.files", "cmd-shift-g": "kit.changes", "cmd-p": "kit.file", "cmd-b": "kit.sidebar",
      "cmd-d": "kit.split-right", "cmd-shift-d": "kit.split-down", "cmd-shift-w": "kit.end-pane",
      "cmd-/": "kit.keys", "cmd-shift-/": "kit.keys", "cmd-?": "kit.keys",
      "ctrl-1": "terminal", "ctrl-2": "terminal", "ctrl-3": "terminal", "ctrl-4": "terminal", "ctrl-5": "terminal", "ctrl-6": "terminal", "ctrl-7": "terminal", "ctrl-8": "terminal", "ctrl-9": "terminal"
    },
    "mod:kit": { "cmd-w": "kit.close" }
  },
  "other": {
    "layout:kit": {
      "ctrl-1": "kit.go-1", "ctrl-2": "kit.go-2", "ctrl-3": "kit.go-3", "ctrl-4": "kit.go-4", "ctrl-5": "kit.go-5", "ctrl-6": "kit.go-6", "ctrl-7": "kit.go-7", "ctrl-8": "kit.go-8", "ctrl-9": "kit.go-9",
      "alt-down": "kit.down", "ctrl-tab": "kit.down", "ctrl-pagedown": "kit.down", "alt-]": "kit.down",
      "alt-up": "kit.up", "ctrl-shift-tab": "kit.up", "ctrl-pageup": "kit.up", "alt-[": "kit.up",
      "ctrl-shift-a": "kit.next", "ctrl-shift-k": "kit.search", "ctrl-shift-n": "kit.new", "ctrl-shift-w": "kit.end-tab", "ctrl-shift-backspace": "kit.archive", "alt-shift-t": "kit.reopen", "f2": "kit.rename",
      "ctrl-shift-i": "kit.write", "ctrl-shift-t": "kit.terminal", "ctrl-shift-j": "kit.side", "ctrl-shift-e": "kit.files", "ctrl-shift-g": "kit.changes", "ctrl-shift-o": "kit.file", "ctrl-shift-b": "kit.sidebar",
      "ctrl-shift-d": "kit.split-right", "alt-shift-d": "kit.split-down", "ctrl-shift-x": "kit.end-pane",
      "ctrl-?": "kit.keys", "ctrl-shift-/": "kit.keys", "ctrl-shift-?": "kit.keys",
      "alt-1": "terminal", "alt-2": "terminal", "alt-3": "terminal", "alt-4": "terminal", "alt-5": "terminal", "alt-6": "terminal", "alt-7": "terminal", "alt-8": "terminal", "alt-9": "terminal"
    },
    "mod:kit": { "ctrl-w": "kit.close", "ctrl-shift-w": "kit.close", "ctrl-n": "kit.new", "ctrl-k": "kit.search", "ctrl-p": "kit.file", "ctrl-t": "kit.terminal", "ctrl-j": "kit.side", "ctrl-b": "kit.sidebar", "ctrl-l": "kit.write" }
  },
  "local": { "pageup": "pageup", "pagedown": "pagedown", "first": "home", "last": "end", "prompts": "secondary-shift-h", "copy": "secondary-c", "reload": "secondary-r", "find": "secondary-f", "save": "secondary-s", "comment": "secondary-shift-m", "now": "secondary-enter" }
};
