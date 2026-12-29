# Changelog

English · [Русский](CHANGELOG.ru.md)

What changes for the people who use herdr-kit. The format is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), the versions are [SemVer](https://semver.org): before 1.0 a minor version may change how things work.

## [Unreleased]

- Page view now shows Markdown front matter as a compact block even with Windows line endings. Descriptions no longer look like headings.

## [0.24.2] - 2026-12-28

### Fixed

- **The same fixes as in 0.24.1,** which was never published: the chat recovers after Herdr stops it halfway, and a message goes only once when the link to the engine breaks.

## [0.24.1] - 2026-12-28

### Fixed

- **A message or an answer sent while the link to the engine broke** goes only once: the window asks the engine whether it has it. The words come back into the field only if it hasn't, or if the engine doesn't come back within a minute.
- **The chat on a busy computer** also recovers when Herdr stops it while it sends, scrolls, opens a thread or begins a new one. Words that weren't sent come back into the field.
- **An interactive block in a reply** that couldn't be made is made again. If that doesn't help, its code is shown and the rest of the reply stays readable.
- **The window** no longer stops talking to the engine after messages have been scrolled away while they were loading something.

## [0.24.0] - 2026-12-28

### Added

- **Resets of Codex limits.** The window under **Left** shows how many you have and until when, and uses one after you confirm. Trying again after a lost answer doesn't use up a second one. For Claude a button opens its page of resets on claude.ai.

### Changed

- **The window of limits** is cleaner: a bar for each limit, the time left until it resets, the last seven days in one line and a button to refresh.

## [0.23.3] - 2026-12-28

### Fixed

- **A chat on a busy computer** no longer gets stuck on “This view could not be re-rendered”. If Herdr stops the chat halfway through its work, the missing messages come back by themselves.
- **The link to the engine** comes back after such a stop as well: before, the chat could stay silent until Herdr was restarted.

## [0.23.2] - 2026-12-28

### Changed

- **On the phone** failed steps no longer add an error count or turn red. The step itself keeps a quiet mark. The relay needs an update for this.

## [0.23.1] - 2026-12-28

### Changed

- **Failed steps** no longer put a red count in the chat. Expand the steps to see which one failed. Errors that stop the agent are shown as before.

## [0.23.0] - 2026-12-28

### Added

- **Agent steps** share one row. Click a failure to inspect the command. The summary also shows when a retry succeeded.
- **Command output** scrolls separately. Copy the command or its saved output independently.

### Fixed

- **Long chats** reuse history measurements as the reply streams. Selecting text or opening a step pauses following. Returning to a recent thread keeps your reading position.

## [0.22.2] - 2026-12-28

### Fixed

- **Chat** no longer flickers or jumps as commands and subagents report progress during a long reply.

## [0.22.1] - 2026-12-28

### Fixed

- **Opening a chat** no longer shifts the conversation several times as collapsed agent steps load.

## [0.22.0] - 2026-12-27

### Added

- **Commands in chat** – type `/` to compact context, start over, change models or open a copy. The list also includes all commands and skills the agent offers for the project. Codex distinguishes `/compact` from a skill named `$compact`.

## [0.21.2] - 2026-12-27

### Fixed

- **Claude’s context meter** follows the working window shown by `/context`, even when the model can hold more.
- **Switching back to an agent** keeps its default model setting unless you picked a model yourself.

## [0.21.1] - 2026-12-27

### Fixed

- **Reading position on desktop** stays put when a question or earlier paragraphs load above an answer already in view, even on a slow connection.

## [0.21.0] - 2026-12-27

### Added

- **Continuous chat history** on desktop and phone. Scroll through long answers and expanded steps. Search and the message rail take you to the matching part of the chat.
- **New messages** takes you back to the live answer. You can read earlier messages while the agent writes and return to your place after switching between recent threads.
- **Page Up, Page Down, Home and End** move through a chat when the message field is empty.

## [0.20.0] - 2026-12-27

### Added

- **Message rail** on the right. Hover to preview prompts and replies, scroll through them and click to jump. Search your messages with ⌘⇧H or Ctrl+Shift+H.
- **Continue from a message** via right-click or the rail. Handoff also lets you choose a model. The new session gets a short brief and a link to a snapshot of the conversation.

## [0.19.1] - 2026-12-27

### Added

- **File actions** in chat, Files and Changes. Open in a chosen app or browser, show the original in its folder, copy a file, an image, a path or text, and save a copy to Downloads or a folder of your choice. Existing files are kept.
- **Pictures and PDF pages** support zoom, panning and copying. Browse chat pictures with the arrow keys. Right-click a video to copy or save a frame with `ffmpeg`.

### Fixed

- Local HTML keeps input and scroll position across source view, panel resizes and visits to other files. Reload when you choose. Links inside the page have their own menus and keep queries and anchors. Hidden pages pause their players and timers.
- Large or minified source files open without syntax highlighting to avoid blocking the window.

## [0.18.0] - 2026-12-27

### Added

- **Mobile image viewer.** Double-tap or pinch to zoom, drag to pan and tap the percentage to fit. Copy the picture or share the original where the browser supports it. Update the [service on your VPS](docs/mobile.md).

## [0.17.0] - 2026-12-27

### Added

- **Images on your phone**. Preview pictures in chat or tap the gallery button at the top of a thread to swipe through them and save originals. Update Kit on your computer and the [service on your VPS](docs/mobile.md).

## [0.16.0] - 2026-12-27

### Added

- **Open an HTML file in your browser** with a right click: on a link or a file in the chat, in Files and in Changes. The same menu copies the path and shows the file in its folder. On a link to a site it opens the site or copies the address.

### Fixed

- A right click on a link opened the file on the right along with the menu. Now only the menu opens.

## [0.15.0] - 2026-12-27

### Added

- **Scan QR code** on the sign-in page and in **Feed → Pair computer**. Open the camera in the browser or the home screen app. Update the [nginx settings](docs/mobile.md#troubleshooting-and-updates) on your VPS.

## [0.14.0] - 2026-12-26

### Added

- **Mobile access** in the sidebar. Scan a one-time QR code and approve the matching number on the computer. Phones reconnect automatically through your VPS. Pause access for everyone or revoke a single phone.
- The desktop installer includes the connector. Pairing uses a separate device key for each browser and encrypts chat data between that browser and the computer. Update the [VPS relay](docs/mobile.md) before pairing.

### Fixed

- On macOS and Linux, a background command could survive an agent crash if it happened while Kit was checking the process tree.

## [0.13.1] - 2026-12-26

- Copying selected chat text works when a drag starts beside the message. Double-click and drag to extend a selection by whole words, including across paragraphs.

## [0.13.0] - 2026-12-26

- A tab of another program can open the chat's own menu of agents, models and effort to start a thread. The Tasks tab uses it to give a task to an agent.

## [0.12.1] - 2026-12-26

- Long messages expand again when you widen the window or close a side panel, including messages with images and files.

## [0.12.0] - 2026-12-26

- Right-click anywhere in a conversation to hand off work, copy an ID or use other thread actions. On a message you can also copy selected text, a code block or the whole message.

## [0.11.0] - 2026-12-26

- A tab of another program can open a thread by its id.
- Hand off to a fresh session, request a reply or start an independent task from the chat header or thread menu. Copy the brief or send it directly, even after reaching a usage limit.
- Copy the agent session ID and Kit thread ID from the thread menu. Use either to find a chat or address it with `kit`.

## [0.10.2] - 2026-12-26

- Work in the background is orange, in the list of threads and in the pill over the field. Blue is left to an agent that is answering.

## [0.10.1] - 2026-12-26

### Fixed

- A thread opens again when its agent asks for permission. Since 0.7.0 the window showed "This view could not be re-rendered" with the previous thread in its place, and there was nothing to press.
- The hint that you can answer in your own words is back under the questions of agents.

## [0.10.0] - 2026-12-26

- Active threads survive compatible updates and listener restarts. Reopening Herdr restores the same turn, pending questions and queued messages. The first upgrade from 0.9 or earlier still needs idle agents.

## [0.9.0] - 2026-12-26

- Click **Left** to see reset times and daily token counts for the past week. At 0%, Herdr can refresh the balance after the limit resets.
- On the phone, change thread permissions, check context usage and see remaining plan limits. Agent actions appear as they run. Tap a row to read the result.
- Agent replies on the phone now render Markdown. Wide tables and code blocks scroll sideways within the reply.

## [0.8.0] - 2026-12-25

### Added

- **Windows without WSL.** The engine, the agents and PowerShell terminals run in Windows itself, x64 and ARM64: [how to install](docs/windows.md). The way through WSL stays for those who keep their agents in Linux.
- **Kit updates itself**: ↑ beside the settings under the list. It tells about a new version, checks its checksum and where it was built, installs it at once or when the agents are idle, and brings the previous one back. It needs the [GitHub CLI](https://cli.github.com), signed in: [Kit updates](INSTALL.md#kit-updates).
- **A phone app through your own VPS**: the threads of all your computers, answers to the questions of agents, new threads, files up to 25 MB, the model, its effort and speed. It is set up apart from the kit, and nothing of it runs until you do: [Herdr Kit on a phone](docs/mobile.md).
- A ready build for Macs with Intel.

## [0.7.1] - 2026-12-25

### Fixed

- The window no longer stops for a moment while an agent writes or works in the background. Before each new word Herdr went through everything the conversation could reach.
- Changes in many files and long Markdown pages open and scroll with about half the work: only what is near the screen is drawn.
- With many sessions the list of threads is drawn about twice as fast.

## [0.7.0] - 2026-12-25

### Added

- **Other programs can put a tab of their own into the right panel**, beside Files, Changes and Terminal. The first is the [skill library](https://github.com/KirillSachkov/skill-library): the skills of the thread's project, the global ones and the whole library. The tab comes with the library, not with herdr-kit. For authors: [Tabs of other mods](docs/architecture.md#tabs-of-other-mods).

### Fixed

- **A message sent while the agent works says whether it has been read.** It stood in the conversation like any other, though the agent looks at it only between its steps, and a long command could hold it up for minutes. Now it has “The agent hasn't read it yet” under it until then.
- **“Full access” no longer stops for leave in a chat with Claude.** Claude Code asks about some removals even in its mode without questions, for example `rm -rf $DIR/build`; the chat now allows them by itself. Questions with options, a plan to accept and what your own rules and hooks ask about are still shown.
- On Linux where windows get no frame from the system, such as GNOME on Wayland, the top bar has the buttons to minimize, maximize and close the window.

## [0.6.1] - 2026-12-25

### Changed

- The question and the exclamation mark in the list stand without a ring around them, like the tick.

## [0.6.0] - 2026-12-25

### Added

- **A thread shows that it is busy in the background.** When the agent has answered but a command or a subagent of it goes on, the list has a still blue ring with a dot, and under the title what is going on.

### Changed

- The marks of the list are thin lines like the blue ring: a small tick, a question and an exclamation mark without filled discs.
- **What goes on in the background is one pill** over the message field, “1 subagent · 2 commands”, instead of a row for each. A press opens the list: subagents apart from commands, with the time, the output and a stop button.
- A subagent in the conversation is called one: “Subagent” stands before its name.

## [0.5.0] - 2026-12-25

### Changed

- **While the agent works, Enter puts a message into the queue**, and ⌘Enter (Ctrl+Enter) sends it at once; before, it was the other way round. The arrow at a waiting message, or ⌘Enter in an empty field, sends it into the conversation right away.
- The list of threads starts with the look of T3 Code. A look you have chosen stays.
- In the look of the list “Quiet” is now “Idle”, with a hint: threads where nothing goes on and nothing waits for you.

### Fixed

- On Windows the top bar now has buttons to minimize, maximize or restore, and close the window.

## [0.4.0] - 2026-12-25

### Added

- **Fast mode.** Where the model has it, its menu shows “Speed”: Fast and Ultrafast for Codex, Fast for Claude. A lightning in the field shows that it is on, and the chat says so when Claude refuses. [What it costs](docs/guide.md#fast-mode).

### Fixed

- A long remark in the chat goes on in the next line instead of running over the edge.

## [0.3.0] - 2026-12-25

### Added

- **Projects are yours to manage.** A cross on a row takes a project out of the list for good, whoever works there; its folder and threads stay. Typing its name or adding the folder brings it back.
- **Agents manage projects too:** ask one to add a folder to the projects or to take one out of the list.

### Fixed

- In the list of projects under a new thread the search and “Add a folder…” stay in place while the list scrolls.
- The search in that list takes what you type as soon as it opens.

## [0.2.0] - 2026-12-25

### Added

- **Keys for threads.** ⌘1 … ⌘9 opens a thread by its place in the list, ⌘⌥↓ and ⌘⌥↑ or ⌃Tab the neighbour, ⌘K finds one, F2 renames it, ⌘L goes to the message field, ⌘B hides the list. Hold ⌘, and the digits show beside the threads.
- **⌘W closes the thread** and shows its neighbour. A search, a menu, a file or a terminal over it goes first. ⌘⇧T brings the thread back.
- **Keys of their own for Linux and Windows**, on Ctrl+Shift instead of the Super key, so that neither the system nor the program in the terminal loses one. ⌘/ or Ctrl+? shows them all.
- **English and Russian** in the window, the engine and every document. The window follows the language of the system; the sliders above the list or `herdr-kitd lang` choose another.
- **The list of skills on `/` opens anywhere in a message** and in a comment on the code, not only at the start. The CLI's own commands, such as `/compact`, stay at the start: elsewhere the agent doesn't run them. `@` puts a file into a comment too.
- **Windows**, with the agents in WSL: [how to install](docs/windows.md).

### Changed

- The window is in English when the system isn't in Russian. It used to be in Russian only.
- Threads open more than a third faster, and the window no longer stops for a moment on a very long one.
- On Linux an update takes away the kit's old keys with Super. Those you set yourself stay.

### Fixed

- An answer no longer disappears under “Worked for …” when the agent goes on by itself after it, for example because a background task has finished. What it adds stands below, on its own.
- ⌘⌥↓ and ⌘⌥↑ go on from thread to thread: after the first press the message field used to take the key for itself.
- ⌘1 … ⌘9 no longer end with “tab.select failed: no such tab”.
- A command of many lines no longer spills over its card above the message field. The same holds for the names of threads, steps and questions.
- `/` works in a new thread before a project is chosen, says that it is reading the commands, and finds a skill added a minute ago.
- Bold text with a price in it, `**$15**`, is drawn as bold.
- “Open in its app” in the file panel works again.

## [0.1.1] - 2026-12-25

- Without any agent on the computer the model button offers to install one; it used to look for models for ever.
- The list of agents to install no longer breaks the chat when Claude Code or Codex is missing.
- A new thread begins with an agent that is installed, not always with Claude.
- `herdr-kitd remove` also takes the links to itself and what Herdr remembered of the layout.

## [0.1.0] - 2026-12-25

The first release. Tested with Herdr 0.1.21 on macOS (Apple Silicon) and Linux.

- **Threads:** one list of open conversations and terminals that stay until you close them, with marks for “working”, “asks you”, “done” and “failed”, seven looks and search through every session on the disk.
- **One chat for every agent:** Claude Code, Codex, OpenCode, Kimi, DeepSeek Harness, Qwen Code, Gemini, Copilot, Grok, Goose, Kilo, Oh My Pi and others, with attachments, a queue, permission cards and plan limits. The agent or the model can be changed in the middle of a conversation.
- **Child threads and handoff:** agents give work to other agents, and answers come back by themselves.
- **Files and changes** on the right, with comments that go to the agent, and a view for whatever an agent makes: Markdown, HTML, PDF, tables, documents, notebooks, video.
- **Drawings in answers:** charts, sliders with formulas, diagrams.
- **Terminals** in the list and beside the conversation.
- **Installation in one line**, without Rust or Bun, and removal with one command.

The texts of the window are in Russian.

[Unreleased]: https://github.com/KirillSachkov/herdr-kit/compare/v0.24.2...HEAD
[0.24.2]: https://github.com/KirillSachkov/herdr-kit/compare/v0.24.1...v0.24.2
[0.24.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.24.0...v0.24.1
[0.24.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.23.3...v0.24.0
[0.23.3]: https://github.com/KirillSachkov/herdr-kit/compare/v0.23.2...v0.23.3
[0.23.2]: https://github.com/KirillSachkov/herdr-kit/compare/v0.23.1...v0.23.2
[0.23.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.23.0...v0.23.1
[0.23.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.22.2...v0.23.0
[0.22.2]: https://github.com/KirillSachkov/herdr-kit/compare/v0.22.1...v0.22.2
[0.22.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.22.0...v0.22.1
[0.22.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.21.2...v0.22.0
[0.21.2]: https://github.com/KirillSachkov/herdr-kit/compare/v0.21.1...v0.21.2
[0.21.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.21.0...v0.21.1
[0.21.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.19.1...v0.20.0
[0.19.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.18.0...v0.19.1
[0.18.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.13.1...v0.14.0
[0.13.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.12.1...v0.13.0
[0.12.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.10.2...v0.11.0
[0.10.2]: https://github.com/KirillSachkov/herdr-kit/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/KirillSachkov/herdr-kit/compare/78d6205...v0.8.0
[0.7.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.7.0...78d6205
[0.7.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/KirillSachkov/herdr-kit/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/KirillSachkov/herdr-kit/releases/tag/v0.1.0
