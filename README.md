# Herdr Kit + Dot

English · [Русский](README.ru.md)

This fork of [KirillSachkov/herdr-kit](https://github.com/KirillSachkov/herdr-kit) adds a **pinned chat with your existing ChatGPT Dot** on macOS. Press **⌘0** to ask Dot a question, switch back to Codex or Kimi, and see when the reply arrives. Your coding agents keep their own threads and sessions.

[Herdr Snow](#herdr-snow) · [Connect Dot](dot/README.md#before-installing) · [Email and file limits](dot/README.md#limits-and-private-data) · [Rollback and updates](dot/README.md#rollback-and-updates) · [Original Herdr Kit](#original-herdr-kit)

![Dot reviewing customer feedback in Herdr Kit, with rates.txt ready to send](docs/images/dot-chat.png)

*Demo conversation with fictional data. Dot reviews checkout feedback while the implementation stays in a separate coding thread.*

## Herdr Snow

Three layers of pixel snow drift behind chat messages. Small flakes fall more slowly than large ones. The sidebar and terminal stay clear.

| Agent chat | Pinned Dot |
| --- | --- |
| [![Store hours in a chat with snow](docs/images/snow-chat.png)](docs/images/snow-chat.png) | [![Pickup reminder in Dot with snow](docs/images/snow-dot.png)](docs/images/snow-dot.png) |

*Herdr screenshots with a fictional conversation. Click either image for the full size.*

On macOS, start with Herdr Kit 0.16.0, Node.js 22+ and `herdr-app` on your PATH. Dot is optional. To include it in the snowy layout, install the [Dot add-on](dot/README.md) first. From the root of this branch, run

```sh
node snow/install.mjs
herdr-app do layout.switch '{"name":"snow"}'
```

Turn off **Settings → Look → Herdr Snow → Pixel snow** to keep the palette without motion. To return to the original layout, select **Kit** or run `herdr-app do layout.switch '{"name":"kit"}'`.

Snow copies the installed mods and adds shortcuts for those copies. Kit updates do not propagate to them automatically. Before rolling back Dot, switch to Kit and restore the original `keys.json` from `~/.config/herdr-app/.snow-keys-before`. Save any later shortcut edits first. The installer refuses to overwrite an existing installation.

## What this fork adds

<img align="right" width="238" src="docs/images/dot-sidebar.png" alt="Custom yellow Dot avatar pinned above Search in the Russian interface">

- **A permanent spot above Search.** Use the built-in icon or supply your own `avatar.png` during setup. **⌘1–9** still selects ordinary threads. **⌘⇧0** resets zoom in Kit.
- **One conversation in Herdr.** Send a message with one optional UTF-8 `.txt` file up to 1 MiB. Read plain-text replies in the same pane.
- **A local unread count.** The sidebar shows when you're waiting. A new reply adds a badge that clears when you open Dot in Herdr.

<br clear="right">

| Waiting for a reply | A reply arrives while Codex is open |
| --- | --- |
| [![Waiting indicator beside Dot and above the conversation](docs/images/dot-waiting.png)](docs/images/dot-waiting.png) | [![One unread reply above Search while a Codex thread is visible](docs/images/dot-unread.png)](docs/images/dot-unread.png) |

### How messages travel

This unofficial add-on uses [Dot’s email address](https://help.openai.com/en/articles/20001732-set-up-and-use-your-dots-email) and a single Gmail thread. Your Dot handles the request. Its instructions and skills stay in ChatGPT. Only capabilities available over email apply. For skills that use your Mac, keep ChatGPT open there.

Herdr checks for mail while you wait. Replies appear in full after delivery, so the wait can be longer than in ChatGPT. The status shows whether Herdr is waiting for mail. **Open Dot** takes you to the Dots page in ChatGPT.

### Getting started on macOS

1. [Install Herdr Kit](#install) if you don't have it yet. The standard installer supplies the base layout only.
2. Check that your Dot has an email address and that its owner's primary ChatGPT email is your Gmail account. The OAuth permissions allow **reading the entire mailbox and sending email**.
3. Follow the [setup guide](dot/README.md#set-up) to configure Google OAuth, run `./dot/Install.command` and `./dot/Connect.command` from this fork, then press **⌘0** and select **Check mail**.

> **Before updating Kit**, [roll back the add-on](dot/README.md#rollback-and-updates) with `./dot/Rollback.command`. Install it again after the update to check compatibility.

## Original Herdr Kit

[![Test](https://github.com/KirillSachkov/herdr-kit/actions/workflows/test.yml/badge.svg)](https://github.com/KirillSachkov/herdr-kit/actions/workflows/test.yml) [![Release](https://img.shields.io/github/v/release/KirillSachkov/herdr-kit)](https://github.com/KirillSachkov/herdr-kit/releases/latest) [![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**A calmer [Herdr](https://herdr.dev) for people who work with several coding agents at once.** Open threads on the left, one chat for Claude Code, Codex, OpenCode, Kimi and others in the middle, files and changes on the right. It is a separate layout: Herdr's own window stays as it is, one command away.

![A thread with a child under it, the chat and the changes](docs/images/changes-light.png)

The window speaks English and Russian. Runs on macOS, Linux and [Windows](docs/windows.md). You can also [use Herdr Kit on your phone](docs/mobile.md).

## What it does

- **A thread stays until you close it.** One list, newest on top, nothing moves by itself or gets archived behind your back. Only the mark changes: working, asks you, done, failed. Closed threads are found by search.
- **One chat for every agent.** Attachments, steps, questions, a queue, copies from any message, plan limits. The session is the same as in the terminal, and you can go on there.
- **Switch the agent or the model in the middle of a chat.** The next message goes to the one you picked, and it knows what was said before. One that comes back goes on with its own session. Out of Claude? One button continues with Codex.
- **Agents hand out work.** Ask in plain words: “let Codex check this”. A child thread appears under yours, and its answer comes back by itself.
- **Everything from the keyboard.** ⌘1 … ⌘9 and ⌘⌥↓ move between threads, ⌘W closes one and shows its neighbour, ⌘/ lists the rest. Linux and Windows have a set of their own that leaves the terminal alone.
- **A plain terminal.** ⌘T opens one where you are, the button at the top left in any project or folder. It stands in the list beside the threads. ⌘J opens one to the right of the conversation, in the folder of the thread; there can be several, and they go on when the panel is closed.
- **Handoff.** The agent writes a short brief and a fresh one goes on from it, even when the first has hit its limit.
- **Files and changes** with comments that go to the agent.
- **Any file an agent makes opens on the right**, wherever it lies: Markdown with pictures and diagrams, live HTML pages, PDF, images, CSV and Excel with sorting, Word, PowerPoint, notebooks, SQLite, archives, audio, video. A path in an answer or in the terminal is a link.
- **What an agent starts with `open`, `code` or `cursor` opens here too**, when it is a file. Sites and localhost open in your own browser.
- **Drawings in answers:** charts, sliders with formulas, diagrams, tables.

![An answer with sliders and a chart, dark theme](docs/images/chat-dark.png)

## On your phone

When an agent needs an answer, open the feed and reply in the same thread. One web app (PWA) brings together your computers, shows which ones are online and groups threads by project. You can start a thread, attach a file or stop a task from your phone.

<p align="center">
  <img src="docs/images/mobile-feed.png" width="31%" alt="Feed with an agent question and two computers">
  <img src="docs/images/mobile-projects.png" width="31%" alt="Open threads grouped by project on the laptop">
  <img src="docs/images/mobile-chat.png" width="31%" alt="Continuing the email sign-in thread from a phone">
</p>

[Set up your own VPS once](docs/mobile.md). Click the phone at the bottom of the sidebar, turn on **Mobile access** and scan the QR code. Check the six digits on both screens and approve on your computer. Each phone reconnects on its own. Use the same switch to disconnect everyone or revoke one phone in the list.

## Install

These commands install the original Kit. For Dot on macOS, follow the [separate setup guide](dot/README.md#before-installing).

You need the [Herdr desktop app](https://herdr.dev), opened at least once, on macOS with Apple Silicon, Linux or Windows, and at least one [agent](#agents) with your login.

**With your agent.** Tell Claude Code, Codex or any other:

> Install herdr-kit for me: follow https://github.com/KirillSachkov/herdr-kit/blob/main/INSTALL.md

**By yourself.**

```sh
curl -fsSL https://raw.githubusercontent.com/KirillSachkov/herdr-kit/main/install.sh | sh
herdr-app do layout.switch --name kit    # back: --name main
```

**On Windows** run `.\install.ps1 -FromSource` in a checkout. [Native setup and optional WSL](docs/windows.md).

The script is [short](install.sh): it downloads the [release](https://github.com/KirillSachkov/herdr-kit/releases/latest), compares its checksum and puts it in place. The same line updates. In Kit, click ↑ by Settings for [update channels and rollback](INSTALL.md#kit-updates). Tested with Herdr 0.1.21. [From the source](CONTRIBUTING.md#building) it also builds on Intel Macs.

HTML files and videos are shown by the Chrome, Edge, Brave or Chromium you have, in a profile of its own; some sound and rare videos need `ffmpeg`. Old Word files, RTF and Apple's own formats open on macOS only.

## Use

⌘N, a project, a task, Enter: that is a thread. The [guide](docs/guide.md) goes through the rest, from the first thread to child threads and settings.

| | macOS | Linux, Windows |
| --- | --- | --- |
| Open Dot, reset zoom (with the add-on) | ⌘0, ⌘⇧0 | — |
| New thread, find one | ⌘N, ⌘K | Ctrl+Shift+N, Ctrl+Shift+K |
| Thread by its place; the neighbours | ⌘1 … ⌘9; ⌘⌥↓, ⌘⌥↑ | Ctrl+1 … Ctrl+9; Alt+↓, Alt+↑ |
| Next thread that needs you | ⌘⇧U | Ctrl+Shift+A |
| Close a thread, bring it back | ⌘W, ⌘⇧T | Ctrl+Shift+W, Alt+Shift+T |
| Files, changes, find a file | ⌘⇧E, ⌘⇧G, ⌘P | Ctrl+Shift+E, Ctrl+Shift+G, Ctrl+Shift+O |
| Terminal here, on the right | ⌘T, ⌘J | Ctrl+Shift+T, Ctrl+Shift+J |
| All keys | ⌘/ | Ctrl+? |

Hold ⌘ or Ctrl, and the digits show beside the threads. All of them can be [changed](docs/guide.md#keys).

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
- Click **Left** to see when Claude Code and Codex limits reset in local time. Each square shows one of the last seven days, including today. Hover for the token count from local session logs, including cached input. You can turn on automatic refresh at 0%. While the sidebar is open, Herdr checks the balance after the scheduled reset.

## What it touches

- Puts the engine at `~/.local/bin/herdr-kitd`, the mod `kit`, the layout `kit` and its keys in `~/.config/herdr-app`. Keys you have set yourself stay.
- Keeps its state in `~/.local/state/herdr-kit`. Reads the session files of Claude Code and Codex and never changes them. For the other agents it keeps its own copy of what was said in its chats.
- The desktop app needs no Kit account or remote server and sends no telemetry. Agents use your own programs and settings. The engine listens on `127.0.0.1` only and asks for a token. With QR pairing the desktop and phone encrypt chat data. Use a VPS you trust because it supplies the web app.
- A new chat takes its rights from the settings of the agent. Look at the rights under the field before you send: with full access an agent runs commands without asking.

To remove it: `~/.local/bin/herdr-kitd remove`. The list of threads stays for another time, `remove --all` forgets it too. Your sessions stay with the agents.

## Good to know

- Agents see and read all chats through the `kit` command. They manage only the ones they made; for others they are told to ask you. This is a rule and a refusal, not a lock.
- `kit` sees chats, not agents in terminals.
- With restricted access Codex asks before it uses `kit`: its sandbox closes the network.

## Working on it

[CONTRIBUTING.md](CONTRIBUTING.md) says how to build and check it, [AGENTS.md](AGENTS.md) is the map of the code, for people too. What changed is in the [changelog](CHANGELOG.md). A vulnerability goes [here](SECURITY.md), privately.

[MIT](LICENSE). Fonts and icons: [THIRD_PARTY.md](THIRD_PARTY.md). An independent project, not affiliated with Herdr, Anthropic or OpenAI.
