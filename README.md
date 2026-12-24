# herdr-kit

English · [Русский](README.ru.md)

**A calmer [Herdr](https://herdr.dev) for people who work with several coding agents at once.** Open threads on the left, one chat for Claude Code, Codex, OpenCode, Kimi and others in the middle, files and changes on the right. It is a separate layout: Herdr's own window stays as it is, one command away.

![A thread with a child under it, the chat and the changes](docs/images/changes-light.png)

The texts of the window are in Russian so far.

## What it does

- **A thread stays until you close it.** One list, newest on top, nothing moves by itself or gets archived behind your back. Only the mark changes: working, asks you, done, failed. Closed threads are found by search.
- **One chat for both agents.** Attachments, steps, questions, a queue, copies from any message, plan limits. The session is the same as in the terminal, and you can go on there.
- **Switch the agent or the model in the middle of a chat.** The next message goes to the one you picked, and it knows what was said before. One that comes back goes on with its own session. Out of Claude? One button continues with Codex.
- **Agents hand out work.** Ask in plain words: “let Codex check this”. A child thread appears under yours, and its answer comes back by itself.
- **A plain terminal.** ⌘T opens one where you are, the button at the top left in any project or folder. It stands in the list beside the threads. ⌘J opens one to the right of the conversation, in the folder of the thread; there can be several, and they go on when the panel is closed.
- **Handoff.** The agent writes a short brief and a fresh one goes on from it, even when the first has hit its limit.
- **Files and changes** with comments that go to the agent.
- **Any file an agent makes opens on the right**, wherever it lies: Markdown with pictures and diagrams, live HTML pages, PDF, images, CSV and Excel with sorting, Word, PowerPoint, notebooks, SQLite, archives, audio, video. A path in an answer or in the terminal is a link.
- **Sites and localhost open in a tab beside the chat**, to scroll, press and fill in. What an agent starts with `open`, `code` or `cursor` opens here too.
- **Drawings in answers:** charts, sliders with formulas, diagrams, tables.

![An answer with sliders and a chart, dark theme](docs/images/chat-dark.png)

## Install

You need the Herdr desktop app opened at least once (tested with 0.1.21), [Rust](https://rustup.rs) 1.92+, [Bun](https://bun.sh), and at least one [agent](#agents) with your login. It is made on macOS and also runs on Linux.

Pages and videos are shown by the Chrome, Edge, Brave or Chromium you have, in a profile of its own; some sound and rare videos need `ffmpeg`. Old Word files, RTF and Apple's own formats open on macOS only.

```sh
git clone https://github.com/KirillSachkov/herdr-kit && cd herdr-kit
./install.sh
herdr-app do layout.switch --name kit    # back: --name main
```

To update: `git pull && ./install.sh`.

| Key | |
| --- | --- |
| ⌘N | New thread |
| ⌘T | Terminal in the current folder |
| ⌘⇧U | Next thread that needs you |
| ⌘⇧⌫, ⌘⇧T | Close a thread, bring the last one back |
| ⌘P, ⌘⇧E, ⌘⇧G | Find a file, files, changes |
| ⌘J | Terminal on the right |
| ⌘F | Search the chat |

## Agents

Every agent is a program of its own that you install and log in to; the chat shows those it finds. “+” beside them in the model menu installs another one in a terminal.

| Agent | Checked with its own program |
| --- | --- |
| Claude Code, Codex | in daily use |
| OpenCode 1.19 and 2.6, Kimi, DeepSeek Harness, Qwen Code, Gemini, Copilot, Grok, Goose, Kilo, Oh My Pi | whole conversations on a stand-in model |
| Cline, Auggie, Droid | only that they start and answer |
| Cursor | not yet |

They all get the same chat: models and effort, access rights, permission cards with the diff, tasks, images, stop, the queue, history, search and handoff. Where an agent can't do something, the chat says so:

- DeepSeek never asks: instead of questions it has a sandbox. Oh My Pi has no mode that asks about everything.
- Only Claude, Codex, OpenCode 2, Kimi, Copilot and Oh My Pi hear a message in the middle of a turn; for the rest it waits for the end.
- Editing an earlier message starts a new session that is told what was said before. Only Claude Code and Codex go back in their own.
- Gemini doesn't open a session by its number in a terminal.
- Gemini runs with the project folder trusted, so it also reads the project's own Gemini settings.
- The bar with limits is for Claude Code and Codex.

## What it touches

- Puts the engine at `~/.local/bin/herdr-kitd`, the mod `kit`, the layout `kit` and its keys in `~/.config/herdr-app`. Keys you have set yourself stay.
- Keeps its state in `~/.local/state/herdr-kit`. Reads the session files of Claude Code and Codex and never changes them. For the other agents it keeps its own copy of what was said in its chats.
- Has no account, server or telemetry. The agents run through their own programs, with your login and settings. The engine listens on `127.0.0.1` only and asks for a token.
- A new chat takes its rights from the settings of the agent. Look at the rights under the field before you send: with full access an agent runs commands without asking.

To remove it: `herdr-app do layout.switch --name main`, `~/.local/bin/herdr-kitd stop`, then delete `~/.local/bin/herdr-kitd`, `mods/kit` and `layouts/kit.json` in `~/.config/herdr-app`, the sections `layout:kit` and `mod:kit` in `keys.json` there, and `~/.local/state/herdr-kit`. Your sessions stay with the agents.

## Good to know

- Agents see and read all chats through the `kit` command. They manage only the ones they made; for others they are told to ask you. This is a rule and a refusal, not a lock.
- `kit` sees chats, not agents in terminals.
- With restricted access Codex asks before it uses `kit`: its sandbox closes the network.

## Working on it

Start with [AGENTS.md](AGENTS.md), for people too: it leads to the [behaviour of threads](docs/threads.md), the [architecture](docs/architecture.md), the [checks](docs/testing.md) and the [decisions](docs/decisions.md). Those documents are in Russian.

[MIT](LICENSE). Fonts and icons: [THIRD_PARTY.md](THIRD_PARTY.md). An independent project, not affiliated with Herdr, Anthropic or OpenAI.
