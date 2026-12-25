# Guide

English · [Русский](guide.ru.md)

How to use herdr-kit once it is [installed](../README.md#install). The texts of the window are in Russian; the ones you need are named here. On Linux ⌘ is the Super key; when your desktop takes it, set [keys of your own](#keys).

## The first thread

1. ⌘N, or the pencil above the list.
2. Under the field choose the project (“Добавить папку…” adds a folder), the branch and the place: **Current checkout** is the project's own folder, **New worktree** a separate folder with its own branch.
3. On the right in the field are the agent, its model and how hard it thinks.
4. Under the field on the right, by the shield, is what the agent does without asking:

   | Access | What it means |
   | --- | --- |
   | Спрашивать (ask) | a permission for every edit and command |
   | Правки сразу (edits at once) | edits files itself, asks about the rest |
   | Только план (plan only) | reads and proposes, changes nothing |
   | Полный доступ (full access) | works without questions |

   It starts with what the agent's own settings say.
5. Write the task and press Enter. `@` puts in a file, `/` a command or a skill of the agent; pictures and files can be pasted or dropped.

## The list on the left

A thread keeps its place until you close it. Only the mark changes:

| Mark | What happened |
| --- | --- |
| blue ring | the agent works |
| yellow “?” | the agent asked, answer it |
| green tick | it's done, and you haven't looked yet |
| red “!” | it broke off with an error |

- ⌘⇧U opens the next thread that needs you.
- ⌘⇧⌫ or the cross closes, ⌘⇧T brings the last one back. A closed one stays on the disk, and the search above the list finds it: it goes through all sessions, those begun in a terminal too.
- The sliders beside the search change the look: seven ready ones and single settings, the font among them.

## The conversation

- **While the agent works**, Enter sends a message at once, ⌘Enter when it has finished, Esc stops it. An agent that can't hear you in the middle of an answer gets the message after it.
- **The pencil** at your message starts the conversation anew from there, **the branch** at an answer goes on in a copy. The files of the project are not rolled back.
- **Change the agent or the model** whenever you like: pick another in the field, and it answers, knowing what was said. Out of limits? The error has a button “Продолжить с …” (continue with …).
- **Hand off to a new thread** (the arrow in the header): the agent writes a short brief, and a fresh one begins with it.
- **Continue in the terminal** (the terminal icon in the header) gives the same session to the agent's own program.
- ⌘F searches the chat, ↑ in an empty field goes through your earlier messages, `/clear` starts over.

## Agents hand out work

Say it in plain words:

- “let Codex check these changes”: a child thread appears under yours, and its answer comes back by itself;
- “start a separate thread in the project site and fix the footer there”: a thread of its own;
- “what is being worked on?”: the agent looks at the other threads.

When a child asks something, the question shows up in your chat. At most four children of a thread work at once. An agent manages threads it didn't make only after you agree.

## Files and changes

- ⌘⇧E files, ⌘⇧G changes, ⌘P finds a file or a text.
- A path in an answer or in a terminal (there with ⌘) is a link: the file opens on the right as what it is, a page, a table, a PDF or a video. The code is one switch away.
- A file can be edited in place, ⌘S saves.
- **A comment for the agent:** select lines in a file or in the changes and press the comment icon or ⌘⇧M. Comments gather and go with your next message.
- “Все изменения” (all changes) chooses what to compare: not committed, in the commits of the branch, or a single commit.

Sites open in your browser.

## Terminals

⌘T opens one where you are; it stands in the list beside the threads. ⌘J opens one to the right of the conversation, in the folder of the thread. The terminal button above the list opens one in any project or folder.

## Drawings in answers

Ask for “a chart”, “a table to compare”, “sliders to play with the numbers” or “a diagram”, and it appears in the answer.

## Keys

| Key | |
| --- | --- |
| ⌘N | New thread |
| ⌘T, ⌘J | Terminal in the current folder, terminal on the right |
| ⌘⇧U | Next thread that needs you |
| ⌘⇧⌫, ⌘⇧T | Close a thread, bring the last one back |
| ⌘P, ⌘⇧E, ⌘⇧G | Find a file, files, changes |
| ⌘W | Close what is on top: a file, a terminal or a thread |
| ⌘F | Search the chat |
| Enter, ⌘Enter, Esc | Send, send after the answer, stop |

Your own go to the section `layout:kit` of `~/.config/herdr-app/keys.json`, and updates leave them alone: `"ctrl-shift-n": "kit.new"`. The names of the commands are there too.

## Update, turn off, remove

- To update, run the line from the installation again. When an agent is at work it says so and leaves the decision to you.
- Herdr's own window: `herdr-app do layout.switch --name main`; back with `--name kit`.
- To remove: `~/.local/bin/herdr-kitd remove`.

Something doesn't work? See the [table in the installation guide](../INSTALL.md#when-something-is-wrong), then open an [issue](https://github.com/KirillSachkov/herdr-kit/issues/new/choose).
