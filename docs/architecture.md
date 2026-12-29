# Architecture

English · [Русский](architecture.ru.md)

Two parts: the engine `herdr-kitd` in Rust and the mod `kit` inside the Herdr window. They talk over a local WebSocket with a token. The engine lives apart from the window, so agents keep working when the window is closed.

- `src/` is the engine: sessions, limits, files, git (reads and creates worktrees), chats, Mermaid diagrams. The same binary under the name `kit` is the agents' command for working with threads and showing files (`kit.rs`), and under the names `open`, `code`, `cursor` and others it shows things in Herdr instead of those programs.
- `herdr/mods/kit/` is the interface in JS, run by Herdr itself.
- `herdr/agent/` holds the skills `threads`, `visual` and `show` for the agents of the chat, built into the engine.
- `src/setup.rs` installs and removes all of this: `herdr-kitd setup` and `remove`, `install.sh` brings it the files. It assembles the `kit` layout from the `main.json` of the installed Herdr, so what is new there arrives with the next install. It takes the keys from `bindings.js` and does not touch those the person set in `keys.json`, see [below](#keys).
- `src/lang.rs` and `src/ru.json` are the language of the engine, `lang.js` and `ru.js` the language of the window, see [below](#language). `src/windows.rs` holds the paths and folders of Herdr for Windows, see [below](#windows).
- The state of the engine is in `~/.local/state/herdr-kit`, `HERDR_KIT_STATE` sets another folder. It only reads the history of Claude and Codex. The state of the window is `shared.json` in `~/.config/herdr-app`, the open app rewrites it.
- New worktrees are created in `~/Worktrees` if there is such a folder, otherwise in `~/.herdr/worktrees`; `HERDR_KIT_WORKTREES` sets your own place.

## Engine

- `relay.rs` separates the public listener (`serve`, `daemon.lock`) from the session host (`sessions`, `host.lock`). The listener forwards local WebSockets. The host owns authentication, chat state and agent processes. Agent commands connect directly to it. Only a new host cleans up orphan processes.
- A compatible update replaces the listener. The new listener checks the host protocol and run identity. The window subscribes again and reads a snapshot. The host retires after requests, turns, questions, background jobs and automatic deliveries finish. A stopped queue stays on disk. Explicit `herdr-kitd stop` ends both processes. If the host itself crashes, the next one reports the interrupted turn without replaying commands.

- `talk.rs` is a conversation: messages, status, questions, background work, the queue. It is pure and knows nothing of agents or the window. It is changed only through `Chat::with`: from there the changes also go out to the windows, the list and the disk.
- `agent.rs` is what the chat asks of an agent. Three answer: `claude.rs` keeps a process per chat, `codex.rs` one server for all, `acp.rs` all those who speak [ACP](https://agentclientprotocol.com), see [below](#other-agents). Agent names are not checked anywhere else. A new agent with ACP is a row in `acp/known.rs`, one with another protocol is one more file and a row in `server.rs`.
- `catalog.rs` is what is known about agents: the name, whether it is installed, models, effort, speeds, modes, commands for the terminal. The window takes all of this from here (`agents.js`) and keeps no lists of its own.
- `proc.rs` is an agent's program: starting it in a clean environment, JSON line by line, ending it together with everything it started. `kin.rs` watches its descendants and writes them into `agents.json`: by it the next engine clears away what was left after a crash, checking the pid and the start time. If the agent exits during a scan, the last complete list of children stays available for cleanup.
- `chat.rs` is the order of sending, the queue, the rest of idle ones and the list of chats; `chat/threads.rs` is who is whose child, `chat/legs.rs` is [changing the agent](threads.md#changing-the-agent) in the middle of a chat. `attach.rs` is the person's message with attachments, `cache.rs` the files the engine makes itself.
- `files.rs` is the tree, search, reading and writing text. `view.rs` is everything that is not just text: `kind` says how to show a file, `show` makes tables, Markdown, pages or pictures out of it, as the Herdr window cannot draw anything else. `office.rs` turns Word, PowerPoint and notebooks into Markdown, `web.rs` is live pages, see [below](#pages). The engine reads PDF, fonts, Excel and Word itself; Chrome, ffmpeg and macOS programs only add formats, without them a file shows the reason and a button to the outside. A new format is a word in `kind` and a branch in `show`.
- A new model, mode, effort or speed in the middle of a turn waits for the next one, the current turn runs to the end. A message leaves the queue only when it has appeared in the chat: if the agent did not start, it stays and the reason is shown next to it.
- A message sent in the middle of a turn is listed on disk as waiting until the agent has taken it (`owed` in `talk.rs`). If Codex is compacting the context at that moment, it also goes into the queue (`NotNow`). "Compact the context" waits for the end of the turn: otherwise Codex would drop the work.
- An accepted plan goes on in the mode that was there before "Plan only" (`unplanned`); if there was none, in the general mode of Claude Code. A refusal with words reaches both agents: Codex does not take a reason together with a refusal, so it goes as the next message.
- Claude Code gives a conversation a title only if it knows who started it: that is what `CLAUDE_CODE_ENTRYPOINT=herdr-kit` (`ENTRY`) is for. Other people's `claude -p` with this name do not get into the list.
- Messages of an agent that the engine does not know are written to the log once per run (`unknown` in `proc.rs`): this shows what changed after an update of Claude or Codex.
- `projects.rs` is the person's list of projects: what they added and what they took out, in `projects.json`. The window (`turnProject` in `store.js`) and agents (`kit project`) change this one list; `store.js` keeps the last word of the engine for all copies of the mod, and what was pressed without an engine waits there for it.
- `chats.json` is written with fsync. A record that cannot be read drops out alone, and the whole file stays next to it as `chats.broken-<time>.json`.
- `git.rs` writes nothing into a repository except a new worktree and the line `branch.<name>.kit-base`, which says from which branch it was started. Viewing changes runs with `diff.autoRefreshIndex=false`: otherwise `git diff` rewrites the index, and an agent's commit in that second fails on the lock.
- The chat lock is taken first, the agent lock after it, never the other way round.

## Phone access

The interaction follows [Orca’s mobile pairing](https://github.com/stablyai/orca/blob/1c6d7185d31f2cc28ed2ac71ecf2a2966832572d/docs/site/content/docs/mobile.mdx). A short-lived QR invitation leads to separate, revocable devices. [Setup](mobile.md) uses the owner’s relay. The gateway supervises the optional Node worker embedded by `src/mobile.rs`. It exits when the gateway goes away. The window polls only while the dialog is visible. The SSH worker opens no local port. An approved session uses the same restricted operations in `mobile/bridge.js` as the older connector.

The local CLI serializes changes to `mobile.json`. One invitation lasts ten minutes. Only its route hash goes over the wire. The link fragment is removed on load. The phone keeps a non-exportable P-256 private key in IndexedDB. The computer keeps `mobile-key.pem` and its list of approved public keys locally. The six digits on both screens bind approval to a particular request. A replacement invitation or a different request id invalidates a stale approval. Live state in `mobile-live.json` is scoped to the current gateway and configuration generation.

`mobile/secure.js` uses Web Crypto ECDH, HKDF-SHA-256 and AES-GCM. Both ends contribute a fresh nonce. The key derivation binds the origin, the two public keys, the invitation when present and the direction. Each direction has its own sequence of frame numbers. The static device keys do not provide forward secrecy for recordings of the inner channel. The relay serves the browser code, so it remains part of the trust boundary.

## Window

Pure modules draw nothing and are checked in `tests/*.test.ts`. Put new logic in them, not in the drawing.

| Module | What is in it |
| --- | --- |
| **Pure** | |
| `model.js` | lists, statuses, sidebar views, project letters |
| `talk.js`, `feed.js` | a conversation as turns; which turns to draw and where they stand |
| `chats.js`, `folders.js`, `where.js` | the list of chats; whose directory this is; where a chat will start |
| `seats.js`, `cuts.js` | what to do about a view that never came, and about work Herdr cut halfway |
| `mail.js` | a request of one part of the window to another and the send queue: Herdr accepts only a few socket messages at once |
| `code.js`, `diff.js`, `markdown.js` | lines and highlighting of code; lines of a diff; a page in pieces, each with its own lines in the file, pictures and paths in the text |
| `sheet.js` | columns and sorting of tables |
| `spec.js`, `formula.js` | parsing and computing of drawings |
| **Shared** | |
| `main.js` | the entry: one copy of the mod for each part of the window |
| `engine.js`, `known.js`, `conversation.js` | the connection to the engine; its latest answers; one conversation with it |
| `store.js` | shared state, opening and closing threads, sending comments |
| `ui.js`, `motion.js`, `font.js`, `size.js`, `menus.js` | marks and buttons; motion; fonts; sizes and the mouse with the zoom taken into account; menus |
| **Parts of the window** | |
| `lists.js`, `look.js` | the sidebar; the window of its look and fonts |
| `frame.js`, `dialogs.js` | the bar above the thread and the line under the sidebar, all key commands; menus, search, renaming, the list of keys |
| `limits.js` | the window of limits: what is left, tokens by day, resets |
| `bindings.js`, `keys.js` | the table of keys; their names in hints and the digits in the list |
| `lang.js`, `ru.js`, `locale.js` | the words of the window, the Russian dictionary, the chosen language |
| `chat.js`, `turn.js`, `prose.js`, `work.js` | the chat and the cards of questions and permissions; one turn; the text of an answer; sub-agents and the tray above the field |
| `composer.js`, `commands.js`, `hints.js`, `fresh.js` | the field; the lists on `/` and `@`, for the field and a comment; a new chat |
| `visual.js`, `plot.js` | drawing of drawings |
| `panel.js`, `files.js`, `viewer.js`, `changes.js`, `comments.js` | the right panel; files; everything that is not text; changes; a comment |
| `side.js`, `slots.js` | the terminal in the right panel; which one stands where |
| `live.js` | a live HTML file or video: pictures, mouse and keys |
| `link.js` | a file or address clicked with ⌘ in a terminal |

- The layout hides the system title bar, so the bar above the thread draws the buttons of the window (`captionMode` in `model.js`). Herdr says when with `window().buttons`: on Windows and on a Linux without a frame of its own, such as GNOME on Wayland. Don't ask for the name of the system.
- After a hot reload of the mod Herdr leaves a part of the window from the previous build on screen. So `engine.js` takes the connection away only from those copies that are no longer drawn, and a copy shown again takes it back (`drawn`). Checked by `tests/engine.test.ts`.
- A text from outside (a command, a title, a description) goes into a row of one line through `only` in `model.js`: `truncate` cuts the end of a line, not the lines after it.
- The shared memory of the mod (`known.js`) lives while Herdr is open and survives updates. Add a new field to the list in this file: the list also completes what was left from the previous build. Checked by `tests/known.test.ts`.
- A file that disappeared from disk does not lose its edits: they can be thrown away or the file created anew. A file that changed under the edits is not overwritten silently. A file can be edited only in the "Text" view; "Page" and "Changes" are for reading and commenting. From 760 px of width the panel splits itself into two columns: the content on the left, the list on the right.
- A file that is not from the thread's folder lives in the same panel under its full path: `fullOf` and `within` in `talk.js`, do not glue the root to the path by hand. A comment on it goes to the agent with the full path. An open file is reread every 1.5 s (`FRESH`): the engine does not watch other folders or what `.gitignore` hid. A file over 2 MB and text not in UTF-8 are read only.
- A path in an agent's answer becomes a link when the file is found on disk (`linked` in `ui.js`). The link is substituted during the drawing itself: the size of the text and the places of paragraphs do not change from it.
- The terminal on the right is a block of the layout: the mod cannot draw a terminal itself, and changing the layout (`layout.set`) redraws the whole window. So `setup.rs` puts 12 places there in advance, each waits for a terminal with its own name (`kit-side-3`), and `side.js` starts it through `hc run` and only switches places. The folder is in the `kit.side` label; there are no workspace labels, and such a terminal does not appear in the list of threads.
- A terminal that ended in plain view is struck out by Herdr together with its place. So the shell runs inside `HOST`: after `exit` it says so with its title, the window first hides the place and only then ends the terminal (`end`, `tidy`). `--rm` is required: the name of a finished terminal also erases the place. Missing places are brought back by `mend`.
- Herdr learns of a new and of a finished terminal up to half a second later, and `focused()` is silent while not a single ordinary terminal is open. Hence `ended` and `typing` in `known.js`.
- Herdr's JavaScript has no `Intl`, and tests in Bun will not notice that.
- Click handlers are forbidden inside a virtual list of Herdr, so long lists are drawn by `Rows` from `panel.js`. In Page view, `files.js` shows front matter between opening and closing `---` lines in small monospace text. `markdown.js` preserves comment offsets for both LF and CRLF. Markdown tables are drawn by `files.js`: the built-in ones break words when the window zoom is not 100%. Fonts are chosen in "Look of the list", the "Fonts" tab; the list is in `font.js`, the files and licences in `fonts/`. The default is Geist, as in Orca, with its own faces: the Geist from Herdr has no bold. Code uses the terminal font from Herdr's settings until another one is chosen. A new font must know Cyrillic. On macOS Herdr remembers the faces of a family while it is open: after installing new files of an already shown font it has to be restarted.

## Tabs of other mods

A tool of another program can stand in the right panel beside Files, Changes and Terminal. Its mod lives, is installed and is removed with that program; the kit gives it a button and tells it what is on screen. The [skill library](https://github.com/KirillSachkov/skill-library) does it this way: `skl herdr --apply`.

- **The tab** is a block among the children of `panel-body` in `layouts/kit.json`: `{"id": "notes", "type": "block", "content": {"mod": "notes", "props": {"tab": {"title": {"en": "Notes", "ru": "Заметки"}, "icon": "mods/notes/notes.svg", "width": 420}}}}`. The other mod writes it there itself; `herdr-kitd setup` keeps it when it makes the layout anew. `guestsOf` in `model.js` reads it.
- **A key** in the `layout:kit` section of `keys.json`: `kit.tab-<id>`. It opens and closes the tab, and the list of shortcuts shows it.
- **The thread on screen** is in `shared("kit.here")` while there is a tab of another mod: `{ cwd, agent, chat, pane }`, or `{ away: true }` when it is on another computer. `chat` tells a chat from a terminal; `pane` is there only when an agent runs in that terminal.
- **To ask the kit for something**, the mod puts `{ what, row, at }` into `kit.do` with `setShared` and calls `run("kit.do")`; `at` is a time that grows. `file` with `{ path }` opens a file in Files. `thread` with `{ id }` brings a chat on screen, by the id that `kit new` and `kit threads` print. `words` with `{ text, first }` puts a text into the message field without sending it; `first` puts it before what is already written, as a command needs. In a terminal the text is pasted for the agent. `agent` with `{ ask, tree }` opens the menu of agents and models that the message field has, at the pointer; `tree` offers a new worktree. Once the person has chosen, `shared("kit.given")` holds `{ ask, agent, model, effort, worktree, at }` with your own `ask` in it, and you start the thread, with `kit new` for example; `model` and `effort` are null when the agent's own settings hold. `shared("kit.takes")` lists the requests this version knows.
- **The look** comes from `theme()`, the fonts from `shared("kit.font")`: `ui` and `code`.

## Keys

There is one table, `bindings.js`: `mac` for macOS and `other` for Linux and Windows. From it `herdr-kitd setup` fills `keys.json`, and the window turns to it when it names a key. What is missing from `keys.json`, `setup` adds, the rest it leaves; `null` for a key means that the person turned it off. On Linux and Windows it removes our old combinations with `cmd-`: there it is the system's key.

- **A command goes to all copies of the mod**, one carries it out: `frame.js` for the thread and the window, `files.js` and `changes.js` for their own panel when the keyboard is in it.
- **⌘W closes the top thing**: first what is open over it (search, menu, file, terminal on the right), then the thread. While the agent works, the first press only warns; a second one within five seconds stops it and closes the thread. The session stays on disk, the neighbour comes on screen (`heir` in `model.js`). A held key closes no more often than four times a second.
- **The order for ⌘1–9 and "next one below"** is the one that is drawn: `lists.js` assembles it and hands it to `store.setOrder`. What is collapsed does not count. While ⌘ or Ctrl is held, digits are visible in the rows (`watchHold` in `keys.js`).
- **What must not be taken.** In a terminal Ctrl with a letter belongs to the program, on a Mac Option types characters, on Windows Ctrl+Alt does the same. So on Linux and Windows we have Ctrl+Shift with a letter, and the short Ctrl+W and others work only when the keyboard is not in a terminal (the `mod:kit` section).
- **Keys that a text field keeps for itself** (⌘⌥↓ puts a second cursor in it) are bound once more at the field: the `FIELD` table and `bindTaken` in `keys.js`. A new key of Herdr's field that is also in `bindings.js` goes there.

## Language

The source language is English, right in the code. Russian lies in dictionaries where the key is the English text: `src/ru.json` for the engine, `ru.js` for the window.

- Engine: `tr!("Read {0}", path)` is a text, `said!("…")` is the same as an error. By the `Said` type the window tells our words from others', and the `code` field says what to do with the error.
- Window: `T("Close")`, ``T`Reply to ${name}` ``, `Tn(n, "{} file", "{} files")`. Identical English words with different meanings have a label: `T("Open##state")`.
- The choice is the file `lang` in the state folder, without it the language of the system. `herdr-kitd lang ru` and the "Language" tab in "Look of the list" change it and rewrite `locale.js` and the command palette in `mod.json` in the installed mod. Herdr loads the mod anew, the window connects to the engine, and the engine rereads the choice.
- What the agent has already done stays in the language it is written in. Texts for agents are English only.
- A new language is one more dictionary on each side and a rule for numbers in `FORM`. Tests make sure that every text has a translation and that there are no extra ones.

## Windows

On a local Windows machine the window, engine and agents all run on Windows. The installer sets `nativeWindows` in `platform.js` so the mod uses `herdr-kitd.exe` and PowerShell.

When you select a WSL machine, the engine and agents run in Linux. The mod starts programs there too. The module `windows.rs` brings the two sides together: it translates `C:\…` and `\\wsl.localhost\…` into Linux paths, finds the Herdr folder and `herdr-app.exe`, takes the Windows clipboard. The window connects to `127.0.0.1`, WSL 2 forwards the port itself. Files and links are opened outside by `explorer.exe` and `rundll32.exe`.

## Pages

The installed Chrome, Edge, Brave or Chromium draws local HTML, video and audio controls in a separate profile. Herdr shows the frames and sends the mouse, keys and clipboard back.

- `web.rs` talks to the browser, through a pipe, there is no open port. The profile is its own, in `~/.local/state/herdr-kit/browser`, not connected to the ordinary browser. It does not open sites: only paths on disk (`address`). The browser starts with the first page and closes when nobody has looked at pages for a long time.
- `page.js` relays clicks, menus, selections, images and downloads to the panel. Local links keep their query and anchor. For an embedded picture the engine reads bytes the browser already has. A download gets a unique temporary name before `export.rs` saves it without overwriting an existing file.
- Like [Orca’s HTML view](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/renderer/src/components/browser-pane/workspace-doc/HtmlDocPreview.tsx), Kit offers a manual reload. A changed timestamp lights up the button. `preview.js` keeps three recent pages, applies the last resize in a burst and groups mouse moves between clicks. Hidden pages stop sending frames and pause media. The engine waits for the renderer to release focus before suspending timers. Each tab handles its own changes of visibility in order. The engine closes them after 15 idle minutes.
- The browser runs at a fixed 2× scale, so zooming the window keeps the page alive. The first capture waits for the file to paint, with a one-second fallback if a script blocks it. On a link between pages the last picture stays under the new one while Herdr decodes it. The engine keeps 12 frames in `cache/kit`. `live.js` layers the last three while Herdr reads the newest. It redraws only the picture. The engine switches from JPEG to PNG when needed (`readable`).
- `actions.js` supplies the same file commands to the chat, tree, changes and preview. `openers.js` looks up registered handlers for a single launch. `export.rs` puts file references or full-size pixels on the system clipboard. `viewport.js` shares the zoom and drag behaviour of chat pictures, files and PDF pages, with 1.25× steps as in [Orca’s image viewer](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/renderer/src/components/editor/document-images/ImageViewer.tsx).
- Editors for HTML and other previewable sources are created on demand. `editorLanguage` in `code.js` skips syntax highlighting for large files and very long lines so parsing cannot block the window.
- **Where an answer ends** the agent tells, not the window: the engine marks the last item with `over` (`finished` in `talk.rs`), live and from the history alike. What the agent does by itself after that is a turn with no message (`turns` in `talk.js`), so the answer is not folded away as a step.
- Where any link leads is decided in one place, `leads` in `talk.js`: a site goes to the person's browser, a file and a link for an editor (`cursor://file/…`) to "Files", another protocol such as `mailto:` goes outside. A right click opens the menu of the link instead (`linkMenu` in `store.js`). Herdr's text reports a link on the release of any button and doesn't say which, so `hearRight` and `byRight` in `size.js` tell, and the menus of the chat open on the release too.
- `kit show` from a chat opens a file only if this chat is on screen; it does not take the keyboard away from the person. Otherwise the agent gets the answer "give a link". Codex runs commands through a login shell, where the system `open` comes first: only the `show` skill works for it.
- A video that the browser does not play, and any video without a browser, is shown as frames through `ffmpeg`.

## Chat

The desktop opens the last 200 items. The phone opens 120. One `chat.history` request at a time reads a page before, after or around a message ID, or from the very beginning. Reading a page leaves the live subscription intact. A distant search result gets its own window until it meets the live tail. For a journal partly on disk the engine caches nearby records for 90 seconds, with a budget of roughly 8 MiB shared across chats.

A snapshot with `paged` announces support for `chat.history`. While an older engine finishes running work, the desktop can still ask it for progressively longer snapshots. The phone needs support at both ends, so the connector adds `pages` when it can relay that request. Each client stops retrying automatically if the first message stays the same.

The scroll behaviour draws on [Orca’s automatic history loading](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/renderer/src/components/native-chat/viewport/history/use-native-chat-older-history-autoload.ts), [BB’s message and offset anchor](https://github.com/get-bb/bb/blob/46dd821f60937d58462352e4d6e3a74de84432ec/apps/app/src/lib/thread-timeline-scroll-anchor.ts) and [T3 Code’s scroll controller](https://github.com/pingdotgg/t3code/blob/f88419e00457beb5897f5b6747e23e9b428eb0de/apps/web/src/components/chat/pageScrollController.ts). Scrolling up pauses following. Reaching the bottom resumes it. On desktop `lift` measures the new blocks and accounts for wheel movement during layout. On the phone `feed.js` and `timeline.js` keep a window of measured rows and remember the visible message and its offset in memory for up to eight recent threads.

On desktop selecting text or inspecting a step pauses following. Switching threads or resizing saves the block key and offset within it. Expanding a step uses the block under the pointer. Scroll down to the end or click the down arrow to follow again. A height change alone cannot resume following.

Claude Code works through `claude -p` with stream-json, Codex through `codex app-server`: the sign-in, settings, skills and MCP are the same as in the terminal, the history is one. "Continue in a terminal" hands over the same session together with the model, effort, speed and mode (`flags` in `talk.js`), a click in the list opens it back; while the agent is answering or waiting for an answer, you can go neither there nor back.

The agent chooses its context window. Codex reports `modelContextWindow` and ACP agents report `usage_update.size`. For Claude Code, the meter uses the session’s [context summary](https://code.claude.com/docs/en/agent-sdk/typescript#sdkcontrolgetcontextusageresponse) after each reply. On the first reply, `autoWindowAhead` can already give the window shown by `/context`. Otherwise the meter uses `rawMaxTokens` or `maxTokens`. Older versions without local summaries use the main model’s reported capacity.

- Above the field is a tray: the agent's task list, messages in the queue. Over it is a pill with what goes on in the background, “1 subagent · 2 commands”; it opens a list, sub-agents apart from commands (`going` in `work.js`): a command shows its output there, a sub-agent leads to its row in the feed, each can be stopped. Sub-agents are rows in the feed, with steps and a report inside.
- Consecutive steps share a row from the second action on. It shows the current operation, then a summary. A failed step is not told there: the opened row has a quiet word beside it. Red is for what stops the agent itself: a limit, a login, a broken connection. Questions, plans and subagents stay separate. Long output scrolls in a panel up to 240 pixels high. Copy includes all the saved text.
- While the agent works: ↵ puts a message into the queue, it goes after the turn; ⌘↵ sends it at once, the agent will see it at the next step and until then “The agent hasn't read it yet” stands under it (`unread` of the item), and from an empty field it does the same with the first message of the queue; Esc stops. Words under a question answer it at once. After a stop or an error the queue waits. The window always says `later`, the engine sends at once when there is no turn to wait for.
- The pencil on your own message starts the conversation anew from this place, the branch on an answer starts a copy up to it. Project files are not rolled back by this.
- ⌘F searches the whole chat, ↑ in an empty field goes through past messages, a paste longer than 20,000 characters becomes a file. The queue, unsent copies, drafts, file edits and started comments survive a restart: they are in Herdr's shared state, written with a delay and once more in `flush` when a part of the window is closed.
- A new chat chooses the project, the branch and the place: Current checkout or New worktree from this branch, for a terminal too. The panel on the right shows the folder where the open chat works.
- A long output of a command keeps its beginning and end (`clip_middle`), and the engine counts how many lines were changed over the whole change (`files` of a step), even if only a part is shown. Before sending, comments get the numbers of the lines where the code stands now (`asOfNow`).
- A permission card says what exactly is granted: what "Always" means and for how long, which rights beyond the usual ones, with what an MCP tool is called (`about`). In "Full access" there is none: Claude Code asks about some removals even in its mode without questions, and the engine answers for the person (`Mapper::free` in `claude.rs`). A question, a plan and what the person's own rules, hooks and `isolatePeerMachines` ask about still come as cards.
- While the agent waits for an answer to a question, sending from the queue and editing a message do not count as an answer.
- As in [Orca’s chat menu](https://github.com/stablyai/orca/blob/ab7332fe0fff2c1c51958e7aed7fa82ef818dc75/src/shared/agent-session/view/structured-agent-session-slash-menu.ts), `commands.js` combines chat actions with commands and skills from the selected agent. Each entry has its own prefix. One list drives suggestions and typed actions. Built-ins work while the catalog loads. `chat.compact` uses the queue and `chat.clear` requires an idle agent and an empty queue.
- `/clear` starts the conversation anew in the same chat, search finds the previous one. When leaving a chat the agent ends everything it started; only what was started with `nohup … &` remains.
- Sent messages follow the chat column and the length of the text. Attachments have their own rows above it. When the window widens or a panel closes, long paragraphs can use up to 82% of the column again. Short replies stay compact.
- Pictures from a message and from an answer stand side by side, a click opens them large, ← and → page through them.
- Codex gives the output of a background command only after it ends, steps of Claude's sub-agents in old chats are not restored: the report remains.

## Other agents

OpenCode, Kimi, DeepSeek Harness, Qwen Code, Gemini, Copilot, Cursor, Grok, Goose, Kilo, Oh My Pi, Droid, Auggie and Cline work over ACP: a process per chat, the person's sign-in and settings, lines of JSON.

| File in `src/acp/` | What is in it |
| --- | --- |
| `known.rs` | the table: what to run it with, from which version, what the agent calls our modes, how to sign in, continue in a terminal and install |
| `mapper.rs` | the agent's words → the conversation: steps, tasks, permissions, questions, errors |
| `offer.rs` | the models, effort and modes that a session offers: as the new list or as the two old ones |
| `journal.rs` | the history of chats: `acp/<agent>/<session>.jsonl` in the state folder. These agents do not show their own files, each stores them its own way |
| `aide.rs` | an auxiliary process: models, commands, session search, reading what was started in a terminal. Goes out after a minute and a half |
| `wire.rs` | requests and responses |

- Access. The agent asks by itself, the engine answers for the person only where the chat mode allowed it: edits inside the folder in "Edit freely", everything in "Full access". OpenCode and Kilo ask nothing by themselves, so they are started with rules (`rules`). DeepSeek has a sandbox instead of questions, Oh My Pi has no "Ask first" mode: a chat with it in this mode does not start and asks to choose another. A mode the agent does not have is replaced only by a stricter one.
- These agents cannot go back to a past message inside their session. Editing an old message, copying up to an answer and a lost session start a new one, and the agent gets a retelling, as when [changing the agent](threads.md#changing-the-agent).
- Where the person reads the answer and what skills there are, the agent learns from the `<about-this-chat>` block in the first message (`attach::aside`): ACP has no other place common to all. It is removed from what is shown and from titles.
- A message in the middle of a turn arrives at once if the agent can do that (`_session/steering`), otherwise it waits for the end of the turn.
- "Stop" is repeated several times: OpenCode misses it between steps. One that did not hear within five seconds is ended by the engine, the session remains.
- The process starts with the first message or when the model menu is opened, not when the chat is opened: some take seconds to start and occupy hundreds of megabytes.

## Drawings

The agent writes a ```` ```visual ```` block with JSON in its answer, the chat draws it itself: charts, sliders with formulas, tabs, diagrams, tables, steps, choice cards. There is no HTML inside an answer: a page opens on the right.

- The rules and the list of blocks for the agent are in `herdr/agent/skills/visual/SKILL.md`. The file is built into the engine, at start the engine puts it into `~/.local/state/herdr-kit/agent` and gives it only to its own agents: to Claude through `--plugin-dir`, to Codex through `skills/extraRoots/set`. A new kind of block is `KINDS` in `spec.js`, a `<kind>_` method in `visual.js`, a line in the skill and an example in `tests/visuals.ts`.
- Formulas are read by our own parser: numbers, names from the block itself and a dozen functions, nothing else can be reached.
- Each drawing is a separate view; in one render it builds figures for no longer than 6 ms and finishes the rest in the next ones. Herdr interrupts a render that lasts too long.
- A wrong block does not spoil its neighbours: in its place are the reason and a button that asks the agent to fix it.

## Motion

Herdr draws all motion itself, the mod's code does not run during it. The rules and durations are in `motion.js`: appearing, leaving, collapsing. With "Reduce motion" turned on in macOS there are no animations. `spin` and `loop` in Herdr run 30 times a second, so the spinner is an arc with a fading tail.

What changed before your eyes moves. What the person has gone to simply stands in its place. Hence:

- **A transition is one frame.** The next thread is prepared invisible under the previous one and replaces it as a whole (`await`, `drawn`, `land` in `chat.js`), the previous file and changes stand until the new ones are read (`PATIENCE`). The redraw after a transition is calm: `begin(cx, true)`. On return the chat waits for a fresh measurement. If collapsed steps leave room on screen, `opening` in `feed.js` fills it with earlier messages before the switch. It allows 220 ms to request more history and up to another 220 ms to position the final batch. A reader away from the end keeps their place.
- **What is known is shown at once.** The latest answers of the engine lie in `known.js`, shared by all copies of the mod. "Loading…" appears no earlier than after 300 ms.
- **Space opens up and folds away** rather than popping up: `slot` is one place, `rows` is rows, `turned` is what comes by itself, `fit` is a place where the content changed.
- **Side parts slide out.** The content of the list and the panel comes from its own edge (`Arrival`), and the conversation glides to its new middle (`shift`), also when the panel itself changes width to suit a file. If the person drags the edge, the conversation follows the hand.
- **The panel opens already full.** 300 ms after moving to a thread the chat reads the changes and the tree of its folder once (`prepare`), so the first opening waits for nothing.
- **The layout holds the end of the conversation** (`held` in `feed`): the field at the bottom grows, and the feed moves with it. Scrolling set from code arrives a frame later, so it does not do for this.
- **Earlier things come in on top without a jerk** (`lift` in `chat.js`): first they are laid out invisible, then everything is drawn higher by their height, and Herdr removes this shift itself on the same frame on which the scroll arrives.
- **An answer being written stands like a finished one.** While the text is coming, paragraphs are separate parts, and then they merge into one view. The gaps between them repeat those that Markdown in Herdr puts: the `spaceUnder` table in `markdown.js`, taken by measurement.

Herdr traps: `on_size_change` tells elements of one kind apart only by their id, without the path; an element with state loses it when the path from the root changes; `TextView.markdown` parses text alongside the rendering, so a new view is empty on the first frame, and new text in an old view is a frame late (`flow` in `prose.js`); opacity changes smoothly only if it was already set.

## Speed

On every frame Herdr lays out everything there is in the window, and it runs the mod's code without JIT. So:

- every turn of the conversation is a separate view (`turn.js`): a new word redraws one turn, not the chat; the engine's `on` returns `false` when there is nothing to draw;
- a view inside a view that reaches much has no `update`: for one that has it Herdr walks every object the view can reach before each `set_props`, to be able to take it back, and gives up at 10,000. A turn and the picture of a live page keep an object that changes in place; a drawing in an answer, which needs `update`, gets the engine through a getter, where the walk stops;
- a page of Markdown opens in portions (`FRAME` in `files.js`), then only the blocks near the screen are drawn (`around`), all of them while a text is selected; what a row shows under the pointer waits until the wheel stands (`Turning` in `panel.js`);
- what a long list is asked at every drawing is kept with the list (`usedOf` in `model.js`), the coloured pieces of a line of a diff with the line (`inked` in `changes.js`);
- the chat draws the visible area and around a screen and a half on each side. Measured turns outside this area share spacers. Long replies and expanded groups are split into views of up to 12 pieces (`sections`, `plan` and `laid` in `feed.js`). Long Markdown blocks get their own views so scrolling past a nearby row does not rebuild a table or code listing. The next page is requested while two or three batches remain to draw. If it brings a question for an answer already on screen, the question gets a separate view above the measured reply. While following a reply, `blocks` keeps the start of the displayed range across text and tool updates. If more than one new batch arrives on reconnect, the chat starts with the latest batch again.
- Updates to the last turn replace only its part of the list. In `feed.js` measured spans of 8, 16, 32 and more blocks store the height including gaps and the last prompt. A new measurement invalidates only spans containing that block. A new page or a change to the list structure rebuilds the index.
- a page nobody sees yet is made in portions, from its end, a frame each (`portion`, `laid`, `FEW`): the page on screen goes on moving. What the engine tells once more and what hasn't changed stays the same object (`alike` in `conversation.js`), so a thread come back to isn't drawn anew;
- questions to the engine go four at a time (`inTurn` in `mail.js`): Herdr says that one is sent only with the next frame, and takes no more than eight at once;
- code is coloured in layers: one text per colour, not a block per word (`layers` in `code.js`); a table cell without markup is plain text;
- Herdr cuts a call that runs past half a second by the clock, so a busy computer is enough. Nothing in it goes on: no `catch`, no `finally`, and the views it asked for with `cx.new` are never made, while their handles stay and throw at every drawing. So a turn is drawn once its view has come, and one that hasn't is asked for again, more rarely each time (`seats.js`). A link to the engine whose reading was cut is made anew (`revive` in `engine.js`). What a page had going on, sending, scrolling or opening, is undone from the next call (`cuts.js`): `run` is for work of one call, `steps` for work that waits between its steps, and there every `await` goes through its `wait`. A visual that never came is asked for again, after four times in a row its code is shown (`sought`). `herdr-app check` shows such a cut as `interrupted`;
- a write to the engine belongs to the view it was asked from: when the view goes, Herdr never says that it is through. The place it took in the line is given back after three seconds (`free` in `mail.js`);
- what must not happen twice, a message or an answer to a question, goes with a mark (`once` in `mail.js`). When the link goes before the answer, the window asks the engine by the mark whether that was done (`chat.sent`), once the link is back. It asks too when no answer has come for ten seconds: a cut takes the write with it. The words return to the field when it wasn't done, and after a minute without a link; an engine too old to know marks can't tell, so the chat says to look in the thread first. The engine keeps the last 16 marks of a chat in `chats.json`;
- a hidden panel reads nothing and watches nothing, except for one read ahead after moving to a thread.

Before and after a change that may touch speed run `bench/bench speed`, see [testing](testing.md#the-bench). Measuring in the window itself: `herdr-app do kit.perf` turns it on and off, the numbers are the `kit-perf` lines in the app log (`draw` is the render of a part, `turn` of a turn, `stall` how long the window stood). To fill an empty home with sessions use `bun tests/seed.ts <home>`, an agent given the word `storm` talks without stopping.
