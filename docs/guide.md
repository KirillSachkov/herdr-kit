# Guide

English · [Русский](guide.ru.md)

How to use herdr-kit once it is [installed](../README.md#install). The keys named here are those of a Mac; Linux and Windows have [their own](#keys).

## The first thread

1. ⌘N, or the pencil above the list.
2. Under the field choose the project (“Add a folder…” is there too), the branch and the place: **Current checkout** is the project's own folder, **New worktree** a separate folder with its own branch. A project you don't need leaves the list by the cross on its row, see [Projects](#projects).
3. On the right in the field are the agent, its model, how hard it thinks and, where the model has it, its [speed](#fast-mode).
4. Under the field on the right, by the shield, is what the agent does without asking:

   | Access | What it means |
   | --- | --- |
   | Ask first | a permission for every edit and command |
   | Edit freely | edits files itself, asks about the rest |
   | Plan only | reads and proposes, changes nothing |
   | Full access | works without questions |

   It starts with what the agent's own settings say.
5. Write the task and press Enter. Use `@` for files and `/` for commands and skills. Pictures and files can be pasted or dropped.

## The list on the left

A thread keeps its place until you close it. Only the mark changes:

| Mark | What happened |
| --- | --- |
| blue ring that turns | the agent works |
| still orange ring with a dot | the agent has answered, but a command or a subagent goes on in the background; which one stands under the title |
| yellow “?” | the agent asked, answer it |
| green tick | it's done, and you haven't looked yet |
| red “!” | it broke off with an error |

- ⌘1 … ⌘9 opens a thread by its place, ⌘⌥↓ and ⌘⌥↑ the neighbour, ⌘⇧U the next one that needs you.
- ⌘W or the cross closes, ⌘⇧T brings the last one back. A closed one stays on the disk, and the search above the list finds it: it goes through all sessions, those begun in a terminal too.
- The sliders beside the search change the look: seven ready ones and single settings, the font among them.

## The conversation

- **While the agent works**, Enter puts a message into the queue over the field, and it goes when the agent has finished; ⌘Enter sends it at once, Esc stops the agent. The arrow at a waiting message, or ⌘Enter in an empty field, sends it into the conversation right away; the pencil takes it back to edit. An agent that can't hear you in the middle of an answer gets the message after it.
- **The pencil** at your message starts the conversation anew from there, **the branch** at an answer goes on in a copy. The files of the project are not rolled back.
- **Change the agent or the model** whenever you like: pick another in the field, and it answers, knowing what was said. Out of limits? The error has a button “Continue with …”.
- **Read earlier messages** – scroll up. More history appears as you approach it, including earlier parts of a long reply. Expand the work steps to read the entire group. While you read, incoming text leaves the page in place. Click the down arrow or **New messages** to follow the reply again.
- **Move by keyboard** – with the message field empty, use Page Up and Page Down to move a screen at a time or Home and End to go to the first and last messages. In a draft these keys keep their text editing behaviour.
- **Return to a message** – hover over the marks on the right. Scroll to preview each prompt and its reply, then click to jump. The magnifier or ⌘⇧H searches the opening words of your messages. Use ↑ and ↓ to choose, Enter to jump and Esc to dismiss. In a narrow window use the shortcut or the clock in ⌘F.
- **Continue from this message…** – right-click your prompt or an agent reply, or use the arrow in the prompt list. A new session gets the conversation through that message. The original keeps its tasks. Both agents see the current files in the same folder.
- **Hand off** – click the arrow in the header or beside a usage limit error. Choose an agent and model, then “Start session”. The agent receives the first request, latest exchange, recent steps and task list. “Read full history” asks it to read the chat snapshot first. Add a next step or copy the brief if needed. The original stays in the list.
- **Assign a task** – under the same arrow choose “Get a reply” or “Independent”. The first brings the answer back to the original thread. Choose a new worktree to edit files in parallel.
- **Copy an ID** – right-click in the conversation, on its title or on the thread in the list. The session ID belongs to the current agent. The thread ID stays the same when you switch agents. Paste either into search to return to the chat.
- **Continue in the terminal** (the terminal icon in the header) gives the same session to the agent's own program.
- ⌘F searches the chat. ↑ in an empty field goes through your earlier messages.

## Commands in chat

Type `/` at the start of a message. Chat actions appear first, followed by commands and skills the agent offers in this folder. Type part of a name, then click a row or use the arrows and Enter. Tab completes the name so you can add arguments. Esc closes the list.

- `/compact` compresses the context after the current reply. Claude accepts instructions such as `/compact keep test results`. Use `/context` to see how full the context is.
- `/clear` starts over in the same thread. Codex also accepts `/new`. When choosing a partial match, press Enter again to confirm. Finish pending work and empty the queue first. Find the previous conversation with `/resume`.
- `/model` and `/effort` open the model and effort picker. You can also give a value directly, such as `/effort high`. `/permissions` opens the access menu. Where supported, `/plan` selects “Plan only” and `/default` selects “Ask first”.
- `/usage` shows limits, `/diff` opens changes and `/rename` changes the thread title. `/fork` opens a copy of the conversation. `/side question` and `/btw question` send the question in a copy.
- Skills also work inside messages and comments. With Codex, `$` lists just skills. Choosing one from the full list also inserts `$name`. Codex receives `/goal` directly. Use “Continue in the terminal” for commands that open a terminal screen.

## Agents hand out work

Say it in plain words:

- “let Codex check these changes”: a child thread appears under yours, and its answer comes back by itself;
- “start a separate thread in the project site and fix the footer there”: a thread of its own;
- “what is being worked on?”: the agent looks at the other threads.

When a child asks something, the question shows up in your chat. At most four children of a thread work at once. An agent manages threads it didn't make only after you agree.

## Fast mode

Some models answer faster for a higher price. Then the menu of the model has a row “Speed”, and a lightning in the field shows that it is on. It can be changed at any time and works from the next message.

| Agent | Speeds | What it costs |
| --- | --- | --- |
| Codex | Fast, for some models Ultrafast | uses up the limits of the plan sooner |
| Claude Code | Fast: Fable 5.2, Opus 5.5, Opus 5 | usage credits, beyond the plan; they are turned on at claude.ai, Settings, Usage |
| OpenCode | separate models with “fast” in the name | as its provider says |

The lists come from the agents themselves. If Claude refuses, the chat says why and the answer comes at the usual speed. A model without fast mode turns it off, and it doesn't come back by itself. A new thread starts at the speed you chose last for this agent; the threads an agent starts don't take it over.

## Projects

The list has the projects you added and those where you worked in the last two weeks.

- **Add:** “Add a folder…” under the field of a new thread, or the folder with a plus beside “Projects”.
- **Remove:** the cross on a row under the field, or “Remove from the list” in the menu of a project. It stays away even if an agent works there; in a sidebar by projects one with open threads waits at the end until they are closed. The folder, its threads and sessions stay as they are.
- **Bring back:** type its name in “Find a project”, or add the folder again.
- **Ask an agent:** “add the folder ~/work/shop to the projects”, “take blog out of the list”.

## Files and changes

- ⌘⇧E files, ⌘⇧G changes, ⌘P finds a file or a text.
- Click a file in chat or ⌘-click its path in a terminal to see it on the right. Use the buttons by the name or **…**. You can also right-click an attachment, a link, a file in the tree or a change.
- **Open with…** picks an app for this file. On a Mac use **Other app…** for programs outside the list. **Show in Finder** selects it on a Mac. Windows uses Explorer and Linux opens the containing folder. Right-click a website or an HTML link for **Choose browser…**. It applies to this click only.
- **Copy file** puts the original on the clipboard, ready to paste into a folder or attach to a message. **Copy image** puts the full-size picture there. The menu also offers the path, the path relative to the project and the contents of a complete text file.
- The download button saves to Downloads. **Save a copy to…** lets you change the name and destination. If a file already has that name, Kit adds a number. The copy keeps the original bytes, including any animation. Click the confirmation to find the saved copy in its folder.
- **Pictures** have copy and download buttons on hover. Click to enlarge, drag to move, use + and − to zoom, click the percentage for 100% or fit the picture back into the window. In the chat viewer use the arrows to move between pictures and ⌘C to copy. Click a PDF page to zoom, copy or save it as a PNG. Esc returns to the list of pages.
- **HTML** keeps forms and scrolling when you switch to source or another file. Kit keeps up to three live previews and closes a hidden one after 15 minutes. When the file changes, the reload button lights up. Press it or ⌘R to load the new version. Right-click a link or picture inside the page to see its actions.
- **Video and audio** pause when hidden. Right-click a video to copy or save the current frame with `ffmpeg`.
- A file can be edited in place, ⌘S saves.
- **A comment for the agent:** select lines in a file or in the changes and press the comment icon or ⌘⇧M. Comments gather and go with your next message.
- “All changes” chooses what to compare: not committed, in the commits of the branch, or a single commit.

Sites open in your browser.

## Skills

With the [skill library](https://github.com/KirillSachkov/skill-library) installed, `skl herdr --apply` puts a “Skills” tab beside Files and Changes, ⌘⇧S: the skills of the thread's project, the global ones and the whole library. The tab belongs to the library and leaves with it.

## Knowledge

With [wiki-kit](https://github.com/KirillSachkov/wiki-kit) installed, `wiki-kit herdr` puts a “Knowledge” tab there too, ⌘⇧K: the pages of your knowledge base, search and the graph of their links. It belongs to wiki-kit and leaves with it.

## Terminals

⌘T opens one where you are; it stands in the list beside the threads. ⌘J opens one to the right of the conversation, in the folder of the thread. The terminal button above the list opens one in any project or folder.

## Drawings in answers

Ask for “a chart”, “a table to compare”, “sliders to play with the numbers” or “a diagram”, and it appears in the answer.

## Keys

⌘/ shows this list in the window, with your own changes in it: on Linux and Windows Ctrl+? does, and so does “Keys” behind the sliders above the list.

| | macOS | Linux, Windows |
| --- | --- | --- |
| Thread by its place in the list | ⌘1 … ⌘9 | Ctrl+1 … Ctrl+9 |
| Next thread down, up | ⌘⌥↓, ⌘⌥↑ or ⌃Tab, ⌃⇧Tab | Alt+↓, Alt+↑ or Ctrl+Tab, Ctrl+Shift+Tab |
| Next thread that needs you | ⌘⇧U | Ctrl+Shift+A |
| Find a thread or project | ⌘K | Ctrl+Shift+K |
| New thread | ⌘N | Ctrl+Shift+N |
| **Close what is on top, then the thread** | ⌘W | Ctrl+Shift+W |
| Close the thread at once | ⌘⇧⌫ | Ctrl+Shift+Backspace |
| Bring the last closed one back | ⌘⇧T | Alt+Shift+T |
| Rename | F2 | F2 |
| To the message field | ⌘L | Ctrl+Shift+I |
| Send at once while the agent works, stop the agent | ⌘Enter, Esc | Ctrl+Enter, Esc |
| Search the chat | ⌘F | Ctrl+F |
| Find your messages | ⌘⇧H | Ctrl+Shift+H |
| Files, changes | ⌘⇧E, ⌘⇧G | Ctrl+Shift+E, Ctrl+Shift+G |
| Find a file or a text | ⌘P | Ctrl+Shift+O |
| New terminal, terminal on the right | ⌘T, ⌘J | Ctrl+Shift+T, Ctrl+Shift+J |
| Split a terminal right, down | ⌘D, ⌘⇧D | Ctrl+Shift+D, Alt+Shift+D |
| Show or hide the list | ⌘B | Ctrl+Shift+B |

- **Hold ⌘ or Ctrl** for a moment: the digits appear beside the threads.
- **⌘W never asks and loses nothing.** It closes a search, a file or a terminal first, the thread after them; the session stays on the disk, and the neighbour comes on screen. For an agent at work it takes a second press, which stops it. ⌘⇧T brings the thread back.
- **While you aren't in a terminal** the short ones work on Linux and Windows too: Ctrl+W, Ctrl+N, Ctrl+K, Ctrl+P, Ctrl+T, Ctrl+J, Ctrl+B, Ctrl+L. In a terminal they belong to the program in it.

**Your own keys** go to the section `layout:kit` of `keys.json` in Herdr's folder (`~/.config/herdr-app`), and updates leave them alone: `"cmd-e": "kit.next"` adds one, `"cmd-k": null` turns one off. The names of the commands are in the same file.

## Language

The window speaks the language of your system, English or Russian. To choose: the sliders above the list → Language, or `~/.local/bin/herdr-kitd lang en`, `ru` or `auto`. What agents have already done stays in the language it was written in.

## Update, turn off, remove

- Run the installation command again to update. With compatible versions from 0.10 onward, you can update or reopen Herdr during a task. The same agent keeps working, including while it waits for your permission. If the installer asks you to wait, use **When idle**.
- Herdr's own window: `herdr-app do layout.switch --name main`; back with `--name kit`.
- To remove: `~/.local/bin/herdr-kitd remove`.

Something doesn't work? See the [table in the installation guide](../INSTALL.md#when-something-is-wrong), then open an [issue](https://github.com/KirillSachkov/herdr-kit/issues/new/choose).
